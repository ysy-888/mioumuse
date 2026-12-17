/**
 * Data layer.
 *
 * Backed by Supabase (see js/auth.js for the client). Every function here is
 * async and returns plain objects; everything else in the app reads through
 * the synchronous getters below (getAllTradeShows, getCampaignById, …),
 * which serve from an in-memory cache kept in sync with the database — so the
 * rest of the app never awaits a network round trip just to render.
 *
 * Shape:
 *   TradeShow { id, show,            // a TRADE_SHOWS key
 *               startDate, endDate,  // "YYYY-MM-DD", inclusive
 *               tasks: [{ id, category, dueDate, memo }],  // added by hand, as on a
 *                                    // campaign, plus changes to the Day 1 emails
 *               notes }
 *   Campaign  { id, type,            // a CAMPAIGN_TYPES key
 *               name,                // optional, e.g. "Black Friday"
 *               startDate, endDate,
 *               weekdays: number[],  // [] = every day, else 0 (Sun) … 6 (Sat)
 *               tasks: [{ id, category, dueDate }],
 *               notes }
 *   Banner    { id, type,            // a BANNER_TYPES key
 *               platforms: string[], // PLATFORMS keys, one or more
 *               name,
 *               width, height,       // pixels; 0 = not set
 *               imagePath,           // object path in the BANNER_BUCKET, or ""
 *               styles: [{ styleNo, color }],   // 1 to MAX_BANNER_STYLES
 *               updatedAt }
 *   Style     { styleNo, color,      // together, the record's identity
 *               status,              // N41 status, e.g. ACTIVE, SOLDOUT
 *               season, category, description,
 *               ihd,                 // in-house date, "YYYY-MM-DD" or ""
 *               updatedAt }
 *   ShootListEntry { styleNo, color, addedAt, reason,
 *               shotShootId, shotAt }    // set once done: a shoot's id, or "cg"
 *   StyleCompletion { id, styleNo, color, // the Complete history, one per time done
 *               method,              // "photoshoot" | "cg"
 *               shootId, reason, completedAt }
 *   Photoshoot { id, name, date, model,
 *               type,                // "studio" | "editorial"
 *               notes, status,       // "planned" | "complete"
 *               completedAt,
 *               styles: [{ styleNo, color }] }
 *
 * A trade show's tasks are derived from its dates (see js/tasks.js); a
 * campaign's are chosen one by one and stored on it. Either way, only which
 * tasks are done lives in completed_tasks.
 */

let allTradeShows = [];
let allCampaigns = [];
let allBanners = [];

// ── Normalisation ────────────────────────────────────────────────────────────

/** Valid "YYYY-MM-DD" or "". */
function normalizeYmd(value) {
  return parseYmd(value) ? String(value) : "";
}

/**
 * Start and end as a valid pair. An end before the start is a typo, not a
 * negative-length event — treat it as one day rather than dropping it.
 */
function normalizeDateRange(raw) {
  const startDate = normalizeYmd(raw?.startDate);
  let endDate = normalizeYmd(raw?.endDate) || startDate;
  if (startDate && endDate < startDate) endDate = startDate;
  return { startDate, endDate };
}

function normalizeTradeShow(raw) {
  return {
    id: String(raw?.id ?? ""),
    show: String(raw?.show ?? "").trim(),
    ...normalizeDateRange(raw),
    tasks: (Array.isArray(raw?.tasks) ? raw.tasks : []).map(normalizeCampaignTask),
    notes: String(raw?.notes ?? ""),
  };
}

/**
 * A saved task: { id, category, dueDate, memo }. On a trade show, an entry
 * whose id is one of the Day 1 email keys ("email-3w"…) isn't a task of its
 * own — it holds that email's changes: a memo, a date of its own (dueDate,
 * "" to keep counting from Day 1), or `removed`.
 */
function normalizeCampaignTask(raw) {
  const task = {
    id: String(raw?.id ?? "") || newCampaignTaskId(),
    category: CAMPAIGN_TASK_CATEGORY_KEYS.includes(raw?.category) ? raw.category : CAMPAIGN_TASK_CATEGORY_KEYS[0],
    dueDate: normalizeYmd(raw?.dueDate),
    memo: String(raw?.memo ?? ""),
  };
  if (raw?.removed === true) task.removed = true;
  return task;
}

/**
 * The weekdays a campaign runs on (0 = Sunday … 6 = Saturday), in order.
 * Empty means every day — and so does all seven, which is stored as empty so
 * there's one way to say it.
 */
function normalizeWeekdays(raw) {
  const days = [...new Set((Array.isArray(raw) ? raw : []).map(Number))]
    .filter(d => Number.isInteger(d) && d >= 0 && d <= 6)
    .sort((a, b) => a - b);
  return days.length === 7 ? [] : days;
}

function normalizeCampaign(raw) {
  return {
    id: String(raw?.id ?? ""),
    type: CAMPAIGN_TYPE_KEYS.includes(raw?.type) ? raw.type : DEFAULT_CAMPAIGN_TYPE,
    name: String(raw?.name ?? "").trim(),
    ...normalizeDateRange(raw),
    weekdays: normalizeWeekdays(raw?.weekdays),
    tasks: (Array.isArray(raw?.tasks) ? raw.tasks : []).map(normalizeCampaignTask),
    notes: String(raw?.notes ?? ""),
  };
}

// ── Supabase row mapping ─────────────────────────────────────────────────────
//
// The DB is snake_case; everything above this line works in the app's
// camelCase shape. These are the only places that translate between them.

function tradeShowRowToInput(row) {
  return {
    id: row.id,
    show: row.show,
    startDate: row.start_date,
    endDate: row.end_date,
    tasks: row.tasks,
    notes: row.notes,
  };
}

function tradeShowToRow(tradeShow) {
  return {
    id: tradeShow.id,
    show: tradeShow.show,
    start_date: tradeShow.startDate,
    end_date: tradeShow.endDate,
    tasks: tradeShow.tasks,
    notes: tradeShow.notes,
  };
}

function campaignRowToInput(row) {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    startDate: row.start_date,
    endDate: row.end_date,
    weekdays: row.weekdays,
    // Stored with the same field names the app uses — the tasks are always
    // read and written whole, so a nested table would only add round trips.
    tasks: row.tasks,
    notes: row.notes,
  };
}

function campaignToRow(campaign) {
  return {
    id: campaign.id,
    type: campaign.type,
    name: campaign.name,
    start_date: campaign.startDate,
    end_date: campaign.endDate,
    weekdays: campaign.weekdays,
    tasks: campaign.tasks,
    notes: campaign.notes,
  };
}

function requireClient() {
  if (!supabaseClient) throw new Error("Supabase isn't configured — set SUPABASE_URL and SUPABASE_ANON_KEY in js/config.js.");
  return supabaseClient;
}

function throwIfError({ error }) {
  if (error) throw new Error(error.message);
}

// ── Team workspace ───────────────────────────────────────────────────────────
//
// The team shares its data: every row's user_id is the team's workspace
// (the database fills it in), and files go under the workspace's folder.
// Someone signed in who isn't on the team has no workspace and sees nothing.

let workspaceIdPromise = null;

/** The team's workspace id, or null when this account isn't on a team. */
function getWorkspaceId() {
  if (!workspaceIdPromise) {
    workspaceIdPromise = (async () => {
      const { data, error } = await requireClient().rpc("current_workspace");
      if (error) { workspaceIdPromise = null; throw new Error(error.message); }
      return data ?? null;
    })();
  }
  return workspaceIdPromise;
}

async function persistTradeShow(tradeShow) {
  throwIfError(await requireClient().from("trade_shows").upsert(tradeShowToRow(tradeShow)));
}

async function persistCampaign(campaign) {
  throwIfError(await requireClient().from("campaigns").upsert(campaignToRow(campaign)));
}

// ── Load / clear ─────────────────────────────────────────────────────────────

/** Load every row Row Level Security lets the signed-in user see. */
async function loadAppData() {
  const client = requireClient();
  const [showsRes, campaignsRes, bannersRes, tasksRes] = await Promise.all([
    client.from("trade_shows").select("*"),
    client.from("campaigns").select("*"),
    client.from("banners").select("*"),
    client.from("completed_tasks").select("task_id"),
  ]);
  throwIfError(showsRes);
  throwIfError(campaignsRes);
  throwIfError(bannersRes);
  throwIfError(tasksRes);

  allTradeShows = showsRes.data.map(row => normalizeTradeShow(tradeShowRowToInput(row)));
  allCampaigns = campaignsRes.data.map(row => normalizeCampaign(campaignRowToInput(row)));
  allBanners = bannersRes.data.map(row => normalizeBanner(bannerRowToInput(row)));
  completedTaskIds = new Set(tasksRes.data.map(row => row.task_id));

  // Mailchimp links are an add-on: if their table isn't there yet, the rest
  // of the app still loads — there are just no links.
  const linksRes = await client.from("task_links").select("task_id, mc_campaign_id, sent_seen");
  taskLinks = new Map((linksRes.error ? [] : linksRes.data).map(row => [row.task_id, {
    campaignId: row.mc_campaign_id,
    sentSeen: row.sent_seen === true,
  }]));

  // The Styles database is an add-on too, and can run to thousands of rows.
  setAllStyles(await loadAllRows(client, "styles"));
  repairTwoDigitYearIhds();

  // Photoshoots and the Need to Shoot list — add-ons as well.
  const [shootRows, shootsRes] = await Promise.all([
    loadAllRows(client, "shoot_list"),
    client.from("photoshoots").select("*"),
  ]);
  setShootList(shootRows);
  allPhotoshoots = (shootsRes.error ? [] : shootsRes.data).map(row => normalizePhotoshoot(photoshootRowToInput(row)));

  // N41's PO lines — an add-on too. The PO ETAs
  // then set the IHDs of the styles on them (applyPoIhds).
  let poRows;
  [poRows] = await Promise.all([loadPoLines(client), loadSamplePhotoLinks(client), loadPoDeleted(client)]);
  setPoLines(poRows);

  // The Complete history (styles shot or made in CG).
  await loadStyleCompletions(client);

  // Holidays on the Home calendar — an add-on too.
  await loadHolidays(client);
}

// ── Holidays ─────────────────────────────────────────────────────────────────
//
// A named run of days marked on the Home calendar. Not a task: nothing to
// finish, no day-pane card, just a label on each day it covers.
//   Holiday { id, name, startDate, endDate }

let allHolidays = [];
let holidaysTableReady = true;

const HOLIDAYS_SQL = `create table if not exists holidays (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null,
  created_at timestamptz not null default now(),
  constraint holidays_dates_in_order check (end_date >= start_date)
);
alter table holidays enable row level security;
drop policy if exists "holidays: own rows only" on holidays;
create policy "holidays: own rows only" on holidays
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());`;

function normalizeHoliday(raw) {
  return {
    id: String(raw?.id ?? ""),
    name: String(raw?.name ?? "").trim(),
    ...normalizeDateRange(raw),
  };
}

