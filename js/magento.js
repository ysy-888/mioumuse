/**
 * Magento — the store's catalog, read and edited live.
 *
 * Nothing here is kept in Supabase: every list comes straight from Magento
 * through the `magento` Edge Function (supabase/functions/magento), which
 * holds the store's token. A catalog can run to tens of thousands of
 * products, so Magento does the filtering, sorting and paging; the app asks
 * for one page at a time.
 *
 * Two sub-views:
 *   Products   — filter by status, category, type and visibility from the
 *                column headers' funnels (js/column-filter.js — several
 *                values at once); search SKU or name; sort by a column
 *                header's label; flip Status right in
 *                the table; tick rows to enable / disable / add to or remove
 *                from a category in one go; click a row to edit it in the pane.
 *   Categories — the category tree, with product counts; rename, switch
 *                active on or off, or jump to its products.
 */

const MG_FUNCTION = "magento";
const MG_PAGE_SIZES = [25, 50, 100, 200];

const MG_STATUS = { 1: "Enabled", 2: "Disabled" };
const MG_VISIBILITY = { 1: "Not visible individually", 2: "Catalog", 3: "Search", 4: "Catalog, Search" };
const MG_TYPES = {
  simple: "Simple",
  configurable: "Configurable",
  virtual: "Virtual",
  bundle: "Bundle",
  grouped: "Grouped",
  downloadable: "Downloadable",
};

/** Columns the header sorts by (Magento's names live in the Edge Function). */
// Stock and N41 columns sort here (js/magento-availability.js MG_LOCAL_COLS).
const MG_SORTABLE = new Set(["name", "sku", "type", "price", "status", "visibility", "updatedAt",
  "n41Avail", "n41Inv", "n41Oh", "n41Wip", "n41Oo", "n41Ats", "n41AtsPacks", "qty", "salableQty", "stockStatus", "preOrderDate"]);

let mgSubview = "products";
let mgLoadedOnce = false;
/** null until asked; then { connected, mediaUrl, currency, … } or { error }. */
let mgStore = null;
let mgCategories = [];
let mgCategoryById = new Map();
/** Color's choices [{ value, label }] — the option id is what's saved. */
let mgColorOptions = [];
/** Product counts per value, { status: { "1": n }, type: {…}, visibility: {…} } — null if unknown. */
let mgFacets = null;

/**
 * What's asked of Magento. status / type / visibility / categoryId are the
 * header filters' ticked keys: null = not filtered, [] = nothing ticked.
 */
/** Products open sorted by name, A–Z. */
const MG_DEFAULT_SORT = { sort: "name", dir: "ASC" };

let mgQuery = { page: 1, pageSize: 50, ...MG_DEFAULT_SORT, search: "", status: null, type: null, visibility: null, categoryId: null };

/** The header filters, by column, and the mgQuery field each one sets. */
const MG_HEADER_FILTERS = { status: "status", type: "type", visibility: "visibility", categories: "categoryId" };
let mgPage = { items: [], total: 0 };
let mgLoading = false;
let mgError = "";
/** Each request gets a number; an answer to an older one is ignored. */
let mgRequestSeq = 0;

/** Ticked products, by SKU. Kept across pages so a selection can span several. */
let mgSelected = new Set(); // product IDs, never SKUs
const mgSelectionProducts = new Map();
const mgDuplicateSkus = new Set();
const mgProductKey = p => String(p.id ?? p.sku);
function rememberMgProducts(items) {
  const idsBySku = new Map();
  for (const p of items) {
    mgSelectionProducts.set(mgProductKey(p), p);
    if (!idsBySku.has(p.sku)) idsBySku.set(p.sku, new Set());
    idsBySku.get(p.sku).add(mgProductKey(p));
  }
  // Include records seen on other pages.
  for (const p of mgSelectionProducts.values()) {
    if (idsBySku.has(p.sku)) idsBySku.get(p.sku).add(mgProductKey(p));
  }
  for (const [sku, ids] of idsBySku) if (ids.size > 1) mgDuplicateSkus.add(sku);
}
function mgSelectedSkus() {
  return [...new Set([...mgSelected].map(id => mgSelectionProducts.get(id)?.sku).filter(Boolean))];
}
function mgRequireUniqueSku(sku) {
  if (!mgDuplicateSkus.has(sku)) return true;
  showIndicator(`${sku} has multiple product IDs. Use the row's Magento link to edit the exact record.`, "error");
  return false;
}

/** The product in the pane: what Magento has (`saved`) and the edit in progress (`draft`). */
let mgPane = null;
/** sku → Salable Qty: kept apart from the rows, as it arrives after them. */
const mgSalable = new Map();
let mgSalableWarned = false;
/** A table redraw held back while a Qty is being typed. */
let mgTableRenderWaiting = false;

/** The helper version this app expects (HELPER_VERSION in supabase/functions/magento). */
const MG_HELPER_VERSION = "2026-12-08.2";

/** Per action, the last call's timing: { roundTripMs, totalMs, authMs, magentoCalls, magentoMs, slowest… }. */
const mgTimings = {};
let mgHelperWarned = false;

/** Notes where a call's time went, and warns once if the helper is older than the app. */
function noteMgTiming(action, timing, roundTripMs) {
  mgTimings[action] = { ...(timing ?? {}), roundTripMs: Math.round(roundTripMs) };
  if (mgHelperWarned) return;
  const version = timing?.version ?? "";
  if (version !== MG_HELPER_VERSION) {
    mgHelperWarned = true;
    showIndicator(`The Magento helper in Supabase is out of date (${version || "an older version"}; the app needs ${MG_HELPER_VERSION}) — paste the latest supabase/functions/magento/index.ts into Edge Functions → magento and Deploy.`, "error");
  }
}

async function callMagento(action, params = {}) {
  const skuWrites = new Set(["update", "photoAdd", "photoUpdate", "photoReorder", "photoDelete", "groupReorder"]);
  if (skuWrites.has(action) && mgDuplicateSkus.has(params.sku)) {
    throw new Error(`${params.sku} has multiple product IDs. Edit the exact record through its Magento link.`);
  }
  if (action === "groupAdd" && params.assignments?.some(a => mgDuplicateSkus.has(a.sku) || mgDuplicateSkus.has(a.groupSku))) {
    throw new Error("A product or matching group has duplicate SKUs. Edit the exact product ID in Magento.");
  }
  if (action === "bulk" && params.skus?.some(sku => mgDuplicateSkus.has(sku))) {
    throw new Error("The selection includes duplicate SKUs. Edit those product IDs in Magento.");
  }
  if (!supabaseClient) throw new Error("Supabase isn't configured.");
  const started = performance.now();
  const { data, error } = await supabaseClient.functions.invoke(MG_FUNCTION, {
    body: { action, ...params },
  });
  if (error) {
    // The function's own message, when it sent one.
    let message = error.message || "Couldn't reach Magento.";
    try {
      const body = await error.context?.json?.();
      if (body?.error || body?.message || body?.msg) message = body.error || body.message || body.msg;
      if (body) noteMgTiming(action, body.timing, performance.now() - started);
    } catch {
      /* keep the generic message */
    }
    if (/Failed to send a request|not found/i.test(message) && !/Magento/.test(message)) {
      message = "The Magento helper isn't set up yet — deploy the magento Edge Function.";
    }
    // The app is newer than the helper running in Supabase.
    if (/^Unknown action/.test(message)) {
      message = `The Magento helper in Supabase is out of date (it doesn't know "${action}") — paste the latest supabase/functions/magento/index.ts into Edge Functions → magento and Deploy.`;
    }
    const status = error.context?.status;
    if (status === 504 || status === 546) message = "The Magento request timed out. Some changes may already have saved; refresh before retrying.";
    else if (/non-2xx/.test(message)) message = `Magento helper request failed (HTTP ${status || "unknown"}, ${action}).`;
    const err = new Error(message);
    err.status = status;
    throw err;
  }
  noteMgTiming(action, data?.timing, performance.now() - started);
  if (["cancelOrders", "reconcileClosedOrders", "shipOrder"].includes(action)) invalidateMgN41OrderIndex();
  return data?.data;
}

/** "1.8s" / "240ms". */
function formatMgMs(ms) {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

/**
 * Where the last page's time went — on hover over the product count:
 * the whole wait, Magento's share (and how many calls), the sign-in check.
 */
function describeMgPageTiming(action) {
  const t = mgTimings[action];
  if (!t) return "";
  const parts = [`Loaded in ${formatMgMs(t.roundTripMs)}`];
  if (t.magentoCalls !== undefined) {
    parts.push(`Magento: ${t.magentoCalls} call${t.magentoCalls === 1 ? "" : "s"}, ${formatMgMs(t.magentoMs)}${t.magentoCalls > 1 ? ` (slowest ${formatMgMs(t.slowestMs)}: ${t.slowest})` : ""}`);
    parts.push(`sign-in check: ${formatMgMs(t.authMs)}`);
    parts.push(`helper ${t.version}`);
  }
  return parts.join("\n");
}

// ── Formatting ───────────────────────────────────────────────────────────────

function formatMgPrice(value) {
  if (value === null || value === undefined || value === "") return EMPTY_DISPLAY;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: mgStore?.currency || "USD" }).format(Number(value));
  } catch {
    return Number(value).toFixed(2);
  }
}

function formatMgQty(product) {
  // A grouped style has no qty of its own — left blank.
  if (product.type === "grouped") return "";
  if (product.qty === null || product.qty === undefined) return EMPTY_DISPLAY;
  return String(Number.isInteger(product.qty) ? product.qty : product.qty.toFixed(2));
}

/** Magento's Stock Status — set on its own, so it can disagree with the qty. */
function mgStockStatusText(product) {
  if (product.inStock === null || product.inStock === undefined) return "";
  return product.inStock ? "In Stock" : "Out of Stock";
}

/** The table's Stock Status: a dropdown in the status colours. Not known yet: blank. */
function createMgStockControl(product) {
  if (!mgStockStatusText(product)) {
    return Object.assign(document.createElement("span"), { textContent: EMPTY_DISPLAY });
  }
  const select = document.createElement("select");
  select.className = `mg-stock-select ${product.inStock ? "is-in" : "is-out"}`;
  select.setAttribute("aria-label", `Stock Status for ${product.sku}`);
  select.append(new Option("In Stock", "true"), new Option("Out of Stock", "false"));
  select.value = String(product.inStock);
  select.disabled = mgDuplicateSkus.has(product.sku);
  select.addEventListener("change", () => saveMgTableStock(product, { inStock: select.value === "true" }, select));
  return select;
}

/** The table's Qty: a number box. Enter or clicking away saves, Esc undoes. */
function createMgQtyInput(product) {
  const input = document.createElement("input");
  input.type = "number";
  input.className = "mg-qty-input";
  input.min = "0";
  input.step = "any";
  input.value = String(product.qty);
  input.disabled = mgDuplicateSkus.has(product.sku);
  input.setAttribute("aria-label", `Qty for ${product.sku}`);
  const save = () => {
    const unchanged = input.value.trim() === "" || Number(input.value) === product.qty;
    if (input.disabled) return;
    if (unchanged) {
      input.value = String(product.qty);
      if (mgTableRenderWaiting) renderMgProducts();
      return;
    }
    saveMgTableStock(product, { qty: Number(input.value) }, input);
  };
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") save();
    if (e.key === "Escape") {
      e.stopPropagation(); // not the pane's Esc
      input.value = String(product.qty);
      input.blur();
    }
  });
  input.addEventListener("blur", save);
  return input;
}

/** Stock changed from the table: saved at once, with what it changes redrawn. */
async function saveMgTableStock(product, changes, control) {
  if (!mgRequireUniqueSku(product.sku)) return;
  control.disabled = true;
  control.blur();
  try {
    const saved = applyMgGroups(await callMagento("update", { sku: product.sku, changes }));
    Object.assign(product, pickMgSummary(saved));
    recordMgSalable(product.sku, saved.salableQty ?? null);
    absorbMgProduct(product);
    forgetMgSkuList();
    if (mgPane?.saved.sku === product.sku) {
      Object.keys(changes).forEach(field => {
        mgPane.saved[field] = saved[field];
        mgPane.draft[field] = saved[field];
      });
    }
    showIndicator(`${product.sku} saved to Magento`, "success");
  } catch (err) {
    showIndicator(err.message || "Couldn't save the stock.", "error");
  }
  control.disabled = false;
  refreshMgAvailability();
}

/** Magento's "2026-10-20 14:03:11" (UTC) as MM/DD/YY. */
function formatMgDate(value) {
  if (!value) return EMPTY_DISPLAY;
  return formatMdy(String(value).slice(0, 10));
}

function getMgImageUrl(product) {
  if (!product.image || product.image === "no_selection" || !mgStore?.mediaUrl) return "";
  return `${mgStore.mediaUrl}${product.image.startsWith("/") ? "" : "/"}${product.image}`;
}

function getMgCategoryName(id) {
  return mgCategoryById.get(String(id))?.name ?? `#${id}`;
}

function getMgCategoryPath(id) {
  return mgCategoryById.get(String(id))?.path ?? `Category #${id}`;
}

// ── Loading ──────────────────────────────────────────────────────────────────

/** Store info and categories — needed by every list, loaded once per visit. */
async function loadMagentoBasics() {
  try {
    mgStore = await callMagento("status");
  } catch (err) {
    mgStore = { error: err.message || "Couldn't reach Magento." };
  }
  renderMgConnection();
  if (mgStore.error) return false;
  try {
    mgCategories = await callMagento("categories");
  } catch (err) {
    showIndicator(err.message || "Couldn't load Magento categories.", "error");
    mgCategories = [];
  }
  mgCategoryById = new Map(mgCategories.map(c => [c.id, c]));
  renderMgCategoryControls();
  // What exists, for the header filters; Color's choices for the pane; and
  // the groups imported from Magento's export (js/magento-groups.js).
  const [facets, colors] = await Promise.all([
    callMagento("facets").catch(() => null),
    callMagento("colorOptions").catch(err => ({ options: [], problem: err.message })),
    loadMagentoGroups(),
  ]);
  mgFacets = facets ?? null;
  mgColorOptions = colors?.options ?? [];
  renderMgColorOptions();
  // No names means the Color column would show option numbers — say why.
  if (colors?.problem) showIndicator(colors.problem, "error");
  return true;
}

function renderMgColorOptions() {
  const select = document.getElementById("mgPaneColor");
  select?.replaceChildren(new Option("No color", ""), ...mgColorOptions.map(o => new Option(o.label, o.value)));
  const field = document.getElementById("mgPaneColorField");
  if (field) field.hidden = mgColorOptions.length === 0;
}

