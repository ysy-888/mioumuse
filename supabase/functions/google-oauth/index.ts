/**
 * Google helper — the app's only way to Google (Sheets, read-only).
 *
 * The workspace connects one Google account once ("Connect Google" in the
 * header menu). Google sends the sign-in back here, and the refresh token is
 * kept in google_connections, which only this function (service role) can
 * read. After that anyone on the team can read the Sheets that account can
 * view — as a viewer is enough.
 *
 * POST (a signed-in user of the app) — body { action, ...params }, replies
 * { data } or { error } (with status):
 *   status                       { connected, email, connectedAt }
 *   start      { returnTo }      the Google sign-in URL to send the browser to
 *   disconnect                   forget the token (and revoke it at Google)
 *   sheet      { url } | { spreadsheetId, gid?, range? }
 *                                { title, sheet: { title, gid }, sheets, values }
 *                                values: rows of cells, as the sheet shows them
 *   workbook   { url } | { spreadsheetId }
 *                                every tab, raw values + merged cells
 *
 * GET ?code&state — Google's redirect after sign-in: saves the token, then
 * sends the browser back to the app (…?google=connected or ?google=error).
 *
 * Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET.
 * Deploy (the GET has no Supabase sign-in, so no JWT check at the gate —
 * POSTs are checked below):
 *   supabase functions deploy google-oauth --no-verify-jwt --project-ref <ref> --use-api
 */

import { createClient } from "jsr:@supabase/supabase-js@2";

const HELPER_VERSION = 2;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const REDIRECT_URI = `${SUPABASE_URL}/functions/v1/google-oauth`;
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/spreadsheets.readonly"];

/** Where the sign-in may send the browser back to: the app, nowhere else. */
const RETURN_ORIGINS = [/^https:\/\/ysy-888\.github\.io$/, /^http:\/\/localhost(:\d+)?$/, /^http:\/\/127\.0\.0\.1(:\d+)?$/];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

class UserError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const admin = () => createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

// ── Signed state: who started the sign-in, and where to go back to ───────────

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

async function hmac(text: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(SERVICE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text))));
}

type State = { w: string; u: string; r: string; exp: number };

async function signState(state: State) {
  const body = b64url(enc.encode(JSON.stringify(state)));
  return `${body}.${await hmac(body)}`;
}

async function readState(raw: string): Promise<State | null> {
  const [body, sig] = raw.split(".");
  if (!body || !sig || sig !== (await hmac(body))) return null;
  try {
    const state = JSON.parse(new TextDecoder().decode(fromB64url(body))) as State;
    return state.exp > Date.now() ? state : null;
  } catch {
    return null;
  }
}

function safeReturnTo(raw: unknown) {
  try {
    const url = new URL(String(raw ?? ""));
    return RETURN_ORIGINS.some(re => re.test(url.origin)) ? url.toString() : "";
  } catch {
    return "";
  }
}

// ── Google tokens ────────────────────────────────────────────────────────────

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
  });
  const body = await res.json().catch(() => ({}));
  return { ok: res.ok, body };
}

/** The email in Google's id_token (straight from Google over TLS, so just decoded). */
function emailFromIdToken(idToken: string) {
  try {
    return String(JSON.parse(new TextDecoder().decode(fromB64url(idToken.split(".")[1] ?? ""))).email ?? "");
  } catch {
    return "";
  }
}

/** A fresh access token for the workspace's connection. */
async function accessToken(workspace: string) {
  const { data: row } = await admin().from("google_connections").select("refresh_token").eq("workspace_id", workspace).maybeSingle();
  if (!row) throw new UserError("Google isn't connected — use Connect Google in the menu.", 409);
  const { ok, body } = await tokenRequest({ grant_type: "refresh_token", refresh_token: row.refresh_token });
  if (!ok) {
    if (body?.error === "invalid_grant") {
      await admin().from("google_connections").delete().eq("workspace_id", workspace);
      throw new UserError("The Google sign-in has expired or was removed — use Connect Google again.", 409);
    }
    throw new UserError(`Google sign-in failed: ${body?.error_description || body?.error || "unknown error"}`, 502);
  }
  return String(body.access_token);
}

// ── Sheets ───────────────────────────────────────────────────────────────────

