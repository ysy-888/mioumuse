/**
 * The ATS report (Import N41 Data): N41's ATS report (.xls / .xlsx) → each style's stock figures.
 *
 * Row 1 holds the headings. F (style) and G (color) find the Style # + Color
 * in the Styles database; K onhand, L wip, M onorder and N ats are saved as
 * OH / WIP / OO / ATS, and total_inv_qty as Inv Qty (js/store.js
 * saveStyleAts). The ATS report is where all the stock figures come from;
 * style information is the Style Master's (js/style-import.js). Columns are
 * found by their headings, with F, G, K–N as the fallback (Inv Qty has none:
 * without its heading, Inv Qty is left as it is). Colours are compared on letters
 * and digits only (DK.OLIVE = DK OLIVE). Rows for styles that aren't in the
 * database are skipped; styles not in the report keep what they had.
 *
 * Shown on Magento → Products beside each item (js/magento.js). Picked in
 * menu ⋮ → Import N41 Data (js/n41-import.js).
 */

const ATS_HEADINGS = { style: ["style"], color: ["color"], oh: ["onhand", "oh"], wip: ["wip"], oo: ["onorder", "oo"], ats: ["ats"] };
const ATS_FALLBACK = { style: "F", color: "G", oh: "K", wip: "L", oo: "M", ats: "N" };
const ATS_SYNC_TASK = "n41-magento-inventory-sync";

const atsKey = s => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** [{ styleNo, color, oh, wip, oo, ats }] from the report's first sheet. */
function parseAtsReport(workbook) {
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: "A", raw: true, defval: "" });
  const head = rows[0] ?? {};
  const cols = {};
  Object.entries(ATS_HEADINGS).forEach(([field, names]) => {
    cols[field] = Object.keys(head).find(c => names.includes(String(head[c]).trim().toLowerCase())) ?? ATS_FALLBACK[field];
  });
  if (String(head[cols.style] ?? "").trim().toLowerCase() !== "style" || String(head[cols.ats] ?? "").trim().toLowerCase() !== "ats") {
    throw new Error("That isn't N41's ATS report — expected style, color, onhand, wip, onorder and ats headings in row 1.");
  }
  const invCol = Object.keys(head).find(c => String(head[c]).trim().toLowerCase() === "total_inv_qty");
  const num = v => (v === "" || v === null || isNaN(Number(v)) ? null : Number(v));
  return rows.slice(1).map(r => ({
    styleNo: String(r[cols.style] ?? "").trim().toUpperCase(),
    color: String(r[cols.color] ?? "").trim().toUpperCase(),
    oh: num(r[cols.oh]), wip: num(r[cols.wip]), oo: num(r[cols.oo]), ats: num(r[cols.ats]),
    ...(invCol ? { invQty: num(r[invCol]) } : {}),
  })).filter(r => r.styleNo);
}

/** A style's Inv Qty is kept as text ("" = none); the report's as a number. */
const atsInvChanged = r => "invQty" in r && (r.style.invQty ?? "") !== (r.invQty == null ? "" : String(r.invQty));

/** Which rows match a style, which don't, and how many figures change. */
function planAtsImport(rows) {
  const matched = new Map();
  const unmatched = [];
  rows.forEach(r => {
    const want = atsKey(r.color);
    const style = findStyle(r.styleNo, r.color) ?? getStyleColors(r.styleNo).find(s => atsKey(s.color) === want);
    if (!style) { unmatched.push(r); return; }
    matched.set(styleKey(style.styleNo, style.color), { ...r, styleNo: style.styleNo, color: style.color, style });
  });
  const list = [...matched.values()];
  const changed = list.filter(r => ["oh", "wip", "oo", "ats"].some(k => r.style[k] !== r[k]) || atsInvChanged(r));
  return { rows: rows.length, list, changed, unmatched };
}

/** Read and check the ATS report: rows only, matched against the styles when saved. */
async function readAtsFile(file) {
  await loadSheetJs(); // js/style-import.js
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array" });
  const rows = parseAtsReport(workbook);
  if (!rows.length) throw new Error("No style rows found in the ATS report.");
  return rows;
}

/**
 * Save the report's figures for the colours that are in the Styles database
 * (planned now, so styles the Style Master just added match). A summary back.
 */