async function loadMagentoProducts() {
  if (mgStore?.error) return;
  const seq = ++mgRequestSeq;
  // A header filter with nothing ticked matches nothing — no need to ask.
  if (Object.values(MG_HEADER_FILTERS).some(field => mgQuery[field]?.length === 0)) {
    mgLoading = false;
    mgError = "";
    mgPage = { items: [], total: 0 };
    renderMgProducts();
    return;
  }
  mgLoading = true;
  mgError = "";
  renderMgProducts();
  try {
    // Availability and flags aren't Magento filters — those pages are picked
    // here (js/magento-availability.js).
    const page = hasMgClientFilter() ? await loadMgClientFilteredPage() : await callMagento("products", { ...mgQuery, ...mgStockParams() });
    if (seq !== mgRequestSeq) return;
    // Stock from the catalog when the page came without it (mgStockParams).
    rememberMgProducts(page.items);
    page.items.forEach(p => absorbMgProduct(applyMgGroups(mgIndex && p.qty === null && p.inStock === null ? fillMgStockFromIndex(p) : p)));
    mgPage = page;
  } catch (err) {
    if (seq !== mgRequestSeq) return;
    mgError = err.message || "Couldn't load products.";
    mgPage = { items: [], total: 0 };
  }
  mgLoading = false;
  renderMgProducts();
  loadMgSalable(seq, mgPage.items);
}

/**
 * Salable Qty is a call per product, so it comes after the page shows. Grouped
 * items have none. Not allowed or not there: the column stays blank, once said.
 */
async function loadMgSalable(seq, items) {
  const skus = [...new Set(items.filter(p => p.type !== "grouped" && !mgDuplicateSkus.has(p.sku)
    && !mgFreshSalable.has(p.sku)).map(p => p.sku))];
  if (!skus.length) return;
  try {
    // Storefront availability also applies to products outside the N41 report.
    const indexed = skus.filter(sku => mgAtsTargets.has(sku));
    const others = skus.filter(sku => !mgAtsTargets.has(sku));
    for (let i = 0; i < others.length; i += MG_SALABLE_BATCH) {
      const batch = others.slice(i, i + MG_SALABLE_BATCH);
      const { quantities } = await callMagento("salableQty", { skus: batch });
      if (seq !== mgRequestSeq) return;
      for (const sku of batch) if (!mgFreshSalable.has(sku)) recordMgSalable(sku, quantities[sku]);
      forgetMgSkuList();
    }
    if (indexed.length) await checkMgIndexedAts(indexed);
    if (seq !== mgRequestSeq) return;
    renderMgProducts();
    renderMgAvailControls();
  } catch {
    // The rest of the table is fine without it.
  }
}

function warnMgSalable(problem) {
  if (mgSalableWarned) return;
  mgSalableWarned = true;
  showIndicator(`Couldn't read ATS (Salable Qty): ${problem}`, "error");
}

function formatMgSalable(product) {
  const value = product.type === "grouped" ? null : mgSalable.get(product.sku);
  return value === null || value === undefined ? EMPTY_DISPLAY : value.toLocaleString();
}

/** ATS (Salable Qty): green above 0, red at 0 or below. */
function createMgAtsCell(product) {
  const el = document.createElement("span");
  // A Grouped item: blank. 0: a dash.
  if (product.type === "grouped") return el;
  const value = mgSalable.get(product.sku);
  const comparison = mgAtsComparison(product);
  el.title = comparison.message;
  el.textContent = comparison.state === "mismatch" && typeof value === "number" ? value.toLocaleString() : value === 0 ? EMPTY_DISPLAY : formatMgSalable(product);
  if (comparison.state === "mismatch") el.className = "mg-ats is-mismatch";
  else if (typeof value === "number" && value !== 0) el.className = `mg-ats ${value > 0 ? "is-pos" : "is-neg"}`;
  return el;
}

/** First visit loads everything; later visits keep what's on screen. */
async function enterMagentoView() {
  renderMagentoSubview();
  // Orders / Customers load on their own (js/magento-sales.js).
  if (isMgSalesView()) enterMgSales(mgSubview);
  else if (mgSubview === "events") enterMgEvents(); // js/magento-events.js
  if (mgLoadedOnce) return;
  mgLoadedOnce = true;
  await reloadMagento({ refreshCatalog: false });
}

/** Everything again — the header's Refresh button, and after bulk changes. */
async function reloadMagento({ refreshCatalog = true } = {}) {
  mgLoading = true;
  renderMgProducts();
  renderMgCategoriesTable();
  // The catalog in brief, for availability: started right away, alongside
  // everything else (last time's answer shows meanwhile).
  forgetMgSkuList();
  restoreMgIndexCache();
  const index = !refreshCatalog && mgIndexIsFull()
    ? loadMgAtsSnapshot().then(() => {
      refreshMgAvailability();
      void refreshMgChangedOrderAts();
    }).catch(err => { mgAtsCheck.problem = err.message; renderMgAvailControls(); })
    : loadMgIndex({ force: true });
  const ok = await loadMagentoBasics();
  if (!ok) {
    mgLoading = false;
    renderMgProducts();
    renderMgCategoriesTable();
    return;
  }
  renderMgCategoriesTable();
  // Orders and customers already shown come again too.
  reloadMgSales();
  if (mgEvents.loaded) loadMgEvents();
  await loadMagentoProducts();
  await index;
}

// ── Toolbar ──────────────────────────────────────────────────────────────────

