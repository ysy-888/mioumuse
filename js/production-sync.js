/**
 * The production sheets (2026 and 2027), read by themselves from Google
 * (PRODUCTION_SHEET_URLS) and taken together.
 *
 * Once Google is connected (header menu → Connect Google), the app reads the
 * sheet when it loads and every PRODUCTION_SYNC_EVERY_MS while a tab is open
 * and in view. The sheet decides which samples a colour has: PP1–PP3 (a date
 * in a PP column — PP4 counts as PP3) and TOP (a date in a TOP column);
 * SHOW stays N41's. It overrides ticks made by hand, and the sample status
 * follows (the best: TOP, SHOW, PP). Each colour that changes is posted to
 * the bell (Samples). The month tabs only — not the COMPANY ones. This is
 * the only way the sheet comes in (there's no file import).
 *
 * The sheet: a tab per month; each PO a block of rows, Style # and PO # in
 * merged cells down the block, one colour per row ("COCOA BEAN\n#CA049" — the
 * code after the line break is dropped). Columns are found by their headings
 * (STYLE #, PO#, COLOR, PP1…, TOP 1…) wherever the heading row is; merged
 * cells are filled in from their top cell first.
 *
 * A row matches a style by Style # (with or without a trailing ST, or a
 * reorder's -RE3) and colour, compared on letters and digits only (DK.OLIVE =
 * DK OLIVE). When the colour doesn't match, the PO # is looked up in the N41
 * POs: a PO line for that style with the same (or nearly the same) colour
 * settles it.
 *
 * One run at a time across this browser's tabs; an error is posted once, not
 * every run, until the next run works.
 */

// ── Reading the sheet ────────────────────────────────────────────────────────