async function loadHolidays(client) {
  const res = await client.from("holidays").select("id, name, start_date, end_date");
  holidaysTableReady = !res.error;
  allHolidays = (res.error ? [] : res.data)
    .map(row => normalizeHoliday({ id: row.id, name: row.name, startDate: row.start_date, endDate: row.end_date }))
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

function getAllHolidays() {
  return allHolidays;
}

function getHolidayById(id) {
  return allHolidays.find(h => h.id === String(id)) ?? null;
}

/** The holidays covering `dayYmd`, in date order. */
function getHolidaysOn(dayYmd) {
  return allHolidays.filter(h => h.startDate <= dayYmd && h.endDate >= dayYmd);
}

function requireHolidaysTable() {
  if (!holidaysTableReady) {
    throw new Error(`Create the holidays table in Supabase first (SQL Editor):\n\n${HOLIDAYS_SQL}`);
  }
}

function validateHolidayFields(fields) {
  if (!fields.name) throw new Error("Give the holiday a name.");
  validateDateRange(fields);
}

async function persistHoliday(holiday) {
  requireHolidaysTable();
  throwIfError(await requireClient().from("holidays").upsert({
    id: holiday.id,
    name: holiday.name,
    start_date: holiday.startDate,
    end_date: holiday.endDate,
  }));
}

function sortHolidays() {
  allHolidays.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

async function createHoliday(fields) {
  const holiday = normalizeHoliday({ ...fields, id: newRecordId("hol") });
  validateHolidayFields(holiday);
  await persistHoliday(holiday);
  allHolidays.push(holiday);
  sortHolidays();
  return holiday;
}

async function updateHoliday(id, patch) {
  const holiday = getHolidayById(id);
  if (!holiday) throw new Error(`Holiday ${id} not found.`);
  const merged = normalizeHoliday({ ...holiday, ...patch, id: holiday.id });
  validateHolidayFields(merged);
  await persistHoliday(merged);
  Object.assign(holiday, merged);
  sortHolidays();
  return holiday;
}

async function deleteHoliday(id) {
  const index = allHolidays.findIndex(h => h.id === String(id));
  if (index === -1) throw new Error(`Holiday ${id} not found.`);
  requireHolidaysTable();
  throwIfError(await requireClient().from("holidays").delete().eq("id", String(id)));
  const [removed] = allHolidays.splice(index, 1);
  return removed;
}

// ── PO lines (N41's PO Detail by Vendor) ────────────────────────────────────
//
// One row per PO # + Style + Color, with the PO date and ETA. An import
// replaces the POs in the file and keeps every other one. Worked out here,
// not stored:
//   month  the ETA's month ("2026-07") — how the POs page groups them
//   kind   "new" on the style's first PO, then "recut" for a colour that was
//          on an earlier PO of the style, "newColor" for one that wasn't

let allPoLines = [];
let poLinesTableReady = true;

const PO_LINES_SQL = `create table if not exists n41_po_lines (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null, style_no text not null, color text not null default '',
  po_date date, eta date, status text not null default '', received_date date,
  imported_at timestamptz not null default now(),
  primary key (user_id, po_no, style_no, color)
);
alter table n41_po_lines add column if not exists status text not null default '';
alter table n41_po_lines add column if not exists received_date date;
alter table n41_po_lines enable row level security;
drop policy if exists "n41_po_lines: own rows only" on n41_po_lines;
create policy "n41_po_lines: own rows only" on n41_po_lines
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());`;

/** False until the status / received_date columns are added (supabase-schema.sql) — lines load without them. */
let poStatusColumnReady = true;
const PO_STATUS_COLUMNS_SQL = "alter table n41_po_lines add column if not exists status text not null default '';\n"
  + "alter table n41_po_lines add column if not exists received_date date;";

async function loadPoLines(client) {
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const fields = "po_no,style_no,color,po_date,eta" + (poStatusColumnReady ? ",status,received_date" : "");
    const res = await client.from("n41_po_lines").select(fields)
      .order("po_no").order("style_no").order("color")
      .range(from, from + PAGE - 1);
    if (res.error && poStatusColumnReady && /status|received_date/.test(res.error.message ?? "")) {
      poStatusColumnReady = false;
      return loadPoLines(client);
    }
    if (res.error) {
      poLinesTableReady = false;
      return [];
    }
    rows.push(...res.data.map(r => ({
      poNo: r.po_no, styleNo: r.style_no, color: r.color, poDate: r.po_date ?? "", eta: r.eta ?? "",
      status: r.status ?? "", received: r.received_date ?? "",
    })));
    if (res.data.length < PAGE) return rows;
  }
}

/** Oldest PO first: by PO date, then PO # as a number. */
function comparePoLines(a, b) {
  return (a.poDate || "9999").localeCompare(b.poDate || "9999")
    || Number(a.poNo) - Number(b.poNo) || a.poNo.localeCompare(b.poNo);
}

/** Take the lines, work out each one's month and kind, and set the IHDs from them. */
function setPoLines(lines) {
  // Every line's kind first (so a deleted one still reads right when shown),
  // then again without the deleted ones, which mustn't count for the rest.
  computePoKinds(lines);
  allPoLines = lines.filter(l => !isPoDeleted(l));
  deletedPoLines = lines.filter(l => isPoDeleted(l));
  computePoKinds(allPoLines);
  applyPoIhds();
}

/** New / Recut / New Color for each line, against the other lines given. */
function computePoKinds(lines) {
  const byStyle = new Map();
  lines.forEach(l => {
    if (!byStyle.has(l.styleNo)) byStyle.set(l.styleNo, []);
    byStyle.get(l.styleNo).push(l);
  });
  byStyle.forEach(list => {
    list.sort(comparePoLines);
    const firstPo = list[0].poNo;
    // Colours on the style's earlier POs (not counting the PO itself).
    const seenBefore = new Set();
    let poNo = "";
    let onThisPo = [];
    list.forEach(l => {
      if (l.poNo !== poNo) {
        onThisPo.forEach(c => seenBefore.add(c));
        onThisPo = [];
        poNo = l.poNo;
      }
      l.kind = l.poNo === firstPo ? "new" : seenBefore.has(l.color) ? "recut" : "newColor";
      onThisPo.push(l.color);
    });
  });
}

function getAllPoLines() {
  return allPoLines;
}

// ── Deleted POs ──────────────────────────────────────────────────────────────
//
// A PO # + Style # can be deleted from the POs page (a flagged one that's
// wrong or replaced). It's kept in its own table, so importing N41's export
// again doesn't bring it back, and is left out of the months, IHDs and
// New / Recut / New Color. "Show deleted POs" lists them to restore.

let deletedPoLines = [];
/** "PO#\0STYLE#" of each deleted PO. */
let poDeletedKeys = new Set();
let poDeletedTableReady = true;

const PO_DELETED_SQL = `create table if not exists n41_po_deleted (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  po_no text not null, style_no text not null,
  deleted_at timestamptz not null default now(),
  primary key (user_id, po_no, style_no)
);
alter table n41_po_deleted enable row level security;
drop policy if exists "n41_po_deleted: own rows only" on n41_po_deleted;
create policy "n41_po_deleted: own rows only" on n41_po_deleted
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());`;

function poDeletedKey(poNo, styleNo) {
  return `${poNo}\u0000${styleNo}`;
}

function isPoDeleted(line) {
  return poDeletedKeys.has(poDeletedKey(line.poNo, line.styleNo));
}

function getDeletedPoLines() {
  return deletedPoLines;
}

async function loadPoDeleted(client) {
  const res = await client.from("n41_po_deleted").select("po_no,style_no");
  if (res.error) {
    poDeletedTableReady = false;
    return;
  }
  poDeletedKeys = new Set(res.data.map(r => poDeletedKey(r.po_no, r.style_no)));
}

/** Delete (or, with `deleted` false, restore) PO # + Style # pairs: [{ poNo, styleNo }]. */
async function setPosDeleted(entries, deleted) {
  const client = requireClient();
  let res;
  if (deleted) {
    res = await client.from("n41_po_deleted")
      .upsert(entries.map(e => ({ po_no: e.poNo, style_no: e.styleNo })), { onConflict: "user_id,po_no,style_no" });
  } else {
    for (const e of entries) {
      res = await client.from("n41_po_deleted").delete().eq("po_no", e.poNo).eq("style_no", e.styleNo);
      if (res.error) break;
    }
  }
  if (res?.error) {
    throw /n41_po_deleted/.test(res.error.message ?? "")
      ? new Error(`Deleting POs needs the n41_po_deleted table — run this in Supabase (SQL Editor):\n\n${PO_DELETED_SQL}`)
      : res.error;
  }
  poDeletedTableReady = true;
  entries.forEach(e => (deleted ? poDeletedKeys.add : poDeletedKeys.delete).call(poDeletedKeys, poDeletedKey(e.poNo, e.styleNo)));
  setPoLines([...allPoLines, ...deletedPoLines]);
}

/** A style + colour's PO lines, oldest first ("" colour: every colour of the style). */
function getStylePoLines(styleNo, color = "") {
  const s = String(styleNo).trim().toUpperCase();
  const c = String(color).trim().toUpperCase();
  return allPoLines.filter(l => l.styleNo === s && (!c || l.color === c)).sort(comparePoLines);
}

/**
 * A style + colour on any PO gets its IHD from them: the next ETA from today,
 * or the latest if they've all passed. Set in memory over the saved IHD
 * (kept as ihdSaved), so it's never stale and a style off every PO goes back
 * to the date typed in for it. Runs after styles or PO lines load, and when
 * a new day starts.
 */
function applyPoIhds() {
  const today = todayYmd();
  // The ETA each line goes by (l.etaFinal): N41's ETA — or, for a Closed PO
  // still on a 1/1 ETA, the date it was received.
  allPoLines.forEach(l => {
    const tentative = !l.eta || isPlaceholderDate(l.eta);
    l.closed = /^closed$/i.test(l.status ?? "");
    l.etaFromReceived = l.closed && tentative && Boolean(l.received);
    l.etaFinal = l.etaFromReceived ? l.received : l.eta;
    l.tentative = !l.etaFinal || isPlaceholderDate(l.etaFinal);
  });
  const etas = new Map();
  /** Every Style # on a PO, any colour. */
  const onPo = new Set();
  allPoLines.forEach(l => {
    onPo.add(l.styleNo);
    if (!l.etaFinal) return;
    const key = `${l.styleNo}\u0000${l.color}`;
    if (!etas.has(key)) etas.set(key, new Set());
    etas.get(key).add(l.etaFinal);
  });
  allStyles.forEach(style => {
    if (!("ihdSaved" in style)) style.ihdSaved = style.ihd;
    const set = etas.get(`${style.styleNo.trim().toUpperCase()}\u0000${style.color.trim().toUpperCase()}`);
    if (set) {
      const list = [...set].sort();
      style.ihd = list.find(d => d >= today) ?? list[list.length - 1];
      style.ihdFromPo = true;
    } else if (onPo.has(style.styleNo.trim().toUpperCase())) {
      // A colour of a Style # that's on a PO, but not on it itself (R6959
      // NAVY/WHITE, say, when only OATMEAL/LT BLUE was ordered): it goes by
      // the POs too — no ETA for it, so no IHD — not a date typed in before.
      style.ihd = "";
      style.ihdFromPo = true;
    } else {
      style.ihd = style.ihdSaved;
      style.ihdFromPo = false;
    }
  });
  // Each PO's month and each line's flags (POs page). The rules, in one place:
  //   - Available (Style Master) is a colour's tentative IHD.
  //   - An ETA is tentative (1/1 of a year) until it's confirmed; confirmed,
  //     it should fall in the Available month. Closed = received.
  //   - A PO is filed under one month, all its lines together:
  //       its confirmed ETA's month (for a Closed PO never updated from 1/1,
  //       the received date's); else — still tentative — the Available
  //       month most of its colours share (an Available from before the PO
  //       date is an old cut's and doesn't count); else the 1/1's month.
  //   - Flagged on the ETA (l.flags):
  //       "notUpdated"    Closed, but N41's ETA is still 1/1 (the received
  //                       date is used instead)
  //       "closedFuture"  Closed, but the confirmed ETA hasn't come yet
  //     An Open PO on a tentative ETA is just waiting — not flagged.
  //   - A colour's Available pill turns amber when its newest PO is still
  //     Open and filed under another month (style.availMismatch).
  const lineStyle = l => findStyle(l.styleNo, l.color) ?? (/ST$/.test(l.styleNo) ? findStyle(l.styleNo.slice(0, -2), l.color) : null);
  const byPo = new Map();
  allPoLines.forEach(l => {
    if (!byPo.has(l.poNo)) byPo.set(l.poNo, []);
    byPo.get(l.poNo).push(l);
  });
  byPo.forEach(lines => {
    const first = lines[0];
    let month = "";
    if (!first.tentative) month = first.etaFinal.slice(0, 7);
    else {
      const counts = new Map();
      lines.forEach(l => {
        const avail = /^(\d{4}-\d{2})/.exec(String(lineStyle(l)?.availableDate ?? ""))?.[1];
        if (avail && !(l.poDate && avail < l.poDate.slice(0, 7))) counts.set(avail, (counts.get(avail) ?? 0) + 1);
      });
      month = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
        ?? (first.etaFinal ? first.etaFinal.slice(0, 7) : "");
    }
    lines.forEach(l => {
      l.month = month;
      l.flags = [];
      if (l.etaFromReceived || (l.closed && l.tentative)) l.flags.push("notUpdated");
      if (l.closed && !l.tentative && !l.etaFromReceived && l.etaFinal > today) l.flags.push("closedFuture");
    });
  });
  const newest = new Map(); // Style # + colour → its latest PO line
  const lineMonths = new Map(); // Style # + colour → ETA → month, for Need to Shoot
  allPoLines.forEach(l => {
    const key = `${l.styleNo}\u0000${l.color}`;
    const cur = newest.get(key);
    if (!cur || comparePoLines(cur, l) < 0) newest.set(key, l);
    if (!lineMonths.has(key)) lineMonths.set(key, new Map());
    lineMonths.get(key).set(l.etaFinal, l.month);
  });
  allStyles.forEach(style => {
    const key = `${style.styleNo.trim().toUpperCase()}\u0000${style.color.trim().toUpperCase()}`;
    // The month of the PO line its IHD came from, so Need to Shoot matches the POs page.
    style.ihdMonth = style.ihdFromPo ? lineMonths.get(key)?.get(style.ihd) ?? "" : "";
    const last = newest.get(key) ?? newest.get(`${style.styleNo.trim().toUpperCase()}ST\u0000${style.color.trim().toUpperCase()}`);
    const avail = /^(\d{4}-\d{2})/.exec(String(style.availableDate ?? ""))?.[1];
    style.newestPo = last ?? null;
    // Only while that PO is Open — once it's received, Available has done its job.
    style.availMismatch = Boolean(last && /^open$/i.test(last.status ?? "") && avail && last.month && last.month !== avail);
  });
}

// ── PO detail: fit comments and PP samples (js/po-detail.js) ─────────────────
//
// Loaded per PO # + Style # when its detail page opens.
//   FitComment { roundType: "pp" | "top", roundNo, comment, commentDate, images: [{ path, name }] }

const FIT_PHOTO_BUCKET = "fit-photos";

function fitCommentRowToComment(row) {
  return {
    roundType: row.round_type === "top" ? "top" : "pp",
    roundNo: Number(row.round_no) || 1,
    comment: String(row.comment ?? ""),
    commentDate: row.comment_date ? String(row.comment_date).slice(0, 10) : "",
    images: Array.isArray(row.images) ? row.images.filter(i => i?.path) : [],
  };
}

/** PP rounds first, then TOP, each by number. */
function compareFitRounds(a, b) {
  return (a.roundType === "top") - (b.roundType === "top") || a.roundNo - b.roundNo;
}

/** { comments: [FitComment] (in order) }. (A colour's samples are on the style: setStyleSamples.) */
async function loadPoDetailData(poNo, styleNo) {
  const fitRes = await requireClient().from("po_fit_comments").select("*").eq("po_no", poNo).eq("style_no", styleNo);
  throwIfError(fitRes);
  return { comments: fitRes.data.map(fitCommentRowToComment).sort(compareFitRounds) };
}

async function saveFitComment(poNo, styleNo, c) {
  throwIfError(await requireClient().from("po_fit_comments").upsert({
    po_no: poNo,
    style_no: styleNo,
    round_type: c.roundType,
    round_no: c.roundNo,
    comment: c.comment,
    comment_date: c.commentDate || null,
    images: c.images,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,po_no,style_no,round_type,round_no" }));
}

async function deleteFitComment(poNo, styleNo, c) {
  throwIfError(await requireClient().from("po_fit_comments").delete()
    .eq("po_no", poNo).eq("style_no", styleNo).eq("round_type", c.roundType).eq("round_no", c.roundNo));
  await removeFitPhotos(c.images.map(i => i.path));
}

/** Upload a fit picture into the user's own folder; returns { path, name }. */
async function uploadFitPhoto(poNo, styleNo, c, file) {
  if (!String(file?.type).startsWith("image/")) throw new Error(`${file?.name ?? "That file"} isn't an image.`);
  if (file.size > 15 * 1024 * 1024) throw new Error(`${file.name} is over 15 MB.`);
  const client = requireClient();
  const userId = await getWorkspaceId(); // the team's folder
  if (!userId) throw new Error("Sign in again to upload pictures.");
  const ext = (String(file.name).match(/\.([a-z0-9]+)$/i)?.[1] ?? "jpg").toLowerCase();
  const safe = s => String(s).replace(/[^A-Za-z0-9_-]+/g, "_");
  const path = `${userId}/${safe(poNo)}/${safe(styleNo)}/${c.roundType}${c.roundNo}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
  throwIfError(await client.storage.from(FIT_PHOTO_BUCKET).upload(path, file, { contentType: file.type, upsert: false }));
  return { path, name: file.name };
}

/** Short-lived links to show private pictures: path → URL. */
async function getFitPhotoUrls(paths) {
  if (!paths.length) return new Map();
  const { data, error } = await requireClient().storage.from(FIT_PHOTO_BUCKET).createSignedUrls(paths, 60 * 60);
  if (error) throw new Error(error.message);
  return new Map((data ?? []).filter(d => d.signedUrl).map(d => [d.path, d.signedUrl]));
}

/** Best-effort: a leftover file costs a little storage, not correctness. */
async function removeFitPhotos(paths) {
  const list = paths.filter(Boolean);
  if (!list.length || !supabaseClient) return;
  try {
    await supabaseClient.storage.from(FIT_PHOTO_BUCKET).remove(list);
  } catch {
    /* ignored */
  }
}

/** N41 puts 1/1 of the year in an ETA until the real in-house date is set. */
function isPlaceholderDate(ymd) {
  return /^\d{4}-01-01$/.test(String(ymd ?? ""));
}

/** An IHD / ETA as shown: mm/dd/yy, or a dash when there's none or it's N41's 1/1 placeholder. */
function formatIhd(ymd) {
  return ymd && !isPlaceholderDate(ymd) ? formatMdy(ymd) : EMPTY_DISPLAY;
}

/**
 * A style's IHD as it shows, for sorting: "" when it shows blank — none, or
 * a PO's tentative 1/1 placeholder ETA (createPoIhdText → formatIhd) — so
 * those sort with the blanks, not as January 1. (A 1/1 typed in by hand
 * shows, so it counts.) An old 0026-11-16 counts as 2026.
 */
function ihdSortValue(style) {
  const ymd = fixTwoDigitYear(style?.ihd ?? "");
  return ymd && !(style.ihdFromPo && isPlaceholderDate(ymd)) ? ymd : "";
}

/**
 * The "YYYY-MM" a style colour is grouped under (POs and Need to Shoot): the
 * colour's Available month, else the month of `date` (an ETA or IHD) — ""
 * with neither. Available is per colour, not per PO, so a recut can carry
 * the month of an earlier cut: one before the PO's own date (`poDate`)
 * doesn't count. (A style on a PO goes by its PO's month — applyPoIhds.)
 */
function styleScheduleMonth(style, date, poDate = "") {
  const d = fixTwoDigitYear(String(date ?? ""));
  const has = /^\d{4}-\d{2}/.test(d);
  const avail = /^(\d{4}-\d{2})/.exec(String(style?.availableDate ?? ""))?.[1];
  if (avail && !(poDate && avail < String(poDate).slice(0, 7))) return avail;
  return has ? d.slice(0, 7) : "";
}

/** Save an import's lines: the POs in it are replaced, every other PO kept. */
async function mergePoLines(lines, onProgress) {
  const client = requireClient();
  const tableError = err => /n41_po_lines/.test(err.message ?? "")
    ? new Error(`Create the n41_po_lines table in Supabase first (SQL Editor):\n\n${PO_LINES_SQL}`)
    : err;
  // The status / received_date columns have to be there before anything is deleted.
  const probe = await client.from("n41_po_lines").select("status,received_date").limit(1);
  if (probe.error) {
    throw new Error(/status|received_date/.test(probe.error.message ?? "")
      ? `Add the PO status and received date columns in Supabase first (SQL Editor):\n\n${PO_STATUS_COLUMNS_SQL}`
      : tableError(probe.error).message);
  }
  poStatusColumnReady = true;
  const pos = [...new Set(lines.map(l => l.poNo))];
  const DEL = 200;
  const INS = 1000;
  const steps = Math.ceil(pos.length / DEL) + Math.ceil(lines.length / INS);
  let step = 0;
  for (let i = 0; i < pos.length; i += DEL) {
    const del = await client.from("n41_po_lines").delete().in("po_no", pos.slice(i, i + DEL));
    if (del.error) throw tableError(del.error);
    onProgress?.(++step, steps);
  }
  const now = new Date().toISOString();
  for (let i = 0; i < lines.length; i += INS) {
    const res = await client.from("n41_po_lines").insert(lines.slice(i, i + INS).map(l => ({
      po_no: l.poNo, style_no: l.styleNo, color: l.color,
      po_date: l.poDate || null, eta: l.eta || null, status: l.status ?? "", received_date: l.received || null, imported_at: now,
    })));
    if (res.error) throw tableError(res.error);
    onProgress?.(++step, steps);
  }
  const replaced = new Set(pos);
  poLinesTableReady = true;
  const keep = ({ poNo, styleNo, color, poDate, eta, status, received }) => ({ poNo, styleNo, color, poDate, eta, status: status ?? "", received: received ?? "" });
  setPoLines([
    ...[...allPoLines, ...deletedPoLines].filter(l => !replaced.has(l.poNo)).map(keep),
    ...lines.map(keep),
  ]);
}

// ── Sample photo links ───────────────────────────────────────────────────────
// Which photo in the sample photo folder stands in for a style + colour,
// picked by hand (js/sample-photos.js). The path is relative to that folder,
// "/"-separated: "FALL 26/IMG_4412.JPG".

/** styleKey(style, color) → path */
let samplePhotoLinks = new Map();

const SAMPLE_PHOTO_LINKS_SQL = `create table if not exists sample_photo_links (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  style_no text not null, color text not null default '', path text not null,
  linked_at timestamptz not null default now(),
  primary key (user_id, style_no, color)
);
alter table sample_photo_links enable row level security;
drop policy if exists "sample_photo_links: own rows only" on sample_photo_links;
create policy "sample_photo_links: own rows only" on sample_photo_links
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());`;

/** A missing table (SQL not run yet) reads as no links. */
async function loadSamplePhotoLinks(client) {
  const PAGE = 1000;
  const links = new Map();
  for (let from = 0; ; from += PAGE) {
    const res = await client.from("sample_photo_links").select("style_no,color,path")
      .order("style_no").range(from, from + PAGE - 1);
    if (res.error) break;
    res.data.forEach(r => links.set(styleKey(r.style_no, r.color), r.path));
    if (res.data.length < PAGE) break;
  }
  samplePhotoLinks = links;
}

function getSamplePhotoLink(styleNo, color) {
  return samplePhotoLinks.get(styleKey(styleNo, color)) ?? "";
}

/** path → the styles linked to it, as [styleNo, color] pairs. */
function getSamplePhotoLinksByPath() {
  const byPath = new Map();
  samplePhotoLinks.forEach((path, key) => {
    if (!byPath.has(path)) byPath.set(path, []);
    byPath.get(path).push(key.split("\u0000"));
  });
  return byPath;
}

/** Link a photo to a style + colour; an empty path removes the link. */
async function setSamplePhotoLink(styleNo, color, path) {
  const client = requireClient();
  const res = path
    ? await client.from("sample_photo_links").upsert(
        { style_no: styleNo, color, path, linked_at: new Date().toISOString() },
        { onConflict: "user_id,style_no,color" })
    : await client.from("sample_photo_links").delete().eq("style_no", styleNo).eq("color", color);
  if (res.error) {
    throw /sample_photo_links/.test(res.error.message ?? "")
      ? new Error(`Create the sample_photo_links table in Supabase first (SQL Editor):\n\n${SAMPLE_PHOTO_LINKS_SQL}`)
      : res.error;
  }
  if (path) samplePhotoLinks.set(styleKey(styleNo, color), path);
  else samplePhotoLinks.delete(styleKey(styleNo, color));
}

/**
 * Every row of a style-keyed table, a page at a time — Supabase hands back at
 * most 1,000 rows per request. A missing table (SQL not run yet) reads as
 * empty, so the rest of the app still loads.
 */
async function loadAllRows(client, table) {
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const res = await client.from(table).select("*")
      .order("style_no").order("color")
      .range(from, from + PAGE - 1);
    if (res.error) return rows;
    rows.push(...res.data);
    if (res.data.length < PAGE) return rows;
  }
}

/**
 * Wipe every trade show, campaign, banner (images included), and completed
 * task. Cannot be undone. The Styles database is left alone — it comes from
 * the Style Master and is re-imported, not entered by hand.
 */
async function clearAllData() {
  const client = requireClient();
  await removeBannerImages(allBanners.map(b => b.imagePath));
  // Every id is non-empty, so "not equal to empty string" reaches every row
  // RLS lets this user see — Supabase requires an explicit filter on delete.
  const results = await Promise.all([
    client.from("trade_shows").delete().neq("id", ""),
    client.from("campaigns").delete().neq("id", ""),
    client.from("banners").delete().neq("id", ""),
    client.from("completed_tasks").delete().neq("task_id", ""),
  ]);
  results.forEach(throwIfError);
  // Links only — the Mailchimp campaigns themselves are left alone.
  await client.from("task_links").delete().neq("task_id", "");
  return loadAppData();
}

// ── Magento groups ───────────────────────────────────────────────────────────

/**
 * The imported Magento groups: { groups: Map(groupSku → [childSku]),
 * importedAt } — or null when the magento_groups table isn't there yet.
 */
async function loadMagentoGroupRows() {
  const client = requireClient();
  const rows = [];
  // Supabase hands back 1,000 rows at a time.
  for (let from = 0; ; from += 1000) {
    const res = await client.from("magento_groups").select("group_sku, child_skus, imported_at").range(from, from + 999);
    if (res.error) {
      if (from === 0) return null; // the table isn't set up yet
      throw new Error(res.error.message);
    }
    rows.push(...res.data);
    if (res.data.length < 1000) break;
  }
  const groups = new Map(rows.map(r => [r.group_sku, Array.isArray(r.child_skus) ? r.child_skus.map(String) : []]));
  const importedAt = rows.reduce((latest, r) => (r.imported_at > latest ? r.imported_at : latest), "");
  return { groups, importedAt };
}

/** Replace every imported group with these (Map groupSku → [childSku]). */
/**
 * The N41 Sales Orders report, as imported: orderKey → { poNo, soNo, customer,
 * status }, plus importedAt — or null when the n41_orders table isn't there yet.
 */
async function loadN41OrderRows() {
  const { headers, importedAt } = await loadN41SoHeaders();
  return { orders: n41HeaderWebOrders(headers.values()), importedAt };
}

/** Header statuses come exclusively from SO Summary, never inferred from detail lines. */
async function loadN41SoHeaders() {
  const client = requireClient();
  const headers = new Map();
  let importedAt = "";
  for (let from = 0; ; from += 1000) {
    const res = await client.from("n41_so_headers").select("*").order("order_no").range(from, from + 999);
    if (res.error) {
      throw new Error(res.error.message);
    }
    (res.data ?? []).forEach(r => {
      headers.set(r.order_no, r);
      if (r.imported_at > importedAt) importedAt = r.imported_at;
    });
    if ((res.data ?? []).length < 1000) break;
  }
  return { headers, importedAt };
}

async function saveN41SoHeaders(headers, onProgress) {
  const client = requireClient();
  const importedAt = new Date().toISOString();
  const rows = [...headers.values()].map(h => ({ ...h, imported_at: importedAt }));
  for (let i = 0; i < rows.length; i += 500) {
    throwIfError(await client.from("n41_so_headers").upsert(rows.slice(i, i + 500), { onConflict: "user_id,order_no" }));
    onProgress?.(Math.min(i + 500, rows.length), rows.length);
  }
}

/** Each report covers a date range, so orders are added or updated, never cleared. */
async function saveN41OrderRows(orders) {
  const client = requireClient();
  const importedAt = new Date().toISOString();
  const rows = [...orders].map(([order_no, o]) => ({ order_no, po_no: o.poNo, so_no: o.soNo, customer: o.customer, status: o.status, imported_at: importedAt }));
  for (let i = 0; i < rows.length; i += 500) {
    throwIfError(await client.from("n41_orders").upsert(rows.slice(i, i + 500), { onConflict: "user_id,order_no" }));
  }
  return importedAt;
}

/** One group's items in a new order (after it's saved to Magento). */
async function saveMagentoGroupOrder(groupSku, childSkus) {
  const client = requireClient();
  throwIfError(await client.from("magento_groups").update({ child_skus: childSkus }).eq("group_sku", groupSku));
}

async function replaceMagentoGroupRows(groups) {
  const client = requireClient();
  const importedAt = new Date().toISOString();
  throwIfError(await client.from("magento_groups").delete().neq("group_sku", ""));
  const rows = [...groups].map(([group_sku, child_skus]) => ({ group_sku, child_skus, imported_at: importedAt }));
  for (let i = 0; i < rows.length; i += 500) {
    throwIfError(await client.from("magento_groups").insert(rows.slice(i, i + 500)));
  }
  return importedAt;
}

// ── Table views ──────────────────────────────────────────────────────────────

/**
 * Every saved table view, as { tableId: { order, hidden } } — or null when
 * the table_views table isn't there yet (an add-on: the app works without it).
 */
async function loadTableViewRows() {
  const res = await requireClient().from("table_views").select("table_id, col_order, hidden");
  if (res.error) return null;
  return Object.fromEntries(res.data.map(row => [row.table_id, {
    order: Array.isArray(row.col_order) ? row.col_order : [],
    hidden: Array.isArray(row.hidden) ? row.hidden : [],
  }]));
}

async function saveTableViewRow(tableId, { order, hidden }) {
  const row = { table_id: tableId, col_order: order, hidden, updated_at: new Date().toISOString() };
  throwIfError(await requireClient().from("table_views").upsert(row, { onConflict: "user_id,table_id" }));
}

// ── Shared helpers ───────────────────────────────────────────────────────────

/** Unique, and sortable by when it was made. */
function newRecordId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function newCampaignTaskId() {
  return newRecordId("t");
}

function validateDateRange({ startDate, endDate }) {
  if (!parseYmd(startDate)) throw new Error("Pick a start date.");
  if (!parseYmd(endDate)) throw new Error("Pick an end date.");
  if (endDate < startDate) throw new Error("The end date can't be before the start date.");
}

/** Forget completion marks — used when a record or some of its tasks go. */
async function deleteCompletedTasks(taskIds) {
  if (taskIds.length === 0) return;
  throwIfError(await requireClient().from("completed_tasks").delete().in("task_id", taskIds));
  taskIds.forEach(id => completedTaskIds.delete(id));
}

/**
 * Every completion mark — and Mailchimp link — whose task id starts with
 * `prefix`. Used when a whole record goes.
 */
async function deleteCompletedTasksWithPrefix(prefix) {
  throwIfError(await requireClient().from("completed_tasks").delete().like("task_id", `${prefix}%`));
  [...completedTaskIds].filter(id => id.startsWith(prefix)).forEach(id => completedTaskIds.delete(id));
  await deleteTaskLinks([...taskLinks.keys()].filter(id => id.startsWith(prefix)));
}

// ── Mailchimp links ──────────────────────────────────────────────────────────
//
// task id → { campaignId, sentSeen }. Only the link is stored; the campaign's
// status, subject and send time are always read fresh from Mailchimp.

let taskLinks = new Map();

function getTaskLink(taskId) {
  return taskLinks.get(taskId) ?? null;
}

function getAllTaskLinks() {
  return taskLinks;
}

/** The task already linked to a Mailchimp campaign, if any. */
function findTaskLinkedTo(campaignId) {
  for (const [taskId, link] of taskLinks) if (link.campaignId === campaignId) return taskId;
  return null;
}

async function setTaskLink(taskId, campaignId) {
  const row = { task_id: taskId, mc_campaign_id: campaignId, sent_seen: false };
  throwIfError(await requireClient().from("task_links").upsert(row, { onConflict: "user_id,task_id" }));
  taskLinks.set(taskId, { campaignId, sentSeen: false });
}

/** Remember the app already ticked this task off for its sent campaign. */
async function markTaskLinkSentSeen(taskId) {
  const link = taskLinks.get(taskId);
  if (!link || link.sentSeen) return;
  throwIfError(await requireClient().from("task_links").update({ sent_seen: true }).eq("task_id", taskId));
  link.sentSeen = true;
}

async function deleteTaskLinks(taskIds) {
  const ids = taskIds.filter(id => taskLinks.has(id));
  if (ids.length === 0) return;
  throwIfError(await requireClient().from("task_links").delete().in("task_id", ids));
  ids.forEach(id => taskLinks.delete(id));
}

// ── Trade shows ──────────────────────────────────────────────────────────────

function getAllTradeShows() {
  return allTradeShows;
}

function getTradeShowById(id) {
  return allTradeShows.find(t => t.id === String(id)) ?? null;
}

/** "[Oct 2026]" — the month and year the show opens, or "" without a date. */
function getTradeShowMonthTag(tradeShow) {
  const start = parseYmd(tradeShow?.startDate);
  if (!start) return "";
  return `[${start.toLocaleString("en-US", { month: "short" })} ${start.getFullYear()}]`;
}

/** "Dallas Market [Oct 2026]" — the show plus the month it opens. */
function getTradeShowTitle(tradeShow) {
  const label = getTradeShowLabel(tradeShow?.show);
  const tag = getTradeShowMonthTag(tradeShow);
  return tag ? `${label} ${tag}` : label;
}

function validateTradeShowFields(fields) {
  if (!TRADE_SHOW_KEYS.includes(fields.show)) throw new Error("Pick a trade show.");
  validateDateRange(fields);
}

async function createTradeShow(fields) {
  const tradeShow = normalizeTradeShow({ ...fields, id: newRecordId("ts") });
  validateTradeShowFields(tradeShow);
  await persistTradeShow(tradeShow);
  allTradeShows.push(tradeShow);
  return tradeShow;
}

/** Merge `patch` into a trade show and persist. Returns the updated record. */
async function updateTradeShow(id, patch) {
  const tradeShow = getTradeShowById(id);
  if (!tradeShow) throw new Error(`Trade show ${id} not found.`);
  const merged = normalizeTradeShow({ ...tradeShow, ...patch });
  validateTradeShowFields(merged);
  await persistTradeShow(merged);

  // Tasks taken off the show lose their checkmarks and Mailchimp links.
  const kept = new Set(merged.tasks.map(t => t.id));
  const removedTaskIds = tradeShow.tasks
    .filter(t => !kept.has(t.id))
    .map(t => buildTradeShowTaskId(tradeShow.id, t.id));
  await deleteCompletedTasks(removedTaskIds.filter(isTaskComplete));
  await deleteTaskLinks(removedTaskIds);

  Object.assign(tradeShow, merged);
  return tradeShow;
}

/** Deletes the show and the completion marks on its tasks. */
async function deleteTradeShow(id) {
  const index = allTradeShows.findIndex(t => t.id === String(id));
  if (index === -1) throw new Error(`Trade show ${id} not found.`);
  throwIfError(await requireClient().from("trade_shows").delete().eq("id", String(id)));
  await deleteCompletedTasksWithPrefix(`${TASK_ID_PREFIX_TRADE_SHOW}|${id}|`);
  const [removed] = allTradeShows.splice(index, 1);
  return removed;
}

// ── Campaigns ────────────────────────────────────────────────────────────────

function getAllCampaigns() {
  return allCampaigns;
}

function getCampaignById(id) {
  return allCampaigns.find(c => c.id === String(id)) ?? null;
}

/** The name if it has one, otherwise its type — "Black Friday", or "Sale". */
function getCampaignTitle(campaign) {
  return campaign?.name || getCampaignTypeLabel(campaign?.type);
}

function validateCampaignFields(fields) {
  if (!CAMPAIGN_TYPE_KEYS.includes(fields.type)) throw new Error("Pick a campaign type.");
  validateDateRange(fields);
  if (fields.weekdays.length > 0 && countActiveDays(fields) === 0) {
    throw new Error("None of the chosen days fall between the start and end dates.");
  }
  if (fields.tasks.some(task => !task.dueDate)) throw new Error("Every task needs a due date.");
}

async function createCampaign(fields) {
  const campaign = normalizeCampaign({ ...fields, id: newRecordId("cp") });
  validateCampaignFields(campaign);
  await persistCampaign(campaign);
  allCampaigns.push(campaign);
  return campaign;
}

/**
 * Merge `patch` into a campaign and persist. Tasks that were removed take
 * their completion marks with them, so nothing is left pointing at a task
 * that no longer exists.
 */
async function updateCampaign(id, patch) {
  const campaign = getCampaignById(id);
  if (!campaign) throw new Error(`Campaign ${id} not found.`);
  const merged = normalizeCampaign({ ...campaign, ...patch });
  validateCampaignFields(merged);
  await persistCampaign(merged);

  const kept = new Set(merged.tasks.map(t => t.id));
  const removedTaskIds = campaign.tasks
    .filter(t => !kept.has(t.id))
    .map(t => buildCampaignTaskId(campaign.id, t.id));
  await deleteCompletedTasks(removedTaskIds.filter(isTaskComplete));
  // Their Mailchimp links go too; the Mailchimp campaigns themselves stay.
  await deleteTaskLinks(removedTaskIds);

  Object.assign(campaign, merged);
  return campaign;
}

async function deleteCampaign(id) {
  const index = allCampaigns.findIndex(c => c.id === String(id));
  if (index === -1) throw new Error(`Campaign ${id} not found.`);
  throwIfError(await requireClient().from("campaigns").delete().eq("id", String(id)));
  await deleteCompletedTasksWithPrefix(`${TASK_ID_PREFIX_CAMPAIGN}|${id}|`);
  const [removed] = allCampaigns.splice(index, 1);
  return removed;
}

// ── Styles ───────────────────────────────────────────────────────────────────
//
// Imported from the N41 Style Master (js/style-import.js). One record per
// Style # + Color; importing again updates what changed and adds what's new.

let allStyles = [];
/**
 * Deleted styles stay in the database (deleted_at set), and imports update
 * them instead of adding them back. They're left out of everything else.
 */
let deletedStyles = [];
let deletedStyleKeys = new Set();
/** Style # (upper case) → its colours, for the banner lookups. */
let stylesByNo = new Map();

/** The identity of a style record, matching the table's primary key. */
function styleKey(styleNo, color) {
  return `${styleNo}\u0000${color}`;
}

function numOrNull(v) {
  return v === null || v === undefined || v === "" || isNaN(Number(v)) ? null : Number(v);
}

/** The best sample the colour has — TOP, then SHOW, then PP — "" with none. */
function bestSampleStatus(style) {
  return SAMPLE_STATUS_KEYS.find(k => hasSample(style, k)) ?? "";
}

/** Use the saved choice, or default to the best available sample in Auto. */
function withSampleStatus(style) {
  style.sampleStatus = style.samplePreference || bestSampleStatus(style);
  return style;
}

function styleRowToStyle(row) {
  return withSampleStatus({
    styleNo: String(row.style_no ?? ""),
    color: String(row.color ?? ""),
    status: String(row.n41_status ?? ""),
    season: String(row.season ?? ""),
    category: String(row.category ?? ""),
    description: String(row.description ?? ""),
    // From the Style Master (CSV): N41's available date as "YYYY-MM" (shown
    // as JUL26), its memo, and the received quantity ("" when there's none).
    availableDate: String(row.available_date ?? ""),
    memo: String(row.memo ?? ""),
    receivedQty: row.received_qty == null || row.received_qty === "" ? "" : String(Number(row.received_qty)),
    // The Style Master's user2, shown as "Show": "1", "2" or "".
    show: String(row.show ?? ""),
    // The ATS report's total_inv_qty (Import ATS), the same way.
    invQty: row.inv_qty == null || row.inv_qty === "" ? "" : String(Number(row.inv_qty)),
    // In-house date — entered in the app, not part of the Style Master.
    ihd: normalizeYmd(row.ihd),
    // Also entered in the app; the import leaves it alone.
    notes: String(row.notes ?? ""),
    // From the production sheet: when the TOP sample's comments came in
    // ("YYYY-MM-DD", "" = no TOP yet) and on which PO.
    topDate: normalizeYmd(row.top_date),
    topPo: String(row.top_po ?? ""),
    // A saved choice. Blank (or a legacy FIRST) uses automatic priority.
    samplePreference: SAMPLE_STATUS_KEYS.includes(row.sample_status) ? row.sample_status : "",
    // Which samples are in (style pane / PO detail): PP1–PP3 as a count, and TOP.
    ppSamples: Math.max(0, Math.min(3, Number(row.pp_samples) || 0)),
    topSample: Boolean(row.top_sample),
    // From N41's ATS report (Import ATS): null until it's been imported.
    oh: numOrNull(row.n41_oh),
    wip: numOrNull(row.n41_wip),
    oo: numOrNull(row.n41_oo),
    ats: numOrNull(row.n41_ats),
    atsAt: String(row.ats_at ?? ""),
    // N41's record id (the Style Master's "id"): stays put when N41 renames
    // the Style # or colour, so the import matches on it. "" until imported.
    n41Id: row.n41_id == null ? "" : String(row.n41_id),
    updatedAt: String(row.updated_at ?? ""),
    deletedAt: String(row.deleted_at ?? ""),
  });
}

/**
 * Note: IHD isn't in here on purpose. An import upserts these columns only,
 * and Supabase leaves the columns it isn't sent alone — so re-importing the
 * Style Master never wipes an IHD typed into the app.
 */
function styleToRow(style) {
  return {
    style_no: style.styleNo,
    color: style.color,
    n41_status: style.status,
    season: style.season,
    category: style.category,
    description: style.description,
    available_date: style.availableDate ?? "",
    memo: style.memo ?? "",
    received_qty: style.receivedQty === "" || style.receivedQty == null ? null : Number(style.receivedQty),
    show: style.show ?? "",
    // inv_qty isn't sent: it's the ATS report's (saveStyleAts), like OH / WIP.
    n41_id: /^\d+$/.test(String(style.n41Id ?? "")) ? Number(style.n41Id) : null,
    updated_at: new Date().toISOString(),
  };
}

function setAllStyles(rows) {
  const styles = rows.map(styleRowToStyle);
  allStyles = styles.filter(s => !s.deletedAt);
  deletedStyles = styles.filter(s => s.deletedAt);
  indexStyles();
}

function indexStyles() {
  deletedStyleKeys = new Set(deletedStyles.map(s => styleKey(s.styleNo, s.color)));
  applyPoIhds();
  styleSetIndex = null;
  stylesByNo = new Map();
  allStyles.forEach(style => {
    const key = style.styleNo.toUpperCase();
    if (!stylesByNo.has(key)) stylesByNo.set(key, []);
    stylesByNo.get(key).push(style);
  });
}

function getAllStyles() {
  return allStyles;
}

function getDeletedStyles() {
  return deletedStyles;
}

/**
 * Delete styles (or, with `deleted` false, restore them). The rows stay,
 * marked with deleted_at; the cache moves them across.
 */
async function setStylesDeleted(styles, deleted) {
  const BATCH = 500;
  const client = requireClient();
  const at = deleted ? new Date().toISOString() : null;
  for (let i = 0; i < styles.length; i += BATCH) {
    const res = await client.from("styles")
      .upsert(styles.slice(i, i + BATCH).map(s => ({ ...styleToRow(s), deleted_at: at })), { onConflict: "user_id,style_no,color" });
    if (res.error && /deleted_at/.test(res.error.message ?? "")) {
      throw new Error("Deleting styles needs the deleted_at column. Run the styles SQL in supabase-schema.sql first.");
    }
    throwIfError(res);
  }
  const keys = new Set(styles.map(s => styleKey(s.styleNo, s.color)));
  const moving = [...allStyles, ...deletedStyles].filter(s => keys.has(styleKey(s.styleNo, s.color)));
  moving.forEach(s => { s.deletedAt = at ?? ""; });
  const byStyle = (a, b) => a.styleNo.localeCompare(b.styleNo) || a.color.localeCompare(b.color);
  allStyles = [...allStyles.filter(s => !keys.has(styleKey(s.styleNo, s.color))), ...(deleted ? [] : moving)].sort(byStyle);
  deletedStyles = [...deletedStyles.filter(s => !keys.has(styleKey(s.styleNo, s.color))), ...(deleted ? moving : [])].sort(byStyle);
  indexStyles();
  // Mirror the database trigger without re-saving stale copies of whole shoots.
  if (deleted) {
    for (const key of keys) if (!shootList.get(key)?.shotShootId) shootList.delete(key);
    for (const shoot of allPhotoshoots) removeDeletedShootMembers(shoot);
  }
}

/** Every colour of a Style #, or [] when it isn't in the database. */
function getStyleColors(styleNo) {
  return stylesByNo.get(String(styleNo ?? "").trim().toUpperCase()) ?? [];
}

/** An N41 status of CANCEL, CANCELLED, CANCELED… */
function isCancelledStatus(status) {
  return /^CANCEL/i.test(String(status ?? "").trim());
}

/** How many colours a Style # comes in, not counting ones Cancelled on N41. */
function getLiveColorCount(styleNo) {
  return getStyleColors(styleNo).filter(s => !isCancelledStatus(s.status)).length;
}

/** One Style # + Color, matched without regard to case. */
function findStyle(styleNo, color) {
  const c = String(color ?? "").trim().toUpperCase();
  return getStyleColors(styleNo).find(s => s.color.toUpperCase() === c) ?? null;
}

// ── Sets ─────────────────────────────────────────────────────────────────────
//
// A set's pieces (a top and its pants, say) name each other in the Style
// Master memo: "J4267ST, P4268ST - SET". N41 writes a set piece with ST after
// the Style #; the Styles database has it with or without. Pieces of a set in
// the same colour are kept together on Need to Shoot and in a photoshoot.

/** Style # (as the database has it) → the Set of Style #s in its set. Built when first asked. */
let styleSetIndex = null;

/** A Style # as the Styles database has it: as written, or without a trailing ST. */
function baseStyleNo(styleNo) {
  const s = String(styleNo ?? "").trim().toUpperCase();
  return !stylesByNo.has(s) && /ST$/.test(s) && stylesByNo.has(s.slice(0, -2)) ? s.slice(0, -2) : s;
}

function buildStyleSetIndex() {
  const index = new Map();
  const seen = new Set();
  allStyles.forEach(style => {
    const memo = String(style.memo ?? "").toUpperCase();
    const own = baseStyleNo(style.styleNo);
    if (!memo || seen.has(`${own}\u0000${memo}`)) return;
    seen.add(`${own}\u0000${memo}`);
    const tokens = [...memo.matchAll(/\b[A-Z]{1,4}\d{3,6}[A-Z]{0,3}\b/g)].map(m => m[0]);
    // A set says SET, or lists its pieces as …ST — and names this style among them.
    if (!/\bSETS?\b/.test(memo) && !tokens.some(t => /ST$/.test(t))) return;
    const pieces = new Set(tokens.map(baseStyleNo).filter(no => stylesByNo.has(no)));
    if (!pieces.has(own) || pieces.size < 2) return;
    // Pieces already in a set (from another piece's memo) join this one.
    const group = [...pieces].map(no => index.get(no)).find(Boolean) ?? new Set();
    pieces.forEach(no => {
      const other = index.get(no);
      if (other && other !== group) other.forEach(x => { group.add(x); index.set(x, group); });
      group.add(no);
      index.set(no, group);
    });
  });
  return index;
}

function getStyleSetPieces(styleNo) {
  styleSetIndex ??= buildStyleSetIndex();
  return styleSetIndex.get(baseStyleNo(styleNo)) ?? null;
}

/** What a Style # + Color is grouped by: its set and colour — "" when it isn't in a set. */
function styleSetKey(styleNo, color) {
  const pieces = getStyleSetPieces(styleNo);
  return pieces ? `${[...pieces].sort().join("+")}\u0000${String(color ?? "").trim().toUpperCase()}` : "";
}

/** The other pieces of its set that come in the same colour: [{ styleNo, color }]. */
function getSetMates(styleNo, color) {
  const own = baseStyleNo(styleNo);
  return [...(getStyleSetPieces(styleNo) ?? [])]
    .filter(no => no !== own)
    .map(no => findStyle(no, color))
    .filter(Boolean)
    .map(s => ({ styleNo: s.styleNo, color: s.color }));
}

/** `styles` plus, for each, the set mates that pass `wanted` — no style twice. */
function withSetMates(styles, wanted = () => true) {
  const seen = new Set();
  const out = [];
  const add = s => {
    const key = styleKey(s.styleNo, s.color);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ styleNo: s.styleNo, color: s.color });
  };
  styles.forEach(s => {
    add(s);
    getSetMates(s.styleNo, s.color).filter(wanted).forEach(add);
  });
  return out;
}

/**
 * Anything with styleNo / color, in blocks: a set's pieces (same colour)
 * together where the first of them stood, everything else on its own.
 */
/**
 * How many styles `items` ({ styleNo }) are, colours aside: each Style # once
 * (with or without a trailing ST), and a set's pieces once together.
 */
function countDistinctStyles(items) {
  return new Set(items.map(item => styleFamilyKey(item.styleNo))).size;
}

function groupBySet(items) {
  const blocks = [];
  const bySet = new Map();
  items.forEach(item => {
    const key = styleSetKey(item.styleNo, item.color);
    if (key && bySet.has(key)) {
      bySet.get(key).push(item);
      return;
    }
    const block = [item];
    if (key) bySet.set(key, block);
    blocks.push(block);
  });
  // A top is listed before its matching pants/skirt, regardless of the
  // table sort or the shoot's saved piece order. Keep other sets as saved.
  const rank = item => /^T/i.test(item.styleNo) ? 0 : /^[PS]/i.test(item.styleNo) ? 1 : 2;
  bySet.forEach(block => {
    if (block.some(item => /^T/i.test(item.styleNo))) block.sort((a, b) => rank(a) - rank(b));
  });
  return blocks;
}

/**
 * What a Style # + Color is grouped under one level up from its set: its Style
 * # — or, in a set, all the set's pieces — whatever the colour. J2644 BLUE,
 * GREEN and YELLOW share one; so do J4833ST and P4824ST in every colour.
 */
function styleFamilyKey(styleNo) {
  const pieces = getStyleSetPieces(styleNo);
  return pieces ? [...pieces].sort().join("+") : baseStyleNo(styleNo);
}

/**
 * Runs of neighbouring blocks (groupBySet) that share a family key —
 * `keyOf(item)` — and hold more than one style (several colours, or a set's
 * pieces): Map of item → run number.
 */
function familyRuns(blocks, keyOf) {
  const runs = new Map();
  let run = 0;
  for (let i = 0; i < blocks.length;) {
    const key = keyOf(blocks[i][0]);
    let j = i + 1;
    while (j < blocks.length && keyOf(blocks[j][0]) === key) j += 1;
    const items = blocks.slice(i, j).flat();
    if (items.length > 1) {
      run += 1;
      items.forEach(item => runs.set(item, run));
    }
    i = j;
  }
  return runs;
}

/** The same list with each set's pieces next to each other. */
function arrangeSets(items) {
  return groupBySet(items).flat();
}

/**
 * IHDs saved before typed years were fixed can read 0026 for 2026. Put them
 * right — in the background, once, as the styles load.
 */
async function repairTwoDigitYearIhds() {
  const broken = allStyles.filter(s => s.ihd && Number(s.ihd.slice(0, 4)) < 100);
  for (const style of broken) {
    try {
      await setStyleIhd(style.styleNo, style.color, fixTwoDigitYear(style.ihd));
    } catch {
      /* left as is; it can be re-entered by hand */
    }
  }
  if (broken.length && typeof applyStyleFilters === "function" && getCurrentAppView() === "styles") {
    applyStyleFilters({ keepShown: true });
  }
}

/** Set (or clear, with "") one style's IHD. */
async function setStyleIhd(styleNo, color, ihd) {
  const style = findStyle(styleNo, color);
  if (!style) throw new Error(`${styleNo} ${color} isn't in the Styles database.`);
  const value = normalizeYmd(fixTwoDigitYear(ihd));
  if (value && !isPlausibleYmd(value)) throw new Error(`${value.slice(0, 4)} isn't a year.`);
  throwIfError(await requireClient().from("styles")
    .update({ ihd: value || null })
    .eq("style_no", style.styleNo).eq("color", style.color));
  style.ihdSaved = value;
  if (!style.ihdFromPo) style.ihd = value;
  return style;
}

/** Set (or clear, with "") one style's notes. */
async function setStyleNotes(styleNo, color, notes) {
  const style = findStyle(styleNo, color);
  if (!style) throw new Error(`${styleNo} ${color} isn't in the Styles database.`);
  const value = String(notes ?? "").trim();
  const res = await requireClient().from("styles")
    .update({ notes: value })
    .eq("style_no", style.styleNo).eq("color", style.color);
  if (res.error && /notes/.test(res.error.message ?? "")) {
    throw new Error("Notes need the notes column. Run the styles SQL in supabase-schema.sql first.");
  }
  throwIfError(res);
  style.notes = value;
  return style;
}

/** Set (or clear, with "") one style's sample status: "top" | "show" | "pp". */
async function setStyleSampleStatus(styleNo, color, status) {
  const style = findStyle(styleNo, color);
  if (!style) throw new Error(`${styleNo} ${color} isn't in the Styles database.`);
  if (status !== "" && !SAMPLE_STATUS_KEYS.includes(status)) throw new Error("Invalid sample status.");
  const value = status;
  const res = await requireClient().from("styles")
    .update({ sample_status: value })
    .eq("style_no", style.styleNo).eq("color", style.color);
  if (res.error && /sample_status/.test(res.error.message ?? "")) {
    throw new Error("Sample status needs the sample_status column. Run the styles SQL in supabase-schema.sql first.");
  }
  throwIfError(res);
  style.samplePreference = value;
  return withSampleStatus(style);
}

/**
 * Set which samples a colour has: { ppSamples (0–3), topSample }. The status
 * follows availability in Auto and preserves a manual choice.
 */
async function setStyleSamples(styleNo, color, { ppSamples, topSample }) {
  const style = findStyle(styleNo, color);
  if (!style) throw new Error(`${styleNo} ${color} isn't in the Styles database.`);
  const next = {
    ...style,
    ppSamples: Math.max(0, Math.min(3, Number(ppSamples ?? style.ppSamples) || 0)),
    topSample: Boolean(topSample ?? style.topSample),
  };
  const update = { pp_samples: next.ppSamples, top_sample: next.topSample };
  throwIfError(await requireClient().from("styles").update(update)
    .eq("style_no", style.styleNo).eq("color", style.color));
  style.ppSamples = next.ppSamples;
  style.topSample = next.topSample;
  return withSampleStatus(style);
}

/**
 * Save the production sheet's samples (js/production-sync.js), the sheet
 * deciding: [{ styleNo, color, ppSamples, topSample, topDate, topPo }], each
 * an existing style. Updates the PP count, TOP flag, TOP date and TOP PO.
 */
async function saveStyleSampleFlags(list) {
  const BATCH = 500;
  const client = requireClient();
  for (let i = 0; i < list.length; i += BATCH) {
    const rows = list.slice(i, i + BATCH).map(t => {
      const style = findStyle(t.styleNo, t.color);
      const next = {
        ...style,
        ppSamples: Math.max(0, Math.min(3, Number(t.ppSamples) || 0)),
        topSample: Boolean(t.topSample),
        topDate: t.topSample ? (t.topDate || style?.topDate || "") : "",
        topPo: t.topSample ? (t.topPo || style?.topPo || "") : "",
      };
      return { style, next };
    });
    throwIfError(await client.from("styles").upsert(
      rows.map(({ next }) => ({
        style_no: next.styleNo, color: next.color,
        pp_samples: next.ppSamples, top_sample: next.topSample,
        top_date: next.topDate, top_po: next.topPo, // text, "" for none
      })),
      { onConflict: "user_id,style_no,color" },
    ));
    rows.forEach(({ style, next }) => {
      if (!style) return;
      Object.assign(style, { ppSamples: next.ppSamples, topSample: next.topSample, topDate: next.topDate, topPo: next.topPo });
      withSampleStatus(style);
    });
  }
}

/**
 * Save the ATS report's figures: [{ styleNo, color, oh, wip, oo, ats, invQty? }],
 * each an existing style. Only those columns (and ats_at) are sent — inv_qty
 * only when the rows carry invQty (the report had a total_inv_qty column).
 */
async function saveStyleAts(rows, onProgress) {
  const BATCH = 500;
  const client = requireClient();
  const at = new Date().toISOString();
  const withInv = rows.length > 0 && "invQty" in rows[0];
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    const res = await client.from("styles").upsert(
      batch.map(r => ({
        style_no: r.styleNo, color: r.color, n41_oh: r.oh, n41_wip: r.wip, n41_oo: r.oo, n41_ats: r.ats, ats_at: at,
        ...(withInv ? { inv_qty: r.invQty } : {}),
      })),
      { onConflict: "user_id,style_no,color" },
    );
    if (res.error && /n41_(oh|wip|oo|ats)|ats_at|inv_qty/.test(res.error.message ?? "")) {
      throw new Error("ATS needs the n41_oh, n41_wip, n41_oo, n41_ats, inv_qty and ats_at columns. Run the styles SQL in supabase-schema.sql first.");
    }
    throwIfError(res);
    batch.forEach(r => {
      const style = findStyle(r.styleNo, r.color);
      if (!style) return;
      Object.assign(style, { oh: r.oh, wip: r.wip, oo: r.oo, ats: r.ats, atsAt: at });
      if (withInv) style.invQty = r.invQty == null ? "" : String(r.invQty);
    });
    onProgress?.(Math.min(i + BATCH, rows.length), rows.length);
  }
  return at;
}

/** Distinct Style #s, for suggestions as you type. */
function getStyleNumbers() {
  return [...new Set(allStyles.map(s => s.styleNo))];
}

/**
 * Save new and changed styles, `onProgress(saved, total)` after each batch.
 * Batches keep each request small; a failure stops there, and what was
 * already saved stays saved (re-running the import picks up the rest).
 */
async function saveStyles(styles, onProgress) {
  const BATCH = 500;
  const client = requireClient();
  for (let i = 0; i < styles.length; i += BATCH) {
    const batch = styles.slice(i, i + BATCH);
    const res = await client.from("styles").upsert(batch.map(styleToRow), { onConflict: "user_id,style_no,color" });
    throwIfError(res);

    // Use the current cache after each successful save to preserve CRM fields
    // and reflect partial progress if a later batch fails.
    const byKey = new Map(allStyles.map(s => [styleKey(s.styleNo, s.color), s]));
    const deletedByKey = new Map(deletedStyles.map(s => [styleKey(s.styleNo, s.color), s]));
    const updatedAt = new Date().toISOString();
    batch.forEach(s => {
      const key = styleKey(s.styleNo, s.color);
      const deleted = deletedByKey.get(key);
      if (deleted) {
        withSampleStatus(Object.assign(deleted, s, { updatedAt }));
        return;
      }
      byKey.set(key, withSampleStatus({ ihd: "", notes: "", ...byKey.get(key), ...s, updatedAt }));
    });
    allStyles = [...byKey.values()].sort((a, b) => a.styleNo.localeCompare(b.styleNo) || a.color.localeCompare(b.color));
    indexStyles();
    onProgress?.(Math.min(i + BATCH, styles.length), styles.length);
  }
}

/**
 * N41 renamed a record (same id, new Style # or colour): move the style and
 * everything that refers to it — Need to Shoot, photoshoots, banners, the
 * Complete history, sample photo links — to the new name, in one go on the
 * server (rename_style in supabase-schema.sql). If the new name already has
 * a row, the old one is folded into it. Reload the app's data afterwards.
 */
async function renameStyleRecord(from, to) {
  const res = await requireClient().rpc("rename_style", {
    old_style: from.styleNo,
    old_color: from.color,
    new_style: to.styleNo,
    new_color: to.color,
  });
  if (res.error && /rename_style/.test(res.error.message ?? "")) {
    throw new Error("Renaming styles needs the rename_style function — run the styles SQL in supabase-schema.sql first.");
  }
  throwIfError(res);
}

// ── Style import history ─────────────────────────────────────────────────────
//
// One record per Excel import that saved anything — see style_imports in
// supabase-schema.sql. Loaded only when the history is opened: the list
// first, then one import's full set of changes when it's picked.

/** Record a finished import. `added` / `changed` as built by js/style-import.js. */
async function saveStyleImportRecord({ fileName, total, unchanged, added, changed }) {
  throwIfError(await requireClient().from("style_imports").insert({
    file_name: fileName,
    total_count: total,
    added_count: added.length,
    changed_count: changed.length,
    unchanged_count: unchanged,
    added,
    changed: changed.map(({ style, diffs }) => ({
      ...style,
      diffs: diffs.map(({ key, from, to }) => ({ key, from, to })),
    })),
  }));
}

/** Newest first, counts only. */
async function loadStyleImportHistory() {
  const res = await requireClient().from("style_imports")
    .select("id, imported_at, file_name, total_count, added_count, changed_count, unchanged_count")
    .order("imported_at", { ascending: false })
    .limit(500);
  throwIfError(res);
  return res.data.map(row => ({
    id: row.id,
    importedAt: row.imported_at,
    fileName: row.file_name,
    total: row.total_count,
    addedCount: row.added_count,
    changedCount: row.changed_count,
    unchanged: row.unchanged_count,
  }));
}

/** One import's changes, in the same shape the import preview uses. */
async function loadStyleImportChanges(id) {
  const res = await requireClient().from("style_imports")
    .select("added, changed").eq("id", id).single();
  throwIfError(res);
  return {
    added: res.data.added ?? [],
    changed: (res.data.changed ?? []).map(({ diffs, ...style }) => ({ style, diffs: diffs ?? [] })),
  };
}

// ── Need to Shoot list ───────────────────────────────────────────────────────
//
// A flag on a Style # + Color. It stays on the list — scheduled or not —
// until a photoshoot with it is marked complete; then it's recorded as shot
// (shotShootId / shotAt) and drops off. Reopening that shoot clears the
// record, so the style needs shooting again.
//
// Two things about each one:
//   type    New Style / New Color / Recut — not chosen: it's the kind of the
//           style's PO (getShootType). `reason` keeps what it was when added,
//           for a style that's on no PO.
//   method  Photoshoot or CG — the one choice made on Need to Shoot
//           (setShootMethod). Photoshoot puts it in the next studio shoot;
//           CG keeps it out of shoots until it's marked complete.

/** styleKey → ShootListEntry. */
let shootList = new Map();
let allPhotoshoots = [];

function setShootList(rows) {
  shootList = new Map(rows.map(row => {
    const entry = {
      styleNo: String(row.style_no ?? ""),
      color: String(row.color ?? ""),
      addedAt: String(row.added_at ?? ""),
      reason: SHOOT_REASON_KEYS.includes(row.reason) ? row.reason : "",
      method: SHOOT_METHOD_KEYS.includes(row.method) ? row.method : "",
      generatedAt: String(row.generated_at ?? ""),
      shotShootId: row.shot_shoot_id ? String(row.shot_shoot_id) : "",
      shotAt: String(row.shot_at ?? ""),
    };
    return [styleKey(entry.styleNo, entry.color), entry];
  }));
}

/** COMPANY styles (NO_SHOOT_STATUSES) are never photographed. */
function isNoShootStyle(styleNo, color) {
  const status = String(findStyle(styleNo, color)?.status ?? "").trim().toUpperCase();
  return deletedStyleKeys.has(styleKey(styleNo, color)) || NO_SHOOT_STATUSES.includes(status);
}

/** The list, minus any no-shoot style that was added before it was ruled out. */
function getShootListEntries() {
  return [...shootList.values()].filter(e => !isNoShootStyle(e.styleNo, e.color));
}

function getShootListEntry(styleNo, color) {
  if (isNoShootStyle(styleNo, color)) return null;
  return shootList.get(styleKey(styleNo, color)) ?? null;
}

/** On the list and not yet shot. */
function needsShoot(styleNo, color) {
  const entry = getShootListEntry(styleNo, color);
  return Boolean(entry && !entry.shotShootId);
}

/**
 * The kind of the colour's PO — "new" / "newColor" / "recut": the PO its IHD
 * comes from, else its newest. "" when it's on no PO.
 */
function getStylePoKind(styleNo, color) {
  const style = findStyle(styleNo, color);
  if (!style) return "";
  const line = (style.ihdFromPo && getStylePoLines(style.styleNo, style.color).find(l => l.etaFinal === style.ihd)) || style.newestPo;
  return line?.kind ?? "";
}

/**
 * The type its PO (or, on no PO, its Need to Shoot entry) gives it — what
 * the POs page shows.
 */
function getPoShootType(styleNo, color) {
  return PO_KIND_SHOOT_TYPE[getStylePoKind(styleNo, color)]
    ?? shootList.get(styleKey(styleNo, color))?.reason ?? "";
}

/**
 * Another colour of the same Style # that has model photos (from the linked
 * image folder) — the first found, or null. Never one when photos aren't known.
 */
function getPhotographedSibling(styleNo, color) {
  if (typeof arePhotosKnown !== "function" || !arePhotosKnown()) return null;
  const own = String(color ?? "").trim().toUpperCase();
  return getStyleColors(styleNo).find(s => s.color.trim().toUpperCase() !== own && hasStyleImages(s.styleNo, s.color)) ?? null;
}

/**
 * A style's type on Need to Shoot and in photoshoots (a SHOOT_REASONS key):
 * its PO's type — except that a New Style becomes a New Color once another
 * colour of it has model photos. (J8888 BLACK and WHITE come in new on one
 * PO; BLACK is shot and its photos imported: WHITE is now a New Color to
 * schedule, though the PO still says New Style.) "" with no type.
 */
function getShootType(styleNo, color) {
  const type = getPoShootType(styleNo, color);
  return type === "newStyle" && getPhotographedSibling(styleNo, color) ? "newColor" : type;
}

/**
 * Photoshoot or CG for a waiting style — "" until it's decided. One already
 * in a planned shoot is a Photoshoot whatever was saved.
 */
function getShootMethod(styleNo, color) {
  const entry = getShootListEntry(styleNo, color);
  if (!entry || entry.shotShootId) return "";
  if (entry.method !== "cg" && getPlannedShootsFor(styleNo, color).length) return "photoshoot";
  return entry.method;
}

function shootListRow(entry) {
  return {
    style_no: entry.styleNo,
    color: entry.color,
    added_at: entry.addedAt,
    reason: entry.reason || null,
    method: entry.method || null,
    generated_at: entry.method === "cg" ? entry.generatedAt || null : null,
    shot_shoot_id: entry.shotShootId || null,
    shot_at: entry.shotAt || null,
  };
}

const SHOOT_REASON_SQL = "alter table shoot_list add column if not exists reason text;";

async function saveShootListEntries(entries) {
  const BATCH = 500;
  const client = requireClient();
  const anyReason = entries.some(e => e.reason);
  for (let i = 0; i < entries.length; i += BATCH) {
    let rows = entries.slice(i, i + BATCH).map(shootListRow);
    let res;
    // Keep existing shoot actions available until the CG workflow migration is applied.
    while (true) {
      res = await client.from("shoot_list").upsert(rows, { onConflict: "user_id,style_no,color" });
      if (res.error && /generated_at/i.test(res.error.message ?? "") && "generated_at" in rows[0]) {
        rows = rows.map(({ generated_at, ...rest }) => rest);
      } else if (res.error && /reason/i.test(res.error.message ?? "") && "reason" in rows[0]) {
        if (anyReason) throw new Error(`The type needs one line run in Supabase → SQL Editor first: ${SHOOT_REASON_SQL}`);
        rows = rows.map(({ reason, ...rest }) => rest);
      } else {
        break;
      }
    }
    throwIfError(res);
  }
  entries.forEach(e => shootList.set(styleKey(e.styleNo, e.color), e));
}

async function advanceCgProduction(styleNo, color, confirmGenerated) {
  const entry = getShootListEntry(styleNo, color);
  if (!entry || entry.method !== "cg" || entry.shotShootId ||
      Boolean(entry.generatedAt) !== confirmGenerated || isNoShootStyle(styleNo, color)) {
    throw new Error("This item's CG status has changed. Refresh Need to Shoot and try again.");
  }
  const now = new Date().toISOString();
  const client = requireClient();
  if (confirmGenerated) {
    const completion = {
      id: newRecordId("sc"),
      styleNo,
      color,
      method: "cg",
      shootId: "",
      reason: getShootType(styleNo, color),
      completedAt: now,
    };
    const result = await client.rpc("confirm_generated_cg", {
      target_style: entry.styleNo,
      target_color: entry.color,
      expected_generated_at: entry.generatedAt,
      completion_id: completion.id,
      completion_reason: completion.reason || null,
      completion_time: now,
    });
    throwIfError(result);
    styleCompletions.push(completion);
    shootList.set(styleKey(styleNo, color), { ...entry, shotShootId: CG_SHOOT_ID, shotAt: now });
    return;
  }

  const result = await client.from("shoot_list").update({ generated_at: now })
    .eq("style_no", entry.styleNo).eq("color", entry.color).eq("method", "cg")
    .is("shot_shoot_id", null).is("generated_at", null).select("generated_at").single();
  throwIfError(result);
  shootList.set(styleKey(styleNo, color), { ...entry, generatedAt: result.data.generated_at });
}

/**
 * Flag styles as needing a shoot. The type isn't asked for: it's the style's
 * PO kind, saved with the entry (`reason` only stands in for a style on no
 * PO). Ones already waiting are left as they are; ones that were shot before
 * go back on the list, undecided. Returns how many were newly flagged.
 */
async function addToShootList(styles, reason = "") {
  const now = new Date().toISOString();
  const changed = [];
  let added = 0;
  const seen = new Set();
  styles.forEach(({ styleNo, color }) => {
    const key = styleKey(styleNo, color);
    if (seen.has(key)) return;
    seen.add(key);
    if (isNoShootStyle(styleNo, color)) return;
    const type = PO_KIND_SHOOT_TYPE[getStylePoKind(styleNo, color)] ?? reason;
    const current = shootList.get(key);
    if (current && !current.shotShootId) {
      if (type && current.reason !== type) changed.push({ ...current, reason: type });
      return;
    }
    added += 1;
    changed.push({ styleNo, color, addedAt: now, reason: type || (current?.reason ?? ""), method: "", shotShootId: "", shotAt: "" });
  });
  await saveShootListEntries(changed);
  return added;
}

/**
 * Photoshoot, CG, or "" (undecided) for styles on Need to Shoot — a set's
 * waiting pieces go together. Photoshoot puts the ones not yet in a planned
 * shoot into the next studio shoot (none planned: they wait, and start the
 * next one made); CG or "" takes them out of planned shoots.
 * Returns { count, shoot, added } — `shoot` is the one they were added to.
 */
async function setShootMethod(styles, method) {
  const value = SHOOT_METHOD_KEYS.includes(method) ? method : "";
  const picked = withSetMates(styles, s => needsShoot(s.styleNo, s.color))
    .filter(s => !isNoShootStyle(s.styleNo, s.color));
  await addToShootList(picked);
  const entries = picked.map(s => shootList.get(styleKey(s.styleNo, s.color)))
    .filter(e => e && !e.shotShootId && e.method !== value);
  await saveShootListEntries(entries.map(e => ({ ...e, method: value, generatedAt: "" })));
  let shoot = null;
  let added = 0;
  if (value === "photoshoot") {
    const loose = picked.filter(s => !getPlannedShootsFor(s.styleNo, s.color).length);
    shoot = loose.length ? getNextStudioShoot() : null;
    if (shoot) added = await addStylesToPhotoshoot(shoot.id, loose);
  } else {
    await removeFromPlannedShoots(picked);
  }
  return { count: picked.length, shoot, added };
}

/** Waiting, set to Photoshoot, and in no planned shoot — what the next studio shoot starts with. */
function getUnscheduledPhotoshootStyles() {
  return getShootListEntries()
    .filter(e => !e.shotShootId && e.method === "photoshoot" && !getPlannedShootsFor(e.styleNo, e.color).length)
    .map(e => ({ styleNo: e.styleNo, color: e.color }));
}

/** Take styles off the list (they stay in any shoot they're in). */
async function removeFromShootList(styles) {
  const keys = [...new Set(styles.map(s => styleKey(s.styleNo, s.color)))].filter(k => shootList.has(k));
  const client = requireClient();
  // Two-column key, so one delete per style — ten at a time.
  for (let i = 0; i < keys.length; i += 10) {
    const chunk = keys.slice(i, i + 10);
    const results = await Promise.all(chunk.map(key => {
      const { styleNo, color } = shootList.get(key);
      return client.from("shoot_list").delete().eq("style_no", styleNo).eq("color", color);
    }));
    results.forEach(throwIfError);
    chunk.forEach(key => shootList.delete(key));
  }
  return keys.length;
}

// ── Complete: the history of styles photographed or made in CG ───────────────
//
// One row per time a style got its pictures: "photoshoot" when a shoot with
// it is marked complete (reopening the shoot takes those rows back out), or
// "cg" when it's marked complete by hand — made in Photoshop or with AI. The
// Need to Shoot entry is marked done too; a CG one keeps CG_SHOOT_ID in
// shotShootId, as there's no shoot. Later reshoots add rows, so it's a log.

const CG_SHOOT_ID = "cg";

const STYLE_COMPLETIONS_SQL = `create table if not exists style_completions (
  id text primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  style_no text not null,
  color text not null,
  method text not null,
  shoot_id text,
  reason text,
  completed_at timestamptz not null default now()
);
alter table style_completions enable row level security;
drop policy if exists "style_completions: own rows only" on style_completions;
create policy "style_completions: own rows only" on style_completions
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());`;

/** [{ id, styleNo, color, method: "photoshoot" | "cg", shootId, reason, completedAt }] */
let styleCompletions = [];

function completionRowToEntry(row) {
  return {
    id: String(row.id),
    styleNo: String(row.style_no ?? ""),
    color: String(row.color ?? ""),
    method: row.method === "cg" ? "cg" : "photoshoot",
    shootId: String(row.shoot_id ?? ""),
    reason: SHOOT_REASON_KEYS.includes(row.reason) ? row.reason : "",
    completedAt: String(row.completed_at ?? ""),
  };
}

/** A missing table (SQL not run yet) reads as no history. */
async function loadStyleCompletions(client) {
  const res = await client.from("style_completions").select("*");
  styleCompletions = res.error ? [] : res.data.map(completionRowToEntry);
}

function getStyleCompletions() {
  return styleCompletions;
}

function completionsTableError(err) {
  return /style_completions/.test(err?.message ?? "")
    ? new Error(`Create the style_completions table in Supabase first (SQL Editor):\n\n${STYLE_COMPLETIONS_SQL}`)
    : err;
}

async function insertStyleCompletions(entries) {
  if (!entries.length) return;
  const res = await requireClient().from("style_completions").insert(entries.map(e => ({
    id: e.id,
    style_no: e.styleNo,
    color: e.color,
    method: e.method,
    shoot_id: e.shootId || null,
    reason: e.reason || null,
    completed_at: e.completedAt,
  })));
  if (res.error) throw completionsTableError(res.error);
  styleCompletions.push(...entries);
}

/**
 * Made in Photoshop or with AI: logged as CG today, and done on Need to
 * Shoot (added there first if it wasn't). Returns how many were marked.
 */
async function markStylesCompleteCg(styles) {
  const now = new Date().toISOString();
  const seen = new Set();
  const marked = styles.filter(({ styleNo, color }) => {
    const key = styleKey(styleNo, color);
    if (seen.has(key) || isNoShootStyle(styleNo, color)) return false;
    seen.add(key);
    return true;
  });
  // The log first: if its table isn't there yet, nothing changes.
  await insertStyleCompletions(marked.map(({ styleNo, color }) => ({
    id: newRecordId("sc"),
    styleNo,
    color,
    method: "cg",
    shootId: "",
    reason: getShootType(styleNo, color),
    completedAt: now,
  })));
  // Done by CG, so it isn't in a planned shoot any more either.
  await removeFromPlannedShoots(marked);
  await saveShootListEntries(marked.map(({ styleNo, color }) => {
    const current = shootList.get(styleKey(styleNo, color));
    return {
      styleNo,
      color,
      addedAt: current?.addedAt || now,
      reason: current?.reason ?? "",
      method: "cg",
      generatedAt: current?.generatedAt || "",
      shotShootId: CG_SHOOT_ID,
      shotAt: now,
    };
  }));
  return marked.length;
}

/**
 * Take back a CG completion. If it's still what marks the style done on
 * Need to Shoot, the style goes back to waiting there.
 */
async function undoCgCompletion(id) {
  const entry = styleCompletions.find(c => c.id === id && c.method === "cg");
  if (!entry) throw new Error("That completion isn't there any more.");
  const res = await requireClient().from("style_completions").delete().eq("id", id);
  if (res.error) throw completionsTableError(res.error);
  styleCompletions = styleCompletions.filter(c => c.id !== id);
  const current = shootList.get(styleKey(entry.styleNo, entry.color));
  if (current?.shotShootId === CG_SHOOT_ID && current.shotAt === entry.completedAt) {
    await saveShootListEntries([{ ...current, shotShootId: "", shotAt: "" }]);
  }
}

// ── Photoshoots ──────────────────────────────────────────────────────────────

/**
 * Per-style checks on a shoot: flag on a member style → the list that holds
 * the same tick for set options (not members). Photocard = its card is
 * printed; confirmed = ticked off before the shoot (the phone view).
 */
const SHOOT_STYLE_FLAGS = { photocard: "photocardOptions", confirmed: "confirmOptions" };

function removeDeletedShootMembers(shoot) {
  if (shoot.status !== "planned") return shoot;
  const keep = s => !deletedStyleKeys.has(styleKey(s.styleNo, s.color));
  shoot.styles = shoot.styles.filter(keep);
  shoot.photocardOptions = shoot.photocardOptions.filter(keep);
  shoot.confirmOptions = shoot.confirmOptions.filter(keep);
  return shoot;
}

function normalizeShootOptions(list) {
  return (Array.isArray(list) ? list : [])
    .filter(option => typeof option?.styleNo === "string" && option.styleNo.trim() && typeof option.color === "string")
    .map(({ styleNo, color }) => ({ styleNo: styleNo.trim(), color: color.trim() }));
}

function normalizePhotoshoot(raw) {
  const seen = new Set();
  return removeDeletedShootMembers({
    id: String(raw?.id ?? ""),
    name: String(raw?.name ?? "").trim(),
    date: normalizeYmd(raw?.date),
    model: String(raw?.model ?? "").trim(),
    type: PHOTOSHOOT_TYPE_KEYS.includes(raw?.type) ? raw.type : PHOTOSHOOT_TYPE_KEYS[0],
    notes: String(raw?.notes ?? ""),
    status: raw?.status === "complete" ? "complete" : "planned",
    completedAt: String(raw?.completedAt ?? ""),
    photocardOptions: normalizeShootOptions(raw?.photocardOptions),
    confirmOptions: normalizeShootOptions(raw?.confirmOptions),
    styles: (Array.isArray(raw?.styles) ? raw.styles : [])
      .map(s => ({
        styleNo: String(s?.styleNo ?? "").trim(),
        color: String(s?.color ?? "").trim(),
        photocard: s?.photocard === true,
        confirmed: s?.confirmed === true,
      }))
      .filter(s => {
        const key = styleKey(s.styleNo, s.color);
        if (!s.styleNo || seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
  });
}

function photoshootRowToInput(row) {
  return {
    id: row.id,
    name: row.name,
    date: row.shoot_date,
    model: row.model,
    type: row.shoot_type,
    notes: row.notes,
    status: row.status,
    completedAt: row.completed_at,
    styles: row.styles,
    photocardOptions: Array.isArray(row.styles) ? row.styles.find(item => Array.isArray(item?.photocardOptions))?.photocardOptions : [],
    confirmOptions: Array.isArray(row.styles) ? row.styles.find(item => Array.isArray(item?.confirmOptions))?.confirmOptions : [],
  };
}

function photoshootToRow(shoot) {
  return {
    id: shoot.id,
    name: shoot.name,
    shoot_date: shoot.date,
    model: shoot.model,
    shoot_type: shoot.type,
    notes: shoot.notes,
    status: shoot.status,
    completed_at: shoot.completedAt || null,
    // Keep option checks in the existing JSONB column without adding shoot members
    // (one extra item with no styleNo, which normalizePhotoshoot drops from styles).
    styles: shoot.photocardOptions.length || shoot.confirmOptions.length
      ? [...shoot.styles, { photocardOptions: shoot.photocardOptions, confirmOptions: shoot.confirmOptions }]
      : shoot.styles,
  };
}

async function persistPhotoshoot(shoot) {
  throwIfError(await requireClient().from("photoshoots").upsert(photoshootToRow(shoot)));
}

function getAllPhotoshoots() {
  return allPhotoshoots;
}

function getPhotoshootById(id) {
  return allPhotoshoots.find(s => s.id === String(id)) ?? null;
}

/** "Fall Lookbook", or "Studio shoot" when it has no name. */
function getPhotoshootTitle(shoot) {
  return shoot?.name || `${getPhotoshootTypeLabel(shoot?.type)} shoot`;
}

/** Planned shoots a style is in, soonest first. */
function getPlannedShootsFor(styleNo, color) {
  const key = styleKey(styleNo, color);
  return allPhotoshoots
    .filter(s => s.status === "planned" && s.styles.some(x => styleKey(x.styleNo, x.color) === key))
    .sort((a, b) => a.date.localeCompare(b.date));
}

function validatePhotoshoot(shoot) {
  if (!shoot.date) throw new Error("Pick a shoot date.");
}

/**
 * The studio shoot Photoshoot styles go into: the soonest planned one from
 * today; if they're all overdue, the latest of those. null with none planned.
 */
function getNextStudioShoot() {
  const planned = allPhotoshoots.filter(s => s.status === "planned" && s.type === "studio")
    .sort((a, b) => a.date.localeCompare(b.date));
  const today = todayYmd();
  return planned.find(s => s.date >= today) ?? planned[planned.length - 1] ?? null;
}

/**
 * Everything in a shoot is on the Need to Shoot list too — and, in a planned
 * one (`planned`), its waiting styles are Photoshoot.
 */
async function ensureOnShootList(styles, planned = false) {
  const missing = styles.filter(s => !shootList.has(styleKey(s.styleNo, s.color)));
  if (missing.length) await addToShootList(missing);
  if (!planned) return;
  const undecided = styles.map(s => shootList.get(styleKey(s.styleNo, s.color)))
    .filter(e => e && !e.shotShootId && e.method !== "photoshoot");
  if (undecided.length) await saveShootListEntries(undecided.map(e => ({ ...e, method: "photoshoot" })));
}

async function createPhotoshoot(fields) {
  const styles = arrangeSets((fields.styles ?? []).filter(s => !isNoShootStyle(s.styleNo, s.color)));
  const shoot = normalizePhotoshoot({ ...fields, styles, id: newRecordId("ps"), status: "planned" });
  validatePhotoshoot(shoot);
  await persistPhotoshoot(shoot);
  allPhotoshoots.push(shoot);
  await ensureOnShootList(shoot.styles, true);
  return shoot;
}

const photoshootWrites = new Map();

/** Apply each edit to the latest saved shoot before writing its styles. */
function savePhotoshootEdit(id, edit) {
  const previous = photoshootWrites.get(id) ?? Promise.resolve();
  const save = previous.catch(() => {}).then(async () => {
    const shoot = getPhotoshootById(id);
    if (!shoot) throw new Error(`Photoshoot ${id} not found.`);
    const merged = normalizePhotoshoot({ ...shoot, ...edit(shoot) });
    validatePhotoshoot(merged);
    await persistPhotoshoot(merged);
    Object.assign(shoot, merged);
    return shoot;
  });
  photoshootWrites.set(id, save);
  return save.finally(() => {
    if (photoshootWrites.get(id) === save) photoshootWrites.delete(id);
  });
}

async function updatePhotoshoot(id, patch) {
  const shoot = await savePhotoshootEdit(id, current => {
    if (!Array.isArray(patch.styles)) return patch;
    // Each check carries over, also onto a set option that has now joined the shoot.
    const members = new Set(patch.styles.map(style => styleKey(style.styleNo, style.color)));
    const next = { ...patch, styles: patch.styles };
    for (const [flag, optionsKey] of Object.entries(SHOOT_STYLE_FLAGS)) {
      const ticked = new Set([...current.styles.filter(style => style[flag]), ...current[optionsKey]]
        .map(style => styleKey(style.styleNo, style.color)));
      next.styles = next.styles.map(style => ({ ...style, [flag]: ticked.has(styleKey(style.styleNo, style.color)) }));
      next[optionsKey] = current[optionsKey].filter(option => !members.has(styleKey(option.styleNo, option.color)));
    }
    return next;
  });
  await ensureOnShootList(shoot.styles, shoot.status === "planned");
  return shoot;
}

function setPhotoshootPhotocards(id, rows, printed) {
  return setPhotoshootFlag(id, rows, "photocard", printed);
}

/**
 * Tick or untick a per-style shoot check (SHOOT_STYLE_FLAGS) on these rows.
 * A set option isn't a shoot member, so its tick lives in the flag's options list.
 */
function setPhotoshootFlag(id, rows, flag, on) {
  const optionsKey = SHOOT_STYLE_FLAGS[flag];
  if (!optionsKey) throw new Error(`Unknown shoot check: ${flag}`);
  const selected = new Map(rows.map(row => [styleKey(row.styleNo, row.color), row]));
  return savePhotoshootEdit(id, shoot => {
    const options = new Map(shoot[optionsKey].map(option => [styleKey(option.styleNo, option.color), option]));
    const styles = shoot.styles.map(style => {
      const key = styleKey(style.styleNo, style.color);
      if (!selected.delete(key)) return style;
      return { ...style, [flag]: on };
    });
    for (const [key, { styleNo, color, setOption }] of selected) {
      if (!setOption) continue;
      if (on) options.set(key, { styleNo, color });
      else options.delete(key);
    }
    return { styles, [optionsKey]: [...options.values()] };
  });
}

/**
 * Add styles to a shoot that already exists — with the pieces of their sets
 * that are waiting and not in a shoot yet, each set kept together. Returns
 * how many were new to it.
 */
async function addStylesToPhotoshoot(id, styles) {
  const shoot = getPhotoshootById(id);
  if (!shoot) throw new Error(`Photoshoot ${id} not found.`);
  if (shoot.status === "complete") return addStylesToCompletePhotoshoot(shoot, styles);
  const before = shoot.styles.length;
  const shootable = withSetMates(styles, s => needsShoot(s.styleNo, s.color) && !getPlannedShootsFor(s.styleNo, s.color).length)
    .filter(s => !isNoShootStyle(s.styleNo, s.color));
  await updatePhotoshoot(id, { styles: arrangeSets([...shoot.styles, ...shootable]) });
  return shoot.styles.length - before;
}

/**
 * Add styles to a shoot that's already complete — they were shot in it after
 * all: each (with its set's pieces still waiting) is recorded as shot on the
 * shoot's completion date, leaves Need to Shoot and any planned shoot.
 * Returns how many were new to it.
 */
async function addStylesToCompletePhotoshoot(shoot, styles) {
  const inShoot = new Set(shoot.styles.map(s => styleKey(s.styleNo, s.color)));
  const added = withSetMates(styles, s => needsShoot(s.styleNo, s.color))
    .filter(s => !isNoShootStyle(s.styleNo, s.color) && !inShoot.has(styleKey(s.styleNo, s.color)));
  if (!added.length) return 0;
  // Shot now, so not waiting in a planned shoot any more.
  await removeFromPlannedShoots(added);
  await recordShotInShoot(shoot, added, () => updatePhotoshoot(shoot.id, { styles: arrangeSets([...shoot.styles, ...added]) }));
  return added.length;
}

/**
 * `styles` were shot in complete `shoot`: into its Complete history on its
 * completion date, `saveShoot` saves the shoot's list, then their Need to
 * Shoot entries are marked shot in it.
 */
async function recordShotInShoot(shoot, styles, saveShoot) {
  const shotAt = shoot.completedAt || new Date().toISOString();
  await ensureOnShootList(styles);
  // The Complete history first: if its table isn't there yet, nothing changes.
  await insertStyleCompletions(styles.map(s => ({
    id: newRecordId("sc"),
    styleNo: s.styleNo,
    color: s.color,
    method: "photoshoot",
    shootId: shoot.id,
    reason: getShootType(s.styleNo, s.color),
    completedAt: shotAt,
  })));
  await saveShoot();
  await saveShootListEntries(styles.map(s => ({
    ...shootList.get(styleKey(s.styleNo, s.color)),
    method: "photoshoot",
    shotShootId: shoot.id,
    shotAt,
  })));
}

/**
 * Take styles out of a shoot. Planned: they stay on Need to Shoot, undecided
 * again (unless another planned shoot still has them). Complete: they weren't
 * shot in it after all — out of its Complete history, and back on Need to
 * Shoot, undecided, unless something else marked them done since.
 */
async function removeStylesFromPhotoshoot(id, styles) {
  const shoot = getPhotoshootById(id);
  if (!shoot) throw new Error(`Photoshoot ${id} not found.`);
  const keys = new Set(styles.map(s => styleKey(s.styleNo, s.color)));
  if (shoot.status === "complete") await deleteShootCompletions(shoot, styles);
  await updatePhotoshoot(id, { styles: shoot.styles.filter(s => !keys.has(styleKey(s.styleNo, s.color))) });
  await releaseShootStyles(shoot, styles);
}

/** Out of a complete shoot's Complete history: `styles` weren't shot in it after all. */
async function deleteShootCompletions(shoot, styles) {
  const keys = new Set(styles.map(s => styleKey(s.styleNo, s.color)));
  const ids = styleCompletions
    .filter(c => c.shootId === shoot.id && keys.has(styleKey(c.styleNo, c.color)))
    .map(c => c.id);
  if (!ids.length) return;
  const res = await requireClient().from("style_completions").delete().in("id", ids);
  if (res.error) throw completionsTableError(res.error);
  styleCompletions = styleCompletions.filter(c => !ids.includes(c.id));
}

/**
 * The Need to Shoot side of `styles` having left a shoot. Complete: back on
 * the list, undecided, unless something else marked them done since.
 * Planned: undecided again unless another planned shoot still has them.
 */
async function releaseShootStyles(shoot, styles) {
  const entries = styles.map(s => shootList.get(styleKey(s.styleNo, s.color)));
  if (shoot.status === "complete") {
    const unshot = entries.filter(e => e && e.shotShootId === shoot.id);
    if (unshot.length) await saveShootListEntries(unshot.map(e => ({ ...e, method: "", shotShootId: "", shotAt: "" })));
    return;
  }
  const undecided = entries
    .filter(e => e && !e.shotShootId && e.method === "photoshoot" && !getPlannedShootsFor(e.styleNo, e.color).length);
  if (undecided.length) await saveShootListEntries(undecided.map(e => ({ ...e, method: "" })));
}

/**
 * Swap a style in a shoot for another colour of it, in the same place — a
 * set's pieces in that colour swap together (those that come in the new one).
 * The new colour leaves any other planned shoot; the old one is released as if
 * removed. In a complete shoot the new colour is recorded as shot instead.
 * Returns the swapped [{ from, to }].
 */
async function swapPhotoshootStyleColor(id, style, toColor) {
  const shoot = getPhotoshootById(id);
  if (!shoot) throw new Error(`Photoshoot ${id} not found.`);
  const setKey = styleSetKey(style.styleNo, style.color);
  const ownKey = styleKey(style.styleNo, style.color);
  const moving = shoot.styles.filter(s => setKey ? styleSetKey(s.styleNo, s.color) === setKey : styleKey(s.styleNo, s.color) === ownKey);
  const pairs = moving
    .map(s => ({ from: { styleNo: s.styleNo, color: s.color }, to: findStyle(s.styleNo, toColor) }))
    .filter(p => p.to)
    .map(p => ({ from: p.from, to: { styleNo: p.to.styleNo, color: p.to.color } }));
  if (!pairs.length) throw new Error(`${style.styleNo} doesn't come in ${toColor}.`);
  const inShoot = new Set(shoot.styles.map(s => styleKey(s.styleNo, s.color)));
  const clash = pairs.find(p => inShoot.has(styleKey(p.to.styleNo, p.to.color)));
  if (clash) throw new Error(`${clash.to.styleNo} ${clash.to.color} is already in this shoot.`);
  const froms = pairs.map(p => p.from);
  const tos = pairs.map(p => p.to);
  const swap = new Map(pairs.map(p => [styleKey(p.from.styleNo, p.from.color), p.to]));
  const styles = arrangeSets(shoot.styles.map(s => swap.get(styleKey(s.styleNo, s.color)) ?? s));
  // In this shoot now, so out of any other planned one (before this one has them).
  await removeFromPlannedShoots(tos);
  if (shoot.status !== "complete") {
    await updatePhotoshoot(id, { styles });
    await releaseShootStyles(shoot, froms);
    return pairs;
  }
  await recordShotInShoot(shoot, tos, async () => {
    await deleteShootCompletions(shoot, froms);
    await updatePhotoshoot(id, { styles });
  });
  await releaseShootStyles(shoot, froms);
  return pairs;
}

/** Take styles out of every planned shoot they're in (CG, or back to undecided). */
async function removeFromPlannedShoots(styles) {
  const keys = new Set(styles.map(s => styleKey(s.styleNo, s.color)));
  for (const shoot of allPhotoshoots.filter(s => s.status === "planned")) {
    const kept = shoot.styles.filter(s => !keys.has(styleKey(s.styleNo, s.color)));
    if (kept.length !== shoot.styles.length) await updatePhotoshoot(shoot.id, { styles: kept });
  }
}

/**
 * Done: every style in it is recorded as shot, and leaves Need to Shoot.
 */
async function completePhotoshoot(id) {
  const shoot = getPhotoshootById(id);
  if (!shoot) throw new Error(`Photoshoot ${id} not found.`);
  const now = new Date().toISOString();
  await ensureOnShootList(shoot.styles);
  // The Complete history first: if its table isn't there yet, nothing changes.
  await insertStyleCompletions(shoot.styles.map(s => ({
    id: newRecordId("sc"),
    styleNo: s.styleNo,
    color: s.color,
    method: "photoshoot",
    shootId: shoot.id,
    reason: getShootType(s.styleNo, s.color),
    completedAt: now,
  })));
  await saveShootListEntries(shoot.styles.map(s => ({
    ...shootList.get(styleKey(s.styleNo, s.color)),
    shotShootId: shoot.id,
    shotAt: now,
  })));
  await updatePhotoshoot(id, { status: "complete", completedAt: now });
  return shoot;
}

/** Undo a completion: its styles need shooting again. */
async function reopenPhotoshoot(id) {
  const shoot = getPhotoshootById(id);
  if (!shoot) throw new Error(`Photoshoot ${id} not found.`);
  const unshot = getShootListEntries()
    .filter(e => e.shotShootId === shoot.id)
    .map(e => ({ ...e, shotShootId: "", shotAt: "" }));
  await saveShootListEntries(unshot);
  // Not shot after all: out of the Complete history. No table yet, nothing to take out.
  const res = await requireClient().from("style_completions").delete().eq("shoot_id", shoot.id);
  if (!res.error) styleCompletions = styleCompletions.filter(c => c.shootId !== shoot.id);
  await updatePhotoshoot(id, { status: "planned", completedAt: "" });
  return shoot;
}

/**
 * Delete a shoot. A completed one's styles are no longer recorded as shot by
 * it, so they go back on the list.
 */
async function deletePhotoshoot(id) {
  const index = allPhotoshoots.findIndex(s => s.id === String(id));
  if (index === -1) throw new Error(`Photoshoot ${id} not found.`);
  const shoot = allPhotoshoots[index];
  if (shoot.status === "complete") await reopenPhotoshoot(shoot.id);
  throwIfError(await requireClient().from("photoshoots").delete().eq("id", shoot.id));
  allPhotoshoots.splice(index, 1);
  return shoot;
}

// ── Banners ──────────────────────────────────────────────────────────────────
//
// The row holds the banner's details; the image itself lives in Supabase
// Storage under <user id>/<banner id>/…, and the row keeps its path.

function normalizeBannerStyle(raw) {
  return {
    styleNo: String(raw?.styleNo ?? "").trim(),
    color: String(raw?.color ?? "").trim(),
  };
}

function normalizePixelSize(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Which platforms a banner runs on, in PLATFORMS order. Accepts the list, or
 * the single `platform` banners were first saved with.
 */
function normalizeBannerPlatforms(raw) {
  const source = Array.isArray(raw?.platforms) && raw.platforms.length ? raw.platforms : [raw?.platform];
  const set = new Set(source);
  return PLATFORM_KEYS.filter(key => set.has(key));
}

function normalizeBanner(raw) {
  return {
    id: String(raw?.id ?? ""),
    type: BANNER_TYPE_KEYS.includes(raw?.type) ? raw.type : BANNER_TYPE_KEYS[0],
    platforms: normalizeBannerPlatforms(raw),
    name: String(raw?.name ?? "").trim(),
    width: normalizePixelSize(raw?.width),
    height: normalizePixelSize(raw?.height),
    imagePath: String(raw?.imagePath ?? ""),
    // Rows with neither a style # nor a colour are just unused form lines.
    styles: (Array.isArray(raw?.styles) ? raw.styles : [])
      .map(normalizeBannerStyle)
      .filter(s => s.styleNo || s.color)
      .slice(0, MAX_BANNER_STYLES),
    updatedAt: String(raw?.updatedAt ?? ""),
  };
}

function bannerRowToInput(row) {
  return {
    id: row.id,
    type: row.banner_type,
    platforms: row.platforms,
    platform: row.platform,
    name: row.name,
    width: row.width,
    height: row.height,
    imagePath: row.image_path,
    styles: row.styles,
    updatedAt: row.updated_at,
  };
}

function bannerToRow(banner) {
  return {
    id: banner.id,
    banner_type: banner.type,
    platforms: banner.platforms,
    name: banner.name,
    width: banner.width || null,
    height: banner.height || null,
    image_path: banner.imagePath,
    styles: banner.styles,
    updated_at: banner.updatedAt,
  };
}

async function persistBanner(banner) {
  throwIfError(await requireClient().from("banners").upsert(bannerToRow(banner)));
}

function getAllBanners() {
  return allBanners;
}

function getBannerById(id) {
  return allBanners.find(b => b.id === String(id)) ?? null;
}

/** "1920 × 600", or "" when the size isn't set. */
function formatBannerSize(banner) {
  return banner?.width && banner?.height ? `${banner.width} × ${banner.height}` : "";
}

/** Public URL of a banner's image, or "" when it has none. */
function getBannerImageUrl(banner) {
  if (!banner?.imagePath || !supabaseClient) return "";
  return supabaseClient.storage.from(BANNER_BUCKET).getPublicUrl(banner.imagePath).data?.publicUrl ?? "";
}

function validateBannerFields(fields) {
  if (!BANNER_TYPE_KEYS.includes(fields.type)) throw new Error("Pick a banner type.");
  if (fields.platforms.length === 0) throw new Error("Pick at least one platform.");
  if (!fields.name) throw new Error("Give the banner a name.");
  if (fields.styles.length > MAX_BANNER_STYLES) {
    throw new Error(`A banner can feature up to ${MAX_BANNER_STYLES} styles.`);
  }
}

function checkBannerFile(file) {
  if (!file) return;
  if (!String(file.type).startsWith("image/")) throw new Error("The banner has to be an image file.");
  if (file.size > MAX_BANNER_FILE_BYTES) {
    throw new Error(`That image is over ${Math.round(MAX_BANNER_FILE_BYTES / 1024 / 1024)} MB.`);
  }
}

/** Upload under the signed-in user's own folder — what the storage policy allows. */
async function uploadBannerImage(bannerId, file) {
  checkBannerFile(file);
  const client = requireClient();
  const userId = await getWorkspaceId(); // the team's folder
  if (!userId) throw new Error("Sign in again to upload images.");

  const ext = (String(file.name).match(/\.([a-z0-9]+)$/i)?.[1] ?? "png").toLowerCase();
  // A fresh name per upload, so a replaced image never serves from cache.
  const path = `${userId}/${bannerId}/${Date.now().toString(36)}.${ext}`;
  throwIfError(await client.storage.from(BANNER_BUCKET).upload(path, file, {
    contentType: file.type,
    upsert: false,
  }));
  return path;
}

/** Best-effort: a leftover file costs a little storage, not correctness. */
async function removeBannerImages(paths) {
  const list = paths.filter(Boolean);
  if (list.length === 0 || !supabaseClient) return;
  try {
    await supabaseClient.storage.from(BANNER_BUCKET).remove(list);
  } catch {
    /* ignored — see above */
  }
}

/** `file` is the image to upload, or null for none yet. */
async function createBanner(fields, file = null) {
  const banner = normalizeBanner({ ...fields, id: newRecordId("bn"), updatedAt: new Date().toISOString() });
  validateBannerFields(banner);
  checkBannerFile(file);

  if (file) banner.imagePath = await uploadBannerImage(banner.id, file);
  try {
    await persistBanner(banner);
  } catch (err) {
    // The row never landed, so the image it would have pointed at goes too.
    await removeBannerImages([banner.imagePath]);
    throw err;
  }
  allBanners.push(banner);
  return banner;
}

/**
 * Merge `patch` into a banner and persist. `image` is a new file to replace
 * the current one, `null` to leave it, or `false` to remove it.
 */
async function updateBanner(id, patch, image = null) {
  const banner = getBannerById(id);
  if (!banner) throw new Error(`Banner ${id} not found.`);
  const merged = normalizeBanner({ ...banner, ...patch, updatedAt: new Date().toISOString() });
  validateBannerFields(merged);
  checkBannerFile(image || null);

  const oldPath = banner.imagePath;
  if (image) merged.imagePath = await uploadBannerImage(banner.id, image);
  else if (image === false) merged.imagePath = "";

  try {
    await persistBanner(merged);
  } catch (err) {
    if (image) await removeBannerImages([merged.imagePath]);
    throw err;
  }
  // Only once the row points at the new image does the old one go.
  if (oldPath && oldPath !== merged.imagePath) await removeBannerImages([oldPath]);

  Object.assign(banner, merged);
  return banner;
}

async function deleteBanner(id) {
  const index = allBanners.findIndex(b => b.id === String(id));
  if (index === -1) throw new Error(`Banner ${id} not found.`);
  throwIfError(await requireClient().from("banners").delete().eq("id", String(id)));
  const [removed] = allBanners.splice(index, 1);
  await removeBannerImages([removed.imagePath]);
  return removed;
}

// ── Notes ────────────────────────────────────────────────────────────────────

/**
 * Notes autosave as they're typed, so this writes the one field rather than
 * re-validating the whole record on every keystroke.
 */
/**
 * Move one campaign task's due date — used when its Mailchimp send time is
 * set, so the calendar shows the day the email actually goes out. Takes the
 * app-wide task id ("cp|<campaign>|<task>"); anything else is left alone.
 */
async function setCampaignTaskDueDate(appTaskId, dueDate) {
  const [prefix, campaignId, taskId] = String(appTaskId).split("|");
  if (prefix !== TASK_ID_PREFIX_CAMPAIGN || !parseYmd(dueDate)) return false;
  const campaign = getCampaignById(campaignId);
  const task = campaign?.tasks.find(t => t.id === taskId);
  if (!task || task.dueDate === dueDate) return false;
  task.dueDate = dueDate;
  await persistCampaign(campaign);
  return true;
}

async function setRecordNotes(type, id, notes) {
  if (type === "campaign") {
    const campaign = getCampaignById(id);
    if (!campaign) throw new Error(`Campaign ${id} not found.`);
    campaign.notes = String(notes ?? "");
    await persistCampaign(campaign);
    return;
  }
  const tradeShow = getTradeShowById(id);
  if (!tradeShow) throw new Error(`Trade show ${id} not found.`);
  tradeShow.notes = String(notes ?? "");
  await persistTradeShow(tradeShow);
}

// ── Task completion ──────────────────────────────────────────────────────────

/**
 * Only completion is stored — the tasks themselves come from each record, so
 * there is no calendar to backfill or migrate.
 */
let completedTaskIds = new Set();

function isTaskComplete(taskId) {
  return completedTaskIds.has(taskId);
}

async function setTaskComplete(taskId, complete) {
  const client = requireClient();
  if (complete) {
    // completed_tasks has no single-column id — its primary key is the
    // (user_id, task_id) pair, so the upsert has to name it explicitly.
    throwIfError(await client.from("completed_tasks").upsert({ task_id: taskId }, { onConflict: "user_id,task_id" }));
    completedTaskIds.add(taskId);
  } else {
    throwIfError(await client.from("completed_tasks").delete().eq("task_id", taskId));
    completedTaskIds.delete(taskId);
  }
  return complete;
}

// ── E-Mail settings (Marketing → E-Mail, js/email.js) ───────────────────────
//
// The saved email templates: one row per template. A file template's row holds
// what you changed on it (its HTML when edited, "" = the file's; links,
// images, products; a new name). A copy ("copy-…", Save copy) is a row only:
// its full HTML, its name, and the folder its relative images come from.
//   { html, name, folder, createdAt, links: { key: url }, images: { key: url },
//     products: { gridKey: [{ sku, style, name, url, image }] } }

const EMAIL_SETTINGS_SQL = `create table if not exists email_settings (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  template_id text not null,
  links jsonb not null default '{}'::jsonb,
  images jsonb not null default '{}'::jsonb,
  products jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, template_id)
);
alter table email_settings add column if not exists images jsonb not null default '{}'::jsonb;
alter table email_settings add column if not exists html text not null default '';
alter table email_settings add column if not exists name text not null default '';
alter table email_settings add column if not exists folder text not null default '';
alter table email_settings add column if not exists created_at timestamptz not null default now();
alter table email_settings enable row level security;
drop policy if exists "email_settings: own rows only" on email_settings;
create policy "email_settings: own rows only" on email_settings
  for all using (user_id = auth.uid()) with check (user_id = auth.uid());`;

let emailSettingsTableReady = true;

/** Saved settings by template id. A missing table says how to make it. */
async function loadEmailSettings() {
  const res = await requireClient().from("email_settings")
    .select("template_id, html, name, folder, created_at, links, images, products");
  emailSettingsTableReady = !res.error;
  if (res.error) {
    throw Object.assign(new Error("Saving needs the email_settings table — copy the SQL and run it in Supabase (SQL Editor), then reload."), { sql: EMAIL_SETTINGS_SQL });
  }
  return new Map(res.data.map(row => [row.template_id, {
    html: row.html ?? "",
    name: row.name ?? "",
    folder: row.folder ?? "",
    createdAt: row.created_at ?? "",
    links: row.links ?? {},
    images: row.images ?? {},
    products: row.products ?? {},
  }]));
}

function requireEmailSettingsTable() {
  if (!emailSettingsTableReady) {
    throw new Error(`Create the email_settings table in Supabase first (SQL Editor):\n\n${EMAIL_SETTINGS_SQL}`);
  }
}

/**
 * Save a template's content. `extra` ({ name, folder }) is for a new copy;
 * left out, the row keeps the name and folder it has (an upsert only writes
 * the columns it's given).
 */
async function saveEmailSettings(templateId, settings, extra = {}) {
  requireEmailSettingsTable();
  throwIfError(await requireClient().from("email_settings").upsert({
    user_id: await getWorkspaceId(),
    template_id: templateId,
    html: settings.html ?? "",
    links: settings.links,
    images: settings.images ?? {},
    products: settings.products,
    ...extra,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,template_id" }));
}

/** A template's name in the list — only the name changes. */
async function renameEmailTemplate(templateId, name) {
  requireEmailSettingsTable();
  throwIfError(await requireClient().from("email_settings").upsert({
    user_id: await getWorkspaceId(),
    template_id: templateId,
    name,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,template_id" }));
}

/** Delete a copy (its row is all there is of it). */
async function deleteEmailTemplate(templateId) {
  requireEmailSettingsTable();
  throwIfError(await requireClient().from("email_settings").delete().eq("template_id", templateId));
}

/**
 * An email image (a new hero …) into the public banners bucket, under the
 * user's own folder like banner images. Returns its public URL — what the
 * email links to, so it has to stay up after the email is sent.
 */
async function uploadEmailImage(templateId, imageKey, file) {
  checkBannerFile(file);
  const client = requireClient();
  const userId = await getWorkspaceId(); // the team's folder
  if (!userId) throw new Error("Sign in again to upload images.");
  const ext = (String(file.name).match(/\.([a-z0-9]+)$/i)?.[1] ?? "jpg").toLowerCase();
  const path = `${userId}/email/${templateId}/${imageKey}-${Date.now().toString(36)}.${ext}`;
  throwIfError(await client.storage.from(BANNER_BUCKET).upload(path, file, { contentType: file.type, upsert: false }));
  return client.storage.from(BANNER_BUCKET).getPublicUrl(path).data?.publicUrl ?? "";
}