function renderMgConnection() {
  const el = document.getElementById("mgConnection");
  if (!el) return;
  el.replaceChildren();
  el.classList.toggle("is-error", Boolean(mgStore?.error));
  if (!mgStore) return;
  if (mgStore.error) {
    el.textContent = "Not connected";
    el.title = mgStore.error;
    return;
  }
  const link = document.createElement("a");
  link.href = mgStore.baseUrl || mgStore.adminUrl;
  link.target = "_blank";
  link.rel = "noopener";
  link.textContent = (mgStore.baseUrl || mgStore.adminUrl || "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  link.title = "Open the store";
  el.appendChild(link);
}

/** "Women / Tops / Tees" options, indented by depth. */
function mgCategoryOptions() {
  return mgCategories.map(c => {
    const option = new Option(`${"  ".repeat(Math.max(c.level - 1, 0))}${c.name}`, c.id);
    option.title = c.path;
    return option;
  });
}

function renderMgCategoryControls() {
  const add = document.getElementById("mgBulkAddCategory");
  if (add) add.replaceChildren(new Option("Add to category…", ""), ...mgCategoryOptions());
  const remove = document.getElementById("mgBulkRemoveCategory");
  if (remove) remove.replaceChildren(new Option("Remove from category…", ""), ...mgCategoryOptions());
}

/**
 * The toolbar's quick filters mirror the header filters: All / Enabled /
 * Disabled the Status one, All / Grouped / Simple the Type one.
 */
function syncMgFilterButtons() {
  // A button is lit when its filter holds exactly its value; "All" when unfiltered.
  const sync = (selector, attr, selected) => {
    document.querySelectorAll(`${selector} .filter-btn`).forEach(btn => {
      const key = btn.dataset[attr];
      btn.classList.toggle("active", key ? selected?.length === 1 && selected[0] === key : selected === null);
    });
  };
  sync("#mgStatusFilters", "status", mgQuery.status);
  sync("#mgTypeFilters", "type", mgQuery.type);
  // Products / Categories live in the header's Magento menu now.
  syncAppNav();
}

/** The header's Magento menu → Products or Categories. */
function showMagentoSubview(view) {
  if (getCurrentAppView() !== "magento") {
    mgSubview = view;
    switchAppView("magento");
    return;
  }
  if (mgSubview === view || !closeMagentoPane({ force: false })) return;
  mgSubview = view;
  renderMagentoSubview();
  if (mgSubview === "categories") renderMgCategoriesTable();
  else if (isMgSalesView()) enterMgSales(mgSubview); // js/magento-sales.js
  else if (mgSubview === "events") enterMgEvents(); // js/magento-events.js
  else renderMgProducts();
}

function renderMagentoSubview() {
  const view = mgSubview;
  const products = view === "products";
  // Keep the header search active while removing the empty Categories toolbar row.
  document.getElementById("magentoToolbar")?.classList.toggle("mg-toolbar-categories", view === "categories");
  const show = {
    mgProductControls: products,
    mgOrderControls: view === "orders",
    mgCustomerControls: view === "customers",
    mgEventControls: view === "events",
    mgProductsWrap: products,
    mgCategoriesWrap: view === "categories",
    mgOrdersWrap: view === "orders",
    mgCustomersWrap: view === "customers",
    mgEventsWrap: view === "events",
    mgPager: view !== "events", // Categories: the picked category's products (renderMgCatPager)
    // Groups are about products only.
    mgGroupsStatus: products,
  };
  Object.entries(show).forEach(([id, visible]) => {
    const el = document.getElementById(id);
    if (el) el.hidden = !visible;
  });
  const search = document.getElementById("mgSearchInput");
  if (search) {
    search.placeholder = {
      products: "Search SKU or name",
      categories: "Search Style # / Color",
      orders: "Search order #, name, email or company",
      customers: "Search name, email or company",
      events: "Search events",
    }[view];
    search.value = products ? mgQuery.search : view === "categories" ? mgCatProductSearch : view === "events" ? mgEventsQuery.search : MG_SALES[view].query.search;
    syncHeaderSearch();
  }
  if (!products) closeMagentoPane();
  // An order or customer pane belongs to its own list.
  if (mgSalesPane && mgSalesPane.kind !== view && !(isMgSalesView() && mgSalesPane.back)) closeMgSalesPane();
  if (products) renderMgPager();
  else if (isMgSalesView()) renderMgSalesPager(view);
  syncMgFilterButtons();
  updateMgCounter();
}

function updateMgCounter() {
  const counter = document.getElementById("mgRowCounter");
  if (!counter) return;
  if (isMgSalesView()) {
    const { text, title } = describeMgSalesCount(mgSubview);
    counter.textContent = text;
    counter.title = title;
    return;
  }
  if (mgSubview === "events") {
    counter.textContent = describeMgEventsCount();
    counter.title = "";
    return;
  }
  if (mgSubview === "categories") {
    const n = visibleMgCategories().length;
    counter.textContent = n === 1 ? "1 category" : `${n.toLocaleString()} categories`;
  } else if (mgLoading && !mgPage.items.length) {
    counter.textContent = "— products";
  } else {
    const n = mgPage.total;
    counter.textContent = n === 1 ? "1 product" : `${n.toLocaleString()} products`;
  }
  // Hover: where the last page's time went (and the SKU list's, for
  // Available / Flagged).
  counter.title = mgSubview === "categories" ? "" : [
    describeMgPageTiming("products"),
    hasMgClientFilter() && mgTimings.skuList ? `Matching SKUs — ${describeMgPageTiming("skuList")}` : "",
  ].filter(Boolean).join("\n\n");
}

/** Any filter change starts again from page 1. */
function setMgQuery(changes) {
  mgQuery = { ...mgQuery, ...changes, page: changes.page ?? 1 };
  syncMgFilterButtons();
  loadMagentoProducts();
}

/** Ask Magento again with whatever the header filters now hold. */
function applyMgHeaderFilters() {
  const changes = {};
  Object.entries(MG_HEADER_FILTERS).forEach(([col, field]) => {
    changes[field] = getColumnFilterSelection("mgProductsTable", col);
  });
  setMgQuery(changes);
}

/** Set header filters from code — `{ status: ["1"], categories: null }` — then reload. */
function setMgHeaderFilters(selections) {
  Object.entries(selections).forEach(([col, keys]) => setColumnFilterSelection("mgProductsTable", col, keys));
  applyMgHeaderFilters();
}

/**
 * The choices in each header filter — only values some product actually
 * has, with how many. Counts come from Magento (facets, categories). Should
 * the counts be unavailable, every value is offered rather than none.
 */
function mgHeaderFilterOptions(col) {
  const fromMap = (map, counts) => Object.entries(map)
    .map(([key, label]) => ({ key, label, count: counts ? counts[key] ?? 0 : null }))
    .filter(o => o.count === null || o.count > 0);
  if (col === "status") return fromMap(MG_STATUS, mgFacets?.status);
  if (col === "type") return fromMap(MG_TYPES, mgFacets?.type);
  if (col === "visibility") return fromMap(MG_VISIBILITY, mgFacets?.visibility);
  return mgCategories.filter(c => c.productCount > 0).map(c => ({
    key: c.id,
    label: `${"   ".repeat(Math.max(c.level - 1, 0))}${c.name}${c.isActive ? "" : " (inactive)"}`,
    count: c.productCount,
  }));
}

// ── Products table ───────────────────────────────────────────────────────────

function createMgStatusSwitch(product, { onSaved = null } = {}) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mg-status-switch";
  const paint = () => {
    const on = product.status === 1;
    btn.classList.toggle("is-on", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.innerHTML = `<span class="mg-switch-track" aria-hidden="true"><span class="mg-switch-knob"></span></span><span class="mg-switch-label">${on ? "Enabled" : "Disabled"}</span>`;
    btn.title = on ? "Disable and mark Out of Stock" + (product.type === "grouped" ? "" : "; set Qty to 0") : "Enable and mark In Stock" + (product.type === "grouped" ? "" : "; set Qty to 99");
  };
  paint();
  btn.disabled = mgDuplicateSkus.has(product.sku);
  btn.addEventListener("click", async () => {
    if (!mgRequireUniqueSku(product.sku)) return;
    const next = product.status === 1 ? 2 : 1;
    btn.disabled = true;
    btn.classList.add("is-saving");
    try {
      const saved = await callMagento("update", { sku: product.sku, changes: { status: next, inStock: next === 1, ...(product.type === "grouped" ? {} : { qty: next === 1 ? 99 : 0 }) } });
      Object.assign(product, pickMgSummary(applyMgGroups(saved)));
      recordMgSalable(product.sku, saved.salableQty ?? null);
      // Enabling or disabling can change what's available — this row's
      // group and items included — so the table is redrawn.
      absorbMgProduct(product);
      forgetMgSkuList();
      renderMgProducts();
      renderMgAvailControls();
      if (mgPane?.saved.sku === product.sku) {
        for (const field of ["status", "inStock", ...(product.type === "grouped" ? [] : ["qty"])]) {
          mgPane.saved[field] = saved[field];
          mgPane.draft[field] = saved[field];
        }
        renderMagentoPane();
      }
      showIndicator(`${product.sku} ${next === 1 ? "enabled" : "disabled"}`, "success");
      paint();
      refreshStyleMgViews();
      onSaved?.();
    } catch (err) {
      showIndicator(err.message || "Couldn't change the status.", "error");
    } finally {
      btn.disabled = false;
      btn.classList.remove("is-saving");
    }
  });
  return btn;
}

/** The list's fields out of a full product, to update a row in place. */
function pickMgSummary(p) {
  const { id, sku, name, type, color, colorId, childSkus, groupSource, groupSku, unlinkedGroup, price, specialPrice, status, visibility, categoryIds, qty, inStock, image, urlKey, preOrderDate, prepack, prepackCode, createdAt, updatedAt } = p;
  return { id, sku, name, type, color, colorId, childSkus, groupSource, groupSku, unlinkedGroup, price, specialPrice, status, visibility, categoryIds, qty, inStock, image, urlKey, preOrderDate, prepack, prepackCode, createdAt, updatedAt };
}

/**
 * The page's rows in display order, each with its part in a group:
 * "parent" (a Grouped item), "child" (one of its Simple items, placed right
 * under it), "last" (its final Simple item), or null. Only while Type isn't
 * filtered — with a Type filter on, the list is shown just as sorted. A
 * Simple item whose Grouped item is on another page stays where it sorts.
 */
function arrangeMgRows(items) {
  // Sorted by a figure (OH, Qty…): just as sorted, items not pulled under their groups.
  if (mgQuery.type !== null || isMgLocalSort()) return items.map(product => ({ product, role: null }));
  const bySku = new Map();
  items.forEach(p => {
    if (!bySku.has(p.sku)) bySku.set(p.sku, []);
    bySku.get(p.sku).push(p);
  });
  const underParent = new Set();
  items.forEach(p => {
    if (p.type === "grouped") (p.childSkus ?? []).forEach(sku => {
      for (const child of bySku.get(sku) ?? []) {
        if (child.type !== "grouped") underParent.add(mgProductKey(child));
      }
    });
  });
  const rows = [];
  const placed = new Set();
  items.forEach(p => {
    const id = mgProductKey(p);
    if (placed.has(id) || underParent.has(id)) return;
    placed.add(id);
    if (p.type !== "grouped") {
      rows.push({ product: p, role: null });
      return;
    }
    const children = [...new Map((p.childSkus ?? []).flatMap(sku => bySku.get(sku) ?? [])
      .filter(child => child.type !== "grouped" && !placed.has(mgProductKey(child)))
      .map(child => [mgProductKey(child), child])).values()];
    rows.push({ product: p, role: children.length ? "parent" : "solo" });
    children.forEach((child, i) => {
      placed.add(mgProductKey(child));
      rows.push({ product: child, role: i === children.length - 1 ? "last" : "child" });
    });
  });
  return rows;
}

/**
 * Name, plus — for a Grouped item — how many Simple items it has; a Simple
 * item shown under its Grouped item gets a connector instead.
 */
function createMgNameCell(product, role) {
  const wrap = document.createElement("span");
  wrap.className = "mg-name-cell";
  const heading = document.createElement("span");
  heading.className = "mg-name-heading";
  const pills = document.createElement("span");
  pills.className = "mg-name-pills";
  if (role === "child" || role === "last") {
    const branch = document.createElement("span");
    branch.className = "mg-group-branch";
    branch.setAttribute("aria-hidden", "true");
    heading.appendChild(branch);
    wrap.classList.add("has-group-branch");
  }
  const text = document.createElement("span");
  text.className = "mg-name-text";
  text.title = product.name || product.sku;
  mountSearchHighlightedText(text, product.name);
  heading.appendChild(text);
  if (mgDuplicateSkus.has(product.sku)) {
    const warning = document.createElement("span");
    warning.className = "mg-unlinked-flag";
    warning.textContent = "Duplicate SKU";
    heading.appendChild(warning);
  }
  const atsCheck = mgAtsComparison(product);
  if (["pack-missing", "pack-ambiguous"].includes(atsCheck.state)) {
    const flag = document.createElement("span");
    flag.className = "mg-unlinked-flag";
    flag.textContent = "Check pack";
    flag.title = atsCheck.message;
    pills.appendChild(flag);
  }
  if (product.type === "grouped") heading.appendChild(createMgChildCount(product));
  if (product.unlinkedGroup && isMgFlagged(product.sku)) pills.appendChild(createMgUnlinkedFlag(product));
  const admin = createMgAdminIcon("products", product.id, "Open in Magento");
  if (admin) heading.appendChild(admin);
  wrap.appendChild(heading);
  if (pills.childElementCount) wrap.appendChild(pills);
  return wrap;
}

function createMgChildCount(product) {
  const n = product.childSkus?.length ?? 0;
  const badge = document.createElement("span");
  badge.className = "mg-child-count" + (n ? "" : " is-empty");
  badge.textContent = String(n);
  // The words and SKUs on hover — and, for a group the import doesn't have
  // yet, that disabled items may be missing (Magento's API leaves them out).
  const words = n === 1 ? "1 simple item" : `${n} simple items`;
  const note = product.groupSource === "api" ? "\n(From Magento's API — disabled items aren't listed. Import groups to see them.)" : "";
  badge.title = n ? `${words}:\n${product.childSkus.join("\n")}${note}` : `No simple items in this group${note}`;
  badge.setAttribute("aria-label", words);
  return badge;
}

/** A Simple item whose SKU matches a group it isn't in on Magento. */
function createMgUnlinkedFlag(product) {
  const flag = document.createElement("button");
  flag.type = "button";
  flag.className = "mg-unlinked-flag";
  flag.textContent = `Not in ${product.unlinkedGroup}`;
  flag.title = `This SKU matches group ${product.unlinkedGroup}, but it isn't in that group on Magento (as of the imported export).`;
  flag.title += " Click to add this product to the group.";
  flag.addEventListener("click", event => {
    event.stopPropagation();
    addMgMatchingGroups([product.sku]);
  });
  return flag;
}

/** The product type as a coloured label — each type its own colour (crm.css). */
function createMgTypePill(type) {
  const pill = document.createElement("span");
  pill.className = "mg-type-pill";
  pill.dataset.type = type;
  pill.textContent = MG_TYPES[type] ?? type ?? EMPTY_DISPLAY;
  return pill;
}

function createMgThumb(product) {
  const wrap = document.createElement("span");
  wrap.className = "mg-thumb";
  const markMissing = () => {
    wrap.classList.add("is-empty");
    if (mgAvailableNoPicture(product.sku, product)) {
      wrap.classList.add("is-available-missing");
      wrap.textContent = "?";
      wrap.title = "Available on the webstore, but no picture";
      wrap.setAttribute("aria-label", wrap.title);
    }
  };
  const url = getMgImageUrl(product);
  if (!url) {
    markMissing();
    return wrap;
  }
  const img = document.createElement("img");
  img.src = url;
  img.alt = "";
  img.loading = "lazy";
  img.addEventListener("error", () => {
    mgImageFailures.set(product.sku, product.image);
    img.remove();
    markMissing();
    renderMgAvailControls();
  });
  wrap.appendChild(img);
  return wrap;
}

function createMgCategoryChips(product) {
  const wrap = document.createElement("span");
  wrap.className = "mg-cat-chips";
  const ids = product.categoryIds ?? [];
  if (!ids.length) {
    wrap.textContent = EMPTY_DISPLAY;
    wrap.classList.add("is-empty");
    return wrap;
  }
  // Every category, wrapping onto more lines when they don't fit.
  ids.forEach(id => {
    const chip = document.createElement("span");
    chip.className = "mg-cat-chip";
    chip.textContent = getMgCategoryName(id);
    chip.title = getMgCategoryPath(id);
    wrap.appendChild(chip);
  });
  return wrap;
}

// ── N41 figures: the Style Master's Available and the ATS report ─────────────
//
// A Simple item's SKU is STYLE#-COLOR (or STYLE#ST-COLOR); a Grouped item
// shows nothing in these columns.

const MG_N41_QTY = { n41Inv: "invQty", n41Oh: "oh", n41Wip: "wip", n41Oo: "oo", n41Ats: "ats" };

/** The Styles database colours behind a product: one for an item, all of them for a group. */
function mgProductStyles(product) {
  const sku = String(product.sku ?? "").trim().toUpperCase();
  if (product.type === "grouped") return getPoStyleColors(sku);
  const color = String(product.color ?? "").trim().toUpperCase();
  if (color && sku.endsWith(`-${color}`)) {
    const style = findStyle(sku.slice(0, -color.length - 1), color) ?? findStyle(sku.slice(0, -color.length - 1).replace(/ST$/, ""), color);
    if (style) return [style];
  }
  // No colour to go by: try each dash as the split.
  for (let i = sku.indexOf("-"); i > 0; i = sku.indexOf("-", i + 1)) {
    const styleNo = sku.slice(0, i);
    const c = sku.slice(i + 1);
    const style = findStyle(styleNo, c) ?? findStyle(styleNo.replace(/ST$/, ""), c);
    if (style) return [style];
  }
  return [];
}

function createMgN41AvailPill(product) {
  if (product.type === "grouped") return null;
  const style = mgProductStyles(product)[0];
  return style?.availableDate ? createAvailablePill(style.availableDate, style) : null;
}

/** The item's figure; blank for a Grouped item, "–" for 0 or before the ATS report is imported. */
function formatMgN41Qty(product, field) {
  if (product.type === "grouped") return "";
  const value = numOrNull(mgProductStyles(product)[0]?.[field]); // Inv Qty is kept as text
  return value === null || value === 0 ? EMPTY_DISPLAY : value.toLocaleString();
}

function refreshMgProductGroups() {
  mgPage.items.filter(p => p.type === "grouped").forEach(applyMgGroups);
  mgPage.items.forEach(applyMgGroups);
}

/** Match the Available pill; unknown availability never gets a highlight. */
function isMgAvailableSimple(product) {
  return product.type === "simple" && mgAvailability(product.sku).available === true;
}

function renderMgProducts() {
  updateMgCounter();
  renderMgPager();
  const tbody = document.getElementById("mgProductsBody");
  if (!tbody) return;
  // Not under someone typing a Qty: Salable Qty can arrive at any moment.
  mgTableRenderWaiting = Boolean(document.activeElement?.matches(".mg-qty-input:not(:disabled)"));
  if (mgTableRenderWaiting) return;
  const cols = [...document.querySelectorAll("#mgProductsTable thead th[data-col]")].map(th => th.dataset.col);
  const message = text => {
    tbody.innerHTML = `<tr class="state-row"><td colspan="${cols.length}">${escapeHtml(text)}</td></tr>`;
  };

  if (mgStore?.error) return message(mgStore.error);
  if (mgError) return message(mgError);
  if (mgLoading && !mgPage.items.length) return message("Loading products…");
  if (!mgPage.items.length) {
    const filtered = mgQuery.search || hasMgClientFilter() || Object.values(MG_HEADER_FILTERS).some(field => mgQuery[field]);
    return message(filtered ? "No products match the current filters." : "No products in Magento yet.");
  }

  setActiveSearchQuery(mgQuery.search.toLowerCase());
  // A pane or catalog check can refresh live links after these row objects were loaded.
  // Register any new parent evidence first, then recalculate every child's flags.
  refreshMgProductGroups();
  rememberMgProducts(mgPage.items);
  const rows = arrangeMgRows(mgPage.items).map(({ product, role }) => {
    const tr = document.createElement("tr");
    tr.className = "clickable-row";
    tr.dataset.sku = product.sku;
    tr.dataset.productId = mgProductKey(product);
    if (mgPane && mgProductKey(mgPane.saved) === mgProductKey(product)) tr.classList.add("is-open");
    // Name and SKU go grey when the product isn't showing on the webstore
    // (not just when it's disabled); while that's still unknown, they don't.
    if (mgAvailability(product.sku).available === false) tr.classList.add("mg-row-unavailable");
    tr.classList.toggle("mg-row-available", isMgAvailableSimple(product));
    if (role) tr.classList.add(`mg-group-${role}`);
    cols.forEach(col => {
      const td = document.createElement("td");
      td.dataset.col = col;
      if (col === "select") td.appendChild(createMgCheckbox(product));
      else if (col === "image") td.appendChild(createMgThumb(product));
      else if (col === "status") td.appendChild(createMgStatusSwitch(product));
      else if (col === "categories") td.appendChild(createMgCategoryChips(product));
      else if (col === "name") td.appendChild(createMgNameCell(product, role));
      else if (col === "color") mountSearchHighlightedText(td, product.color || EMPTY_DISPLAY);
      else if (col === "sku") {
        td.className = "mg-sku";
        mountSearchHighlightedText(td, product.sku);
      } else if (col === "type") td.appendChild(createMgTypePill(product.type));
      else if (col === "price") {
        td.className = "mg-num";
        td.textContent = formatMgPrice(product.price);
        if (product.specialPrice !== null) {
          const sp = document.createElement("span");
          sp.className = "mg-special-price";
          sp.textContent = formatMgPrice(product.specialPrice);
          sp.title = "Special price";
          td.append(" ", sp);
        }
      } else if (col === "qty") {
        td.className = "mg-num";
        if (product.type === "grouped" || product.qty === null || product.qty === undefined) td.textContent = formatMgQty(product);
        else td.appendChild(createMgQtyInput(product));
      } else if (col === "salableQty") {
        td.className = "mg-num";
        td.appendChild(createMgAtsCell(product));
      } else if (col === "stockStatus") td.appendChild(createMgStockControl(product));
      else if (col === "preOrderDate") td.textContent = formatMgDate(product.preOrderDate);
      else if (col === "available") { if (product.type !== "grouped") td.appendChild(createMgAvailCell(product)); }
      else if (col === "n41Avail") {
        const pill = createMgN41AvailPill(product);
        if (pill) td.appendChild(pill);
      } else if (MG_N41_QTY[col]) {
        td.className = "mg-num";
        td.textContent = formatMgN41Qty(product, MG_N41_QTY[col]);
      } else if (col === "n41AtsPacks") {
        td.className = "mg-num";
        const target = mgN41PackTarget(product.sku, product.type);
        if (target) td.textContent = target.packs.toLocaleString();
      }
      else if (col === "visibility") td.textContent = MG_VISIBILITY[product.visibility] ?? EMPTY_DISPLAY;
      else if (col === "updatedAt") td.textContent = formatMgDate(product.updatedAt);
      if (col === "name" && product.name) td.title = product.name;
      tr.appendChild(td);
    });
    return tr;
  });
  tbody.replaceChildren(...rows);
  tbody.closest("table")?.classList.toggle("is-loading", mgLoading);
  syncMgSelectionUi();
}

function renderMgPager() {
  // Product refreshes also run while Orders/Customers are open. Never replace their controls.
  if (mgSubview !== "products") return;
  const pager = document.getElementById("mgPager");
  if (!pager) return;
  const { total } = mgPage;
  const pages = Math.max(Math.ceil(total / mgQuery.pageSize), 1);
  if (!total) {
    pager.replaceChildren();
    return;
  }
  const from = (mgQuery.page - 1) * mgQuery.pageSize + 1;
  const to = Math.min(mgQuery.page * mgQuery.pageSize, total);

  const info = document.createElement("span");
  info.className = "mg-pager-info";
  info.textContent = `${from.toLocaleString()}–${to.toLocaleString()} of ${total.toLocaleString()}`;

  const btn = (label, page, disabled, title) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn";
    b.textContent = label;
    b.title = title;
    b.disabled = disabled || mgLoading;
    b.addEventListener("click", () => setMgQuery({ page }));
    return b;
  };

  const pageLabel = document.createElement("span");
  pageLabel.className = "mg-pager-page";
  pageLabel.textContent = `Page ${mgQuery.page.toLocaleString()} of ${pages.toLocaleString()}`;

  const size = document.createElement("select");
  size.className = "form-input mg-pager-size";
  size.setAttribute("aria-label", "Products per page");
  MG_PAGE_SIZES.forEach(n => size.appendChild(new Option(`${n} per page`, n)));
  size.value = String(mgQuery.pageSize);
  size.addEventListener("change", () => setMgQuery({ pageSize: Number(size.value) }));

  pager.replaceChildren(
    info,
    btn("« First", 1, mgQuery.page <= 1, "First page"),
    btn("‹ Prev", mgQuery.page - 1, mgQuery.page <= 1, "Previous page"),
    pageLabel,
    btn("Next ›", mgQuery.page + 1, mgQuery.page >= pages, "Next page"),
    btn("Last »", pages, mgQuery.page >= pages, "Last page"),
    size,
  );
}