const prodKey = s => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The heading row's columns (by letter), or null when this row isn't one. */
function findProductionColumns(row) {
  const heads = Object.entries(row).map(([col, v]) => [col, String(v ?? "").toUpperCase().replace(/\s+/g, "")]);
  const find = re => heads.find(([, h]) => re.test(h))?.[0];
  const style = find(/^STYLE(#|NO\.?|NUMBER)?$/);
  const po = find(/^P\.?O\.?(#|NO\.?|NUMBER)?$/);
  const color = find(/^COLOU?RS?$/);
  if (!style || !po || !color) return null;
  // The TOP 1 comment-in date, kept as the TOP's date for its tooltip.
  const top = find(/^TOP1.*IN/) ?? find(/^TOP1/);
  // Every PP1–PP4 and TOP 1–4 column (sample in, comments out): a date in
  // any of them means that sample is in.
  const pps = heads.flatMap(([col, h]) => {
    const m = /^PP([1-9])/.exec(h);
    return m ? [{ col, n: Number(m[1]) }] : [];
  });
  const tops = heads.flatMap(([col, h]) => (/^TOP[1-9]/.test(h) ? [col] : []));
  return { style, po, color, top, pps, tops };
}

/** Whether a PP / TOP cell says the sample is in: a date ("10/1\nAC" counts). */
function productionSampleIn(value) {
  if (typeof value === "number") return value > 20000; // a day number
  return /^\s*\d{1,2}\/\d{1,2}/.test(String(value ?? ""));
}

/** The "… COMPANY" tabs (1월 COMPANY …) aren't read — only the month tabs. */
function isProductionTabSkipped(name) {
  return /COMPANY/i.test(String(name ?? ""));
}

/** "A", "B", … "Z", "AA" — a column's letters from its index (0 = A). */
function productionColumnLetter(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/**
 * Every colour row of the month tabs, from readGoogleWorkbook (js/google.js):
 * [{ sheet, rowNo, styleNo, poNo, color, topDate, ppIn, topIn }] — ppIn the
 * highest PP with a date (PP4 counts as the app's last, PP3), topIn whether
 * any TOP column has one.
 */
function parseProductionWorkbook(book) {
  return (book.sheets ?? []).filter(tab => !isProductionTabSkipped(tab.title)).flatMap(tab => {
    const grid = (tab.values ?? []).map(row => [...(row ?? [])]);
    (tab.merges ?? []).forEach(m => {
      const top = grid[m.s.r]?.[m.s.c];
      if (top === undefined || top === "") return;
      for (let r = m.s.r; r <= m.e.r; r++) {
        grid[r] ??= [];
        for (let c = m.s.c; c <= m.e.c; c++) if (grid[r][c] === undefined || grid[r][c] === "") grid[r][c] = top;
      }
    });
    const out = [];
    let cols = null;
    grid.forEach((cells, i) => {
      const r = {};
      cells.forEach((v, c) => { r[productionColumnLetter(c)] = v ?? ""; });
      const heading = findProductionColumns(r);
      if (heading) { cols = heading; return; }
      if (!cols) return; // above the heading row
      const styleNo = String(r[cols.style] ?? "").toUpperCase().replace(/\s+/g, "");
      const rawPo = r[cols.po];
      const poNo = typeof rawPo === "number" ? String(Math.round(rawPo)) : String(rawPo ?? "").trim();
      const color = String(r[cols.color] ?? "").split(/\r?\n/)[0].replace(/#\S*/g, " ").replace(/\s+/g, " ").trim().toUpperCase();
      if (!styleNo || !color || !/\d/.test(styleNo)) return; // blank rows, totals, notes
      const ppIn = Math.min(3, Math.max(0, ...cols.pps.filter(p => productionSampleIn(r[p.col])).map(p => p.n)));
      const topIn = cols.tops.some(col => productionSampleIn(r[col]));
      const topDate = cols.top ? poExcelDate(r[cols.top]) : ""; // js/purchase-orders.js
      out.push({ sheet: tab.title, rowNo: i + 1, styleNo, poNo, color, topDate, ppIn, topIn });
    });
    return out;
  });
}

/** How alike two strings are, 0–1 (edit distance over the longer length). */
function prodSimilarity(a, b) {
  if (!a || !b) return 0;
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return 1 - d[b.length] / Math.max(a.length, b.length);
}

/** The style record a sheet row is about, or null. */
function matchProductionRow(row) {
  const styleNo = getPoStyleColors(row.styleNo).length ? row.styleNo : row.styleNo.replace(/-.*$/, "");
  const colours = getPoStyleColors(styleNo); // js/purchase-orders.js: also without a trailing ST
  if (!colours.length) return null;
  const want = prodKey(row.color);
  const exact = colours.find(s => prodKey(s.color) === want);
  if (exact) return exact;
  // The N41 POs: this PO's lines for the style — the same colour, or one
  // spelled almost the same (CREAM/BACL → CREAM/BLACK).
  const base = styleNo.replace(/ST$/, "");
  const best = getAllPoLines()
    .filter(l => l.poNo === row.poNo && l.styleNo.replace(/ST$/, "") === base)
    .map(l => ({ l, score: prodSimilarity(prodKey(l.color), want) }))
    .sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < 0.75) return null;
  return colours.find(s => prodKey(s.color) === prodKey(best.l.color)) ?? null;
}

/**
 * The sheet's samples per colour — the sheet decides: [{ style, ppSamples,
 * topSample, topDate, topPo, was: { ppSamples, topSample, sampleStatus },
 * status }] for each matched colour whose PP count or TOP differs from
 * what's saved. A colour on several rows (reorders, two months) has what any
 * of them has. Colours not on the sheet are left alone.
 */
function planProductionSampleSync(rows) {
  const byStyle = new Map();
  let unmatched = 0;
  rows.forEach(row => {
    const style = matchProductionRow(row);
    if (!style) { unmatched += 1; return; }
    const key = styleKey(style.styleNo, style.color);
    const t = byStyle.get(key) ?? { style, ppSamples: 0, topSample: false, topDate: "", topPo: "" };
    t.ppSamples = Math.max(t.ppSamples, row.ppIn);
    t.topSample ||= row.topIn;
    if (row.topDate && row.topDate > t.topDate) { t.topDate = row.topDate; t.topPo = row.poNo; }
    byStyle.set(key, t);
  });
  const changes = [...byStyle.values()]
    .filter(t => t.ppSamples !== (t.style.ppSamples ?? 0) || t.topSample !== Boolean(t.style.topSample))
    .map(t => ({
      ...t,
      was: { ppSamples: t.style.ppSamples ?? 0, topSample: Boolean(t.style.topSample), sampleStatus: t.style.sampleStatus },
      status: withSampleStatus({ ...t.style, ppSamples: t.ppSamples, topSample: t.topSample }).sampleStatus,
    }))
    .sort((a, b) => a.style.styleNo.localeCompare(b.style.styleNo) || a.style.color.localeCompare(b.style.color));
  return { rows: rows.length, colours: byStyle.size, unmatched, changes };
}

// ── Syncing ──────────────────────────────────────────────────────────────────

const PRODUCTION_SYNC_EVERY_MS = 15 * 60 * 1000;
const PRODUCTION_SYNC_KEY = "crm.productionSync.v1"; // { lastRun, lastError }
/** More changes than this in one run: one summary instead of one each. */
const PRODUCTION_SYNC_NOTIFY_EACH = 15;

let productionSyncRunning = false;

function readProductionSyncState() {
  try {
    return JSON.parse(localStorage.getItem(PRODUCTION_SYNC_KEY) || "{}") ?? {};
  } catch {
    return {};
  }
}

function writeProductionSyncState(patch) {
  try {
    localStorage.setItem(PRODUCTION_SYNC_KEY, JSON.stringify({ ...readProductionSyncState(), ...patch }));
  } catch { /* private window: runs a little more often, that's all */ }
}

/** "PP1–PP2" for 2, "PP1" for 1, "no PP" for 0. */
function productionPpText(n) {
  return n > 1 ? `PP1–PP${n}` : n === 1 ? "PP1" : "no PP";
}

/** "J8042 GREY: PP1–PP2 in (was PP1), TOP in · status TOP (was PP)" */
function productionChangeText(t) {
  const parts = [];
  if (t.ppSamples !== t.was.ppSamples) {
    parts.push(t.ppSamples ? `${productionPpText(t.ppSamples)} in (was ${productionPpText(t.was.ppSamples)})` : `PP cleared (was ${productionPpText(t.was.ppSamples)})`);
  }
  if (t.topSample !== t.was.topSample) parts.push(t.topSample ? "TOP in" : "TOP cleared");
  const status = getSampleStatusLabel(t.status) || "none";
  const was = getSampleStatusLabel(t.was.sampleStatus) || "none";
  return `${t.style.styleNo} ${t.style.color}: ${parts.join(", ")} · status ${status}${status !== was ? ` (was ${was})` : ""}`;
}

/**
 * Every sheet's colour rows together (PRODUCTION_SHEET_URLS). Any sheet that
 * can't be read, or has no Style # / PO# / COLOR rows, fails the whole run —
 * a missing sheet would otherwise clear the samples only it had.
 */
async function readProductionRows() {
  const books = await Promise.all(PRODUCTION_SHEET_URLS.map(url => readGoogleWorkbook(url)));
  return books.flatMap(book => {
    const rows = parseProductionWorkbook(book);
    if (!rows.length) throw new Error(`no Style # / PO# / COLOR columns with rows were found in ${book.title || "a sheet"}`);
    return rows;
  });
}

/**
 * Read the sheets and save what's new. { force } runs now, even if another
 * tab ran it a moment ago (the menu's Sync now). Quiet when there's nothing
 * new; returns how many colours changed.
 */
async function syncProductionSheet({ force = false } = {}) {
  if (productionSyncRunning || !PRODUCTION_SHEET_URLS.length) return 0;
  const state = readProductionSyncState();
  if (!force && state.lastRun && Date.now() - state.lastRun < PRODUCTION_SYNC_EVERY_MS - 30 * 1000) return 0;
  const status = googleStatus ?? (await refreshGoogleStatus());
  if (!status?.connected) {
    if (force) showIndicator("Connect Google first (header menu → Connect Google).", "error");
    return 0;
  }
  productionSyncRunning = true;
  writeProductionSyncState({ lastRun: Date.now() });
  try {
    const rows = await readProductionRows();
    const { changes } = planProductionSampleSync(rows);
    if (changes.length) {
      await saveStyleSampleFlags(changes.map(t => ({ styleNo: t.style.styleNo, color: t.style.color, ppSamples: t.ppSamples, topSample: t.topSample, topDate: t.topDate, topPo: t.topPo })));
      const plural = `${changes.length} colour${changes.length === 1 ? "" : "s"}`;
      if (changes.length <= PRODUCTION_SYNC_NOTIFY_EACH) {
        changes.forEach(t => notify({ msg: `Samples: ${productionChangeText(t)}`, type: "success", category: "samples", toast: false }));
        notify({ msg: `Production sheet: samples updated for ${plural}`, type: "success", category: "samples" });
      } else {
        const some = changes.slice(0, 5).map(t => `${t.style.styleNo} ${t.style.color}`).join(", ");
        notify({ msg: `Production sheet: samples updated for ${plural} — ${some} and ${changes.length - 5} more`, type: "success", category: "samples" });
      }
      refreshPoDependentViews(); // js/purchase-orders.js: Styles, POs, shoots and the pane
      if (getCurrentAppView() === "needToShoot" && typeof renderNeedTable === "function") renderNeedTable();
    } else if (force) {
      showIndicator("Production sheet: nothing new.");
    }
    writeProductionSyncState({ lastError: "" });
    return changes.length;
  } catch (err) {
    const msg = `Production sheet sync failed: ${err.message || err}`;
    // Once per new problem, not every 15 minutes.
    if (force || readProductionSyncState().lastError !== msg) notify({ msg, type: "error", category: "samples" });
    writeProductionSyncState({ lastError: msg });
    return 0;
  } finally {
    productionSyncRunning = false;
  }
}

/** After the app's data has loaded: now, then on a timer and on coming back to the tab. */
function startProductionSync() {
  syncProductionSheet();
  setInterval(() => {
    if (document.visibilityState === "visible") syncProductionSheet();
  }, 60 * 1000);
}

function initProductionSync() {
  document.getElementById("headerMenuSyncProduction")?.addEventListener("click", () => {
    closeHeaderMenu();
    syncProductionSheet({ force: true });
  });
}
