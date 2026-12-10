/**
 * Photoshoots — the shoots themselves, and the Need to Shoot list. Two pages
 * (views "photoshoots" and "needToShoot") sharing one toolbar.
 *
 *   Need to Shoot   every style flagged for pictures and not yet done. Its
 *                   type (New Style / New Color / Recut) comes from its PO;
 *                   the one choice here is Photoshoot or CG. Photoshoot puts
 *                   it in the next studio shoot; CG keeps it out of shoots.
 *   Shoots          each shoot: date, studio / editorial, model, styles.
 *                   Clicking one opens its side pane; marking it complete
 *                   records its styles as shot, and they leave the list.
 *
 * A set's pieces (js/store.js groupBySet) stay together in both: next to each
 * other on Need to Shoot, and moved as one when a shoot is reordered.
 *
 * The shared status badge (createShootStatusBadge) also shows in the Styles
 * table's Shoot column.
 */

let needReasonFilter = "all";   // "all" | a type (SHOOT_REASONS key)
let shootFilter = "all";        // "all" | "planned" | "complete"
let needSelectedKeys = new Set();
let filteredNeedRows = [];
let needPage = 1;
let needPageSize = TABLE_PAGE_SIZE_DEFAULT; // read once the page loads (initPhotoshoots)
/** The filters the page was last drawn with — a change starts back at page 1. */
let needPagedFor = "";
let paneShootId = null;

// ── Status badge ─────────────────────────────────────────────────────────────

function formatShootDate(ymdValue) {
  return ymdValue ? formatTaskDate(ymdValue) : "No date";
}

/** M/D (11/20), for the Photoshoots list and a shoot's header. */
function formatShootDateMd(ymdValue) {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(ymdValue ?? "");
  return m ? `${Number(m[1])}/${Number(m[2])}` : "No date";
}

/** MM/DD, for the small date pill in a Shoot cell. */
function formatShootDateShort(ymdValue) {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(ymdValue ?? "");
  return m ? `${m[1]}/${m[2]}` : "No date";
}

/**
 * Where a style stands: To shoot / Scheduled · date / Shot · date — or
 * nothing at all when it isn't on the list.
 */
function describeShootStatus(styleNo, color) {
  const entry = getShootListEntry(styleNo, color);
  if (!entry) return null;
  if (entry.shotShootId === CG_SHOOT_ID) {
    // Marked complete by hand: made in Photoshop or with AI.
    const date = formatLongDate(entry.shotAt.slice(0, 10));
    return { tone: "shot", label: `Done (No Photoshoot) · ${date}`, short: formatShootDateShort(entry.shotAt), method: "cg", shoots: [] };
  }
  if (entry.shotShootId) {
    const shoot = getPhotoshootById(entry.shotShootId);
    const date = shoot ? formatShootDate(shoot.date) : formatLongDate(entry.shotAt.slice(0, 10));
    const shortDate = formatShootDateShort(shoot ? shoot.date : entry.shotAt);
    return { tone: "shot", label: date, short: shortDate, shoots: shoot ? [shoot] : [] };
  }
  const planned = getPlannedShootsFor(styleNo, color);
  if (planned.length) {
    const next = planned[0];
    return {
      tone: "scheduled",
      label: `Scheduled · ${formatShootDate(next.date)}${planned.length > 1 ? ` +${planned.length - 1}` : ""}`,
      short: `${formatShootDateShort(next.date)}${planned.length > 1 ? ` +${planned.length - 1}` : ""}`,
      shoots: planned,
    };
  }
  const method = getShootMethod(styleNo, color);
  if (method === "cg" && entry.generatedAt) {
    return { tone: "generated", method, label: "Gen", shoots: [] };
  }
  return { tone: "needed", method, label: method === "cg" ? getShootMethodLabel(method) : method === "photoshoot" ? "Photoshoot · not scheduled" : "To decide", shoots: [] };
}

const SHOOT_REASON_ICON_PATHS = {
  newStyle: '<path d="M20.38 3.46 16 2a4 4 0 0 1-8 0L3.62 3.46a2 2 0 0 0-1.34 2.23l.58 3.47a1 1 0 0 0 .99.84H6v10c0 1.1.9 2 2 2h8a2 2 0 0 0 2-2V10h2.15a1 1 0 0 0 .99-.84l.58-3.47a2 2 0 0 0-1.34-2.23z"/>',
  newColor: '<path d="m19 11-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2c.8.8 2 .8 2.8 0L19 11Z"/><path d="m5 2 5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 1.7-2.4 2-4 .3 1.6 2 2.4 2 4Z"/>',
  recut: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.12 15.88"/><path d="M14.47 14.48 20 20"/><path d="M8.12 8.12 12 12"/>',
  reshoot: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
};

/** New Style = a T-shirt, New Color = a paint bucket, Recut = scissors, Reshoot = a camera. */
function shootReasonIcon(key) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true">${SHOOT_REASON_ICON_PATHS[key] ?? ""}</svg>`;
}

/** The colours of the POs page's pill (crm.css .po-line) for each type. */
const SHOOT_TYPE_PILL_KIND = { newStyle: "new", newColor: "newColor", recut: "recut" };

/**
 * A type as the POs page's pill — icon and label. "" when there's no type.
 * The same markup goes into the PDF reports (js/exports.js).
 */
function shootTypePillHtml(type) {
  const label = getShootReasonLabel(type);
  if (!label) return "";
  return `<span class="po-line" data-kind="${SHOOT_TYPE_PILL_KIND[type] ?? "other"}"><span class="po-line-icons">${shootReasonIcon(type)}</span><span>${escapeHtml(label)}</span></span>`;
}

/** A style's type pill (from its PO, New Style → New Color once another colour has model photos — js/store.js getShootType), or a dash. */
function createShootTypePill(styleNo, color) {
  const type = getShootType(styleNo, color);
  const wrap = document.createElement("span");
  wrap.className = "shoot-type-cell";
  if (!type) {
    setDisplayText(wrap, EMPTY_DISPLAY);
    wrap.title = "Not on a PO";
    return wrap;
  }
  wrap.innerHTML = shootTypePillHtml(type);
  const sibling = type !== getPoShootType(styleNo, color) ? getPhotographedSibling(styleNo, color) : null;
  wrap.title = sibling ? `New Color — its PO says New Style, but ${sibling.color} already has model photos`
    : PO_KIND_SHOOT_TYPE[getStylePoKind(styleNo, color)] ? `${getShootReasonLabel(type)} — from its PO` : getShootReasonLabel(type);
  return wrap;
}

const SHOOT_ADD_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
/** The camera and slashed camera used for shoot methods. */
function shootMethodIcon(method, { size = 15, report = false } = {}) {
  if (!SHOOT_METHOD_KEYS.includes(method)) return "";
  const slash = method === "cg" ? '<path d="m2 2 20 20"/>' : "";
  const attributes = report ? `role="img" aria-label="${getShootMethodLabel(method)}"` : 'aria-hidden="true"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" class="shoot-method-icon${report ? " report-camera" : ""}" data-shoot-method="${method}" fill="none" stroke="currentColor" stroke-width="${method === "photoshoot" ? 2.5 : 1.6}" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" ${attributes}>${SHOOT_REASON_ICON_PATHS.reshoot}${slash}</svg>`;
}

/** "MMT1290 BLACK", or "MMT1290 BLACK + 1 set piece" when its set went with it. */
function describeShootPick(styleNo, color, count) {
  return `${styleNo} ${color}${count > 1 ? ` + ${count - 1} set ${count === 2 ? "piece" : "pieces"}` : ""}`;
}

/** What to say after a Photoshoot / CG choice (setShootMethod's result). */
function shootMethodMessage(what, method, result) {
  if (method === "cg") return `${what}: No Photoshoot`;
  if (!method) return `${what}: back to undecided`;
  if (result.shoot) return `${what} added to ${getPhotoshootTitle(result.shoot)} (${formatShootDate(result.shoot.date)})`;
  return getNextStudioShoot() ? `${what}: Photoshoot` : `${what}: Photoshoot — no studio shoot is planned, so it joins the next one you create`;
}

/**
 * The Shoot buttons. A style that isn't waiting gets one button, to put it
 * on Need to Shoot (`suggested`: filled in pale, on the POs page). One that
 * is waiting gets the choice: Photoshoot or CG. The lit one is what was
 * picked — click it again to undo, the other to switch. A set's waiting
 * pieces follow. `onDone` redraws after a change.
 */
function createShootPicker(styleNo, color, onDone, { suggested = false, menu = true } = {}) {
  const entry = getShootListEntry(styleNo, color);
  const waiting = Boolean(entry && !entry.shotShootId);
  const style = { styleNo, color };
  const wrap = document.createElement("span");
  wrap.className = "shoot-picker";
  const run = async work => {
    wrap.querySelectorAll("button").forEach(b => { b.disabled = true; });
    try {
      const message = await work();
      if (message) showIndicator(message, "success");
    } catch (err) {
      showIndicator(err.message || "Couldn't save.", "error");
    }
    onDone();
  };

  if (!waiting) {
    // Nothing to decide yet: faded until its row is hovered (crm.css).
    wrap.classList.add("is-unpicked");
    const type = PO_KIND_SHOOT_TYPE[getStylePoKind(styleNo, color)] ? getShootReasonLabel(getShootType(styleNo, color)) : "";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "shoot-pick shoot-pick-add" + (suggested ? " is-suggested" : "");
    btn.innerHTML = `${SHOOT_ADD_ICON}<span>Shoot</span>`;
    btn.title = `${entry ? "Done before — put it back on Need to Shoot" : "Add to Need to Shoot"}${type ? ` (${type})` : ""}${suggested ? " — suggested: no model photos" : ""}`;
    btn.setAttribute("aria-label", `${btn.title}: ${styleNo} ${color}`);
    btn.addEventListener("click", () => run(async () => {
      await addToShootList([style]);
      return `${styleNo} ${color} added to Need to Shoot`;
    }));
    wrap.appendChild(btn);
  } else {
    const method = getShootMethod(styleNo, color);
    if (!method) {
      wrap.classList.add("is-waiting");
      wrap.title = "On Need to Shoot — Photoshoot or No Photoshoot?";
    }
    SHOOT_METHODS.forEach(({ key, label }) => {
      const on = method === key;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shoot-pick shoot-pick-method";
      btn.dataset.method = key;
      // An icon; the name is in the tooltip and the label.
      btn.innerHTML = shootMethodIcon(key);
      btn.setAttribute("aria-pressed", String(on));
      const next = getNextStudioShoot();
      btn.title = on ? `${label} — click again to undo`
        : key === "cg" ? "No Photoshoot: kept out of photoshoots"
        : next ? `Photoshoot: goes into the next studio shoot — ${getPhotoshootTitle(next)}, ${formatShootDate(next.date)}`
        : "Photoshoot: no studio shoot is planned yet — it joins the next one you create";
      btn.setAttribute("aria-label", `${label}: ${styleNo} ${color}`);
      btn.addEventListener("click", () => {
        const value = on ? "" : key;
        // Leaving Photoshoot takes it out of the shoot it's in (and its place in the order).
        const planned = value !== "photoshoot" ? getPlannedShootsFor(styleNo, color) : [];
        if (planned.length && !confirm(`${styleNo} ${color} is in ${getPhotoshootTitle(planned[0])} (${formatShootDate(planned[0].date)}). Take it out${value === "cg" ? " and choose No Photoshoot" : ""}?`)) return;
        run(async () => {
          const result = await setShootMethod([style], value);
          return shootMethodMessage(describeShootPick(styleNo, color, result.count), value, result);
        });
      });
      wrap.appendChild(btn);
    });
  }
  if (menu) wrap.appendChild(createShootMenuButton(styleNo, color, onDone));
  return wrap;
}

// ── Shoot cell menu ──────────────────────────────────────────────────────────
//
// The ⋮ after the Shoot buttons: Add to Photoshoot (a particular planned one,
// or a new one), Mark as Complete — for pictures made in Photoshop or with
// AI, logged as No Photoshoot today on the Complete page — and, for a waiting style,
// Remove from Need to Shoot.

function closeShootMenu() {
  document.getElementById("shootMenu")?.remove();
}