/**
 * Cycle: ascending → descending → back to the default (Name, A–Z). Name
 * itself just flips between A–Z and Z–A.
 */
function sortMgProductsBy(col) {
  if (!MG_SORTABLE.has(col)) return;
  if (mgQuery.sort !== col) {
    mgQuery.sort = col;
    mgQuery.dir = "ASC";
  } else if (mgQuery.dir === "ASC") {
    mgQuery.dir = "DESC";
  } else if (col === MG_DEFAULT_SORT.sort) {
    mgQuery.dir = "ASC";
  } else {
    Object.assign(mgQuery, MG_DEFAULT_SORT);
  }
  syncMgSortHeaders();
  setMgQuery({});
}

function syncMgSortHeaders() {
  document.querySelectorAll("#mgProductsTable thead th[data-col]").forEach(th => {
    th.classList.remove("sorted-asc", "sorted-desc");
    if (th.dataset.col === mgQuery.sort) th.classList.add(mgQuery.dir === "ASC" ? "sorted-asc" : "sorted-desc");
  });
}

// ── Selection and bulk changes ───────────────────────────────────────────────

function createMgCheckbox(product) {
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "row-select";
  cb.checked = mgSelected.has(mgProductKey(product));
  cb.setAttribute("aria-label", `Select ${product.sku}`);
  cb.addEventListener("change", () => {
    if (cb.checked) mgSelected.add(mgProductKey(product)); else mgSelected.delete(mgProductKey(product));
    syncMgSelectionUi();
  });
  return cb;
}

function syncMgSelectionUi() {
  const all = document.getElementById("mgSelectAll");
  if (all) {
    const onPage = mgPage.items.filter(p => mgSelected.has(mgProductKey(p))).length;
    all.checked = onPage > 0 && onPage === mgPage.items.length;
    all.indeterminate = onPage > 0 && onPage < mgPage.items.length;
  }
  const bar = document.getElementById("mgSelectionBar");
  if (bar) {
    bar.hidden = mgSelected.size === 0;
    const count = document.getElementById("mgSelectionCount");
    if (count) count.textContent = `${mgSelected.size.toLocaleString()} selected`;
  }
}

function clearMgSelection() {
  mgSelected = new Set();
  renderMgProducts();
}

/** Add flagged products only; leave unmatched selections alone. */
let mgAddingGroups = false;
async function addMgMatchingGroups(skus) {
  if (mgAddingGroups) {
    showIndicator("Products are already being added; progress is in Notifications.", "error");
    return;
  }
  if (skus.some(sku => !mgRequireUniqueSku(sku))) return;
  const assignments = skus.flatMap(sku => {
    const groupSku = !mgChildGroup.has(sku) && !mgGroups?.has(sku) ? prefixGroupFor(sku) : null;
    return groupSku ? [{ sku, groupSku }] : [];
  });
  if (!assignments.length) {
    showIndicator("No flagged products selected with a matching group.", "error");
    return;
  }
  const task = startBackgroundTask({ key: "mg-add-groups", title: "Adding products to matching groups", category: "inventory", total: assignments.length });
  if (!task) return;
  mgAddingGroups = true;
  const progress = document.getElementById("mgGroupProgress");
  const addButton = document.getElementById("mgBulkAddGroupsBtn");
  const results = [];
  const updateProgress = () => {
    task.update({ completed: results.length });
    if (!progress) return;
    const added = results.filter(r => r.ok).length;
    const failed = results.length - added;
    progress.hidden = false;
    progress.textContent = `Adding to groups: ${results.length}/${assignments.length} processed · ${added} added${failed ? ` · ${failed} failed` : ""}`;
  };
  if (addButton) addButton.disabled = true;
  updateProgress();
  try {
    for (let i = 0; i < assignments.length; i += 5) {
      const response = await callMagento("groupAdd", { assignments: assignments.slice(i, i + 5) });
      results.push(...response.results);
      for (const result of response.results) {
        if (!result.ok) continue;
        setMgLiveGroups([[result.groupSku, result.childSkus]]);
        mgApiChildren.set(result.groupSku, result.childSkus);
        for (const id of mgSelected) if (mgSelectionProducts.get(id)?.sku === result.sku) mgSelected.delete(id);
      }
      updateProgress();
      forgetMgSkuList();
      mgPage.items.forEach(applyMgGroups);
      renderMgProducts();
      renderMgAvailControls();
    }
    const failed = results.filter(r => !r.ok);
    const skipped = skus.length - assignments.length;
    task.finish({ msg: `${results.filter(r => r.ok).length} added to their groups${skipped ? `; ${skipped} without a flag skipped` : ""}${failed.length ? `; ${failed.length} failed: ${failed.map(r => `${r.sku}: ${r.error}`).join("; ")}` : ""}`, type: failed.length ? "error" : "success" });
  } catch (error) {
    task.finish({ msg: `${results.filter(r => r.ok).length} added before stopping. ${error.message || "Couldn't add products to their groups."}`, type: "error" });
  } finally {
    if (progress) progress.hidden = true;
    if (addButton) addButton.disabled = false;
    mgAddingGroups = false;
    forgetMgSkuList();
    mgPage.items.forEach(applyMgGroups);
    if (mgPane) {
      applyMgGroups(mgPane.saved);
      applyMgGroups(mgPane.draft);
      renderMagentoPane();
    }
    await loadMagentoProducts();
  }
}

const MG_BULK_LABELS = {
  enable: n => `Enable ${n}?`,
  disable: n => `Disable ${n}? They'll disappear from the store.`,
  addCategory: (n, cat) => `Add ${n} to "${cat}"?`,
  removeCategory: (n, cat) => `Remove ${n} from "${cat}"?`,
};

async function runMgBulk(op, categoryId = "") {
  if (getBackgroundTask("mg-product-bulk")) return;
  const selectedIds = new Set(mgSelected);
  const skus = mgSelectedSkus();
  if (!skus.length || skus.some(sku => !mgRequireUniqueSku(sku))) return;
  const n = skus.length === 1 ? "1 product" : `${skus.length.toLocaleString()} products`;
  const label = MG_BULK_LABELS[op](n, categoryId ? getMgCategoryPath(categoryId) : "");
  if (!confirm(label)) return;
  const task = startBackgroundTask({ key: "mg-product-bulk", title: label.replace(/\?$/, ""), category: "inventory", total: skus.length });
  if (!task) return;
  const results = [];
  let stopped = "";
  try {
    for (let i = 0; i < skus.length; i += 25) {
      const batch = skus.slice(i, i + 25);
      const response = await callMagento("bulk", { skus: batch, op, categoryId });
      const done = mgBulkResults(batch, response);
      results.push(...done);
      done.filter(r => r.ok).forEach(r => {
        for (const id of selectedIds) if (mgSelectionProducts.get(id)?.sku === r.sku) mgSelected.delete(id);
        const entry = mgIndex?.get(r.sku);
        if (!entry) return;
        if (op === "enable" || op === "disable") entry.status = op === "enable" ? 1 : 2;
        else if (op === "addCategory") entry.categoryIds = [...new Set([...(entry.categoryIds ?? []), String(categoryId)])];
        else if (op === "removeCategory") entry.categoryIds = (entry.categoryIds ?? []).filter(id => String(id) !== String(categoryId));
      });
      task.update({ completed: results.length });
    }
  } catch (err) {
    stopped = err.message || "Connection lost. Refresh before retrying the remaining products.";
  }
  try {
    forgetMgSkuList();
    if (op === "addCategory" || op === "removeCategory") {
      mgCategories = await callMagento("categories");
      mgCategoryById = new Map(mgCategories.map(c => [c.id, c]));
      if (getCurrentAppView() === "magento" && mgSubview === "categories") renderMgCategoriesTable();
    } else {
      mgFacets = await callMagento("facets");
      renderMgAvailControls();
    }
    if (getCurrentAppView() === "magento" && mgSubview === "products") await loadMagentoProducts();
  } catch (err) {
    stopped ||= `Updates may be saved; refresh the list: ${err.message}`;
  } finally {
    const success = results.filter(r => r.ok).length;
    const failed = results.filter(r => !r.ok);
    task.finish({ msg: `${success} of ${skus.length} products updated.${failed.length ? ` ${failed.length} failed: ${failed.map(r => `${r.sku}: ${r.error}`).join("; ")}.` : ""}${stopped ? ` ${stopped}` : ""}`, type: stopped || failed.length ? "error" : "success" });
  }
}

// ── Product pane ─────────────────────────────────────────────────────────────

const MG_PANE_FIELDS = ["name", "colorId", "price", "specialPrice", "qty", "inStock", "preOrderDate", "weight", "urlKey", "visibility", "shortDescription", "description", "metaTitle", "metaDescription"];
const MG_NUMBER_FIELDS = new Set(["price", "specialPrice", "qty", "weight", "visibility"]);
let mgPaneCategorySearch = "";

function isMagentoPaneOpen() {
  return mgPane !== null;
}

async function openMagentoPane(sku) {
  if (!mgRequireUniqueSku(sku)) return;
  const pane = document.getElementById("mgProductPane");
  if (!pane) return;
  if (mgPane && isMgPaneDirty() && mgPane.saved.sku !== sku && !confirm("Discard your unsaved changes to this product?")) return;
  closeMgSalesPane(); // one pane at a time

  const row = mgPage.items.find(p => p.sku === sku);
  // Show what the list already knows while the full product loads.
  const seed = { ...row, sku, description: "", shortDescription: "", metaTitle: "", metaDescription: "", weight: null };
  mgPane = makeMgPaneState(seed, true);
  mgPaneCategorySearch = "";
  pane.hidden = false;
  pane.querySelector(".item-pane-body")?.scrollTo({ top: 0 });
  renderMagentoPane();
  renderMgProducts();

  try {
    const full = applyMgGroups(await callMagento("product", { sku }));
    if (mgPane?.saved.sku !== sku) return;
    mgPane = makeMgPaneState(full, false);
    recordMgSalable(sku, full.salableQty ?? null);
  } catch (err) {
    if (mgPane?.saved.sku !== sku) return;
    mgPane.loading = false;
    mgPane.error = err.message || "Couldn't load the product.";
  }
  // Loading a Grouped pane may have supplied newer child links than the table's snapshot.
  forgetMgSkuList();
  renderMgProducts();
  renderMagentoPane();
}

const mgProductRows = () => [...document.querySelectorAll("#mgProductsBody tr[data-sku]")];

/** ↑ / ↓: open the product above or below in the table, keeping it in view. */
async function moveMagentoPane(dir) {
  const rows = mgProductRows();
  const i = rows.findIndex(tr => tr.dataset.sku === mgPane?.saved.sku);
  const next = rows[i < 0 ? 0 : i + dir];
  if (!next) return;
  const sku = next.dataset.sku;
  const opening = openMagentoPane(sku);
  // The table redraws as the pane opens: find the new row, and pick it.
  const tr = mgPane?.saved.sku === sku && mgProductRows().find(el => el.dataset.sku === sku);
  if (tr) {
    tr.scrollIntoView({ block: "nearest" });
    useQuickBody(tr.parentElement);
    setQuickRows([tr]);
    quickAnchor = tr;
  }
  await opening;
}

function closeMagentoPane({ force = true } = {}) {
  if (!mgPane) return true;
  if (!force && isMgPaneDirty() && !confirm("Discard your unsaved changes to this product?")) return false;
  mgPane = null;
  const pane = document.getElementById("mgProductPane");
  if (pane) pane.hidden = true;
  if (getCurrentAppView() === "magento") renderMgProducts();
  return true;
}

/** The pane's state: what Magento has, the draft being edited, and the group's order. */
function makeMgPaneState(saved, loading) {
  const state = { saved, draft: structuredClone(saved), loading };
  seedMgGroupOrder(state); // js/magento-group-order.js
  return state;
}

/** The fields that differ from what Magento has — all that's sent on save. */
function getMgPaneChanges() {
  if (!mgPane || mgPane.loading) return {};
  const { saved, draft } = mgPane;
  const changes = {};
  MG_PANE_FIELDS.forEach(f => {
    const a = saved[f] ?? (MG_NUMBER_FIELDS.has(f) ? null : "");
    const b = draft[f] ?? (MG_NUMBER_FIELDS.has(f) ? null : "");
    if (a !== b) changes[f] = b;
  });
  const before = [...(saved.categoryIds ?? [])].sort().join(",");
  const after = [...(draft.categoryIds ?? [])].sort().join(",");
  if (before !== after) changes.categoryIds = draft.categoryIds;
  // The group's order (a Grouped product's items, or the group a Simple item is in).
  if ((saved.groupOrder ?? []).join("|") !== (draft.groupOrder ?? []).join("|")) changes.groupOrder = draft.groupOrder;
  return changes;
}

function isMgPaneDirty() {
  return Object.keys(getMgPaneChanges()).length > 0;
}

function renderMagentoPane() {
  if (!mgPane) return;
  const { draft, saved } = mgPane;

  const admin = document.getElementById("mgPaneAdmin");
  const adminUrl = mgAdminUrl("products", saved.id);
  admin.hidden = !adminUrl;
  if (adminUrl) admin.href = adminUrl;
  const title = document.getElementById("mgPaneTitle");
  title.textContent = saved.name || saved.sku;
  title.appendChild(createMgAvailCell(saved));
  // The table's own switch: it saves at once, and keeps the row in step.
  const status = createMgStatusSwitch(mgPage.items.find(p => p.sku === saved.sku) ?? saved);
  status.disabled = Boolean(mgPane.loading);
  document.getElementById("mgPaneHeaderSlot").replaceChildren(status);

  renderMgPaneImages(saved);

  const form = document.getElementById("mgPaneForm");
  form.classList.toggle("is-loading", Boolean(mgPane.loading));
  form.querySelectorAll("[data-field]").forEach(el => {
    const value = draft[el.dataset.field];
    const text = value === null || value === undefined ? "" : String(value);
    if (el.value !== text) el.value = text;
    el.disabled = Boolean(mgPane.loading);
  });

  // Grouped items have no stock of their own.
  document.getElementById("mgPaneQtyPair").hidden = saved.type === "grouped";
  document.getElementById("mgPaneSalable").replaceChildren(createMgAtsCell(saved));

  // Grouping: a Grouped item's Simple items, or the group a Simple item is
  // in — or, when its SKU matches a group it isn't in, that flag.
  const groupField = document.getElementById("mgPaneGroupField");
  if (groupField) {
    const label = document.getElementById("mgPaneGroupLabel");
    const list = document.getElementById("mgPaneGroupList");
    const grouped = saved.type === "grouped";
    // A Grouped item's items get their own row, one under another.
    groupField.classList.toggle("form-field--full", grouped);
    list.classList.toggle("is-stacked", grouped);
    if (grouped) {
      groupField.hidden = false;
      label.replaceChildren("Simple items", createMgChildCount(saved));
      renderMgGroupOrder(list); // js/magento-group-order.js
    } else if (saved.groupSku || saved.unlinkedGroup) {
      groupField.hidden = false;
      label.textContent = "Group";
      if (saved.groupSku) renderMgGroupPlace(list, saved); // its place in the group
      else {
        delete list.dataset.key;
        list.replaceChildren(createMgUnlinkedFlag(saved));
      }
    } else {
      groupField.hidden = true;
    }
    document.getElementById("mgPaneNameField").classList.toggle("form-field--full", groupField.hidden || grouped);
  }

  renderMgPaneCategories();
  syncMgPaneFooter();
}