/** From a Sheets link: its id, and the tab (gid) when the link names one. */
function parseSheetUrl(url: string) {
  const id = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/.exec(url)?.[1] ?? "";
  const gid = /[#?&]gid=(\d+)/.exec(url)?.[1];
  return { spreadsheetId: id, gid: gid === undefined ? undefined : Number(gid) };
}

async function sheetsApi(token: string, path: string) {
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = body?.error?.message || `Google Sheets error ${res.status}`;
    if (res.status === 403 || res.status === 404) {
      throw new UserError(`The connected Google account can't open that sheet (${msg}). Check it has at least view access.`, res.status);
    }
    throw new UserError(msg, 502);
  }
  return body;
}

// deno-lint-ignore no-explicit-any
async function readSheet(workspace: string, params: any) {
  const fromUrl = params.url ? parseSheetUrl(String(params.url)) : { spreadsheetId: "", gid: undefined };
  const spreadsheetId = String(params.spreadsheetId || fromUrl.spreadsheetId || "");
  const gid = params.gid ?? fromUrl.gid;
  if (!spreadsheetId) throw new UserError("Which sheet? Send its link (url) or spreadsheetId.");
  const token = await accessToken(workspace);
  const meta = await sheetsApi(token, `${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets.properties(sheetId,title,gridProperties)`);
  // deno-lint-ignore no-explicit-any
  const sheets = (meta.sheets ?? []).map((s: any) => ({
    gid: s.properties.sheetId,
    title: s.properties.title,
    rows: s.properties.gridProperties?.rowCount ?? 0,
    columns: s.properties.gridProperties?.columnCount ?? 0,
  }));
  const sheet = gid === undefined ? sheets[0] : sheets.find((s: { gid: number }) => s.gid === Number(gid));
  if (!sheet) throw new UserError(`That spreadsheet has no tab with gid ${gid}.`, 404);
  const range = `'${sheet.title.replace(/'/g, "''")}'${params.range ? `!${params.range}` : ""}`;
  const values = await sheetsApi(token, `${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&majorDimension=ROWS`);
  return { title: meta.properties?.title ?? "", sheet: { title: sheet.title, gid: sheet.gid }, sheets, values: values.values ?? [] };
}

/**
 * Every tab of a spreadsheet, raw: { title, sheets: [{ title, gid, values,
 * merges }] }. Values unformatted (dates as day numbers, as Excel keeps
 * them); merges as { s: { r, c }, e: { r, c } }, inclusive, like SheetJS —
 * so the app can read it as it reads an .xlsx.
 */
// deno-lint-ignore no-explicit-any
async function readWorkbook(workspace: string, params: any) {
  const spreadsheetId = String(params.spreadsheetId || (params.url ? parseSheetUrl(String(params.url)).spreadsheetId : ""));
  if (!spreadsheetId) throw new UserError("Which sheet? Send its link (url) or spreadsheetId.");
  const token = await accessToken(workspace);
  const id = encodeURIComponent(spreadsheetId);
  const meta = await sheetsApi(token, `${id}?fields=properties.title,sheets(properties(sheetId,title,sheetType),merges)`);
  // deno-lint-ignore no-explicit-any
  const tabs = (meta.sheets ?? []).filter((s: any) => (s.properties.sheetType ?? "GRID") === "GRID");
  const ranges = tabs.map((s: { properties: { title: string } }) => `ranges=${encodeURIComponent(`'${s.properties.title.replace(/'/g, "''")}'`)}`).join("&");
  const batch = tabs.length
    ? await sheetsApi(token, `${id}/values:batchGet?${ranges}&valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER&majorDimension=ROWS`)
    : { valueRanges: [] };
  // deno-lint-ignore no-explicit-any
  const sheets = tabs.map((s: any, i: number) => ({
    title: s.properties.title,
    gid: s.properties.sheetId,
    values: batch.valueRanges?.[i]?.values ?? [],
    // deno-lint-ignore no-explicit-any
    merges: (s.merges ?? []).map((m: any) => ({
      s: { r: m.startRowIndex ?? 0, c: m.startColumnIndex ?? 0 },
      e: { r: (m.endRowIndex ?? 1) - 1, c: (m.endColumnIndex ?? 1) - 1 },
    })),
  }));
  return { title: meta.properties?.title ?? "", sheets };
}