function createShootMenuButton(styleNo, color, onDone) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "shoot-menu-btn";
  btn.title = "More: add to a particular photoshoot, mark as complete, or remove";
  btn.setAttribute("aria-label", `More for ${styleNo} ${color}`);
  btn.setAttribute("aria-haspopup", "menu");
  btn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>';
  btn.addEventListener("click", e => {
    e.stopPropagation();
    const open = document.getElementById("shootMenu");
    if (open?.dataset.for === styleKey(styleNo, color)) closeShootMenu();
    else openShootMenu(btn, styleNo, color, onDone);
  });
  return btn;
}

function openShootMenu(anchor, styleNo, color, onDone) {
  closeShootMenu();
  const menu = document.createElement("div");
  menu.id = "shootMenu";
  menu.dataset.for = styleKey(styleNo, color);
  menu.className = "header-menu-dropdown shoot-menu";
  menu.setAttribute("role", "menu");
  menu.addEventListener("click", e => e.stopPropagation());

  const item = (label, onClick, { sub = false, disabled = false, title = "" } = {}) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "header-menu-item" + (sub ? " shoot-menu-sub" : "");
    b.setAttribute("role", "menuitem");
    b.textContent = label;
    b.disabled = disabled;
    if (title) b.title = title;
    b.addEventListener("click", onClick);
    return b;
  };
  const style = { styleNo, color };

  const showShoots = () => {
    const planned = getAllPhotoshoots().filter(s => s.status === "planned").sort((a, b) => a.date.localeCompare(b.date));
    const complete = getRecentCompleteShoots();
    const key = styleKey(styleNo, color);
    const shootItem = s => {
      const already = s.styles.some(x => styleKey(x.styleNo, x.color) === key);
      return item(`${formatShootDateShort(s.date)} · ${getPhotoshootTitle(s)}`, async () => {
        closeShootMenu();
        if (!confirmAddToCompleteShoot(s, 1)) return;
        try {
          await addStylesToPhotoshoot(s.id, [style]);
          showIndicator(`${styleNo} ${color} added to ${getPhotoshootTitle(s)} (${formatShootDate(s.date)})${s.status === "complete" ? " — recorded as shot" : ""}`, "success");
        } catch (err) {
          showIndicator(err.message || "Couldn't add to the shoot.", "error");
        }
        onDone();
      }, { sub: true, disabled: already, title: already ? "Already in this shoot" : s.status === "complete" ? "Complete — it's recorded as shot in this shoot" : "" });
    };
    const heading = text => Object.assign(document.createElement("div"), { className: "shoot-menu-heading", textContent: text });
    menu.replaceChildren(
      heading("Add to Photoshoot"),
      ...planned.map(shootItem),
      ...(complete.length ? [heading("Complete — recorded as shot"), ...complete.map(shootItem)] : []),
      item("New photoshoot…", () => {
        closeShootMenu();
        openPhotoshootForm(null, [style]);
      }, { sub: true }),
    );
    place();
    menu.querySelector("button:not(:disabled)")?.focus();
  };

  const entry = getShootListEntry(styleNo, color);
  const done = Boolean(entry?.shotShootId);
  const cgWorkflow = anchor.closest("#needTable") && entry?.method === "cg" && !done;
  const generated = Boolean(entry?.generatedAt);
  menu.append(
    item("Add to Photoshoot ›", showShoots),
    item(cgWorkflow ? (generated ? "Done" : "Gen") : "Mark as Complete", async () => {
      closeShootMenu();
      try {
        if (cgWorkflow) await advanceCgProduction(styleNo, color, generated);
        else await markStylesCompleteCg([style]);
        const message = cgWorkflow && !generated ? "marked generated" : "marked complete (No Photoshoot)";
        showIndicator(`${styleNo} ${color} ${message}`, "success");
      } catch (err) {
        showIndicator(err.message || "Couldn't save the shoot status.", "error");
      }
      onDone();
    }, { disabled: done, title: done ? "Already done" : cgWorkflow && !generated ? "Mark generated" : "Mark complete and log as No Photoshoot" }),
  );
  if (needsShoot(styleNo, color)) {
    menu.append(item("Remove from Need to Shoot", async () => {
      closeShootMenu();
      const planned = getPlannedShootsFor(styleNo, color);
      if (planned.length && !confirm(`${styleNo} ${color} is in ${getPhotoshootTitle(planned[0])} (${formatShootDate(planned[0].date)}). Take it out of the shoot and off Need to Shoot?`)) return;
      try {
        await removeFromPlannedShoots([style]);
        await removeFromShootList([style]);
        showIndicator(`${styleNo} ${color} taken off Need to Shoot`, "success");
      } catch (err) {
        showIndicator(err.message || "Couldn't remove it.", "error");
      }
      onDone();
    }));
  }
  document.body.appendChild(menu);

  // Under the button, kept inside the window.
  function place() {
    const r = anchor.getBoundingClientRect();
    const left = Math.min(r.left, window.innerWidth - menu.offsetWidth - 8);
    const below = r.bottom + 4;
    const top = below + menu.offsetHeight > window.innerHeight - 8 ? r.top - menu.offsetHeight - 4 : below;
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top = `${Math.max(8, top)}px`;
  }
  place();
  menu.querySelector("button")?.focus();
}

/** `compact`: the short label (the Shoot column, beside the camera / AI buttons). */

/** The Photoshoots page with that shoot open. */
function goToPhotoshoot(id) {
  if (!getPhotoshootById(id)) return;
  switchAppView("photoshoots");
  if (getCurrentAppView() === "photoshoots") openShootPane(id);
}

function createShootStatusBadge(styleNo, color, { compact = false } = {}) {
  const status = describeShootStatus(styleNo, color);
  const el = document.createElement("span");
  if (!status) {
    setDisplayText(el, EMPTY_DISPLAY);
    return el;
  }
  el.className = "shoot-status";
  el.dataset.tone = status.tone;
  // A scheduled date takes its shoot's type colour (Studio / Editorial).
  if (status.tone === "scheduled") el.dataset.shootType = status.shoots[0].type;
  el.textContent = compact ? status.short ?? status.label : status.label;
  if (compact) el.title = status.label;
  if (status.method === "cg") el.insertAdjacentHTML("afterbegin", shootMethodIcon("cg", { size: 11 }));
  if (status.shoots.length) {
    el.title = (compact ? `${status.label}\n` : "") + status.shoots.map(s => `${getPhotoshootTitle(s)} · ${getPhotoshootTypeLabel(s.type)} · ${formatShootDate(s.date)}${s.model ? ` · ${s.model}` : ""}`).join("\n")
      + "\nClick to open the photoshoot";
    // A camera in front; a click opens the (next) photoshoot on the Photoshoots page.
    el.classList.add("is-link");
    el.setAttribute("role", "link");
    el.tabIndex = 0;
    el.insertAdjacentHTML("afterbegin", shootMethodIcon("photoshoot", { size: 11 }));
    const open = e => {
      e.preventDefault();
      e.stopPropagation();
      goToPhotoshoot(status.shoots[0].id);
    };
    el.addEventListener("click", open);
    el.addEventListener("keydown", e => { if (e.key === "Enter") open(e); });
  }
  return el;
}


// ── Column sorting ───────────────────────────────────────────────────────────
//
// Click a header: ascending → descending → back to the default order. Blank
// values sort last either way. Dates are "YYYY-MM-DD", so they sort as text.

const needSort = { col: null, dir: 1 };
const shootSort = { col: null, dir: 1 };

const NEED_SORT_COLUMNS = {
  styleNo: r => r.styleNo,
  color: r => r.color,
  description: r => r.description,
  type: r => String(SHOOT_REASON_KEYS.indexOf(r.type) + 1 || 9),
  available: r => r.availableDate,
  category: r => r.category,
  season: r => r.season,
  n41: r => r.n41,
  // As it shows: a tentative 1/1 PO ETA shows blank, so it sorts as blank;
  // an old 0026-11-16 shows as 11/16/26, so it sorts as 2026.
  ihd: r => ihdSortValue(findStyle(r.styleNo, r.color)),
  // To decide, then Photoshoot by shoot date (not scheduled last), then CG.
  shoot: r => (!r.method ? "0" : r.method === "photoshoot" ? `1${r.nextDate || "9999"}` : "2"),
  // PP, Show, TOP; none last.
  sample: r => { const i = NEED_SAMPLE_STATUSES.findIndex(s => s.key === needSampleKey(r)); return i < 0 ? "" : String(i); },
  added: r => r.addedAt,
};

const SHOOT_SORT_COLUMNS = {
  date: s => s.date,
  name: s => getPhotoshootTitle(s),
  type: s => getPhotoshootTypeLabel(s.type),
  styles: s => String(s.styles.length).padStart(6, "0"),
};

/**
 * Blanks go last — except with `blankFirstAscending` (IHD columns): soonest
 * first puts the styles with no IHD at the top, latest first at the bottom.
 */
function compareSortValues(a, b, dir, { blankFirstAscending = false } = {}) {
  const x = String(a ?? "").trim();
  const y = String(b ?? "").trim();
  if (!x || !y) return ((x ? -1 : 0) + (y ? 1 : 0)) * (blankFirstAscending && dir === 1 ? -1 : 1);
  return dir * x.localeCompare(y, undefined, { numeric: true, sensitivity: "base" });
}

/** Date columns where soonest first puts the blanks on top. */
const BLANK_FIRST_SORT_COLUMNS = new Set(["ihd"]);

/** Re-sort `rows` in place by the clicked column; the existing order breaks ties. */
function applyColumnSort(rows, sort, columns) {
  if (!sort.col || !columns[sort.col]) return;
  const value = columns[sort.col];
  const opts = { blankFirstAscending: BLANK_FIRST_SORT_COLUMNS.has(sort.col) };
  const order = new Map(rows.map((r, i) => [r, i]));
  rows.sort((a, b) => compareSortValues(value(a), value(b), sort.dir, opts) || order.get(a) - order.get(b));
}

function initColumnSort(tableId, sort, columns, render) {
  const headers = [...document.querySelectorAll(`#${tableId} thead th[data-col]`)];
  headers.forEach(th => {
    if (!columns[th.dataset.col]) {
      th.classList.add("th-no-sort");
      return;
    }
    th.addEventListener("click", () => {
      if (sort.col === th.dataset.col) {
        if (sort.dir === 1) sort.dir = -1;
        else { sort.col = null; sort.dir = 1; }
      } else {
        sort.col = th.dataset.col;
        sort.dir = 1;
      }
      headers.forEach(h => {
        h.classList.remove("sorted-asc", "sorted-desc");
        if (h.dataset.col === sort.col) h.classList.add(sort.dir === 1 ? "sorted-asc" : "sorted-desc");
      });
      render();
    });
  });
}

// ── The two pages ────────────────────────────────────────────────────────────

function isPhotoshootView(view = getCurrentAppView()) {
  return view === "photoshoots" || view === "needToShoot";
}

function renderPhotoshootsView() {
  const need = getCurrentAppView() === "needToShoot";
  document.getElementById("needToolbarControls").hidden = !need;
  document.getElementById("shootsToolbarControls").hidden = need;
  document.getElementById("needTableWrap").hidden = !need;
  document.getElementById("shootsTableWrap").hidden = need;
  document.getElementById("needRowCounter").hidden = !need;
  document.getElementById("shootsRowCounter").hidden = need;
  document.getElementById("needSearchInput").hidden = !need;
  document.getElementById("shootSearchInput").hidden = need;
  document.getElementById("newShootBtn").hidden = need;
  if (need) leaveShootsPage();

  if (need) renderNeedTable(); else renderShootsTable();
}

/** After any change: redraw whatever shows shoot status. */
function refreshPhotoshootViews() {
  // The style pane's details (shoot buttons, IHD) follow changes made in a table.
  const paneStyleNow = paneStyle && findStyle(paneStyle.styleNo, paneStyle.color);
  if (paneStyleNow) renderStylePaneSummary(paneStyleNow);
  if (isPhotoshootView()) renderPhotoshootsView();
  if (getCurrentAppView() === "styles" && typeof renderStylesTable === "function") renderStylesTable();
  if (getCurrentAppView() === "complete") renderCompleteView();
  if (getCurrentAppView() === "pos" && typeof renderPoView === "function") renderPoView();
  // Shoots sit on the Home calendar too.
  refreshCalendarIfActive();
  if (paneShootId) {
    const shoot = getPhotoshootById(paneShootId);
    if (shoot) renderShootPane(shoot); else closeShootPane();
  }
}

// ── Need to Shoot ────────────────────────────────────────────────────────────