function renderMgPaneCategories() {
  const ids = mgPane.draft.categoryIds ?? [];
  const count = document.getElementById("mgPaneCategoryCount");
  if (count) count.textContent = ids.length ? `(${ids.length})` : "";

  const chips = document.getElementById("mgPaneCategoryChips");
  if (chips) {
    if (!ids.length) {
      const empty = document.createElement("span");
      empty.className = "item-tasks-empty";
      empty.textContent = "Not in any category.";
      chips.replaceChildren(empty);
    } else {
      chips.replaceChildren(...ids.map(id => {
        const chip = document.createElement("span");
        chip.className = "mg-cat-chip mg-cat-chip--removable";
        chip.title = getMgCategoryPath(id);
        chip.textContent = getMgCategoryPath(id);
        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "✕";
        x.setAttribute("aria-label", `Remove from ${getMgCategoryPath(id)}`);
        x.addEventListener("click", () => toggleMgPaneCategory(id, false));
        chip.appendChild(x);
        return chip;
      }));
    }
  }

  const list = document.getElementById("mgPaneCategoryList");
  if (!list) return;
  const q = mgPaneCategorySearch.trim().toLowerCase();
  const shown = mgCategories.filter(c => !q || c.path.toLowerCase().includes(q));
  if (!shown.length) {
    list.innerHTML = `<span class="item-tasks-empty">${mgCategories.length ? "No categories match." : "No categories loaded."}</span>`;
    return;
  }
  list.replaceChildren(...shown.map(c => {
    const label = document.createElement("label");
    label.className = "mg-pane-cat-option";
    if (!c.isActive) label.classList.add("is-inactive");
    // The tree's indent; a search shows full paths instead.
    if (!q) label.style.paddingLeft = `${8 + Math.max(c.level - 1, 0) * 16}px`;
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = ids.includes(c.id);
    cb.disabled = Boolean(mgPane.loading);
    cb.addEventListener("change", () => toggleMgPaneCategory(c.id, cb.checked));
    const name = document.createElement("span");
    name.textContent = q ? c.path : c.name;
    label.append(cb, name);
    if (!c.isActive) {
      const tag = document.createElement("span");
      tag.className = "mg-inactive-tag";
      tag.textContent = "inactive";
      label.appendChild(tag);
    }
    return label;
  }));
}

function toggleMgPaneCategory(id, on) {
  if (!mgPane || mgPane.loading) return;
  const ids = new Set(mgPane.draft.categoryIds ?? []);
  if (on) ids.add(id); else ids.delete(id);
  mgPane.draft.categoryIds = [...ids];
  renderMgPaneCategories();
  syncMgPaneFooter();
}

function syncMgPaneFooter() {
  const changes = getMgPaneChanges();
  const n = Object.keys(changes).length;
  const save = document.getElementById("mgPaneSaveBtn");
  const revert = document.getElementById("mgPaneRevertBtn");
  const message = document.getElementById("mgPaneMessage");
  if (save) save.disabled = n === 0 || mgPane?.saving;
  if (revert) revert.disabled = n === 0 || mgPane?.saving;
  if (message) {
    message.classList.toggle("is-error", Boolean(mgPane?.error));
    if (mgPane?.error) message.textContent = mgPane.error;
    else if (mgPane?.loading) message.textContent = "Loading from Magento…";
    else if (mgPane?.saving) message.textContent = "Saving…";
    else message.textContent = n ? `${n} unsaved change${n === 1 ? "" : "s"}` : "";
  }
}

async function saveMagentoPane() {
  if (!mgPane || mgPane.saving) return;
  const changes = getMgPaneChanges();
  if (!Object.keys(changes).length) return;
  if ("name" in changes && !String(changes.name).trim()) {
    mgPane.error = "A product needs a name.";
    syncMgPaneFooter();
    return;
  }
  const sku = mgPane.saved.sku;
  mgPane.saving = true;
  mgPane.error = "";
  syncMgPaneFooter();
  // The group's order goes through its own call, to the Grouped product.
  const { groupOrder, ...fields } = changes;
  const groupSku = mgPane.saved.groupOrderSku;
  let saved = mgPane.saved;
  try {
    if (Object.keys(fields).length) {
      saved = applyMgGroups(await callMagento("update", { sku, changes: fields }));
      absorbMgProduct(saved);
      forgetMgSkuList();
      recordMgSalable(sku, saved.salableQty ?? null);
      const row = mgPage.items.find(p => p.sku === sku);
      if (row) Object.assign(row, pickMgSummary(saved));
    }
    let note = "";
    if (groupOrder && groupSku) {
      const result = await callMagento("groupReorder", { sku: groupSku, childSkus: groupOrder });
      await applyMgGroupOrder(groupSku, groupOrder);
      if (saved.type === "grouped") saved = { ...saved, childSkus: [...groupOrder] };
      note = describeMgGroupSkipped(result?.skipped ?? []);
    }
    if (mgPane?.saved.sku === sku) mgPane = makeMgPaneState(saved, false);
    renderMgProducts();
    renderMagentoPane();
    showIndicator(`${sku} saved to Magento${note}`, note ? "" : "success");
  } catch (err) {
    // The fields saved but the order didn't: keep the order as unsaved.
    if (groupOrder && saved !== mgPane?.saved && mgPane?.saved.sku === sku) {
      mgPane = makeMgPaneState(saved, false);
      mgPane.draft.groupOrder = [...groupOrder];
      renderMgProducts();
      renderMagentoPane();
    }
    if (mgPane?.saved.sku === sku) {
      mgPane.saving = false;
      mgPane.error = err.message || "Couldn't save.";
      syncMgPaneFooter();
    }
  }
}

function revertMagentoPane() {
  if (!mgPane) return;
  mgPane.draft = structuredClone(mgPane.saved);
  mgPane.error = "";
  renderMagentoPane();
}

// ── Categories view ──────────────────────────────────────────────────────────

function visibleMgCategories() {
  return mgCategories;
}

function renderMgCategoriesTable() {
  updateMgCounter();
  const tbody = document.getElementById("mgCategoriesBody");
  if (!tbody) return;
  const message = text => {
    tbody.innerHTML = `<tr class="state-row"><td colspan="2">${escapeHtml(text)}</td></tr>`;
  };
  if (mgStore?.error) return message(mgStore.error);
  if (!mgStore) return message("Loading categories…");
  const shown = visibleMgCategories();
  if (!shown.length) return message(mgCategories.length ? "No categories match." : "No categories in Magento yet.");

  const q = "";
  setActiveSearchQuery(q.toLowerCase());
  tbody.replaceChildren(...shown.map(c => {
    const tr = document.createElement("tr");
    tr.dataset.categoryId = c.id;
    if (!c.isActive) tr.classList.add("mg-row-disabled");

    const name = document.createElement("td");
    name.className = "mg-cat-name-cell";
    if (!q) name.style.paddingLeft = `${12 + Math.max(c.level - 1, 0) * 20}px`;
    // Renamed from the detail pane (its pencil), not here.
    const label = document.createElement("span");
    label.className = "mg-cat-name" + (c.level <= 1 ? " is-root" : "");
    label.textContent = c.name;
    if (q) label.title = c.path;
    name.appendChild(label);
    if (q) {
      const path = document.createElement("span");
      path.className = "mg-cat-path";
      mountSearchHighlightedText(path, c.path);
      name.appendChild(path);
    }

    const active = document.createElement("td");
    active.appendChild(createMgCategoryActiveSwitch(c));

    tr.append(name, active);
    tr.classList.toggle("is-open", c.id === mgCatSelectedId);
    tr.setAttribute("aria-selected", String(c.id === mgCatSelectedId));
    // Click the row (not its name box or switch) to open its details.
    tr.addEventListener("click", e => {
      if (e.target.closest("input, button, a")) return;
      selectMgCategory(c.id);
    });
    return tr;
  }));
  renderMgCategoryDetail();
}

// ── Category details (beside the tree) ───────────────────────────────────────
//
// Pick a row: its web address (URL key, editable) and the products in it.

let mgCatSelectedId = "";
/** What's loaded for the picked category: { id, url, urlError, products, total, page, loading, error }. */
let mgCatDetail = null;
const MG_CAT_PAGE = 100;

function selectMgCategory(id) {
  if (!id || id === mgCatSelectedId) return;
  mgCatSelectedId = id;
  document.querySelectorAll("#mgCategoriesBody tr[data-category-id]").forEach(tr => {
    const on = tr.dataset.categoryId === id;
    tr.classList.toggle("is-open", on);
    tr.setAttribute("aria-selected", String(on));
    if (on) tr.scrollIntoView({ block: "nearest" });
  });
  loadMgCategoryDetail(id);
}

/** ↑ / ↓ move through the categories shown. */
function moveMgCategory(dir) {
  const ids = [...document.querySelectorAll("#mgCategoriesBody tr[data-category-id]")].map(tr => tr.dataset.categoryId);
  if (!ids.length) return;
  const at = ids.indexOf(mgCatSelectedId);
  const next = ids[at === -1 ? 0 : Math.min(Math.max(at + dir, 0), ids.length - 1)];
  selectMgCategory(next);
}

async function loadMgCategoryDetail(id) {
  mgCatDetail = { id, url: null, urlError: "", products: [], total: 0, page: 0, loading: true, error: "" };
  mgCatPicked.clear();
  mgCatListPage = 1;
  mgCatStyles = { id, skus: null, products: [], total: 0, loading: false, error: "" };
  renderMgCategoryDetail();
  if (mgCatView === "styles") loadMgCategoryStyles(id);
  const urlLoading = callMagento("categoryDetail", { id })
    .then(url => { if (mgCatDetail?.id === id) mgCatDetail.url = url; })
    .catch(err => { if (mgCatDetail?.id === id) mgCatDetail.urlError = err.message || "Couldn't read the URL."; });
  await Promise.all([urlLoading, loadMgCategoryProducts(id)]);
  renderMgCategoryDetail();
}

/** "all" — every product in the category; "styles" — only its available colours (Simple items). */
let mgCatView = "all";
let mgCatStyles = null;

/** The category's available colours, newest first, the next 100 at a time. */
async function loadMgCategoryStyles(id) {
  const st = mgCatStyles;
  if (!st || st.id !== id || st.loading) return;
  st.loading = true;
  renderMgCategoryDetail();
  try {
    if (!mgIndex) await loadMgIndex();
    if (!mgIndex) throw new Error(mgIndexError || "Couldn't check which colours are available.");
    st.skus ??= emailColorSkus("", id);
    st.total = st.skus.length;
    const cursor = st.cursor ?? 0;
    const next = st.skus.slice(cursor, cursor + MG_CAT_PAGE);
    if (next.length) {
      const page = await callMagento("products", { page: 1, pageSize: next.length, ...MG_DEFAULT_SORT, skus: next, withStock: false });
      const items = (page?.items ?? []).map(p => applyMgGroups(fillMgStockFromIndex(p)));
      const bySku = new Map(items.map(p => [p.sku, p]));
      if (mgCatStyles !== st) return;
      st.products.push(...next.map(sku => bySku.get(sku)).filter(Boolean));
      st.cursor = cursor + next.length;
      if (st.cursor >= st.skus.length) st.total = st.products.length;
    }
  } catch (err) {
    st.error = err.message || "Couldn't load the colours.";
  }
  st.loading = false;
  if (mgCatStyles === st) {
    renderMgCategoryDetail();
    if (!st.error && st.cursor < st.skus.length) loadMgCategoryStyles(id);
  }
}

function setMgCatView(view) {
  if (view === mgCatView) return;
  mgCatView = view;
  mgCatPicked.clear();
  mgCatListPage = 1;
  if (view === "styles" && mgCatStyles && mgCatStyles.skus === null) loadMgCategoryStyles(mgCatStyles.id);
  else renderMgCategoryDetail();
}

/** The next page of the category's products, added below the ones shown. */
async function loadMgCategoryProducts(id) {
  if (mgCatDetail?.id !== id) return;
  const detail = mgCatDetail;
  if (detail.fetching) return;
  detail.fetching = true;
  detail.error = "";
  mgCatDetail.loading = true;
  renderMgCategoryDetail();
  try {
    const page = await callMagento("products", { page: mgCatDetail.page + 1, pageSize: MG_CAT_PAGE, ...MG_DEFAULT_SORT, categoryId: id, withStock: !mgIndex });
    if (mgCatDetail !== detail) return;
    const items = page.items.map(p => applyMgGroups(mgIndex ? fillMgStockFromIndex(p) : p));
    await fillMgStyleImages(items);
    if (mgCatDetail !== detail) return;
    mgCatDetail.products.push(...items);
    mgCatDetail.total = page.items.length ? page.total : mgCatDetail.products.length;
    mgCatDetail.page += 1;
  } catch (err) {
    if (mgCatDetail !== detail) return;
    mgCatDetail.error = err.message || "Couldn't load the products.";
  }
  detail.fetching = false;
  mgCatDetail.loading = false;
  renderMgCategoryDetail();
  if (!mgCatDetail.error && mgCatDetail.products.length < mgCatDetail.total) loadMgCategoryProducts(id);
}

/**
 * The colour whose photo stands for a style: the first one showing on the
 * webstore, else the first enabled, else the first.
 */
function mgStylePhotoChild(p) {
  const kids = p.childSkus ?? [];
  return kids.find(c => mgIndex && mgAvailability(c).available === true)
    ?? kids.find(c => Number(mgIndex?.get(c)?.status) === 1)
    ?? kids[0];
}

/** A style (Grouped) has no photo of its own: show one of its colours'. */
async function fillMgStyleImages(items) {
  const need = items.filter(p => !getMgImageUrl(p) && p.childSkus?.length);
  if (!need.length) return;
  const skus = [...new Set(need.map(mgStylePhotoChild))];
  const children = await callMagento("products", { page: 1, pageSize: skus.length, ...MG_DEFAULT_SORT, skus, withStock: false }).catch(() => null);
  const bySku = new Map((children?.items ?? []).map(c => [c.sku, c.image]));
  need.forEach(p => {
    const image = bySku.get(mgStylePhotoChild(p));
    if (image && image !== "no_selection") p.thumbImage = image;
  });
}

function mgStoreHost() {
  return String(mgStore?.baseUrl || "").replace(/^https?:\/\/(www\.)?/, "").replace(/\/?$/, "/");
}

/** Which header field is being edited, and what's typed: { id, field: "name" | "url", value } or null. */
let mgCatEdit = null;

