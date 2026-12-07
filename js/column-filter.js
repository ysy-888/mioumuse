/**
 * Header menus — click a column's header for SORT ↓ ↑ (columns that sort)
 * and, on filtered columns, the values to show. One popover serves every
 * table; initSortMenus gives the sort-only columns theirs.
 *
 *   initColumnFilter("stylesTable", "ihd", {
 *     options: () => [{ key, label, count }],   // what can be ticked
 *     onChange: () => applyStyleFilters(),      // redraw after OK
 *   });
 *   columnFilterPasses("stylesTable", "ihd", key)  // in the table's filter
 *
 * Used for IHD by month (monthFilterKey / monthFilterOptions below), and
 * for the Magento products table, where the ticked keys go to Magento
 * (getColumnFilterSelection) instead of filtering rows here.
 */

const columnFilters = new Map(); // "table:col" → { selected: Set | null, options, onChange, th }
let openColumnFilter = null;     // the entry being edited
let columnFilterDraft = new Set();

function columnFilterId(tableId, col) {
  return `${tableId}:${col}`;
}

/**
 * null selection = everything shown — unless the column hides some values
 * by default (hideByDefault) and nothing has been picked yet.
 */
function columnFilterPasses(tableId, col, key) {
  const entry = columnFilters.get(columnFilterId(tableId, col));
  if (entry?.selected) return entry.selected.has(key);
  return !(entry?.useDefault && entry.hideByDefault(key));
}

function isColumnFilterActive(tableId, col) {
  const entry = columnFilters.get(columnFilterId(tableId, col));
  return Boolean(entry?.selected || entry?.useDefault);
}

/** The ticked keys (the default's, if nothing was picked), or null when the column isn't filtered. */
function getColumnFilterSelection(tableId, col) {
  const entry = columnFilters.get(columnFilterId(tableId, col));
  if (entry?.selected) return [...entry.selected];
  if (entry?.useDefault) return entry.options().map(o => o.key).filter(k => !entry.hideByDefault(k));
  return null;
}

/** Set a filter from code (null shows everything). Doesn't call onChange. */
function setColumnFilterSelection(tableId, col, keys) {
  const entry = columnFilters.get(columnFilterId(tableId, col));
  if (!entry) return;
  entry.selected = keys ? new Set(keys) : null;
  entry.useDefault = false;
  entry.th.classList.toggle("filter-active", Boolean(entry.selected));
}

function clearColumnFilter(tableId, col) {
  const entry = columnFilters.get(columnFilterId(tableId, col));
  if (!entry?.selected && !entry?.useDefault) return;
  entry.selected = null;
  entry.useDefault = false;
  entry.th.classList.remove("filter-active");
  entry.onChange();
}

/**
 * `width` (px) widens the popover for long option lists, e.g. category paths.
 * `hideByDefault(key)` leaves those values unticked until the filter is
 * changed (N41 Status: COMPANY and CANCEL).
 * Clicking anywhere on the header opens the menu; a column that sorts gets
 * SORT ↓ ↑ at its top. (`sortable` is still accepted — the header's
 * th-no-sort class is what decides.)
 */
function initColumnFilter(tableId, col, { options, onChange, width = null, hideByDefault = null, el = null, groupMonthsByYear = false }) {
  // `el`: a header of its own inside a th (the Styles table's Qty sub-headers).
  const th = el ?? document.querySelector(`#${tableId} thead th[data-col="${col}"]`);
  if (!th) return;
  const entry = { selected: null, options, onChange, th, width, hideByDefault, useDefault: Boolean(hideByDefault) };
  if (groupMonthsByYear) entry.openYears = new Set([String(new Date().getFullYear())]);
  if (entry.useDefault) th.classList.add("filter-active");
  columnFilters.set(columnFilterId(tableId, col), entry);
  th.classList.add("th-filterable");
  attachHeaderMenu(th, entry);
}

// ── Sorting, from the same menu ──────────────────────────────────────────────