/** A list entry joined to its style record (when the database has it). */
function buildNeedRows() {
  return getShootListEntries()
    // Done ones (shot, or CG) are on the Complete page instead.
    .filter(e => !e.shotShootId)
    .map(e => {
      const style = findStyle(e.styleNo, e.color);
      const status = describeShootStatus(e.styleNo, e.color);
      return {
        styleNo: e.styleNo,
        color: e.color,
        description: style?.description ?? "",
        category: style?.category ?? "",
        season: style?.season ?? "",
        n41: style?.status ?? "",
        addedAt: e.addedAt,
        // From its PO, not chosen (js/store.js getShootType).
        type: getShootType(e.styleNo, e.color),
        // Photoshoot / CG — "" until it's decided.
        method: getShootMethod(e.styleNo, e.color),
        availableDate: style?.availableDate ?? "",
        notes: style?.notes ?? "",
        status,
        nextDate: status?.tone === "scheduled" ? status.shoots[0].date : "",
      };
    });
}

// ── IHD months ───────────────────────────────────────────────────────────────
//
// Down the left of Need to Shoot: Show all, No month, then each month (Available, or a real IHD) on the
// list in a folder per year that opens and closes. Each month (and No month)
// has a tick box: the list shows the ticked ones together, a year's box ticks
// all its months, and Show all (or nothing ticked) shows everything. Only
// months some style on the list has are shown.

/** The ticked months ("none" | "YYYY-MM"); empty = all. */
const needIhdMonths = new Set();
/** Open year folders, by year — this year's to start. */
const needOpenYears = new Set([String(new Date().getFullYear())]);

/**
 * The row's month — its Available month, else its IHD's (styleScheduleMonth);
 * from a PO, the month that PO line is under on the POs page — or "none".
 */
function needIhdMonthKey(r) {
  const style = findStyle(r.styleNo, r.color);
  return (style?.ihdFromPo && style.ihdMonth) || styleScheduleMonth(style, style?.ihd) || "none";
}

/**
 * One line of the month list: Show all ("all") a button that clears the
 * ticks; a month or No month a tick box that adds it to / takes it from the
 * ticked ones.
 */
function createNeedMonthItem(key, label, count, { top = false, title = "" } = {}) {
  const all = key === "all";
  const on = all ? needIhdMonths.size === 0 : needIhdMonths.has(key);
  const item = document.createElement("div");
  item.className = "po-month" + (top ? " po-month--top" : "") + (all && on ? " is-active" : "") + (all ? "" : " need-month-check");
  const pick = document.createElement(all ? "button" : "label");
  pick.className = "po-month-pick";
  const name = document.createElement("span");
  name.className = "po-month-name";
  name.textContent = label;
  if (title) name.title = title;
  const n = document.createElement("span");
  n.className = "po-month-count";
  n.textContent = count.toLocaleString();
  n.title = `${count.toLocaleString()} ${count === 1 ? "color" : "colors"}`;
  if (all) {
    pick.type = "button";
    pick.setAttribute("aria-pressed", String(on));
    pick.addEventListener("click", () => {
      needIhdMonths.clear();
      renderNeedTable();
    });
    pick.append(name, n);
  } else {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = on;
    box.addEventListener("change", () => {
      if (box.checked) needIhdMonths.add(key); else needIhdMonths.delete(key);
      renderNeedTable();
    });
    pick.append(box, name, n);
  }
  item.appendChild(pick);
  return item;
}