const MG_PENCIL_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

function createMgPencil(label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mg-cat-pencil";
  btn.innerHTML = MG_PENCIL_SVG;
  btn.setAttribute("aria-label", label);
  btn.title = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function startMgCatEdit(field, value) {
  mgCatEdit = { id: mgCatSelectedId, field, value };
  renderMgCategoryDetail();
  const input = document.querySelector(".mg-cat-edit-input");
  input?.focus();
  input?.select();
}

function cancelMgCatEdit() {
  mgCatEdit = null;
  renderMgCategoryDetail();
}

/** An input with Save and Cancel; Enter saves, Esc cancels. */
function createMgCatEditRow({ value, ariaLabel, check, onSave, before = "", after = "", mono = false }) {
  const row = document.createElement("div");
  row.className = "mg-cat-edit-row";
  const input = document.createElement("input");
  input.type = "text";
  input.className = "form-input mg-cat-edit-input" + (mono ? " is-mono" : "");
  input.value = value;
  input.spellcheck = false;
  input.setAttribute("aria-label", ariaLabel);
  const save = document.createElement("button");
  save.type = "button";
  save.className = "btn btn-primary mg-cat-save";
  save.textContent = "Save";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "btn";
  cancel.textContent = "Cancel";
  const sync = () => {
    mgCatEdit.value = input.value;
    const ok = check(input.value);
    input.classList.toggle("is-invalid", !ok && input.value.trim() !== "");
    save.disabled = !ok;
  };
  input.addEventListener("input", sync);
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" && !save.disabled) save.click();
    if (e.key === "Escape") {
      e.stopPropagation();
      cancelMgCatEdit();
    }
  });
  cancel.addEventListener("click", cancelMgCatEdit);
  save.addEventListener("click", async () => {
    save.disabled = true;
    input.disabled = true;
    cancel.disabled = true;
    const done = await onSave(input.value);
    if (done) mgCatEdit = null;
    renderMgCategoryDetail();
  });
  const parts = [];
  if (before) parts.push(Object.assign(document.createElement("span"), { className: "mg-cat-url-affix", textContent: before, title: before }));
  parts.push(input);
  if (after) parts.push(Object.assign(document.createElement("span"), { className: "mg-cat-url-affix", textContent: after }));
  row.append(...parts, save, cancel);
  sync();
  return row;
}

async function renameMgCategory(category, rawName) {
  const name = String(rawName).trim();
  if (!name || name === category.name) return true;
  try {
    await callMagento("category", { id: category.id, changes: { name } });
    const oldPath = category.path;
    category.name = name;
    // Renaming a parent renames every path under it.
    const cut = oldPath.lastIndexOf(" / ");
    const newPath = cut === -1 ? name : `${oldPath.slice(0, cut)} / ${name}`;
    mgCategories.forEach(c => {
      if (c.path === oldPath) c.path = newPath;
      else if (c.path.startsWith(`${oldPath} / `)) c.path = newPath + c.path.slice(oldPath.length);
    });
    renderMgCategoryControls();
    renderMgCategoriesTable();
    renderMgProducts();
    showIndicator(`Renamed to ${name}`, "success");
    return true;
  } catch (err) {
    showIndicator(err.message || "Couldn't rename the category.", "error");
    return false;
  }
}

const cleanMgUrlKey = v => String(v).trim().toLowerCase().replace(/[\s_]+/g, "-");
const isMgUrlKey = v => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v);

async function saveMgCategoryUrlKey(category, raw, parentPath) {
  const urlKey = cleanMgUrlKey(raw);
  if (urlKey === mgCatDetail?.url?.urlKey) return true;
  if (!confirm(`Change the web address of "${category.path}" to ${mgStoreHost()}${parentPath}${urlKey}.html?\n\nThe old address will redirect to the new one. Categories under this one move with it.`)) return false;
  try {
    const url = await callMagento("category", { id: category.id, changes: { urlKey } });
    if (mgCatDetail?.id === category.id) mgCatDetail.url = url;
    showIndicator(`Web address saved: ${url.urlPath}.html`, "success");
    return true;
  } catch (err) {
    showIndicator(err.message || "Couldn't change the URL.", "error");
    return false;
  }
}

function renderMgCategoryDetail() {
  const el = document.getElementById("mgCatDetail");
  if (!el) return;
  const category = mgCategoryById?.get(mgCatSelectedId);
  if (!category || mgCatDetail?.id !== category.id) {
    renderMgCatPager(0);
    el.replaceChildren(Object.assign(document.createElement("p"), {
      className: "mg-cat-detail-empty",
      textContent: mgCategories.length ? "Pick a category to see its products and web address." : "",
    }));
    return;
  }
  if (mgCatEdit && mgCatEdit.id !== category.id) mgCatEdit = null;
  // Keep the caret where it was when products arrive mid-typing.
  const focused = document.activeElement?.classList.contains("mg-cat-edit-input") ? document.activeElement : null;
  const caret = focused ? [focused.selectionStart, focused.selectionEnd] : null;
  if (openColumnFilter?.th.closest("table")?.id === "mgCatProductsTable") closeColumnFilterPopover();
  const scrollLeft = el.querySelector(".mg-cat-products")?.scrollLeft ?? 0;
  const scrollTop = mgCatPageTurned ? 0 : el.querySelector(".mg-cat-products")?.scrollTop ?? 0;
  mgCatPageTurned = false;

  const head = document.createElement("header");
  head.className = "mg-cat-detail-head";
  head.append(createMgCategoryNameBlock(category), createMgCategoryUrlBlock(category));

  const importButton = document.createElement('button');
  importButton.type = 'button';
  importButton.className = 'btn';
  importButton.textContent = 'Add Style #s';
  importButton.onclick = () => openMgCategoryStyleImport(category);
  head.append(importButton);
  el.replaceChildren(head, createMgCategoryProductsSection());
  const scroller = el.querySelector(".mg-cat-products");
  if (scroller) { scroller.scrollLeft = scrollLeft; scroller.scrollTop = scrollTop; }
  if (caret) {
    const input = el.querySelector(".mg-cat-edit-input");
    input?.focus();
    input?.setSelectionRange(caret[0], caret[1]);
  }
}

function createMgCategoryNameBlock(category) {
  const block = document.createElement("div");
  block.className = "mg-cat-head-main";
  const crumbs = document.createElement("div");
  crumbs.className = "mg-cat-detail-path";
  crumbs.textContent = category.path.split(" / ").slice(0, -1).join(" / ");
  block.append(crumbs);

  if (mgCatEdit?.field === "name") {
    block.append(createMgCatEditRow({
      value: mgCatEdit.value,
      ariaLabel: "Category name",
      check: v => v.trim() !== "",
      onSave: v => renameMgCategory(category, v),
    }));
  } else {
    const line = document.createElement("div");
    line.className = "mg-cat-title-line";
    const title = document.createElement("h2");
    title.textContent = category.name;
    line.append(title, createMgPencil("Rename", () => startMgCatEdit("name", category.name)));
    const adminUrl = mgAdminUrl("categories", category.id);
    if (adminUrl) {
      const admin = document.createElement("a");
      admin.className = "btn mg-admin-link mg-cat-admin";
      admin.href = adminUrl;
      admin.target = "_blank";
      admin.rel = "noopener";
      admin.title = "Open this category in the Magento admin";
      admin.innerHTML = `Open in Magento ${MG_EXTERNAL_ICON}`;
      line.append(admin);
    }
    block.append(line);
  }

  const meta = document.createElement("div");
  meta.className = "mg-cat-detail-meta";
  meta.textContent = `${category.isActive ? "Active" : "Inactive"} · ${category.productCount.toLocaleString()} ${category.productCount === 1 ? "product" : "products"}`;
  block.append(meta);
  return block;
}

function createMgCategoryUrlBlock(category) {
  const block = document.createElement("div");
  block.className = "mg-cat-head-url";
  const label = document.createElement("div");
  label.className = "mg-cat-head-label";
  label.textContent = "Web address";
  block.append(label);

  const d = mgCatDetail;
  if (d.urlError) {
    block.append(Object.assign(document.createElement("p"), { className: "mg-cat-error", textContent: d.urlError }));
    return block;
  }
  if (!d.url) {
    block.append(Object.assign(document.createElement("p"), { className: "mg-cat-muted", textContent: "Loading…" }));
    return block;
  }

  const parentPath = d.url.urlPath.includes("/") ? d.url.urlPath.slice(0, d.url.urlPath.lastIndexOf("/") + 1) : "";
  if (mgCatEdit?.field === "url") {
    block.append(createMgCatEditRow({
      value: mgCatEdit.value,
      ariaLabel: "URL key",
      mono: true,
      before: `${mgStoreHost()}${parentPath}`,
      after: ".html",
      check: v => isMgUrlKey(cleanMgUrlKey(v)),
      onSave: v => saveMgCategoryUrlKey(category, v, parentPath),
    }));
    block.append(Object.assign(document.createElement("p"), {
      className: "form-hint mg-cat-url-hint",
      textContent: "Lowercase letters, numbers and dashes. The old address redirects to the new one.",
    }));
    return block;
  }

  const line = document.createElement("div");
  line.className = "mg-cat-url-line";
  const base = String(mgStore?.baseUrl || "").replace(/\/?$/, "/");
  const link = document.createElement("a");
  link.className = "mg-cat-url-link";
  link.href = base !== "/" ? `${base}${d.url.urlPath}.html` : "#";
  link.target = "_blank";
  link.rel = "noopener";
  link.title = "Open on the store";
  const host = document.createElement("span");
  host.className = "mg-cat-url-host";
  host.textContent = `${mgStoreHost()}${parentPath}`;
  const key = document.createElement("strong");
  key.textContent = d.url.urlKey;
  link.append(host, key, ".html");
  line.append(link);
  if (base !== "/") line.append(createOpenIcon(link.href, "Open on the store"));
  line.append(createMgPencil("Edit the URL", () => startMgCatEdit("url", d.url.urlKey)));
  block.append(line);
  return block;
}

/** SKUs of the colours ticked in the category, to add to an email. */
const mgCatPicked = new Set();
/** The email grids styles can go on (js/email.js) — loaded once. */
let mgCatEmailChoices = null;
let mgCatEmailChoice = "";

/** A colour that can go in an email: a Simple item showing on the webstore (js/email.js). */
const isMgCatPickable = p => p.type !== "grouped" && isEmailColorAvailable(p.sku);

function createMgCategoryPickBar(d) {
  const bar = document.createElement("div");
  bar.className = "mg-cat-pick-bar";
  const pickable = visibleMgCategoryProducts(d.products);
  const picked = d.products.filter(p => mgCatPicked.has(p.sku));

  // Every product matching the search and filters, on every page — not just this page.
  const allPicked = pickable.length > 0 && pickable.every(p => mgCatPicked.has(p.sku));
  if (picked.length) {
    bar.append(Object.assign(document.createElement("span"), {
      className: "mg-cat-pick-count",
      textContent: `${picked.length.toLocaleString()} selected`,
    }));
  }
  const all = document.createElement("button");
  all.type = "button";
  all.className = "btn";
  all.textContent = allPicked ? "Clear" : `Select all (${pickable.length.toLocaleString()})`;
  all.title = allPicked ? "" : "Select every product that matches, on every page";
  all.disabled = !pickable.length && !picked.length;
  all.addEventListener("click", () => {
    if (allPicked) mgCatPicked.clear();
    else pickable.forEach(p => mgCatPicked.add(p.sku));
    renderMgCategoryDetail();
  });
  bar.append(all);
  if (picked.length && !allPicked) {
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "btn";
    clear.textContent = "Clear";
    clear.addEventListener("click", () => {
      mgCatPicked.clear();
      renderMgCategoryDetail();
    });
    bar.append(clear);
  }

  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn";
  remove.textContent = "Remove from Category";
  remove.disabled = !picked.length || Boolean(getBackgroundTask(`mg-remove-category:${mgCatSelectedId}`));
  remove.addEventListener("click", () => removeMgCategoryProducts(picked));
  bar.append(remove);

  if (!mgCatEmailChoices) {
    mgCatEmailChoices = [];
    emailGridChoices()
      .then(list => {
        mgCatEmailChoices = list;
        renderMgCategoryDetail();
      })
      .catch(() => {});
  }
  const choices = mgCatEmailChoices;
  const key = c => `${c.templateId}|${c.gridKey}`;
  if (!choices.some(c => key(c) === mgCatEmailChoice)) mgCatEmailChoice = choices[0] ? key(choices[0]) : "";
  if (choices.length > 1) {
    const select = document.createElement("select");
    select.className = "mg-cat-pick-select";
    select.setAttribute("aria-label", "Which email");
    choices.forEach(c => select.append(new Option(c.label, key(c))));
    select.value = mgCatEmailChoice;
    select.addEventListener("change", () => { mgCatEmailChoice = select.value; });
    bar.append(select);
  }
  const add = document.createElement("button");
  add.type = "button";
  add.className = "btn btn-primary mg-cat-pick-add";
  add.textContent = choices.length === 1 ? `Add to ${choices[0].label}` : "Add to email";
  const emailPicked = picked.filter(isMgCatPickable);
  add.disabled = !emailPicked.length || !choices.length;
  add.addEventListener("click", async () => {
    const choice = choices.find(c => key(c) === mgCatEmailChoice);
    if (!choice) return;
    add.disabled = true;
    add.textContent = "Adding…";
    try {
      // With their styles' links, in the order they're listed here.
      addStylesToEmail(choice.templateId, choice.gridKey, await loadEmailColors(emailPicked.map(p => p.sku)));
    } catch (err) {
      showIndicator(err.message || "Couldn't load those colours.", "error");
      renderMgCategoryDetail();
    }
  });
  bar.append(add);
  return bar;
}