// ── Google's redirect back ───────────────────────────────────────────────────

async function handleCallback(url: URL) {
  const state = await readState(url.searchParams.get("state") ?? "");
  const back = (result: string, message = "") => {
    const target = new URL(state?.r || "https://ysy-888.github.io/mioumuse/");
    target.searchParams.set("google", result);
    if (message) target.searchParams.set("google_message", message.slice(0, 200));
    return Response.redirect(target.toString(), 302);
  };
  if (!state) return back("error", "The sign-in link expired — try Connect Google again.");
  const err = url.searchParams.get("error");
  if (err) return back("error", err === "access_denied" ? "Google access wasn't allowed." : err);
  const code = url.searchParams.get("code");
  if (!code) return back("error", "Google didn't send a sign-in code.");

  const { ok, body } = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: REDIRECT_URI });
  if (!ok) return back("error", body?.error_description || body?.error || "Google sign-in failed.");
  if (!body.refresh_token) return back("error", "Google didn't give a lasting sign-in — remove Mioumuse at myaccount.google.com/permissions and connect again.");
  if (!String(body.scope ?? "").includes("spreadsheets.readonly")) {
    return back("error", "Sheets access wasn't ticked on Google's screen — connect again and allow it.");
  }
  const { error } = await admin().from("google_connections").upsert({
    workspace_id: state.w,
    refresh_token: body.refresh_token,
    email: emailFromIdToken(String(body.id_token ?? "")),
    connected_by: state.u,
    connected_at: new Date().toISOString(),
  });
  if (error) return back("error", `Couldn't save the connection: ${error.message}`);
  return back("connected");
}

// ── Entry ────────────────────────────────────────────────────────────────────

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (!CLIENT_ID || !CLIENT_SECRET) {
    return reply({ error: "Google isn't set up yet — add the GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET secrets in Supabase." }, 503);
  }
  const url = new URL(req.url);
  if (req.method === "GET") return handleCallback(url);
  if (req.method !== "POST") return reply({ error: "POST only." }, 405);

  // Every POST: a signed-in person on the team.
  const supabase = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth?.user) return reply({ error: "Sign in to use Google." }, 401);
  const { data: workspace } = await supabase.rpc("current_workspace");
  if (!workspace) return reply({ error: "Your account isn't on a team yet." }, 403);

  try {
    // deno-lint-ignore no-explicit-any
    const params: any = await req.json().catch(() => ({}));
    switch (params.action) {
      case "status": {
        const { data: row } = await admin().from("google_connections").select("email, connected_at").eq("workspace_id", workspace).maybeSingle();
        return reply({ data: { connected: Boolean(row), email: row?.email ?? "", connectedAt: row?.connected_at ?? "", version: HELPER_VERSION } });
      }
      case "start": {
        const returnTo = safeReturnTo(params.returnTo);
        if (!returnTo) throw new UserError("That return address isn't the app.");
        const state = await signState({ w: String(workspace), u: auth.user.id, r: returnTo, exp: Date.now() + 10 * 60_000 });
        const signIn = new URL("https://accounts.google.com/o/oauth2/v2/auth");
        signIn.search = new URLSearchParams({
          client_id: CLIENT_ID,
          redirect_uri: REDIRECT_URI,
          response_type: "code",
          scope: SCOPES.join(" "),
          access_type: "offline",
          prompt: "consent",
          include_granted_scopes: "true",
          state,
        }).toString();
        return reply({ data: { url: signIn.toString() } });
      }
      case "disconnect": {
        const { data: row } = await admin().from("google_connections").select("refresh_token").eq("workspace_id", workspace).maybeSingle();
        if (row) {
          await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(row.refresh_token)}`, { method: "POST" }).catch(() => {});
          await admin().from("google_connections").delete().eq("workspace_id", workspace);
        }
        return reply({ data: { connected: false } });
      }
      case "sheet":
        return reply({ data: await readSheet(String(workspace), params) });
      case "workbook":
        return reply({ data: await readWorkbook(String(workspace), params) });
      default:
        throw new UserError(`Unknown action: ${params.action}`);
    }
  } catch (err) {
    if (err instanceof UserError) return reply({ error: err.message }, err.status);
    console.error(err);
    return reply({ error: err instanceof Error ? err.message : "Something went wrong." }, 500);
  }
});