/** The tables that sort; their headers without a filter get a sort-only menu. */
const SORT_MENU_TABLES = [
  "campaignsTable", "tradeShowsTable", "bannersTable", "stylesTable", "needTable",
  "completeTable", "shootsTable", "soTable", "mgProductsTable", "mgOrdersTable", "mgCustomersTable",
];
const columnSortSetters = new Map(); // tableId → (col, "asc" | "desc" | null) => void
let columnSortPassThrough = false;

/**
 * A table whose sort asks a server (Magento) sets it directly, rather than
 * being clicked through its cycle — one request, not three.
 */
function registerColumnSort(tableId, setter) {
  columnSortSetters.set(tableId, setter);
}

function columnSortDir(th) {
  if (th.classList.contains("sorted-asc")) return "asc";
  if (th.classList.contains("sorted-desc")) return "desc";
  return null;
}

function columnSorts(entry) {
  return !entry.th.classList.contains("th-no-sort");
}

/**
 * Every table's header click cycles unsorted → ↑ → ↓ → unsorted, so click
 * (past the menu) until the header shows the direction asked for.
 */
function applyHeaderMenuSort(entry, dir) {
  const { th } = entry;
  closeColumnFilterPopover();
  const setter = columnSortSetters.get(th.closest("table")?.id);
  if (setter) {
    setter(th.dataset.col, dir);
    return;
  }
  columnSortPassThrough = true;
  try {
    for (let i = 0; i < 3 && columnSortDir(th) !== dir; i++) th.click();
  } finally {
    columnSortPassThrough = false;
  }
}

/** Run last (after the tables wire their sorting): sort-only menus on the rest. */
function initSortMenus() {
  SORT_MENU_TABLES.forEach(tableId => {
    document.querySelectorAll(`#${tableId} thead th[data-col]`).forEach(th => {
      if (th.classList.contains("th-menu") || th.classList.contains("th-no-sort") || th.querySelector("input")) return;
      th.classList.add("th-sort-menu");
      attachHeaderMenu(th, { th, sortOnly: true });
    });
  });
}

/** Label + icon, and a click anywhere on the header opens the menu. */
function attachHeaderMenu(th, entry) {
  th.classList.add("th-menu");
  if (!th.querySelector(".th-label")) {
    const label = document.createElement("span");
    label.className = "th-label";
    label.append(...th.childNodes);
    th.appendChild(label);
  }
  const hit = document.createElement("span");
  hit.className = "th-filter-hit";
  hit.setAttribute("aria-hidden", "true");
  th.appendChild(hit);
  entry.hit = hit;

  // Capture phase, so the click opens the menu instead of reaching the
  // table's own sort handler — unless applyHeaderMenuSort is the one clicking.
  th.addEventListener("click", e => {
    if (columnSortPassThrough) return;
    e.stopImmediatePropagation();
    if (openColumnFilter === entry) closeColumnFilterPopover();
    else openColumnFilterPopover(entry);
  }, true);
}

// ── The popover ──────────────────────────────────────────────────────────────

function openColumnFilterPopover(entry) {
  const pop = document.getElementById("columnFilterPopover");
  if (!pop) return;
  openColumnFilter?.hit?.classList.remove("is-open");
  openColumnFilter = entry;
  const sortRow = document.getElementById("columnFilterSort");
  if (sortRow) sortRow.hidden = !columnSorts(entry);
  const dir = columnSortDir(entry.th);
  pop.querySelectorAll(".column-filter-sort-btn").forEach(btn => {
    btn.classList.toggle("is-active", btn.dataset.dir === dir);
    btn.setAttribute("aria-pressed", String(btn.dataset.dir === dir));
  });
  const body = document.getElementById("columnFilterBody");
  if (body) body.hidden = Boolean(entry.sortOnly);
  pop.classList.toggle("is-sort-only", Boolean(entry.sortOnly));
  if (!entry.sortOnly) {
    const all = entry.options().map(o => o.key);
    columnFilterDraft = new Set(entry.selected ? all.filter(k => entry.selected.has(k))
      : entry.useDefault ? all.filter(k => !entry.hideByDefault(k)) : all);
    renderColumnFilterList();
  }
  pop.style.width = entry.width ? `${entry.width}px` : "";
  pop.style.maxWidth = entry.width ? `min(${entry.width}px, calc(100vw - 16px))` : "";
  entry.hit?.classList.add("is-open");
  pop.hidden = false;
  // Right away — reading its width lays it out — so it never shows misplaced.
  positionColumnFilterPopover(entry);
}