let mgCatProductSearch = "";
let mgCatProductSort = { col: "name", dir: 1 };
/** The products table's page (footer pager); back to 1 on a new category, view, search, sort or filter. */
let mgCatListPage = 1;
let mgCatListPageSize = readTablePageSize("mgCatProductsTable");
let mgCatPageTurned = false;
function renderMgCatPager(total) {
  if (mgSubview !== "categories") return; // #mgPager belongs to the subview on screen
  renderTablePager("mgPager", {
    total,
    page: mgCatListPage,
    pageSize: mgCatListPageSize,
    noun: "Products",
    onPage: n => {
      mgCatListPage = n;
      mgCatPageTurned = true;
      renderMgCategoryDetail();
    },
    onPageSize: n => {
      mgCatListPageSize = n;
      saveTablePageSize("mgCatProductsTable", n);
      mgCatListPage = 1;
      mgCatPageTurned = true;
      renderMgCategoryDetail();
    },
  });
}
const MG_CAT_COLUMNS = [
  ["image", "Photo"], ["sku", "SKU / Style #"], ["name", "Name"],
  ["color", "Color"], ["type", "Type"], ["status", "Status"], ["available", "Available"],
  ["price", "Price"], ["qty", "Qty"],
  ["n41Inv", "Inv Qty"], ["n41Oh", "OH"], ["n41Wip", "WIP"], ["n41Oo", "OO"], ["n41Ats", "N41 ATS"],
  ["visibility", "Visibility"],
  ["categories", "Categories"], ["preOrderDate", "Preorder date"], ["updatedAt", "Updated"],
];
function mgCategoryShownColumns() {
  const view = getTableView("mgCatProductsTable");
  if (!view) return MG_CAT_COLUMNS.filter(([col]) => col !== "sku");
  const columns = new Map(MG_CAT_COLUMNS);
  return view.order.filter(col => columns.has(col) && !view.hidden.includes(col))
    .map(col => [col, columns.get(col)]);
}
function mgCategoryCellValue(p, col) {
  if (MG_N41_QTY[col]) return p.type === "grouped" ? "" : numOrNull(mgProductStyles(p)[0]?.[MG_N41_QTY[col]]) ?? "";
  if (col === "type") return MG_TYPES[p.type] ?? p.type;
  if (col === "available") {
    if (p.type === "grouped") return "";
    const { available } = mgAvailability(p.sku);
    return available === true ? "Available" : available === false ? "Not available" : "?";
  }
  if (col === "status") return MG_STATUS[p.status] ?? "";
  if (col === "visibility") return MG_VISIBILITY[p.visibility] ?? "";
  if (col === "categories") return (p.categoryIds ?? []).map(getMgCategoryPath).join(", ");
  return p[col] ?? "";
}
function visibleMgCategoryProducts(products) {
  const terms = mgCatProductSearch.toLowerCase().trim().split(/\s+/).filter(Boolean);
  return products.filter(p => {
    const text = `${p.sku} ${p.color ?? ""} ${p.name ?? ""}`.toLowerCase();
    return terms.every(t => text.includes(t)) && mgCategoryShownColumns()
      .every(([col]) => col === "image" || columnFilterPasses("mgCatProductsTable", col, String(mgCategoryCellValue(p, col))));
  }).sort((a, b) => {
    const col = mgCatProductSort.col;
    if (!col) return 0;
    const x = mgCategoryCellValue(a, col), y = mgCategoryCellValue(b, col);
    return mgCatProductSort.dir * (["price", "qty"].includes(col) || MG_N41_QTY[col]
      ? Number(x) - Number(y) : String(x).localeCompare(String(y), undefined, { numeric: true }));
  });
}
/** Fill missing API results explicitly; never report an unconfirmed write as successful. */
function mgBulkResults(batch, response) {
  const bySku = new Map((response?.results ?? []).map(r => [r.sku, r]));
  return batch.map(sku => bySku.get(sku) ?? { sku, ok: false, error: "No result returned; refresh before retrying" });
}
async function removeMgCategoryProducts(products) {
  const id = mgCatSelectedId;
  const category = mgCategoryById.get(id);
  const key = `mg-remove-category:${id}`;
  if (getBackgroundTask(key)) return;
  const skus = [...new Set(products.map(p => p.sku))];
  if (!skus.length || skus.some(sku => !mgRequireUniqueSku(sku))) return;
  if (!confirm(`Remove ${skus.length} selected products from "${category.name}"?`)) return;
  // Follow parent IDs, so duplicate names and deeper descendants are handled correctly.
  const descendants = [];
  for (const candidate of mgCategoryById.values()) {
    const visited = new Set([String(candidate.id)]);
    let parent = candidate.parentId;
    while (parent && !visited.has(String(parent))) {
      if (String(parent) === String(id)) { descendants.push(candidate); break; }
      visited.add(String(parent));
      parent = mgCategoryById.get(String(parent))?.parentId;
    }
  }
  const includeChildren = descendants.length && confirm(`Also remove these ${skus.length} products from all ${descendants.length} subcategories under "${category.name}" (including deeper subcategories)?\n\nOK: remove from this category and its subcategories.\nCancel: remove from this category only.`);
  const targets = includeChildren ? descendants : [];
  const task = startBackgroundTask({ key, title: `Removing ${skus.length} products from "${category.name}"${includeChildren ? " and subcategories" : ""}`, category: "inventory", total: skus.length * (1 + targets.length) });
  if (!task) return;
  const results = [];
  const childResults = [];
  let stopped = "";
  renderMgCategoryDetail();
  try {
    for (let i = 0; i < skus.length; i += 25) {
      const batch = skus.slice(i, i + 25);
      const response = await callMagento("bulk", { skus: batch, op: "removeCategory", categoryId: id });
      const batchResults = mgBulkResults(batch, response);
      results.push(...batchResults);
      const removed = new Set(batchResults.filter(r => r.ok).map(r => r.sku));
      removed.forEach(sku => {
        if (mgCatSelectedId === id) mgCatPicked.delete(sku);
        const product = mgIndex?.get(sku);
        if (product) product.categoryIds = (product.categoryIds ?? []).filter(c => String(c) !== String(id));
      });
      const currentCategory = mgCategoryById.get(id);
      if (currentCategory) currentCategory.productCount = Math.max(0, currentCategory.productCount - removed.size);
      // Touch only this category's current view; navigation remains independent.
      if (mgCatSelectedId === id) {
        for (const list of [mgCatDetail, mgCatStyles]) {
          if (list?.id !== id) continue;
          const before = list.products.length;
          list.products = list.products.filter(p => !removed.has(p.sku));
          list.total = Math.max(list.products.length, list.total - (before - list.products.length));
        }
        renderMgCategoryDetail();
      }
      task.update({ completed: results.length });
    }
    for (const child of targets) {
      for (let i = 0; i < skus.length; i += 25) {
        const batch = skus.slice(i, i + 25);
        const response = await callMagento("bulk", { skus: batch, op: "removeCategory", categoryId: child.id });
        const checked = mgBulkResults(batch, response);
        childResults.push(...checked.map(r => ({ ...r, category: child.path || child.name })));
        for (const result of checked.filter(r => r.ok)) {
          const product = mgIndex?.get(result.sku);
          const assigned = product?.categoryIds?.some(c => String(c) === String(child.id));
          if (product) product.categoryIds = (product.categoryIds ?? []).filter(c => String(c) !== String(child.id));
          if (assigned) child.productCount = Math.max(0, child.productCount - 1);
        }
        task.update({ completed: results.length + childResults.length });
      }
    }
  } catch (err) {
    stopped = err.message || "Connection lost; refresh before retrying the remaining products.";
  } finally {
    const removed = results.filter(r => r.ok).length;
    const failed = results.filter(r => !r.ok);
    const childFailed = childResults.filter(r => !r.ok);
    const childSummary = targets.length ? ` Subcategories: ${childResults.filter(r => r.ok).length} of ${skus.length * targets.length} removals confirmed.${childFailed.length ? ` Failed: ${childFailed.map(r => `${r.sku} (${r.category}): ${r.error}`).join("; ")}.` : ""}` : "";
    // Deletion changes server paging offsets. Restart only the category still on screen.
    if (getCurrentAppView() === "magento" && mgSubview === "categories" && mgCatSelectedId === id) {
      const selected = new Set(mgCatPicked);
      try {
        await loadMgCategoryDetail(id);
        if (mgCatSelectedId === id) selected.forEach(sku => mgCatPicked.add(sku));
      } catch (err) {
        stopped ||= `Refresh the category list: ${err.message}`;
      }
    }
    task.finish({ msg: `${removed} of ${skus.length} removed from "${category.name}".${failed.length ? ` ${failed.length} failed: ${failed.map(r => `${r.sku}: ${r.error}`).join("; ")}.` : ""}${childSummary}${stopped ? ` ${stopped}` : ""}`, type: stopped || failed.length || childFailed.length ? "error" : "success" });
    if (getCurrentAppView() === "magento" && mgSubview === "categories") renderMgCategoriesTable();
  }
}
function createMgCategoryProductTable(d) {
  if (mgIndex) d.products.forEach(p => { if (p.qty == null) fillMgStockFromIndex(p); });
  rememberMgProducts(d.products);
  const wrap = document.createElement("div");
  wrap.className = "mg-cat-products";
  const table = document.createElement("table");
  table.id = "mgCatProductsTable";
  table.className = "record-table mg-cat-product-table";
  registerColumnSort(table.id, (col, dir) => {
    mgCatProductSort = { col: dir ? col : null, dir: dir === "desc" ? -1 : 1 };
    mgCatListPage = 1;
    renderMgCategoryDetail();
  });
  const columns = mgCategoryShownColumns();
  const matching = visibleMgCategoryProducts(d.products);
  mgCatListPage = clampTablePage(mgCatListPage, matching.length, mgCatListPageSize);
  const pageStart = (mgCatListPage - 1) * mgCatListPageSize;
  const shown = matching.slice(pageStart, pageStart + mgCatListPageSize);
  renderMgCatPager(matching.length);
  const head = table.createTHead();
  const labels = head.insertRow();
  const selectHead = document.createElement("th");
  selectHead.dataset.col = "select";
  selectHead.className = "th-select th-no-sort";
  const selectAll = document.createElement("input");
  selectAll.type = "checkbox";
  selectAll.className = "row-select";
  selectAll.setAttribute("aria-label", "Select the products on this page");
  selectAll.title = "Select this page";
  const selectedCount = shown.filter(p => mgCatPicked.has(p.sku)).length;
  selectAll.checked = shown.length > 0 && selectedCount === shown.length;
  selectAll.indeterminate = selectedCount > 0 && selectedCount < shown.length;
  selectAll.disabled = !shown.length;
  selectAll.addEventListener("change", () => {
    shown.forEach(p => { if (selectAll.checked) mgCatPicked.add(p.sku); else mgCatPicked.delete(p.sku); });
    renderMgCategoryDetail();
  });
  selectHead.append(selectAll);
  labels.appendChild(selectHead);
  columns.forEach(([col, label]) => {
    const th = document.createElement("th");
    th.dataset.col = col;
    if (col === "image") { th.textContent = label; labels.append(th); return; }
    th.setAttribute("aria-sort", mgCatProductSort.col === col ? (mgCatProductSort.dir === 1 ? "ascending" : "descending") : "none");
    th.textContent = label;
    th.classList.toggle("sorted-asc", mgCatProductSort.col === col && mgCatProductSort.dir === 1);
    th.classList.toggle("sorted-desc", mgCatProductSort.col === col && mgCatProductSort.dir === -1);
    const selection = getColumnFilterSelection(table.id, col);
    initColumnFilter(table.id, col, {
      el: th,
      options: () => {
        const counts = new Map();
        d.products.forEach(p => {
          const key = String(mgCategoryCellValue(p, col));
          counts.set(key, (counts.get(key) ?? 0) + 1);
        });
        return [...counts].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
          .map(([key, count]) => ({ key, label: key || EMPTY_DISPLAY, count }));
      },
      onChange: () => {
        mgCatListPage = 1;
        renderMgCategoryDetail();
      },
    });
    setColumnFilterSelection(table.id, col, selection);
    labels.append(th);
  });
  const body = table.createTBody();
  setActiveSearchQuery(mgCatProductSearch.toLowerCase());
  shown.forEach(p => {
    const row = body.insertRow();
    row.className = "clickable-row";
    row.classList.toggle("is-picked", mgCatPicked.has(p.sku));
    row.classList.toggle("mg-row-available", isMgAvailableSimple(p));
    const pick = document.createElement("input");
    pick.type = "checkbox";
    pick.className = "row-select";
    pick.checked = mgCatPicked.has(p.sku);
    pick.setAttribute("aria-label", `Select ${p.sku}`);
    pick.addEventListener("change", () => {
      if (pick.checked) mgCatPicked.add(p.sku); else mgCatPicked.delete(p.sku);
      renderMgCategoryDetail();
    });
    const selectCell = row.insertCell();
    selectCell.dataset.col = "select";
    selectCell.append(pick);
    columns.forEach(([col]) => {
      const td = row.insertCell();
      td.dataset.col = col;
      if (col === "image") td.append(createMgThumb(p.thumbImage ? { ...p, image: p.thumbImage } : p));
      else if (col === "type") td.append(createMgTypePill(p.type));
      else if (col === "status") td.append(createMgStatusSwitch(p, { onSaved: () => {
        // Both category views keep their own row objects.
        for (const list of [mgCatDetail?.products, mgCatStyles?.products]) {
          list?.filter(item => item.sku === p.sku).forEach(item => Object.assign(item, p));
        }
        renderMgCategoryDetail();
      } }));
      else if (col === "available") { if (p.type !== "grouped") td.append(createMgAvailCell(p)); }
      else if (col === "categories") td.append(createMgCategoryChips(p));
      else if (col === "price") td.textContent = formatMgPrice(p.price);
      else if (col === "qty") td.textContent = formatMgQty(p);
      else if (MG_N41_QTY[col]) {
        td.className = "mg-num";
        td.textContent = formatMgN41Qty(p, MG_N41_QTY[col]);
      }
      else if (col === "updatedAt" || col === "preOrderDate") td.textContent = formatMgDate(p[col]);
      else mountSearchHighlightedText(td, String(mgCategoryCellValue(p, col)) || EMPTY_DISPLAY);
      td.title = String(mgCategoryCellValue(p, col));
    });
    row.addEventListener("click", e => {
      if (!e.target.closest("input, button, a")) openMagentoPane(p.sku);
    });
  });
  if (!body.rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns.length + 1;
    cell.textContent = d.loading ? "Loading products…" : "No products match.";
  }
  // The whole page is ticked and there are more pages: offer the rest too.
  const allMatchingPicked = matching.every(p => mgCatPicked.has(p.sku));
  if (matching.length > shown.length && shown.length && selectedCount === shown.length) {
    const note = document.createElement("div");
    note.className = "mg-cat-select-all-note";
    const text = document.createElement("span");
    text.textContent = allMatchingPicked
      ? `All ${matching.length.toLocaleString()} products are selected.`
      : `All ${shown.length.toLocaleString()} on this page are selected.`;
    const link = document.createElement("button");
    link.type = "button";
    link.className = "btn-link";
    link.textContent = allMatchingPicked ? "Clear selection" : `Select all ${matching.length.toLocaleString()} products`;
    link.addEventListener("click", () => {
      if (allMatchingPicked) mgCatPicked.clear();
      else matching.forEach(p => mgCatPicked.add(p.sku));
      renderMgCategoryDetail();
    });
    note.append(text, link);
    wrap.append(note);
  }
  wrap.append(table);
  return wrap;
}