/** `rows`: the list before the month filter, so each count is what picking it shows. */
function renderNeedMonthList(rows) {
  const list = document.getElementById("needMonthList");
  if (!list) return;
  const counts = new Map();
  rows.forEach(r => {
    const key = needIhdMonthKey(r);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  // Ticked months stay listed (at 0) while other filters hide all of them.
  needIhdMonths.forEach(m => { if (!counts.has(m)) counts.set(m, 0); });
  const months = [...counts.keys()].filter(k => k !== "none").sort();

  const nodes = [createNeedMonthItem("all", "Show all", rows.length, { top: true })];
  if (counts.has("none")) nodes.push(createNeedMonthItem("none", "No month", counts.get("none"), { top: true }));
  const byYear = new Map();
  months.forEach(m => {
    const y = m.slice(0, 4);
    if (!byYear.has(y)) byYear.set(y, []);
    byYear.get(y).push(m);
  });
  byYear.forEach((ms, year) => {
    const open = needOpenYears.has(year);
    const head = document.createElement("button");
    head.type = "button";
    head.className = "po-year";
    head.setAttribute("aria-expanded", String(open));
    head.innerHTML = `<span class="po-year-chevron" aria-hidden="true">${open ? "▾" : "▸"}</span>${open ? PO_FOLDER_OPEN_ICON : PO_FOLDER_ICON}`;
    const label = document.createElement("span");
    label.className = "po-year-name";
    label.textContent = year;
    head.appendChild(label);
    head.addEventListener("click", () => {
      if (needOpenYears.has(year)) needOpenYears.delete(year); else needOpenYears.add(year);
      renderNeedTable();
    });
    // The year's tick box: ticks (or clears) all its months; part-ticked
    // when only some are.
    const ticked = ms.filter(m => needIhdMonths.has(m)).length;
    const yearBox = document.createElement("input");
    yearBox.type = "checkbox";
    yearBox.className = "need-year-check";
    yearBox.checked = ticked === ms.length;
    yearBox.indeterminate = ticked > 0 && ticked < ms.length;
    yearBox.setAttribute("aria-label", `All of ${year}`);
    yearBox.title = `All of ${year}`;
    yearBox.addEventListener("click", e => e.stopPropagation());
    yearBox.addEventListener("change", () => {
      ms.forEach(m => { if (yearBox.checked) needIhdMonths.add(m); else needIhdMonths.delete(m); });
      renderNeedTable();
    });
    const row = document.createElement("div");
    row.className = "need-year-row";
    row.append(yearBox, head);
    nodes.push(row);
    if (open) nodes.push(...ms.map(m => createNeedMonthItem(m,
      new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleString(undefined, { month: "long" }),
      counts.get(m), { title: formatPoMonth(m) })));
  });
  list.replaceChildren(...nodes);
}

/**
 * Need to Shoot's default order: Available month, oldest first (none last);
 * in a month, each Style #'s colours together, the Style #s by their
 * soonest IHD (no IHD on top), then Style #; a Style #'s colours by IHD,
 * then colour.
 */
function sortNeedRowsDefault(rows) {
  const month = r => /^\d{4}-\d{2}/.exec(String(r.availableDate ?? ""))?.[0] ?? "";
  const ihd = NEED_SORT_COLUMNS.ihd;
  const groupKey = r => `${month(r)}\u0000${r.styleNo.toUpperCase()}`;
  /** month + Style # → its soonest IHD ("" with none). */
  const groupIhd = new Map();
  rows.forEach(r => {
    const key = groupKey(r);
    const d = ihd(r);
    const best = groupIhd.get(key);
    if (best === undefined || (d && (!best || d < best))) groupIhd.set(key, d);
  });
  // In a month, styles with no IHD come after the dated ones.
  rows.sort((a, b) => compareSortValues(month(a), month(b), 1) ||
    compareSortValues(groupIhd.get(groupKey(a)), groupIhd.get(groupKey(b)), 1) ||
    a.styleNo.localeCompare(b.styleNo, undefined, { numeric: true }) ||
    compareSortValues(ihd(a), ihd(b), 1) ||
    a.color.localeCompare(b.color));
  return rows;
}

function renderNeedTable() {
  const q = (document.getElementById("needSearchInput")?.value ?? "").trim().toLowerCase();
  setActiveSearchQuery(q);

  const preMonthRows = buildNeedRows().filter(r => {
    if (!columnFilterPasses("needTable", "shoot", r.method || "undecided")) return false;
    if (needReasonFilter !== "all" && r.type !== needReasonFilter) return false;
    if (!columnFilterPasses("needTable", "n41", statusFilterKey(r.n41))) return false;
    if (!columnFilterPasses("needTable", "type", r.type || BLANK_FILTER_LABEL)) return false;
    if (!columnFilterPasses("needTable", "available", monthFilterKey(r.availableDate))) return false;
    if (!columnFilterPasses("needTable", "sample", needSampleKey(r))) return false;
    if (!q) return true;
    return `${r.styleNo} ${r.color} ${r.description} ${r.category} ${r.season} ${getShootReasonLabel(r.type)} ${getShootMethodLabel(r.method)} ${r.notes}`.toLowerCase().includes(q);
  });
  renderNeedMonthList(preMonthRows);
  filteredNeedRows = needIhdMonths.size ? preMonthRows.filter(r => needIhdMonths.has(needIhdMonthKey(r))) : preMonthRows;
  sortNeedRowsDefault(filteredNeedRows);
  applyColumnSort(filteredNeedRows, needSort, NEED_SORT_COLUMNS);
  // A set's pieces sit together, where the first of them sorted to.
  const needBlocks = groupBySet(filteredNeedRows);
  filteredNeedRows = needBlocks.flat();
  /** row → its set's block number, for the rows of a set showing more than one piece. */
  const setOf = new Map();
  needBlocks.forEach((b, i) => { if (b.length > 1) b.forEach(r => setOf.set(r, i)); });
  // One level up: neighbouring blocks of the same Style # (or set) in the same
  // Available month — J2644 BLUE, GREEN, YELLOW; a set in two colours.
  const familyOf = familyRuns(needBlocks, r => `${/^\d{4}-\d{2}/.exec(r.availableDate ?? "")?.[0] ?? ""}\u0000${styleFamilyKey(r.styleNo)}`);
  const shootSelection = getColumnFilterSelection("needTable", "shoot");
  const pagedFor = [JSON.stringify(shootSelection?.slice().sort() ?? null), needReasonFilter, [...needIhdMonths].sort().join(","), q].join("|");
  needPage = pagedFor === needPagedFor ? clampTablePage(needPage, filteredNeedRows.length, needPageSize) : 1;
  needPagedFor = pagedFor;

  document.querySelectorAll("#needFilters .filter-btn").forEach(btn => {
    const active = btn.dataset.filter === "all" ? shootSelection === null
      : shootSelection?.length === 1 && shootSelection[0] === btn.dataset.filter;
    btn.classList.toggle("active", Boolean(active));
    btn.setAttribute("aria-pressed", String(Boolean(active)));
  });
  document.querySelectorAll("#needReasonFilters .filter-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.reason === needReasonFilter));
  const counter = document.getElementById("needRowCounter");
  // The list as filtered: a Total box, then one per Available month — each on
  // the same shaded strip as a shoot's counts, with Photoshoot / CG chips.
  if (counter) {
    const boxes = needCountBoxes(filteredNeedRows);
    counter.replaceChildren(...boxes.map(({ label, rows }) => {
      const box = document.createElement("div");
      box.className = "shoot-pane-counts need-count-box" + (label === "Total" ? " is-total" : "");
      box.title = "Styles: each Style # once, whatever its colors — a set once · Outfits: a set's pieces in one color count once · Colors: one per row";
      box.append(Object.assign(document.createElement("span"), { className: "need-count-box-label", textContent: label }),
        ...createStyleCountTotals(rows, { breakdown: true }));
      return box;
    }));
  }

  const tbody = document.getElementById("needTableBody");
  const cols = [...document.querySelectorAll("#needTable thead th[data-col]")].map(th => th.dataset.col);
  if (filteredNeedRows.length === 0) {
    const msg = getShootListEntries().length === 0
      ? "Nothing to shoot yet — use Add suggested on the POs page, or tick styles in the Styles tab."
      : "No styles match the current filters.";
    tbody.innerHTML = `<tr class="state-row"><td colspan="${cols.length}">${escapeHtml(msg)}</td></tr>`;
    syncNeedSelectionUi();
    renderNeedPager();
    return;
  }

  const pageRows = filteredNeedRows.slice((needPage - 1) * needPageSize, needPage * needPageSize);
  // Places on this page, so a group cut by the page break still closes at the edge.
  const setPlace = groupPlaces(pageRows, setOf);
  const familyPlace = groupPlaces(pageRows, familyOf);
  tbody.replaceChildren(...pageRows.map(r => {
    const key = styleKey(r.styleNo, r.color);
    const tr = document.createElement("tr");
    tr.className = "clickable-row";
    tr.dataset.styleNo = r.styleNo;
    tr.dataset.color = r.color;
    if (setPlace.has(r)) {
      tr.classList.add("set-row");
      tr.dataset.setPlace = setPlace.get(r);
    }
    if (familyPlace.has(r)) {
      tr.classList.add("family-row");
      tr.dataset.familyPlace = familyPlace.get(r);
    }
    cols.forEach(col => {
      const td = document.createElement("td");
      td.dataset.col = col;
      switch (col) {
        case "select": {
          const cb = document.createElement("input");
          cb.type = "checkbox";
          cb.className = "row-select";
          cb.checked = needSelectedKeys.has(key);
          cb.setAttribute("aria-label", `Select ${r.styleNo} ${r.color}`);
          cb.addEventListener("change", () => {
            if (cb.checked) needSelectedKeys.add(key); else needSelectedKeys.delete(key);
            syncNeedSelectionUi();
          });
          td.appendChild(cb);
          break;
        }
        case "image": td.appendChild(createStyleThumb(r.styleNo, r.color)); break;
        case "styleNo": {
          const wrap = document.createElement("span");
          wrap.className = "need-style-number";
          const tag = setPlace.has(r) ? createSetTag(r.styleNo, r.color) : document.createElement("span");
          const text = document.createElement("span");
          mountSearchHighlightedText(text, r.styleNo);
          wrap.append(tag, text);
          td.append(wrap);
          break;
        }
        case "type": td.appendChild(createShootTypePill(r.styleNo, r.color)); break;
        case "color": mountStyleColorCell(td, r.styleNo, r.color); break;
        case "available": {
          // The month pill, and under it the IHD once it's confirmed (as on Styles and POs).
          const style = findStyle(r.styleNo, r.color);
          if (style) td.appendChild(createAvailableWithIhd(style));
          else {
            const pill = createAvailablePill(r.availableDate, null);
            if (pill) td.appendChild(pill); else setDisplayText(td, EMPTY_DISPLAY);
          }
          break;
        }
        case "shoot": td.appendChild(createStyleShootCell(findStyle(r.styleNo, r.color) ?? { styleNo: r.styleNo, color: r.color, status: r.n41 }, { sample: false })); break;
        case "sample": mountNeedSampleStatus(td, findStyle(r.styleNo, r.color)); break;
        case "n41": td.appendChild(createStyleStatusPill(r.n41)); break;
        case "added": setDisplayText(td, r.addedAt ? formatLongDate(r.addedAt.slice(0, 10)) : EMPTY_DISPLAY); break;
        case "notes": {
          const style = findStyle(r.styleNo, r.color);
          if (style) td.appendChild(createStyleNotesInput(style, { onSaved: refreshStylePaneSummary }));
          else setDisplayText(td, EMPTY_DISPLAY);
          break;
        }
        default:
          mountSearchHighlightedText(td, r[col] ?? "");
          if (col === "description" && r.description) td.title = r.description;
      }
      tr.appendChild(td);
    });
    return tr;
  }));
  renderNeedPager();
  syncNeedSelectionUi();
  syncStylePaneRows();
}

/** Type header filter: the types on the list, in New Style / New Color / Recut / Reshoot order, then none. */
function needTypeFilterOptions(rows) {
  const counts = new Map();
  rows.forEach(r => {
    const key = r.type || BLANK_FILTER_LABEL;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  const rank = key => (key === BLANK_FILTER_LABEL ? SHOOT_REASON_KEYS.length : SHOOT_REASON_KEYS.indexOf(key));
  return [...counts.keys()]
    .sort((a, b) => rank(a) - rank(b))
    .map(key => ({ key, label: key === BLANK_FILTER_LABEL ? "No type" : getShootReasonLabel(key), count: counts.get(key) }));
}

/** A Need to Shoot row's sample status key, BLANK_FILTER_LABEL for none. */
function needSampleKey(r) {
  return findStyle(r.styleNo, r.color)?.sampleStatus || BLANK_FILTER_LABEL;
}

/** Sample header filter: the statuses on the list, PP / Show / TOP order, then none. */
function needSampleFilterOptions(rows) {
  const counts = new Map();
  rows.forEach(r => {
    const key = needSampleKey(r);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  const rank = key => (key === BLANK_FILTER_LABEL ? NEED_SAMPLE_STATUSES.length : NEED_SAMPLE_STATUSES.findIndex(s => s.key === key));
  return [...counts.keys()]
    .sort((a, b) => rank(a) - rank(b))
    .map(key => ({ key, label: key === BLANK_FILTER_LABEL ? "No sample" : getSampleStatusLabel(key), count: counts.get(key) }));
}

/** Available header filter: the months on the list (as the pills show them, JAN 27), oldest first, then none. */
function needAvailableFilterOptions(rows) {
  const counts = new Map();
  rows.forEach(r => {
    const key = monthFilterKey(r.availableDate);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return [...counts.keys()]
    .sort((a, b) => (a === BLANK_FILTER_LABEL) - (b === BLANK_FILTER_LABEL) || a.localeCompare(b))
    .map(key => ({ key, label: key === BLANK_FILTER_LABEL ? "No Available date" : formatMonYY(key), count: counts.get(key) }));
}

/**
 * `groupOf`: row → group id (rows not in a group are left out). Returns row →
 * "first" | "mid" | "last" | "only" for each grouped row, by where it sits
 * among its neighbours in `rows`.
 */
function groupPlaces(rows, groupOf) {
  const places = new Map();
  rows.forEach((r, i) => {
    if (!groupOf.has(r)) return;
    const id = groupOf.get(r);
    const first = i === 0 || groupOf.get(rows[i - 1]) !== id;
    const last = i === rows.length - 1 || groupOf.get(rows[i + 1]) !== id;
    places.set(r, first && last ? "only" : first ? "first" : last ? "last" : "mid");
  });
  return places;
}

/** The small SET tag beside a Style #; the tooltip names the other pieces. */
function createSetTag(styleNo, color) {
  const tag = document.createElement("span");
  tag.className = "set-tag";
  tag.textContent = "SET";
  tag.dataset.copySet = getSetCopyText(styleNo);
  const mates = getSetMates(styleNo, color).map(s => s.styleNo);
  tag.title = (mates.length ? `A set with ${mates.join(", ")} — kept together` : "A set — kept together") + ` · Right-click to copy ${tag.dataset.copySet}`;
  return tag;
}

function renderNeedPager() {
  renderTablePager("needPager", {
    total: filteredNeedRows.length,
    page: needPage,
    pageSize: needPageSize,
    noun: "Styles",
    onPage: n => {
      needPage = n;
      renderNeedTable();
      document.querySelector("#needTableWrap > .table-scroll-y")?.scrollTo({ top: 0 });
    },
    onPageSize: n => {
      needPageSize = n;
      saveTablePageSize("needTable", n);
      needPage = 1;
      renderNeedTable();
    },
  });
}

function getSelectedNeedStyles() {
  return getShootListEntries()
    .filter(e => needSelectedKeys.has(styleKey(e.styleNo, e.color)))
    .map(e => ({ styleNo: e.styleNo, color: e.color }));
}

function syncNeedSelectionUi() {
  // Drop ticks for rows that are no longer on the list.
  needSelectedKeys = new Set([...needSelectedKeys].filter(k => shootList.has(k)));
  const all = document.getElementById("needSelectAll");
  if (all) {
    const picked = filteredNeedRows.filter(r => needSelectedKeys.has(styleKey(r.styleNo, r.color))).length;
    all.checked = picked > 0 && picked === filteredNeedRows.length;
    all.indeterminate = picked > 0 && picked < filteredNeedRows.length;
  }
  const bar = document.getElementById("needSelectionBar");
  if (bar) bar.hidden = needSelectedKeys.size === 0;
  const count = document.getElementById("needSelectionCount");
  if (count) count.textContent = `${needSelectedKeys.size.toLocaleString()} selected`;

  // Existing shoots to add the selection to: the planned ones, then the latest
  // complete ones (styles added there are recorded as shot).
  const select = document.getElementById("needAddToShootSelect");
  if (select) {
    const planned = getAllPhotoshoots().filter(s => s.status === "planned").sort((a, b) => a.date.localeCompare(b.date));
    const complete = getRecentCompleteShoots();
    const option = s => new Option(`${formatShootDate(s.date)} · ${getPhotoshootTitle(s)} (${s.styles.length})`, s.id);
    const group = (label, shoots) => {
      const g = document.createElement("optgroup");
      g.label = label;
      g.append(...shoots.map(option));
      return g;
    };
    const current = select.value;
    select.replaceChildren(
      new Option(planned.length || complete.length ? "Add to shoot…" : "No shoots yet", ""),
      ...(planned.length ? [group("Planned", planned)] : []),
      ...(complete.length ? [group("Complete — recorded as shot", complete)] : []),
    );
    select.value = [...planned, ...complete].some(s => s.id === current) ? current : "";
    select.disabled = planned.length + complete.length === 0;
  }
}

/** The latest complete shoots (newest first) — the ones offered to add styles to. */
const RECENT_COMPLETE_SHOOTS = 5;
function getRecentCompleteShoots() {
  return getAllPhotoshoots().filter(s => s.status === "complete")
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, RECENT_COMPLETE_SHOOTS);
}

/** Adding to a complete shoot records them as shot: say so first. */
function confirmAddToCompleteShoot(shoot, count) {
  return shoot.status !== "complete" || confirm(`Add ${count === 1 ? "it" : `these ${count}`} to ${getPhotoshootTitle(shoot)} (${formatShootDate(shoot.date)})? That shoot is complete, so ${count === 1 ? "it's" : "they're"} recorded as shot and leave${count === 1 ? "s" : ""} Need to Shoot.`);
}

async function addNeedSelectionToShoot(shootId) {
  const styles = getSelectedNeedStyles();
  if (!shootId || !styles.length) return;
  const target = getPhotoshootById(shootId);
  if (!target || !confirmAddToCompleteShoot(target, styles.length)) {
    const select = document.getElementById("needAddToShootSelect");
    if (select) select.value = ""; // back to "Add to shoot…"
    return;
  }
  try {
    const added = await addStylesToPhotoshoot(shootId, styles);
    const shoot = getPhotoshootById(shootId);
    needSelectedKeys = new Set();
    refreshPhotoshootViews();
    showIndicator(`${added} added to ${getPhotoshootTitle(shoot)} (${formatShootDate(shoot.date)})${shoot.status === "complete" ? " — recorded as shot" : ""}`, "success");
  } catch (err) {
    showIndicator(err.message || "Couldn't add to the shoot.", "error");
  }
}

/** Photoshoot or CG for every ticked style (and the waiting pieces of their sets). */
async function setNeedSelectionMethod(method) {
  const styles = getSelectedNeedStyles();
  if (!styles.length) return;
  if (method === "cg") {
    const inShoots = styles.filter(s => getPlannedShootsFor(s.styleNo, s.color).length).length;
    if (inShoots && !confirm(`${inShoots} of them ${inShoots === 1 ? "is" : "are"} in a planned shoot. Take ${inShoots === 1 ? "it" : "them"} out and choose No Photoshoot?`)) return;
  }
  try {
    const result = await setShootMethod(styles, method);
    needSelectedKeys = new Set();
    refreshPhotoshootViews();
    showIndicator(shootMethodMessage(`${result.count} ${result.count === 1 ? "style" : "styles"}`, method, result), "success");
  } catch (err) {
    showIndicator(err.message || "Couldn't save.", "error");
  }
}

async function removeNeedSelection() {
  const styles = getSelectedNeedStyles();
  if (!styles.length) return;
  const inShoots = styles.filter(s => getPlannedShootsFor(s.styleNo, s.color).length).length;
  const extra = inShoots ? `\n\n${inShoots} of them ${inShoots === 1 ? "is" : "are"} in a planned shoot and will come out of it.` : "";
  if (!confirm(`Take ${styles.length} ${styles.length === 1 ? "style" : "styles"} off Need to Shoot?${extra}`)) return;
  try {
    await removeFromPlannedShoots(styles);
    await removeFromShootList(styles);
    needSelectedKeys = new Set();
    refreshPhotoshootViews();
    showIndicator("Removed from Need to Shoot", "success");
  } catch (err) {
    showIndicator(err.message || "Couldn't remove.", "error");
  }
}

// ── Shoots list ──────────────────────────────────────────────────────────────

/** The Photoshoots page's search, lower-cased ("" when empty). */
function getShootSearchQuery() {
  if (getCurrentAppView() !== "photoshoots") return "";
  return (document.getElementById("shootSearchInput")?.value ?? "").trim().toLowerCase();
}

/** Whether a shoot's style matches the search: its Style #, colour, description or notes. */
function shootStyleMatches(s, q) {
  const style = findStyle(s.styleNo, s.color);
  return `${s.styleNo} ${s.color} ${style?.description ?? ""} ${style?.notes ?? ""}`.toLowerCase().includes(q);
}

/** Whether the search names the shoot itself (name, model, type, notes) rather than its styles. */
function shootItselfMatches(s, q) {
  return `${getPhotoshootTitle(s)} ${s.model} ${getPhotoshootTypeLabel(s.type)} ${s.notes}`.toLowerCase().includes(q);
}

function renderShootsTable() {
  const q = getShootSearchQuery();
  setActiveSearchQuery(q);
  const rows = getAllPhotoshoots().filter(s => {
    if (shootFilter !== "all" && s.status !== shootFilter) return false;
    if (!q) return true;
    return shootItselfMatches(s, q) || s.styles.some(x => shootStyleMatches(x, q));
  });
  // Planned: soonest first. Complete: most recent first.
  rows.sort((a, b) => (shootFilter === "complete" ? -1 : 1) * a.date.localeCompare(b.date));
  applyColumnSort(rows, shootSort, SHOOT_SORT_COLUMNS);

  document.querySelectorAll("#shootFilters .filter-btn").forEach(btn => btn.classList.toggle("active", btn.dataset.filter === shootFilter));
  const counter = document.getElementById("shootsRowCounter");
  if (counter) counter.textContent = rows.length === 1 ? "1 shoot" : `${rows.length} shoots`;

  const tbody = document.getElementById("shootsTableBody");
  const cols = [...document.querySelectorAll("#shootsTable thead th[data-col]")].map(th => th.dataset.col);
  // The list picks what the rest of the page shows: keep the open shoot if
  // it's still listed, else the first one (redraws from there).
  if (getCurrentAppView() === "photoshoots" && !rows.some(s => s.id === paneShootId)) {
    if (rows.length) return openShootPane(rows[0].id);
    closeShootPane();
  }
  if (rows.length === 0) {
    const msg = getAllPhotoshoots().length === 0
      ? "No shoots yet — tick styles on Need to Shoot and use Create photoshoot."
      : "No shoots match the current filters.";
    tbody.innerHTML = `<tr class="state-row"><td colspan="${cols.length}">${escapeHtml(msg)}</td></tr>`;
    return;
  }
  const today = todayYmd();
  tbody.replaceChildren(...rows.map(s => {
    const tr = document.createElement("tr");
    tr.className = "clickable-row" + (s.id === paneShootId ? " is-pane-row" : "");
    tr.dataset.shootId = s.id;
    cols.forEach(col => {
      const td = document.createElement("td");
      td.dataset.col = col;
      switch (col) {
        case "date": {
          setDisplayText(td, formatShootDateMd(s.date));
          if (s.status === "planned" && s.date && s.date < today) td.classList.add("is-overdue");
          break;
        }
        case "name": mountSearchHighlightedText(td, getPhotoshootTitle(s)); break;
        case "type": {
          const pill = document.createElement("span");
          pill.className = "shoot-type";
          pill.dataset.type = s.type;
          pill.textContent = getPhotoshootTypeLabel(s.type);
          td.appendChild(pill);
          break;
        }
        case "styles": {
          td.textContent = String(s.styles.length);
          td.title = s.styles.length === 1 ? "1 style" : `${s.styles.length} styles`;
          break;
        }
      }
      tr.appendChild(td);
    });
    return tr;
  }));
}

// ── A shoot's columns ────────────────────────────────────────────────────────
//
// A shoot's styles are rows on one grid, not a <table>, but the Table view
// (js/table-view.js, "Photoshoots · A shoot's styles") still orders and hides
// these columns. Before them, always: grip · ↑↓ ⤒⤓ · # · photo; after: remove.

/**
 * The columns the Table view moves, with their displayed and minimum widths.
 */
const SHOOT_VIEW_COLUMNS = [
  { col: "style", label: "Style #", width: "minmax(155px, 185px)", min: 155 },
  { col: "color", label: "Color", width: "minmax(170px, 250px)", min: 170 },
  // Its IHD (when it has one) under the pill.
  { col: "avail", label: "Available", width: "84px", min: 84 },
  { col: "sample", label: "Sample Status", width: "210px", min: 210 },
  { col: "type", label: "Type", width: "108px", min: 108 },
  { col: "notes", label: "Notes", width: "minmax(140px, 1fr)", min: 140 },
];
const SHOOT_LEAD_COLS = "12px 44px 24px 40px";
const SHOOT_END_COLS = "72px 24px";
/** Lead + end columns, the 12px gaps around them, and the group boxes' edges. */
const SHOOT_FIXED_WIDTH = 12 + 44 + 24 + 40 + 72 + 24 + 6 * 12 + 24;

/** The columns showing now, in order (set by layoutShootColumns). */
let shootPaneColumns = SHOOT_VIEW_COLUMNS.map(c => c.col);

/**
 * The columns that fit: the Table view's, minus — as the docked pane narrows
 * (a style pane beside it, a small window) — Notes first, then Available.
 * Floating (Home) also leaves these two columns out.
 */
function shootShownColumns() {
  const view = getTableView?.("shootStyles") ?? { order: SHOOT_VIEW_COLUMNS.map(c => c.col), hidden: [] };
  const drop = new Set(view.hidden);
  const section = document.querySelector("#shootPane .shoot-styles-section");
  if (!isShootPaneDocked()) ["avail", "notes"].forEach(c => drop.add(c));
  else if (section?.clientWidth) {
    const css = getComputedStyle(section);
    const width = section.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    // What the columns still showing need, at their least, with a gap each.
    const minOf = new Map(SHOOT_VIEW_COLUMNS.map(c => [c.col, c.min]));
    const need = () => SHOOT_FIXED_WIDTH + view.order.filter(c => !drop.has(c))
      .reduce((sum, c) => sum + (minOf.get(c) ?? 0) + 12, 0);
    for (const col of ["notes", "avail"]) {
      if (need() <= width) break;
      drop.add(col);
    }
  }
  const shown = view.order.filter(c => !drop.has(c));
  // Something has to show the style.
  return shown.length ? shown : ["style"];
}

/** Set the grid for the columns that show, and draw their heads. True when that changed. */
function layoutShootColumns() {
  const shown = shootShownColumns();
  const changed = shown.join() !== shootPaneColumns.join();
  shootPaneColumns = shown;
  const byCol = new Map(SHOOT_VIEW_COLUMNS.map(c => [c.col, c]));
  // Let Color take the spare width when Notes is hidden.
  const flexColumn = shown.includes("notes") ? null : shown.includes("color") ? "color" : "style";
  const widths = shown.map(c => c === flexColumn ? `minmax(${byCol.get(c).min}px, 1fr)` : byCol.get(c).width);
  document.querySelector("#shootPane .shoot-styles-section")
    ?.style.setProperty("--shoot-cols", [SHOOT_LEAD_COLS, ...widths, SHOOT_END_COLS].join(" "));
  const head = document.getElementById("shootPaneStylesHead");
  if (head) {
    const span = (text, className = "") => Object.assign(document.createElement("span"), { textContent: text, className });
    const shoot = paneShootId && getPhotoshootById(paneShootId);
    const headOf = c => {
      if (!SHOOT_SORTS[c] || !shoot) return span(byCol.get(c).label, `shoot-head-${c}`);
      // Available, Style, Sample and Type sort the shoot; the arrow shows when it's in that order.
      const dir = shootSortDir(shoot, c);
      const [order, reverse] = SHOOT_SORT_TITLES[c];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `shoot-head-sort shoot-head-${c}`;
      btn.textContent = byCol.get(c).label;
      if (dir) btn.append(Object.assign(document.createElement("span"), { className: "shoot-head-arrow", textContent: dir > 0 ? "▲" : "▼" }));
      btn.title = dir > 0 ? `Sorted by ${order} — click for ${reverse}`
        : `Sort by ${order} — style groups stay together`;
      btn.addEventListener("click", () => sortShootBy(shoot.id, c));
      return btn;
    };
    head.replaceChildren(
      span(""), span(""), span(""), span(""),
      ...shown.map(headOf),
      span("Photocard", "shoot-photocard"), span(""),
    );
  }
  return changed;
}

/** The Table view saved a new order for these columns. */
function applyShootColumns() {
  const shoot = paneShootId && getPhotoshootById(paneShootId);
  if (shoot) renderShootPane(shoot);
  else layoutShootColumns();
}

/** Redraw when the pane's width lets more (or fewer) columns show. */
function initShootColumnFit() {
  const section = document.querySelector("#shootPane .shoot-styles-section");
  if (!section || !("ResizeObserver" in window)) return;
  new ResizeObserver(() => {
    if (!paneShootId || !section.clientWidth) return;
    if (shootShownColumns().join() !== shootPaneColumns.join()) applyShootColumns();
  }).observe(section);
}

// ── Shoot pane ───────────────────────────────────────────────────────────────

/** How many outfits a shoot's styles make: a set's pieces in one colour count once. */
function countShootOutfits(styles) {
  return groupBySet(styles).length;
}

/**
 * In the header, on one shaded strip: Colors, Outfits and Styles, then how many of
 * its styles are TOP / SHOW / PP, and how many have none.
 */
/** One big count with its label after it ("27 COLORS"), as on the shaded count strips. */
function createCountTotal(count, label) {
  const item = document.createElement("span");
  item.className = "shoot-count-total";
  item.append(Object.assign(document.createElement("b"), { textContent: count.toLocaleString() }),
    Object.assign(document.createElement("span"), { textContent: label }));
  return item;
}

/**
 * The three counts of a list of { styleNo, color }, in this order: Styles
 * (each Style # once whatever its colours; a set once), Outfits (a set's
 * pieces in one colour once), Colors (one per row). The shoot pane, Need to
 * Shoot and both PDFs.
 */
const STYLE_COUNT_KINDS = [
  { key: "styles", label: "Styles", count: items => countDistinctStyles(items) },
  { key: "outfits", label: "Outfits", count: items => countShootOutfits(items) },
  { key: "colors", label: "Colors", count: items => items.length },
];

/** The chips under a count: how many are Photoshoot and CG (not-yet-chosen ones aren't shown). */
function needMethodKey(r) {
  return r.method === "photoshoot" || r.method === "cg" ? r.method : "";
}

/** A count split by Photoshoot / CG: [{ key, label, value }]. */
function countByNeedMethod(rows, kind) {
  return SHOOT_METHODS.map(p => ({ ...p, value: kind.count(rows.filter(r => needMethodKey(r) === p.key)) }));
}

/** Rows by their Available month: [{ label, rows }], months in order, "No date" last. */
function groupRowsByAvailableMonth(rows) {
  const byMonth = new Map();
  rows.forEach(r => {
    const month = /^\d{4}-\d{2}/.exec(r.availableDate ?? "")?.[0] ?? "";
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(r);
  });
  return [...byMonth]
    .sort(([a], [b]) => (a && b ? a.localeCompare(b) : a ? -1 : b ? 1 : 0))
    .map(([month, list]) => ({ label: month ? formatMonYY(`${month}-01`) : "No date", rows: list }));
}

/**
 * Need to Shoot's count boxes (the page and its PDF): Total, then one per
 * Available month — only when there are two or more months (one would just
 * repeat the Total).
 */
function needCountBoxes(rows) {
  const months = groupRowsByAvailableMonth(rows);
  return [{ label: "Total", rows }, ...(months.length > 1 ? months : [])];
}

/**
 * Styles, Outfits and Colors of `items`, each a big count. `breakdown`: small
 * chips under each — how many are Photoshoot (the camera) and CG.
 */
function createStyleCountTotals(items, { breakdown = false } = {}) {
  return STYLE_COUNT_KINDS.map(kind => {
    const total = createCountTotal(kind.count(items), kind.label);
    if (!breakdown) return total;
    const cell = document.createElement("span");
    cell.className = "shoot-count-cell";
    const chips = document.createElement("span");
    chips.className = "count-chips";
    countByNeedMethod(items, kind).forEach(p => {
      const chip = document.createElement("span");
      chip.className = "count-chip";
      chip.dataset.method = p.key || "tbd";
      chip.title = `${p.label}: ${p.value.toLocaleString()} ${kind.label.toLowerCase()}`;
      const label = document.createElement("span");
      label.className = "count-chip-label";
      label.innerHTML = shootMethodIcon(p.key, { size: 11 });
      chip.append(label, Object.assign(document.createElement("b"), { textContent: p.value.toLocaleString() }));
      chips.appendChild(chip);
    });
    cell.append(total, chips);
    return cell;
  });
}

function renderShootCounts(shoot) {
  const box = document.getElementById("shootPaneCounts");
  if (!box) return;
  box.hidden = shoot.styles.length === 0;
  const samples = document.createElement("span");
  samples.className = "shoot-sample-counts";
  samples.append(...countSampleStatuses(shoot.styles).map(({ key, label, count }) => {
    const item = document.createElement("span");
    item.className = "shoot-sample-count";
    item.dataset.sample = key;
    if (!count) item.classList.add("is-zero");
    item.append(Object.assign(document.createElement("b"), { textContent: String(count) }), ` ${label}`);
    return item;
  }));
  box.replaceChildren(
    ...createStyleCountTotals(shoot.styles),
    Object.assign(document.createElement("span"), { className: "shoot-count-divider" }),
    samples,
  );
}

function renderShootPane(shoot) {
  document.getElementById("shootPaneTitle").textContent = getPhotoshootTitle(shoot);
  // Everything about the shoot on the line under its name (the counts under that).
  document.getElementById("shootPaneSubtitle").textContent = [
    formatShootDateMd(shoot.date),
    getPhotoshootTypeLabel(shoot.type),
    shoot.model,
    shoot.status === "complete" && shoot.completedAt ? `Completed ${formatShootDateMd(shoot.completedAt)}` : "",
  ].filter(Boolean).join(" · ");
  renderShootCounts(shoot);
  const notes = document.getElementById("shootPaneNotes");
  if (notes) {
    notes.textContent = shoot.notes;
    notes.hidden = !shoot.notes;
  }
  const status = document.getElementById("shootPaneStatus");
  status.dataset.tone = shoot.status === "complete" ? "shot" : "scheduled";
  status.textContent = shoot.status === "complete" ? "Complete" : "Planned";

  // Menu ⋮: Mark shoot complete, or Reopen once it is.
  const complete = document.getElementById("shootMenuComplete");
  if (complete) {
    const done = shoot.status === "complete";
    complete.querySelector("span").textContent = done ? "Reopen shoot" : "Mark shoot complete";
    complete.title = done
      ? "Its styles are recorded as shot. Reopening puts them back on Need to Shoot."
      : "Marks every style in it as shot — they leave Need to Shoot. Remove any that weren't shot first.";
    complete.disabled = !done && shoot.styles.length === 0;
  }

  const list = document.getElementById("shootPaneStyles");
  layoutShootColumns();
  document.getElementById("shootPaneStylesHead").hidden = shoot.styles.length === 0;
  if (shoot.styles.length === 0) {
    list.replaceChildren(Object.assign(document.createElement("div"), { className: "item-tasks-empty", textContent: "No styles yet — pick Photoshoot for them on Need to Shoot." }));
    return;
  }
  // One block per style group: a style alone, or a Style # in several colours,
  // or a set in all its colours — in one box, moved as one by its first row's
  // grip and buttons. A set's pieces in one colour sit together inside it.
  let blocks = getShootBlocks(shoot);
  /** Each style's place in the whole shoot, so its # stays put while searching. */
  const place = new Map(shoot.styles.map((s, i) => [s, i]));
  // Searching: just the sets with a matching piece — the whole set, its
  // pieces together. (A search naming only the shoot shows all of it.)
  // Reordering waits until the search is cleared.
  const q = getShootSearchQuery();
  const searching = !!q && shoot.styles.some(s => shootStyleMatches(s, q));
  if (getCurrentAppView() === "photoshoots") setActiveSearchQuery(q);
  if (searching) {
    blocks = blocks
      .map(block => block.filter(set => set.some(s => shootStyleMatches(s, q))))
      .filter(block => block.length);
  }
  const photocardFilter = document.getElementById("shootPhotocardFilter").value;
  if (photocardFilter !== "all") {
    const printed = photocardFilter === "true";
    blocks = blocks.map(block => block
      .map(set => set.filter(style => (style.photocard === true) === printed))
      .filter(set => set.length))
      .filter(block => block.length);
  }
  if (!blocks.length) {
    list.replaceChildren(Object.assign(document.createElement("div"), {
      className: "item-tasks-empty", textContent: "No styles match the Photocard filter.",
    }));
    return;
  }
  const nodes = blocks.map((block, b) => {
    const grouped = block.flat().length > 1;
    const sets = block.map((set, k) => {
      const rows = set.map((s, i) => createShootStyleRow(shoot, s, place.get(s), b, blocks.length, {
        inSet: set.length > 1,
        lead: !searching && photocardFilter === "all" && k === 0 && i === 0,
        grouped,
      }));
      if (rows.length === 1) return rows[0];
      const el = Object.assign(document.createElement("div"), { className: "shoot-set" });
      el.append(...rows);
      return el;
    });
    const el = grouped ? Object.assign(document.createElement("div"), { className: "shoot-family" }) : sets[0];
    if (grouped) el.append(...sets);
    el.classList.add("shoot-block");
    el.dataset.block = String(b);
    return el;
  });
  list.replaceChildren(...nodes);
}

/**
 * A shoot's styles in blocks: one per style group (js/store.js
 * styleFamilyKey — a Style # in any colour, or a set's pieces in any
 * colour), each a list of sets (groupBySet: a set's pieces in one colour, or
 * a lone style). A group's styles are always together, where its first one
 * stood; if they had drifted apart in the saved order, the shoot takes the
 * tidied order — it's saved with the next change to the shoot.
 */
function getShootBlocks(shoot) {
  const blocks = [];
  const byFamily = new Map();
  groupBySet(shoot.styles).forEach(set => {
    const key = styleFamilyKey(set[0].styleNo);
    if (byFamily.has(key)) byFamily.get(key).push(set);
    else {
      const block = [set];
      byFamily.set(key, block);
      blocks.push(block);
    }
  });
  const flat = blocks.flat(2);
  if (flat.some((s, i) => s !== shoot.styles[i])) shoot.styles = flat;
  return blocks;
}

/**
 * One style's row. `index` is its place in the shoot, `block` its style
 * group's (of `blockCount`). `inSet` when it's one of a set's pieces (in one
 * colour); `lead` for the group's first row, which alone has the grip and
 * move buttons (the others leave their places empty, so columns line up);
 * `grouped` when the group has more than this one row.
 */
function createShootStyleRow(shoot, s, index, block, blockCount, { inSet = false, lead = true, grouped = false } = {}) {
  const style = findStyle(s.styleNo, s.color);
  const row = document.createElement("div");
  row.className = "shoot-style-row";
  // Right-clicking the style copies its number (js/copy-menu.js).
  row.dataset.styleNo = s.styleNo;
  row.dataset.color = s.color;
  if (paneStyle && paneStyle.styleNo === s.styleNo && paneStyle.color === s.color) row.classList.add("is-pane-open");
  const together = grouped ? " — the group moves together" : "";
  // The grip drags its block (the style, or its whole group) to another place.
  const grip = document.createElement("span");
  grip.className = "shoot-style-grip";
  grip.title = `Drag to reorder${together}`;
  grip.setAttribute("aria-hidden", "true");
  grip.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="16" fill="currentColor" viewBox="0 0 12 16"><circle cx="3" cy="3" r="1.4"/><circle cx="9" cy="3" r="1.4"/><circle cx="3" cy="8" r="1.4"/><circle cx="9" cy="8" r="1.4"/><circle cx="3" cy="13" r="1.4"/><circle cx="9" cy="13" r="1.4"/></svg>';
  grip.addEventListener("pointerdown", () => {
    const el = row.closest(".shoot-block");
    if (el) el.draggable = true;
  });
  const num = document.createElement("span");
  num.className = "shoot-style-num";
  num.textContent = String(index + 1);
  // In front of the number, two by two: ↑ / ↓ swap its block with the one
  // above / below; ⤒ / ⤓ send it to the top / the end of the list.
  const move = document.createElement("span");
  move.className = "shoot-style-move";
  const first = block === 0;
  const last = block === blockCount - 1;
  [
    ["up", "Move up", "M6 15l6-6 6 6", first, () => stepShootBlock(shoot.id, block, -1)],
    ["top", "Move to the top", "M6 18l6-6 6 6M6 6h12", first, () => moveShootBlock(shoot.id, block, 0)],
    ["down", "Move down", "M6 9l6 6 6-6", last, () => stepShootBlock(shoot.id, block, 1)],
    ["end", "Move to the end", "M6 6l6 6 6-6M6 18h12", last, () => moveShootBlock(shoot.id, block, blockCount)],
  ].forEach(([dir, label, path, disabled, act]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "shoot-move-btn";
    b.dataset.dir = dir;
    b.title = `${label}${together}`;
    b.setAttribute("aria-label", `${label}: ${s.styleNo} ${s.color}`);
    b.disabled = disabled;
    b.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
    b.addEventListener("click", act);
    move.appendChild(b);
  });
  // Only the group's first row gets the grip and buttons; the rest keep the places empty.
  if (lead) row.append(grip, move, num);
  else row.append(document.createElement("span"), document.createElement("span"), num);
  const thumb = createStyleThumb(s.styleNo, s.color);
  thumb.addEventListener("click", () => openStyleGallery(s.styleNo, s.color));
  const cell = (className, text = "") => {
    const el = document.createElement("span");
    el.className = className;
    el.textContent = text;
    if (text) el.title = text;
    return el;
  };
  // The SET chip precedes the style number.
  const name = cell("shoot-style-name");
  const no = document.createElement("strong");
  mountSearchHighlightedText(no, s.styleNo);
  const col = createShootColorSelect(shoot, s) ?? document.createElement("span");
  if (col.tagName === "SPAN") mountSearchHighlightedText(col, s.color);
  const color = cell("need-color-cell");
  color.append(createColorCountBadge(s.styleNo, s.color) ?? document.createElement("span"), col);
  if (inSet) name.appendChild(createSetTag(s.styleNo, s.color));
  name.append(no);
  name.title = s.styleNo;
  color.title = s.color;
  // A set's pieces: this row's part of the [ joining their Style #s, in the
  // cell's indent — wherever the Style # column sits (crm.css).
  if (inSet) name.prepend(Object.assign(document.createElement("span"), { className: "shoot-set-bracket" }));
  row.appendChild(thumb);

  // The rest in the Table view's order, hidden and squeezed-out ones left out.
  const cells = {
    style: () => name,
    color: () => color,
    sample: () => {
      const sample = cell("shoot-style-sample");
      mountNeedSampleStatus(sample, style);
      return sample;
    },
    // The type, from its PO.
    type: () => {
      const type = cell("shoot-style-type");
      type.appendChild(createShootTypePill(s.styleNo, s.color));
      return type;
    },
    // The Available pill, and under it the IHD when there is one (read-only).
    avail: () => {
      const avail = cell("shoot-style-avail");
      const pill = style && createAvailablePill(style.availableDate, style);
      if (pill) avail.appendChild(pill); else avail.appendChild(document.createTextNode(EMPTY_DISPLAY));
      const ihd = style ? ihdSortValue(style) : "";
      if (ihd) {
        const date = Object.assign(document.createElement("span"), { className: "shoot-style-ihd-date", textContent: formatMdy(ihd) });
        date.title = "In-house date";
        avail.appendChild(date);
      }
      return avail;
    },
    // The style's notes — the same ones as on POs, Need to Shoot and Styles.
    notes: () => {
      const notes = cell("shoot-style-notes");
      if (style) notes.appendChild(createStyleNotesInput(style, { onSaved: refreshStylePaneSummary }));
      return notes;
    },
  };
  shootPaneColumns.forEach(col => { if (cells[col]) row.appendChild(cells[col]()); });

  const photocard = cell("shoot-photocard");
  const checkbox = Object.assign(document.createElement("input"), {
    type: "checkbox", className: "row-select", checked: s.photocard === true,
  });
  checkbox.setAttribute("aria-label", `Photocard printed for ${s.styleNo} ${s.color}`);
  checkbox.addEventListener("change", async () => {
    const printed = checkbox.checked;
    checkbox.disabled = true;
    try {
      if (shootOrderPending?.id === shoot.id) await flushShootOrder();
      await setPhotoshootPhotocard(shoot.id, s.styleNo, s.color, printed);
    } catch (err) {
      showIndicator(err.message || "Couldn't save the Photocard status.", "error");
    } finally {
      if (paneShootId === shoot.id) renderShootPane(shoot);
    }
  });
  photocard.appendChild(checkbox);
  row.appendChild(photocard);

  const end = cell("shoot-style-end");
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn-close";
  remove.textContent = "✕";
  const what = inSet ? "the set" : "it";
  remove.title = shoot.status === "complete"
    ? `Remove ${what} from this shoot — no longer recorded as shot, back on Need to Shoot`
    : `Remove ${what} from this shoot (stays on Need to Shoot)`;
  remove.setAttribute("aria-label", `Remove ${s.styleNo} ${s.color} from this shoot`);
  remove.addEventListener("click", () => removeStyleFromShoot(shoot.id, s));
  end.appendChild(remove);
  row.appendChild(end);
  return row;
}

// ── Reordering a shoot's styles ──────────────────────────────────────────────
//
// Drag a block by its grip — a style, or a set with all its pieces; a line
// shows where it will go. The order is the shoot's own (its styles list),
// saved as soon as it's dropped.

let shootDragFrom = -1;

function clearShootDropMarks(list) {
  list.querySelectorAll(".is-drop-before, .is-drop-after, .is-dragging").forEach(el => el.classList.remove("is-drop-before", "is-drop-after", "is-dragging"));
}

/** Where a drop at clientY lands: the index of the block the dragged one ends up before. */
function shootDropIndex(list, clientY) {
  const blocks = [...list.querySelectorAll(".shoot-block")];
  const at = blocks.findIndex(r => {
    const box = r.getBoundingClientRect();
    return clientY < box.top + box.height / 2;
  });
  return at < 0 ? blocks.length : at;
}

/**
 * The new order shows at once and is saved `delay` ms later — the arrow keys
 * wait for a pause, so a run of presses is one save. A failed save puts back
 * the order from before the first unsaved move.
 */
let shootOrderPending = null; // { id, before, timer }

function setShootOrder(shoot, styles, delay = 0) {
  if (shootOrderPending && shootOrderPending.id !== shoot.id) flushShootOrder();
  if (!shootOrderPending) shootOrderPending = { id: shoot.id, before: shoot.styles, timer: 0 };
  shoot.styles = styles;
  renderShootPane(shoot);
  clearTimeout(shootOrderPending.timer);
  shootOrderPending.timer = setTimeout(flushShootOrder, delay);
}

async function flushShootOrder() {
  const pending = shootOrderPending;
  if (!pending) return;
  shootOrderPending = null;
  clearTimeout(pending.timer);
  const shoot = getPhotoshootById(pending.id);
  if (!shoot) return;
  try {
    await updatePhotoshoot(shoot.id, { styles: shoot.styles });
  } catch (err) {
    shoot.styles = pending.before;
    if (paneShootId === shoot.id) renderShootPane(shoot);
    showIndicator(err.message || "Couldn't save the new order.", "error");
  }
}

/** A dropped block: from its place to before block `to`. */
function moveShootBlock(shootId, from, to) {
  const shoot = getPhotoshootById(shootId);
  if (!shoot || from < 0) return;
  const before = shoot.styles;
  const blocks = getShootBlocks(shoot);
  const [moved] = blocks.splice(from, 1);
  if (!moved) return;
  blocks.splice(to > from ? to - 1 : to, 0, moved);
  const styles = blocks.flat(2);
  if (styles.every((s, i) => s === before[i])) return;
  setShootOrder(shoot, styles);
}

/**
 * What each sortable heading sorts a list of a shoot's styles by: sort keys,
 * compared in turn (blanks last either way). A group goes by its best
 * value (soonest date, best sample, first type), its first Style #.
 */
const SHOOT_SORTS = {
  // Available, then IHD — as Need to Shoot sorts by default. In a month, no
  // IHD goes after the dated ones.
  avail: list => {
    const styles = list.map(s => findStyle(s.styleNo, s.color));
    const soonest = values => values.filter(Boolean).sort()[0] ?? "";
    return [
      soonest(styles.map(st => /^\d{4}-\d{2}/.exec(String(st?.availableDate ?? ""))?.[0] ?? "")),
      soonest(styles.map(ihdSortValue)),
    ];
  },
  // Style #, then Color.
  style: list => [list[0].styleNo, list[0].color],
  // TOP, SHOW, PP, then none — then Style #.
  sample: list => [shootBestRank(list, s => SAMPLE_STATUS_KEYS.indexOf(findStyle(s.styleNo, s.color)?.sampleStatus ?? "")), list[0].styleNo, list[0].color],
  // New Style, New Color, Recut, Reshoot, then none — then Style #.
  type: list => [shootBestRank(list, s => SHOOT_REASON_KEYS.indexOf(getShootType(s.styleNo, s.color))), list[0].styleNo, list[0].color],
};

/** The best (lowest) rank in the list as a sort key, "" when none has one. */
function shootBestRank(list, rankOf) {
  const ranks = list.map(rankOf).filter(i => i >= 0);
  return ranks.length ? String(Math.min(...ranks)) : "";
}

/** The heading's wording on its button: what clicking does. */
const SHOOT_SORT_TITLES = {
  avail: ["Available, then IHD (soonest first)", "latest first"],
  style: ["Style #, then Color (A–Z)", "Z–A"],
  sample: ["Sample (TOP, SHOW, PP, none)", "the other way round"],
  type: ["Type (New Style, New Color, Recut, Reshoot)", "the other way round"],
};

/**
 * The shoot's styles sorted by a heading (SHOOT_SORTS), `dir` 1 or -1.
 * Groups stay whole: a group goes by its key, and inside it each colour's
 * set (or style) is sorted the same way; ties keep their order.
 */
function sortedShootStyles(shoot, dir = 1, by = "avail") {
  const keyOf = SHOOT_SORTS[by];
  const compare = (a, b) => {
    for (let k = 0; k < a.key.length; k++) {
      const c = compareSortValues(a.key[k], b.key[k], dir);
      if (c) return c;
    }
    return 0;
  };
  const sortList = (items, flatOf) => items
    .map((item, i) => ({ item, i, key: keyOf(flatOf(item)) }))
    .sort((a, b) => compare(a, b) || a.i - b.i)
    .map(x => x.item);
  return sortList(getShootBlocks(shoot).map(block => sortList(block, set => set)), block => block.flat()).flat(2);
}

/** A sortable heading: sort the shoot by it — or the other way round when it already is. */
function sortShootBy(shootId, by) {
  const shoot = getPhotoshootById(shootId);
  if (!shoot || shoot.styles.length < 2) return;
  const same = list => list.every((s, i) => s === shoot.styles[i]);
  const asc = sortedShootStyles(shoot, 1, by);
  const styles = same(asc) ? sortedShootStyles(shoot, -1, by) : asc;
  if (same(styles)) return;
  setShootOrder(shoot, styles);
}

/** Whether the shoot is in a heading's order: 1 that way, -1 the other way round, 0 neither. */
function shootSortDir(shoot, by) {
  const same = list => list.every((s, i) => s === shoot.styles[i]);
  return shoot.styles.length < 2 ? 0 : same(sortedShootStyles(shoot, 1, by)) ? 1 : same(sortedShootStyles(shoot, -1, by)) ? -1 : 0;
}

/** A row's ↑ / ↓ buttons: swap its block with the one above / below. */
function stepShootBlock(shootId, index, delta) {
  const shoot = getPhotoshootById(shootId);
  if (!shoot) return;
  const blocks = getShootBlocks(shoot);
  const j = index + delta;
  if (j < 0 || j >= blocks.length) return;
  [blocks[index], blocks[j]] = [blocks[j], blocks[index]];
  setShootOrder(shoot, blocks.flat(2), 600);
}

function initShootStyleReorder() {
  const list = document.getElementById("shootPaneStyles");
  if (!list) return;
  list.addEventListener("dragstart", e => {
    const block = e.target.closest?.(".shoot-block");
    if (!block?.draggable) { e.preventDefault(); return; }
    shootDragFrom = Number(block.dataset.block);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", block.querySelector("[data-style-no]")?.dataset.styleNo ?? block.dataset.styleNo ?? "");
    requestAnimationFrame(() => block.classList.add("is-dragging"));
  });
  list.addEventListener("dragover", e => {
    if (shootDragFrom < 0) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const blocks = [...list.querySelectorAll(".shoot-block")];
    const to = shootDropIndex(list, e.clientY);
    blocks.forEach(r => r.classList.remove("is-drop-before", "is-drop-after"));
    if (to < blocks.length) blocks[to].classList.add("is-drop-before");
    else blocks[blocks.length - 1]?.classList.add("is-drop-after");
  });
  list.addEventListener("drop", e => {
    if (shootDragFrom < 0) return;
    e.preventDefault();
    const from = shootDragFrom;
    const to = shootDropIndex(list, e.clientY);
    shootDragFrom = -1;
    clearShootDropMarks(list);
    if (paneShootId) moveShootBlock(paneShootId, from, to);
  });
  list.addEventListener("dragend", e => {
    shootDragFrom = -1;
    clearShootDropMarks(list);
    const block = e.target.closest?.(".shoot-block");
    if (block) block.draggable = false;
  });
  // Click a row (not its buttons, photo, IHD or notes): that style's pane on the right.
  list.addEventListener("click", e => {
    const row = e.target.closest(".shoot-style-row");
    if (!row || e.target.closest("button, input, a, .style-thumb, .cell-date, .shoot-style-grip")) return;
    openStylePane(row.dataset.styleNo, row.dataset.color);
  });
  // A grip pressed but not dragged: the block stops being draggable again.
  document.addEventListener("pointerup", () => {
    if (shootDragFrom < 0) list.querySelectorAll(".shoot-block[draggable='true']").forEach(r => { r.draggable = false; });
  });
}

// ── Docking ──────────────────────────────────────────────────────────────────
//
// On the Photoshoots page the pane fills the page beside the shoots list
// (#shootDock); anywhere else (Home) it floats over the page as before.

let shootPaneHome = null; // { parent, next } — where it lives when floating

function isShootPaneDocked() {
  return Boolean(document.getElementById("shootPane")?.classList.contains("is-docked"));
}

function setShootPaneDocked(docked) {
  const pane = document.getElementById("shootPane");
  const dock = document.getElementById("shootDock");
  if (!pane || !dock || isShootPaneDocked() === docked) return;
  if (docked) {
    shootPaneHome = { parent: pane.parentElement, next: pane.nextSibling };
    dock.appendChild(pane);
  } else if (shootPaneHome) {
    shootPaneHome.parent.insertBefore(pane, shootPaneHome.next);
  }
  pane.classList.toggle("is-docked", docked);
}

function syncShootDockEmpty() {
  const empty = document.getElementById("shootDockEmpty");
  if (empty) empty.hidden = Boolean(paneShootId && isShootPaneDocked());
}

/** Leaving the Photoshoots page: the docked pane goes with it. */
function leaveShootsPage() {
  if (!isShootPaneDocked()) return;
  closeShootPane();
  setShootPaneDocked(false);
}

function openShootPane(id) {
  const shoot = getPhotoshootById(id);
  const pane = document.getElementById("shootPane");
  if (!shoot || !pane) return;
  // One pane at a time — on Home it can be opened over a campaign's.
  closeItemPane();
  closeStylePane();
  setShootPaneDocked(getCurrentAppView() === "photoshoots");
  const changed = paneShootId !== shoot.id;
  if (changed) {
    flushShootOrder(); // a waiting ↑ / ↓ save for the shoot being left
  }
  paneShootId = shoot.id;
  renderShootPane(shoot);
  closeShootPaneMenu();
  pane.hidden = false;
  if (changed) pane.querySelector(".item-pane-body")?.scrollTo({ top: 0 });
  syncShootDockEmpty();
  if (getCurrentAppView() === "photoshoots") renderShootsTable();
}

function closeShootPane() {
  if (!paneShootId) return;
  paneShootId = null;
  closeShootPaneMenu();
  const pane = document.getElementById("shootPane");
  if (pane) pane.hidden = true;
  syncShootDockEmpty();
  if (getCurrentAppView() === "photoshoots") renderShootsTable();
  // On Home, the card and calendar day lit up for this shoot go with it.
  if (typeof clearCalGroupSelection === "function") clearCalGroupSelection();
}

function closeShootPaneMenu() {
  const menu = document.getElementById("shootPaneMenu");
  if (menu) menu.hidden = true;
  document.getElementById("shootPaneMenuBtn")?.setAttribute("aria-expanded", "false");
}

async function setShootComplete(id, complete) {
  const shoot = getPhotoshootById(id);
  if (!shoot) return;
  if (complete && !confirm(`Mark ${getPhotoshootTitle(shoot)} complete? Its ${shoot.styles.length} ${shoot.styles.length === 1 ? "style is" : "styles are"} recorded as shot and leave Need to Shoot.`)) return;
  try {
    if (complete) await completePhotoshoot(id); else await reopenPhotoshoot(id);
    refreshPhotoshootViews();
    showIndicator(complete ? `${getPhotoshootTitle(shoot)} complete — ${shoot.styles.length} shot` : "Shoot reopened — its styles are back on Need to Shoot", "success");
  } catch (err) {
    showIndicator(err.message || "Couldn't update the shoot.", "error");
  }
}

async function removeStyleFromShoot(id, style) {
  const shoot = getPhotoshootById(id);
  if (!shoot) return;
  // A set leaves together.
  const key = styleSetKey(style.styleNo, style.color);
  const styles = key ? shoot.styles.filter(s => styleSetKey(s.styleNo, s.color) === key) : [style];
  const names = styles.map(s => `${s.styleNo} ${s.color}`).join(", ");
  if (shoot.status === "complete" && !confirm(`Remove ${names} from ${getPhotoshootTitle(shoot)}? ${styles.length === 1 ? "It's" : "They're"} no longer recorded as shot and go${styles.length === 1 ? "es" : ""} back on Need to Shoot.`)) return;
  try {
    await removeStylesFromPhotoshoot(id, styles);
    refreshPhotoshootViews();
    if (shoot.status === "complete") showIndicator(`${names} removed from ${getPhotoshootTitle(shoot)} — back on Need to Shoot`, "success");
  } catch (err) {
    showIndicator(err.message || "Couldn't remove it from the shoot.", "error");
  }
}

/**
 * The Color beside a shoot row's Style #, as a dropdown of the style's other
 * colours — picking one swaps it in, in the same place. Colours already in
 * the shoot can't be picked. null when the style comes in one colour only.
 */
function createShootColorSelect(shoot, s) {
  const colors = getStyleColors(s.styleNo).map(x => x.color);
  if (!colors.some(c => c.toUpperCase() !== s.color.toUpperCase())) return null;
  const inShoot = new Set(shoot.styles.map(x => styleKey(x.styleNo, x.color)));
  const select = document.createElement("select");
  select.className = "shoot-style-color";
  select.title = "Swap for another colour of this style";
  select.setAttribute("aria-label", `Colour of ${s.styleNo}`);
  if (!colors.some(c => c.toUpperCase() === s.color.toUpperCase())) colors.unshift(s.color);
  colors.forEach(c => {
    const mine = c.toUpperCase() === s.color.toUpperCase();
    const opt = new Option(mine || !inShoot.has(styleKey(s.styleNo, c)) ? c : `${c} (in this shoot)`, c, mine, mine);
    opt.disabled = !mine && inShoot.has(styleKey(s.styleNo, c));
    select.appendChild(opt);
  });
  // Choosing doesn't open the style's pane or start a drag.
  ["click", "pointerdown"].forEach(t => select.addEventListener(t, e => e.stopPropagation()));
  select.addEventListener("change", () => swapShootStyleColor(shoot.id, s, select.value, select));
  return select;
}

async function swapShootStyleColor(id, style, toColor, select) {
  const shoot = getPhotoshootById(id);
  if (!shoot) return;
  const setMates = styleSetKey(style.styleNo, style.color)
    ? shoot.styles.filter(x => styleSetKey(x.styleNo, x.color) === styleSetKey(style.styleNo, style.color)).length > 1
    : false;
  const what = setMates ? `${style.styleNo}'s set` : style.styleNo;
  if (shoot.status === "complete" && !confirm(`Swap ${what} ${style.color} for ${toColor} in ${getPhotoshootTitle(shoot)}? ${toColor} is recorded as shot instead, and ${style.color} goes back on Need to Shoot.`)) {
    select.value = style.color;
    return;
  }
  try {
    const pairs = await swapPhotoshootStyleColor(id, style, toColor);
    refreshPhotoshootViews();
    showIndicator(`${pairs.map(p => `${p.from.styleNo} ${p.from.color} → ${p.to.color}`).join(", ")}`, "success");
  } catch (err) {
    select.value = style.color;
    showIndicator(err.message || "Couldn't swap the colour.", "error");
  }
}

// ── Init ─────────────────────────────────────────────────────────────────────

function initPhotoshoots() {
  needPageSize = readTablePageSize("needTable");
  // The Shoot cell menu closes on any click elsewhere, Esc, or a scroll.
  document.addEventListener("click", closeShootMenu);
  document.addEventListener("keydown", e => { if (e.key === "Escape") closeShootMenu(); });
  document.addEventListener("scroll", e => { if (!e.target.closest?.("#shootMenu")) closeShootMenu(); }, true);
  initColumnSort("needTable", needSort, NEED_SORT_COLUMNS, renderNeedTable);
  initColumnSort("shootsTable", shootSort, SHOOT_SORT_COLUMNS, renderShootsTable);
  initColumnFilter("needTable", "shoot", {
    options: () => {
      const counts = new Map();
      buildNeedRows().forEach(r => {
        const key = r.method || "undecided";
        counts.set(key, (counts.get(key) || 0) + 1);
      });
      return [
        { key: "undecided", label: "To decide" },
        ...SHOOT_METHODS,
      ].map(option => ({ ...option, icon: shootMethodIcon(option.key, { size: 13 }), count: counts.get(option.key) || 0 }));
    },
    onChange: renderNeedTable,
  });
  initColumnFilter("needTable", "type", {
    options: () => needTypeFilterOptions(buildNeedRows()),
    onChange: renderNeedTable,
  });
  initColumnFilter("needTable", "available", {
    options: () => needAvailableFilterOptions(buildNeedRows()),
    onChange: renderNeedTable,
  });
  initColumnFilter("needTable", "sample", {
    options: () => needSampleFilterOptions(buildNeedRows()),
    onChange: renderNeedTable,
  });
  initColumnFilter("needTable", "n41", {
    options: () => statusFilterOptions(buildNeedRows().map(r => r.n41)),
    onChange: renderNeedTable,
    hideByDefault: isStatusHiddenByDefault,
    sortable: true,
  });

  // Need to Shoot and Complete method controls.
  document.querySelectorAll("#needFilters [data-filter], #needSelectionBar [data-method], #completeMethodFilters [data-method]").forEach(btn => {
    const method = btn.dataset.method ?? btn.dataset.filter;
    const label = getShootMethodLabel(method);
    if (!label) return;
    btn.classList.add("shoot-method-control");
    btn.innerHTML = shootMethodIcon(method);
    btn.setAttribute("aria-label", label);
    btn.title ||= label;
  });
  document.querySelectorAll("#needFilters .filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      setColumnFilterSelection("needTable", "shoot", btn.dataset.filter === "all" ? null : [btn.dataset.filter]);
      renderNeedTable();
    });
  });
  document.querySelectorAll("#needReasonFilters .filter-btn").forEach(btn => {
    // The same T-shirt / paint bucket / scissors as the type pills.
    if (btn.dataset.reason !== "all") btn.innerHTML = shootReasonIcon(btn.dataset.reason);
    btn.addEventListener("click", () => { needReasonFilter = btn.dataset.reason; renderNeedTable(); });
  });
  document.getElementById("needSearchInput")?.addEventListener("input", renderNeedTable);
  document.getElementById("needSelectAll")?.addEventListener("change", e => {
    filteredNeedRows.forEach(r => {
      const key = styleKey(r.styleNo, r.color);
      if (e.target.checked) needSelectedKeys.add(key); else needSelectedKeys.delete(key);
    });
    renderNeedTable();
  });
  document.getElementById("needTableBody")?.addEventListener("click", e => {
    if (e.target.closest('td[data-col="select"]')) {
      if (e.target.tagName !== "INPUT") e.target.closest("td").querySelector("input")?.click();
      return;
    }
    if (e.target.closest('td[data-col="ihd"], td[data-col="notes"], .shoot-picker')) return;
    const tr = e.target.closest("tr[data-style-no]");
    if (tr) openStylePane(tr.dataset.styleNo, tr.dataset.color);
  });
  document.getElementById("needCreateShootBtn")?.addEventListener("click", () => openPhotoshootForm(null, getSelectedNeedStyles()));
  document.getElementById("needAddToShootSelect")?.addEventListener("change", e => addNeedSelectionToShoot(e.target.value));
  document.getElementById("needRemoveBtn")?.addEventListener("click", removeNeedSelection);
  document.querySelectorAll("#needSelectionBar [data-method]").forEach(btn => {
    btn.addEventListener("click", () => setNeedSelectionMethod(btn.dataset.method));
  });
  document.getElementById("needClearSelectionBtn")?.addEventListener("click", () => { needSelectedKeys = new Set(); renderNeedTable(); });

  // Shoots controls.
  document.querySelectorAll("#shootFilters .filter-btn").forEach(btn => {
    btn.addEventListener("click", () => { shootFilter = btn.dataset.filter; renderShootsTable(); });
  });
  // The search narrows the list and the open shoot's styles.
  // The shoot open when the search started comes back once it's listed again.
  // (Picked while searching, a shoot becomes the one to come back to.)
  let heldShootId = null;
  let heldAuto = null;
  document.getElementById("shootSearchInput")?.addEventListener("input", () => {
    if (paneShootId && paneShootId !== heldAuto) heldShootId = paneShootId;
    const before = paneShootId;
    renderShootsTable();
    const listed = heldShootId && document.querySelector(`#shootsTableBody tr[data-shoot-id="${CSS.escape(heldShootId)}"]`);
    if (listed && paneShootId !== heldShootId) openShootPane(heldShootId);
    else if (paneShootId && paneShootId === before) {
      const shoot = getAllPhotoshoots().find(s => s.id === paneShootId);
      if (shoot) renderShootPane(shoot);
    }
    // Opened by the search itself (the held one isn't listed): not the user's pick.
    heldAuto = paneShootId !== heldShootId ? paneShootId : null;
  });
  document.getElementById("newShootBtn")?.addEventListener("click", () => openPhotoshootForm(null, []));
  document.getElementById("shootsTableBody")?.addEventListener("click", e => {
    const tr = e.target.closest("tr[data-shoot-id]");
    if (tr) openShootPane(tr.dataset.shootId);
  });

  // Pane.
  const menuBtn = document.getElementById("shootPaneMenuBtn");
  const menu = document.getElementById("shootPaneMenu");
  menuBtn?.addEventListener("click", e => {
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    menuBtn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", e => {
    if (!menu || menu.hidden) return;
    if (menu.contains(e.target) || menuBtn.contains(e.target)) return;
    closeShootPaneMenu();
  });
  document.getElementById("shootMenuComplete")?.addEventListener("click", () => {
    closeShootPaneMenu();
    const shoot = getPhotoshootById(paneShootId);
    if (shoot) setShootComplete(shoot.id, shoot.status !== "complete");
  });
  document.getElementById("shootMenuEdit")?.addEventListener("click", () => {
    closeShootPaneMenu();
    if (paneShootId) openPhotoshootForm(paneShootId);
  });
  document.getElementById("shootMenuDelete")?.addEventListener("click", async () => {
    closeShootPaneMenu();
    const shoot = getPhotoshootById(paneShootId);
    if (!shoot) return;
    const extra = shoot.status === "complete" ? " Its styles go back on Need to Shoot." : " Its styles stay on Need to Shoot.";
    if (!confirm(`Delete ${getPhotoshootTitle(shoot)} (${formatShootDate(shoot.date)})?${extra}`)) return;
    try {
      await deletePhotoshoot(shoot.id);
      closeShootPane();
      refreshPhotoshootViews();
      showIndicator("Shoot deleted", "success");
    } catch (err) {
      showIndicator(err.message || "Couldn't delete the shoot.", "error");
    }
  });
  document.getElementById("shootPaneClose")?.addEventListener("click", closeShootPane);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !paneShootId) return;
    if (document.querySelector(".modal-backdrop.open")) return;
    if (menu && !menu.hidden) { closeShootPaneMenu(); return; }
    // Docked, it's the page itself — Esc doesn't close it.
    if (!isShootPaneDocked()) closeShootPane();
  });
  document.getElementById("shootPhotocardFilter").addEventListener("change", () => {
    const shoot = getPhotoshootById(paneShootId);
    if (shoot) renderShootPane(shoot);
  });
  initShootStyleReorder();
  initShootColumnFit();
}