function closeColumnFilterPopover() {
  const pop = document.getElementById("columnFilterPopover");
  if (pop) pop.hidden = true;
  openColumnFilter?.hit?.classList.remove("is-open");
  openColumnFilter = null;
}

function renderColumnFilterList() {
  const list = document.getElementById("columnFilterList");
  if (!list || !openColumnFilter || openColumnFilter.sortOnly) return;
  const options = openColumnFilter.options();
  if (!options.length) {
    list.innerHTML = '<div class="column-filter-empty">Nothing to filter yet</div>';
    return;
  }
  const { openYears } = openColumnFilter;
  if (!openYears) {
    list.replaceChildren(...options.map(createColumnFilterOption));
    return;
  }

  const years = new Map();
  const undated = [];
  options.forEach(option => {
    if (option.key === BLANK_FILTER_LABEL) {
      undated.push(createColumnFilterOption(option));
      return;
    }
    const year = option.key.slice(0, 4);
    if (!years.has(year)) years.set(year, []);
    years.get(year).push(option);
  });
  list.replaceChildren(...undated, ...Array.from(years, ([year, months]) =>
    createColumnFilterYear(year, months, openYears)));
}

function createColumnFilterOption({ key, label, count, icon }) {
  const row = document.createElement("label");
  row.className = "column-filter-option";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.checked = columnFilterDraft.has(key);
  cb.addEventListener("change", () => {
    if (cb.checked) columnFilterDraft.add(key); else columnFilterDraft.delete(key);
  });
  const text = document.createElement("span");
  text.className = "column-filter-option-label";
  if (icon) text.innerHTML = icon;
  text.append(document.createTextNode(label));
  row.append(cb, text);
  if (count != null) {
    const n = document.createElement("span");
    n.className = "column-filter-count";
    n.textContent = count.toLocaleString();
    row.appendChild(n);
  }
  return row;
}

function createColumnFilterYear(year, options, openYears) {
  const group = document.createElement("div");
  group.className = "column-filter-year";
  const row = document.createElement("div");
  row.className = "column-filter-option";
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.setAttribute("aria-label", `All of ${year}`);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "column-filter-year-toggle";
  const months = document.createElement("div");
  months.className = "column-filter-year-months";
  months.append(...options.map(createColumnFilterOption));

  const syncExpanded = () => {
    const open = openYears.has(year);
    button.setAttribute("aria-expanded", String(open));
    const chevron = document.createElement("span");
    chevron.setAttribute("aria-hidden", "true");
    chevron.textContent = open ? "▾" : "▸";
    button.replaceChildren(document.createTextNode(year), chevron);
    months.hidden = !open;
  };
  button.addEventListener("click", () => {
    if (openYears.has(year)) openYears.delete(year);
    else openYears.add(year);
    syncExpanded();
  });
  const syncChecked = () => {
    const selected = options.filter(({ key }) => columnFilterDraft.has(key)).length;
    checkbox.checked = selected === options.length;
    checkbox.indeterminate = selected > 0 && selected < options.length;
  };
  months.addEventListener("change", syncChecked);
  checkbox.addEventListener("change", () => {
    for (const { key } of options) {
      if (checkbox.checked) columnFilterDraft.add(key);
      else columnFilterDraft.delete(key);
    }
    months.replaceChildren(...options.map(createColumnFilterOption));
    syncChecked();
  });
  syncExpanded();
  syncChecked();
  row.append(checkbox, button);
  group.append(row, months);
  return group;
}