function createMgCategoryProductsSection() {
  const styles = mgCatView === "styles" && mgCatStyles?.id === mgCatDetail.id;
  const d = styles ? mgCatStyles : mgCatDetail;
  const section = document.createElement("section");
  section.className = "mg-cat-section";

  const head = document.createElement("div");
  head.className = "mg-cat-section-head";
  const toggle = document.createElement("div");
  toggle.className = "mg-cat-view-toggle";
  toggle.setAttribute("role", "group");
  toggle.setAttribute("aria-label", "Show");
  const styleCount = mgIndex ? emailColorSkus("", mgCatDetail.id).length : null;
  [
    ["all", `All products${mgCatDetail.page ? ` · ${mgCatDetail.total.toLocaleString()}` : ""}`],
    ["styles", `Available colours${styleCount !== null ? ` · ${styleCount.toLocaleString()}` : ""}`],
  ].forEach(([view, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mg-cat-view-btn";
    b.textContent = label;
    b.setAttribute("aria-pressed", String(mgCatView === view));
    b.addEventListener("click", () => setMgCatView(view));
    toggle.append(b);
  });
  const viewOptions = document.createElement("button");
  viewOptions.type = "button";
  viewOptions.className = "btn";
  viewOptions.textContent = "Table view";
  viewOptions.addEventListener("click", () => openTableView("mgCatProductsTable"));
  head.append(toggle, createMgCategoryPickBar(d), viewOptions);
  section.appendChild(head);

  if (d.error) section.appendChild(Object.assign(document.createElement("p"), { className: "mg-cat-error", textContent: d.error }));
  if (!d.products.length && !d.loading && !d.error && (!styles || d.skus)) {
    section.appendChild(Object.assign(document.createElement("p"), {
      className: "mg-cat-muted",
      textContent: styles ? "No available colours in this category." : "No products in this category.",
    }));
  }

  section.appendChild(createMgCategoryProductTable(d));

  if (d.loading) {
    section.appendChild(Object.assign(document.createElement("p"), { className: "mg-cat-muted", textContent: `Loading ${styles ? "colours" : "products"}… ${d.products.length} loaded. Search, sort and filters include each batch as it arrives.` }));
  } else if (d.products.length < d.total) {
    const more = document.createElement("button");
    more.type = "button";
    more.className = "btn mg-cat-more";
    more.textContent = `Show more (${(d.total - d.products.length).toLocaleString()} left)`;
    more.addEventListener("click", () => (styles ? loadMgCategoryStyles(d.id) : loadMgCategoryProducts(d.id)));
    section.appendChild(more);
  }
  return section;
}

function createMgCategoryActiveSwitch(category) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mg-status-switch";
  const paint = () => {
    btn.classList.toggle("is-on", category.isActive);
    btn.setAttribute("aria-pressed", category.isActive ? "true" : "false");
    btn.setAttribute("aria-label", `${category.name}: ${category.isActive ? "Active" : "Inactive"}`);
    btn.title = category.isActive ? "Active" : "Inactive";
    btn.innerHTML = `<span class="mg-switch-track" aria-hidden="true"><span class="mg-switch-knob"></span></span>`;
  };
  paint();
  btn.addEventListener("click", async () => {
    const next = !category.isActive;
    if (!next && !confirm(`Make "${category.path}" inactive? It will disappear from the store's menu.`)) return;
    btn.disabled = true;
    try {
      await callMagento("category", { id: category.id, changes: { isActive: next } });
      category.isActive = next;
      paint();
      btn.closest("tr")?.classList.toggle("mg-row-disabled", !next);
      if (category.id === mgCatSelectedId) renderMgCategoryDetail();
      showIndicator(`${category.name} ${next ? "active" : "inactive"}`, "success");
    } catch (err) {
      showIndicator(err.message || "Couldn't change the category.", "error");
    } finally {
      btn.disabled = false;
    }
  });
  return btn;
}

// ── Right-click: copy the style ──────────────────────────────────────────────

/**
 * What right-clicking a name copies. A Grouped style: its name. A Simple
 * item (a colour of a style): just the style number — ET6157-BLACK copies
 * ET6157 — taken from its group when the groups are imported, else from
 * the SKU before the colour. A name that isn't the SKU pattern is copied
 * as it is.
 */
function mgCopyText(product) {
  const name = String(product.name ?? "").trim();
  if (product.type === "grouped") return name;
  const style = product.groupSku || prefixGroupFor(product.sku) || product.sku.split("-")[0];
  const named = name.toUpperCase();
  if (named === product.sku.toUpperCase() || named.startsWith(`${style.toUpperCase()}-`)) return style;
  return name;
}

// ── CSV export ───────────────────────────────────────────────────────────────

/**
 * Header menu → Export CSV on this page. Products: every product matching
 * the current filters, search and sort — not just the page on screen — so
 * Magento is asked for it 200 at a time.
 */
async function exportMagentoCsv() {
  if (!mgStore || mgStore.error) {
    showIndicator(mgStore?.error || "Magento hasn't loaded yet.", "error");
    return;
  }
  if (isMgSalesView()) return exportMgSalesCsv(mgSubview);
  if (mgSubview === "events") return exportMgEventsCsv();

  if (!mgPage.total) {
    showIndicator("Nothing to export", "error");
    return;
  }
  const EXPORT_PAGE = 200;
  const products = new Map(); // by product ID — a product edited mid-export can move pages
  setAppLoading(true, "Exporting from Magento…");
  try {
    if (hasMgClientFilter()) {
      // Availability / Flagged: the SKUs that pass, fetched 200 at a time.
      const skus = await mgFilteredSkus();
      for (let i = 0; i < skus.length; i += EXPORT_PAGE) {
        (await loadMgProductsBySku(skus.slice(i, i + EXPORT_PAGE))).forEach(p => products.set(mgProductKey(p), applyMgGroups(mgIndex ? fillMgStockFromIndex(p) : p)));
        setAppLoading(true, `Exporting from Magento… ${products.size.toLocaleString()} of ${skus.length.toLocaleString()}`);
      }
    } else {
      for (let page = 1; ; page++) {
        const res = await callMagento("products", { ...mgQuery, ...mgStockParams(), page, pageSize: EXPORT_PAGE });
        (res?.items ?? []).forEach(p => products.set(mgProductKey(p), applyMgGroups(mgIndex ? fillMgStockFromIndex(p) : p)));
        setAppLoading(true, `Exporting from Magento… ${products.size.toLocaleString()} of ${res.total.toLocaleString()}`);
        if (!res?.items?.length || page * EXPORT_PAGE >= res.total) break;
      }
    }
    products.forEach(absorbMgProduct);
  } catch (err) {
    showIndicator(err.message || "Couldn't export from Magento.", "error");
    return;
  } finally {
    setAppLoading(false);
  }

  const rows = [...products.values()].map(p => [
    p.id,
    p.sku,
    p.name,
    p.color,
    MG_TYPES[p.type] ?? p.type,
    p.type === "grouped" ? (p.childSkus ?? []).length : "",
    (p.childSkus ?? []).join(", "),
    p.groupSku ?? "",
    p.unlinkedGroup ? `SKU matches ${p.unlinkedGroup}, not in that group` : "",
    MG_STATUS[p.status] ?? p.status,
    MG_VISIBILITY[p.visibility] ?? p.visibility,
    p.price ?? "",
    p.specialPrice ?? "",
    p.qty ?? "",
    p.type === "grouped" ? "" : mgSalable.get(p.sku) ?? "",
    mgStockStatusText(p),
    p.preOrderDate ?? "",
    ...(a => [a.available === true ? "Yes" : a.available === false ? "No" : "", a.reasons.join("; ")])(mgAvailability(p.sku)),
    (p.categoryIds ?? []).map(getMgCategoryPath).join(" | "),
    (p.categoryIds ?? []).join(", "),
    p.urlKey,
    getMgImageUrl(p),
    p.createdAt,
    p.updatedAt,
  ]);
  downloadCsv(`Magento products ${todayYmd()}`,
    ["Product ID", "SKU", "Name", "Color", "Type", "Simple Items", "Simple Item SKUs", "Group", "Group Flag", "Status", "Visibility", "Price", "Special Price", "Qty", "ATS", "Stock Status", "Pre-Order Date", "Available", "Why Not Available", "Categories", "Category IDs", "URL Key", "Image URL", "Created", "Updated"],
    rows);
  showIndicator(`Exported ${rows.length.toLocaleString()} products`, "success");
}

// ── Init ─────────────────────────────────────────────────────────────────────

function initMagento() {
  initMagentoGroups(); // js/magento-groups.js
  initMagentoAvailability(); // js/magento-availability.js
  initMagentoSales(); // js/magento-sales.js
  initMagentoN41(); // js/magento-n41.js

  document.getElementById("mgPaneVisibility")?.replaceChildren(...Object.entries(MG_VISIBILITY).map(([k, v]) => new Option(v, k)));

  // Before the sort handlers: a click on the funnel side of the header
  // filters, a click on the label sorts.
  Object.keys(MG_HEADER_FILTERS).forEach(col => {
    initColumnFilter("mgProductsTable", col, {
      options: () => mgHeaderFilterOptions(col),
      onChange: applyMgHeaderFilters,
      // Category names are long and nested — give them room.
      width: col === "categories" ? 380 : null,
    });
  });
  // N41 Available, OH … Pre-Order Date: filtered here (js/magento-availability.js).
  MG_LOCAL_COLS.forEach(col => {
    initColumnFilter("mgProductsTable", col, {
      options: () => mgLocalFilterOptions(col),
      onChange: () => setMgQuery({}),
    });
  });
  document.querySelectorAll("#mgStatusFilters .filter-btn").forEach(btn => {
    btn.addEventListener("click", () => setMgHeaderFilters({ status: btn.dataset.status ? [btn.dataset.status] : null }));
  });
  document.querySelectorAll("#mgTypeFilters .filter-btn").forEach(btn => {
    btn.addEventListener("click", () => setMgHeaderFilters({ type: btn.dataset.type ? [btn.dataset.type] : null }));
  });
  // Search: Magento is asked once typing pauses.
  let searchTimer = null;
  document.getElementById("mgSearchInput")?.addEventListener("input", e => {
    const value = e.target.value;
    if (mgSubview === "categories") {
      mgCatProductSearch = value;
      mgCatListPage = 1;
      renderMgCategoryDetail();
      return;
    }
    if (mgSubview === "events") {
      mgEventsQuery.search = value;
      renderMgEvents();
      return;
    }
    const view = mgSubview;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      if (isMgSalesView(view)) setMgSalesQuery(view, { search: value.trim() });
      else setMgQuery({ search: value.trim() });
    }, 350);
  });

  document.querySelectorAll("#mgProductsTable thead th[data-col]").forEach(th => {
    if (!MG_SORTABLE.has(th.dataset.col)) th.classList.add("th-no-sort");
    th.addEventListener("click", () => sortMgProductsBy(th.dataset.col));
  });
  // The default sort shows on its header from the start.
  syncMgSortHeaders();
  // SORT ↓ ↑ in the header menu: straight to the order asked for, one request.
  registerColumnSort("mgProductsTable", (col, dir) => {
    if (!MG_SORTABLE.has(col)) return;
    if (dir) Object.assign(mgQuery, { sort: col, dir: dir === "asc" ? "ASC" : "DESC" });
    else Object.assign(mgQuery, MG_DEFAULT_SORT);
    syncMgSortHeaders();
    setMgQuery({});
  });

  // Right-click a name for "Copy" (mgCopyText says what; js/copy-menu.js).
  document.getElementById("mgProductsBody")?.addEventListener("contextmenu", e => {
    const cell = e.target.closest('td[data-col="name"]');
    const sku = cell?.closest("tr[data-sku]")?.dataset.sku;
    const id = cell?.closest("tr[data-product-id]")?.dataset.productId;
    const product = id && mgPage.items.find(p => mgProductKey(p) === id);
    if (product) openCopyMenu(e, mgCopyText(product));
  });

  document.getElementById("mgProductsBody")?.addEventListener("click", e => {
    // The tick box (and its cell) selects; the status switch flips; Stock Status
    // and Qty edit in place; anywhere else opens the pane.
    if (e.target.closest('td[data-col="select"]')) {
      if (e.target.tagName !== "INPUT") e.target.closest("td").querySelector("input")?.click();
      return;
    }
    if (e.target.closest("a, .mg-status-switch, .mg-stock-select, .mg-qty-input")) return;
    const tr = e.target.closest("tr[data-sku]");
    if (tr) openMagentoPane(tr.dataset.sku);
  });

  // ↑ ↓ while the pane is open: the product above or below, as on the style
  // pages. Caught first, so the row highlight (js/row-quick-select.js) and
  // the page shortcuts don't take it.
  document.addEventListener("keydown", e => {
    if (!mgPane || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (getCurrentAppView() !== "magento" || mgSubview !== "products") return;
    if (document.querySelector(".modal-backdrop.open")) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    moveMagentoPane(e.key === "ArrowUp" ? -1 : 1);
  }, true);

  // ↑ ↓ on Categories: the category above or below (no product pane open).
  document.addEventListener("keydown", e => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || mgPane) return;
    if (getCurrentAppView() !== "magento" || mgSubview !== "categories") return;
    if (document.querySelector(".modal-backdrop.open")) return;
    if (e.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    moveMgCategory(e.key === "ArrowUp" ? -1 : 1);
  }, true);

  document.getElementById("mgSelectAll")?.addEventListener("change", e => {
    mgPage.items.forEach(p => {
      if (e.target.checked) mgSelected.add(mgProductKey(p)); else mgSelected.delete(mgProductKey(p));
    });
    renderMgProducts();
  });
  document.getElementById("mgClearSelectionBtn")?.addEventListener("click", clearMgSelection);
  document.getElementById("mgBulkAddGroupsBtn")?.addEventListener("click", () => addMgMatchingGroups(mgSelectedSkus()));
  document.getElementById("mgBulkEnableBtn")?.addEventListener("click", () => runMgBulk("enable"));
  document.getElementById("mgBulkDisableBtn")?.addEventListener("click", () => runMgBulk("disable"));
  ["mgBulkAddCategory", "mgBulkRemoveCategory"].forEach(id => {
    const select = document.getElementById(id);
    select?.addEventListener("change", async () => {
      const categoryId = select.value;
      select.value = "";
      if (categoryId) await runMgBulk(id === "mgBulkAddCategory" ? "addCategory" : "removeCategory", categoryId);
    });
  });

  // Pane edits go into the draft; nothing reaches Magento until Save.
  const form = document.getElementById("mgPaneForm");
  form?.addEventListener("input", e => {
    const field = e.target.dataset?.field;
    if (!field || !mgPane) return;
    const raw = e.target.value;
    mgPane.draft[field] = field === "inStock" ? raw === "true" : MG_NUMBER_FIELDS.has(field) ? (raw.trim() === "" ? null : Number(raw)) : raw;
    mgPane.error = "";
    syncMgPaneFooter();
  });
  form?.addEventListener("submit", e => e.preventDefault());
  document.getElementById("mgPaneCategorySearch")?.addEventListener("input", e => {
    mgPaneCategorySearch = e.target.value;
    renderMgPaneCategories();
  });
  document.getElementById("mgPaneSaveBtn")?.addEventListener("click", saveMagentoPane);
  document.getElementById("mgPaneRevertBtn")?.addEventListener("click", revertMagentoPane);
  document.getElementById("mgPaneClose")?.addEventListener("click", () => closeMagentoPane({ force: false }));
  document.addEventListener("keydown", e => {
    if (!isMagentoPaneOpen()) return;
    if (e.key === "Escape") {
      if (document.querySelector(".modal-backdrop.open")) return;
      closeMagentoPane({ force: false });
    } else if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      saveMagentoPane();
    }
  });
  window.addEventListener("beforeunload", e => {
    if (mgPane && isMgPaneDirty()) e.preventDefault();
  });

  syncMgFilterButtons();
}