async function saveAtsRows(rows, onProgress, fileName) {
  if (getBackgroundTask(ATS_SYNC_TASK)) {
    throw new Error("Magento is still syncing the previous ATS report. You can import this report after it finishes.");
  }
  const plan = planAtsImport(rows);
  if (!plan.list.length) throw new Error("None of the ATS report's Style # + Colors are in the Styles database.");
  const changedStyles = plan.list.filter(row => row.ats !== row.style.ats)
    .map(({ styleNo, color }) => ({ styleNo, color }));
  const history = plan.changed.map(row => ({
    style: { styleNo: row.styleNo, color: row.color, description: row.style.description },
    diffs: ["oh", "wip", "oo", "ats", "invQty"].flatMap(key => {
      if (!(key in row)) return [];
      const from = key === "invQty" ? numOrNull(row.style[key]) : row.style[key] ?? null;
      return from === row[key] ? [] : [{ key, from, to: row[key] }];
    }),
  })).filter(entry => entry.diffs.length);
  const atsAt = await saveStyleAts(plan.list, onProgress);
  try {
    await saveStyleImportRecord({
      fileName: fileName ? `N41 ATS · ${fileName}` : "N41 ATS",
      total: plan.rows, unchanged: plan.list.length - history.length, added: [], changed: history,
    });
  } catch (err) {
    notify({ msg: `N41 ATS saved. Update history could not be recorded: ${err.message}`, type: "error", category: "inventory" });
  }
  if (getCurrentAppView() === "magento" && typeof renderMgProducts === "function") renderMgProducts();
  if (getCurrentAppView() === "styles" && typeof applyStyleFilters === "function") applyStyleFilters({ keepShown: true });
  const skipped = plan.unmatched.length ? `, ${plan.unmatched.length.toLocaleString()} not in Styles skipped` : "";
  const summary = `ATS: ${plan.list.length.toLocaleString()} colours (${plan.changed.length.toLocaleString()} changed${skipped})`;
  const task = startBackgroundTask({ key: ATS_SYNC_TASK, title: "Syncing N41 ATS to Magento", category: "inventory" });
  void syncAtsToMagento(atsAt, changedStyles, task).then(
    msg => task.finish({ msg }),
    err => task.finish({ msg: `N41 ATS saved. Magento sync incomplete: ${err.message}`, type: "error" }),
  );
  return summary;
}

async function syncAtsToMagento(atsAt, changedStyles, task) {
  task.update({ msg: "Matching the saved N41 ATS report to Magento inventory…" });
  const { targets, skipped, removed } = await callMagento("n41InventoryPlan", { atsAt, changedStyles });
  task.update({ msg: "Syncing Magento inventory…", total: targets.length });
  const errors = [];
  const verified = new Set();
  const changedSkus = new Set();
  for (let from = 0; from < targets.length; from += 100) {
    const batches = [targets.slice(from, from + 50), targets.slice(from + 50, from + 100)].filter(batch => batch.length);
    const results = await Promise.allSettled(batches.map(batch => callMagento("n41InventoryBatch", { targets: batch })));
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        for (const { sku } of batches[index]) errors.push({ sku, error: result.reason.message });
        return;
      }
      for (const item of result.value.items) if (item.changed) changedSkus.add(item.sku);
      result.value.items.forEach(item => verified.add(item.sku));
      errors.push(...result.value.errors);
    });
    task.update({ completed: Math.min(from + 100, targets.length) });
  }
  await saveMgAtsSnapshot(atsAt, targets.filter(target => verified.has(target.sku)), removed);
  if (verified.size) {
    task.update({ msg: "Checking Magento Salable Qty for the affected SKUs…" });
    // Retry reads only. A new order after a write must never trigger a top-up.
    let pending = targets.filter(t => verified.has(t.sku));
    for (const delay of [0, 2000, 5000]) {
      if (!pending.length) break;
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      await checkMgIndexedAts(pending.map(t => t.sku));
      pending = pending.filter(t => !mgFreshSalable.has(t.sku) || mgSalable.get(t.sku) !== t.packs);
    }
    const zeros = pending.filter(t => t.packs > 0 && mgFreshSalable.has(t.sku) && mgSalable.get(t.sku) === 0);
    for (let i = 0; i < zeros.length; i += 20) {
      const skus = zeros.slice(i, i + 20).map(t => t.sku);
      task.update({ msg: "Matching zero salable balances to N41 ATS…" });
      const repaired = await callMagento("n41RepairZero", { atsAt, skus });
      for (const item of repaired) if (item.quantity !== item.packs) changedSkus.add(item.sku);
      await checkMgIndexedAts(skus);
    }
    for (const { sku, packs } of targets) {
      if (!verified.has(sku)) continue;
      const actual = mgFreshSalable.has(sku) ? mgSalable.get(sku) : null;
      if (actual !== packs) errors.push({ sku, error: `Expected ${packs} salable packs, Magento returned ${actual ?? "unknown"}.` });
    }
  }
  const changed = changedSkus.size;
  if (targets.length) void loadMgIndex({ force: true });
  if (errors.length) {
    if (errors.length > 3 && typeof downloadCsv === "function") {
      downloadCsv("Magento ATS errors " + atsAt, ["SKU", "Error"], errors.map(e => [e.sku, e.error]));
    }
    const details = errors.slice(0, 3).map(({ sku, error }) => `${sku} (${error})`).join(", ");
    throw new Error(`${changed.toLocaleString()} updated. ${errors.length.toLocaleString()} errors. ${details}`);
  }
  const held = skipped.missingAts + skipped.ambiguous;
  return `Magento: ${changed.toLocaleString()} updated, ${(targets.length - changed).toLocaleString()} already matched${held ? `, ${held.toLocaleString()} without a usable match in this import` : ""}`;
}