/** Under the funnel — centred on it, kept inside the window — just below the header. */
function positionColumnFilterPopover(entry) {
  const pop = document.getElementById("columnFilterPopover");
  if (!pop || !entry?.th) return;
  const header = entry.th.getBoundingClientRect();
  const icon = (entry.hit ?? entry.th).getBoundingClientRect();
  const centre = icon.left + icon.width / 2;
  const left = Math.min(Math.max(8, centre - pop.offsetWidth / 2), window.innerWidth - pop.offsetWidth - 8);
  pop.style.top = `${header.bottom + 4}px`;
  pop.style.left = `${left}px`;
}

function applyColumnFilterFromPopover() {
  const entry = openColumnFilter;
  if (!entry || entry.sortOnly) return;
  const all = entry.options().map(o => o.key);
  // Everything ticked is the same as no filter.
  entry.selected = all.every(k => columnFilterDraft.has(k)) ? null : new Set(columnFilterDraft);
  entry.useDefault = false;
  entry.th.classList.toggle("filter-active", Boolean(entry.selected));
  closeColumnFilterPopover();
  entry.onChange();
}

function setColumnFilterDraftAll(on) {
  if (!openColumnFilter || openColumnFilter.sortOnly) return;
  columnFilterDraft = on ? new Set(openColumnFilter.options().map(o => o.key)) : new Set();
  renderColumnFilterList();
}

function initColumnFilterPopover() {
  document.getElementById("columnFilterSelectAll")?.addEventListener("click", () => setColumnFilterDraftAll(true));
  document.getElementById("columnFilterClearAll")?.addEventListener("click", () => setColumnFilterDraftAll(false));
  document.getElementById("columnFilterOk")?.addEventListener("click", applyColumnFilterFromPopover);
  document.getElementById("columnFilterCancel")?.addEventListener("click", closeColumnFilterPopover);
  document.querySelectorAll("#columnFilterPopover .column-filter-sort-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const entry = openColumnFilter;
      if (!entry) return;
      // The direction already on clears it.
      applyHeaderMenuSort(entry, columnSortDir(entry.th) === btn.dataset.dir ? null : btn.dataset.dir);
    });
  });

  document.addEventListener("click", e => {
    const pop = document.getElementById("columnFilterPopover");
    if (!pop || pop.hidden) return;
    if (pop.contains(e.target) || e.target.closest("th.th-menu")) return;
    closeColumnFilterPopover();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") closeColumnFilterPopover();
    if (e.key === "Enter" && openColumnFilter && document.getElementById("columnFilterPopover")?.contains(document.activeElement)) {
      if (document.activeElement.closest(".column-filter-year button")) return;
      e.preventDefault();
      applyColumnFilterFromPopover();
    }
  });
  window.addEventListener("resize", () => {
    if (openColumnFilter) positionColumnFilterPopover(openColumnFilter);
  });
  // The tables scroll under a fixed popover — close it rather than leave it floating.
  document.addEventListener("scroll", e => {
    if (openColumnFilter && !document.getElementById("columnFilterPopover")?.contains(e.target)) closeColumnFilterPopover();
  }, true);
}

// ── Months ───────────────────────────────────────────────────────────────────

/** "2026-10-28" → "2026-10"; no date → "(Blank)". */
function monthFilterKey(ymdValue) {
  return /^\d{4}-\d{2}/.test(ymdValue ?? "") ? ymdValue.slice(0, 7) : BLANK_FILTER_LABEL;
}

/** One option per month present, oldest first, then (Blank) — with counts. */
function monthFilterOptions(dates, { monthOnly = false } = {}) {
  const counts = new Map();
  dates.forEach(d => {
    const key = monthFilterKey(d);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return [...counts.keys()]
    .sort((a, b) => (a === BLANK_FILTER_LABEL) - (b === BLANK_FILTER_LABEL) || a.localeCompare(b))
    .map(key => ({
      key,
      count: counts.get(key),
      label: key === BLANK_FILTER_LABEL
        ? "No IHD"
        : new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1).toLocaleString(undefined, { month: "long", year: monthOnly ? undefined : "numeric" }),
    }));
}
