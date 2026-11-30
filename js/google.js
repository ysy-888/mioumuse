/**
 * Google (Sheets, read-only) through the google-oauth edge function.
 *
 * The workspace connects one Google account once — header menu → Connect
 * Google. The token stays in Supabase, out of the app's reach; the app only
 * asks the function to read a sheet: readGoogleSheet(link) →
 * { title, sheet: { title, gid }, sheets, values } (values: rows of cells,
 * as the sheet shows them).
 */

const GOOGLE_FUNCTION = "google-oauth";

/** null until first asked; then { connected, email, connectedAt }. */
let googleStatus = null;

async function callGoogle(action, params = {}) {
  if (!supabaseClient) throw new Error("Supabase isn't configured.");
  const { data, error } = await supabaseClient.functions.invoke(GOOGLE_FUNCTION, { body: { action, ...params } });
  if (error) {
    let message = error.message || "Couldn't reach Google.";
    try {
      const body = await error.context?.json?.();
      if (body?.error) message = body.error;
    } catch {
      /* keep the generic message */
    }
    if (/Failed to send a request|not found/i.test(message) && !/Google/.test(message)) {
      message = "The Google helper isn't set up yet.";
    }
    const err = new Error(message);
    err.status = error.context?.status;
    throw err;
  }
  return data?.data;
}

async function refreshGoogleStatus() {
  try {
    googleStatus = await callGoogle("status");
  } catch {
    googleStatus = { connected: false, email: "", unavailable: true };
  }
  syncGoogleMenuItem();
  return googleStatus;
}

/** Read a Google Sheet tab by its link (the tab's gid in the link picks it). */
async function readGoogleSheet(url, { range } = {}) {
  return callGoogle("sheet", { url, range });
}

/** Every tab of a spreadsheet, raw values + merged cells: { title, sheets: [{ title, gid, values, merges }] }. */
async function readGoogleWorkbook(url) {
  return callGoogle("workbook", { url });
}

/** Off to Google's sign-in; it comes back to this page with ?google=… */
async function connectGoogle() {
  try {
    const { url } = await callGoogle("start", { returnTo: location.href.split("#")[0] });
    location.href = url;
  } catch (err) {
    showIndicator(err.message || "Couldn't start the Google sign-in.", "error");
  }
}

async function disconnectGoogle() {
  if (!confirm(`Disconnect Google${googleStatus?.email ? ` (${googleStatus.email})` : ""}? The app will stop reading Google Sheets until it's connected again.`)) return;
  try {
    await callGoogle("disconnect");
    showIndicator("Google disconnected.");
  } catch (err) {
    showIndicator(err.message || "Couldn't disconnect Google.", "error");
  }
  await refreshGoogleStatus();
}

/** The header menu's item: Connect Google, or the account it's connected as. */
function syncGoogleMenuItem() {
  const item = document.getElementById("headerMenuGoogle");
  if (!item) return;
  const label = item.querySelector("span");
  if (googleStatus?.connected) {
    label.textContent = "Disconnect Google";
    item.title = `Connected as ${googleStatus.email || "a Google account"} — reads Google Sheets for the team`;
  } else {
    label.textContent = "Connect Google";
    item.title = "Sign in with Google so the app can read Google Sheets (read-only)";
  }
}

/** Back from Google's sign-in: say how it went, and tidy the address bar. */
function handleGoogleReturn() {
  const params = new URLSearchParams(location.search);
  const result = params.get("google");
  if (!result) return;
  if (result === "connected") showIndicator("Google connected.");
  else showIndicator(params.get("google_message") || "Google sign-in didn't finish.", "error");
  params.delete("google");
  params.delete("google_message");
  const query = params.toString();
  history.replaceState(null, "", `${location.pathname}${query ? `?${query}` : ""}${location.hash}`);
}

function initGoogle() {
  handleGoogleReturn();
  document.getElementById("headerMenuGoogle")?.addEventListener("click", () => {
    closeHeaderMenu();
    if (googleStatus?.connected) disconnectGoogle(); else connectGoogle();
  });
  refreshGoogleStatus();
}
