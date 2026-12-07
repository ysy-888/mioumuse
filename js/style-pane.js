/**
 * The style pane — click a style on Styles, Need to Shoot or POs and it
 * opens on the right: the style's details at the top (IHD and the shoot
 * buttons editable), its PO lines, then every photo of it, one under the
 * other, read from the linked image folder.
 */

let paneStyle = null; // { styleNo, color, deleted } — deleted tracks the view that opened the pane
let stylePaneUrls = [];
/** The style (styleKey) whose PO list is unfolded, if any. */
let stylePanePosOpenFor = "";

function revokeStylePaneUrls() {
  stylePaneUrls.forEach(url => URL.revokeObjectURL(url));
  stylePaneUrls = [];
}

function renderStylePaneSummary(style) {
  ensureStyleMgAvailability(); // Magento Status (js/magento-availability.js)
  // Two fields to a row; `wide` takes the whole row.
  const field = (label, value, { wide = false } = {}) => {
    const l = document.createElement("span");
    l.className = "item-pane-label";
    l.textContent = label;
    const v = document.createElement("span");
    v.className = "item-pane-value" + (wide ? " is-wide" : "");
    if (value instanceof Node) v.appendChild(value);
    else setDisplayText(v, value || EMPTY_DISPLAY);
    return [l, v];
  };

  renderStylePaneHeader(style);

  // Folded to the count; click to see every PO. Stays open across redraws of
  // the same style.
  // This colour's POs, newest first.
  const lines = getStylePoLines(style.styleNo, style.color).reverse();
  const key = styleKey(style.styleNo, style.color);
  const posBox = document.createElement("details");
  posBox.className = "style-pane-pos-box";
  posBox.open = stylePanePosOpenFor === key;
  posBox.addEventListener("toggle", () => { stylePanePosOpenFor = posBox.open ? key : ""; });
  const posSummary = document.createElement("summary");
  posSummary.className = "style-pane-pos-summary";
  posSummary.title = "Show every PO";
  const posCount = document.createElement("span");
  posCount.className = "style-pane-pos-count";
  posCount.textContent = String(lines.length);
  posSummary.appendChild(posCount);
  const pos = document.createElement("div");
  pos.className = "style-pane-pos";
  posBox.append(posSummary, pos);
  lines.forEach(line => {
    // Each PO opens its detail page (js/po-detail.js).
    const row = document.createElement("button");
    row.type = "button";
    row.className = "style-pane-po";
    row.addEventListener("click", () => openPoDetail(line.poNo, line.styleNo));
    // The PO # and its kind; its ETA and PO date are in the tooltip.
    const no = document.createElement("span");
    no.className = "style-pane-po-month";
    no.textContent = `PO # ${line.poNo}`;
    row.title = `Open PO # ${line.poNo} · ETA ${formatIhd(line.eta)} · PO date ${line.poDate ? formatMdy(line.poDate) : EMPTY_DISPLAY}`;
    row.append(no, createPoLineChip(line));
    pos.appendChild(row);
  });
  // Just one: shown as it is, nothing to unfold.
  const poValue = lines.length > 1 ? posBox : lines.length === 1 ? pos.firstElementChild : "";

  // A block across the whole pane: its key on top, the value under it.
  const block = (label, content, className = "") => {
    const wrap = document.createElement("div");
    wrap.className = "style-pane-block" + (className ? ` ${className}` : "");
    const l = document.createElement("span");
    l.className = "item-pane-label";
    l.textContent = label;
    wrap.append(l, content);
    return wrap;
  };
  const memo = style.memo ? createStylePaneMemo(style) : document.createElement("span");
  if (!style.memo) {
    memo.className = "style-pane-memo is-empty";
    memo.textContent = "—";
  }

  document.getElementById("stylePaneSummary").replaceChildren(
    // N41's available month, with the IHD beside it once it's confirmed.
    ...field("Available", createStylePaneAvailable(style)),
    ...field("Category", createStylePaneCategory(style)),
    block("Memo", memo),
    createStylePaneQtys(style),
    ...field("Notes", style.deletedAt ? style.notes : createStylePaneNotes(style), { wide: true }),
    ...field("Samples", createStylePaneSamples(style), { wide: true }),
    ...field("PO", poValue, { wide: true }),
  );
}

/**
 * The colour's samples on one line beside their key: Show (from N41), then
 * the PP1–PP3 and TOP tick boxes. (Which one goes to the shoot is picked
 * beside the photoshoot, under Photos.)
 */
function createStylePaneSamples(style) {
  const wrap = document.createElement("div");
  wrap.className = "style-pane-samples";
  const show = document.createElement("span");
  const count = showSampleCount(style);
  show.className = "style-pane-sample-show" + (count ? " is-on" : "");
  show.title = "Show samples — the Style Master's user2 (Import N41 Data)";
  show.textContent = count ? `SHOW ${count}` : "SHOW —";
  wrap.append(show, createSampleChecks(style));
  return wrap;
}

/**
 * The Available pill and the IHD. On a PO, the IHD shows only once its ETA
 * is confirmed (not N41's 1/1 placeholder); off every PO it's typed in here.
 */
function createStylePaneAvailable(style) {
  const wrap = document.createElement("span");
  wrap.className = "style-pane-available";
  const pill = createAvailablePill(style.availableDate, style);
  if (pill) wrap.appendChild(pill);
  if (style.ihdFromPo || style.deletedAt) {
    if (style.ihd && !isPlaceholderDate(style.ihd)) {
      const ihd = createPoIhdText(style);
      ihd.classList.add("style-pane-ihd");
      ihd.textContent = `IHD ${ihd.textContent}`;
      wrap.appendChild(ihd);
    }
  } else {
    const ihd = createIhdInput(style, { onSaved: () => refreshPhotoshootViews() });
    ihd.classList.add("style-pane-ihd");
    ihd.title = "IHD — typed in (this colour isn't on a PO)";
    wrap.appendChild(ihd);
  }
  if (!wrap.childNodes.length) wrap.textContent = EMPTY_DISPLAY;
  return wrap;
}

/**
 * OH / WIP / OO / ATS / Received / Invoiced in a box, each key over its
 * figure. 0 or blank is a light dash — except ATS, which reads 0, green
 * above 0 and red at or below it.
 */
function createStylePaneQtys(style) {
  const box = document.createElement("div");
  box.className = "style-pane-qtys";
  // The same figures, order and colours as the Styles table's Qty column (js/styles.js).
  styleQtyFigures(style).forEach(({ label, text, tone }) => {
    const cell = document.createElement("div");
    cell.className = "style-pane-qty";
    const l = document.createElement("span");
    l.className = "style-pane-qty-label";
    l.textContent = label;
    const v = document.createElement("span");
    v.className = "style-pane-qty-value" + (tone ? ` is-${tone}` : "");
    v.textContent = text;
    cell.append(l, v);
    box.appendChild(cell);
  });
  return box;
}

/**
 * The memo, with each Style # in it as a pill — a set lists its pieces
 * ("J4267ST, P4268ST - SET"). A pill for a style in the database opens it
 * (the same colour if it has one); this style's own pill is just marked.
 */
function createStylePaneMemo(style) {
  const wrap = document.createElement("span");
  wrap.className = "style-pane-memo";
  const memo = String(style.memo ?? "");
  const re = /\b[A-Z]{1,4}\d{3,6}[A-Z]{0,3}\b/gi;
  let last = 0;
  for (const m of memo.matchAll(re)) {
    const styleNo = m[0].toUpperCase();
    const colors = getStyleColors(styleNo);
    // Only Style #s: one in the database, or a set piece (…ST).
    if (!colors.length && !/ST$/.test(styleNo)) continue;
    if (m.index > last) wrap.append(memo.slice(last, m.index));
    last = m.index + m[0].length;
    const own = styleNo === style.styleNo.toUpperCase();
    if (!colors.length || own) {
      const pill = document.createElement("span");
      pill.className = "style-pane-memo-style" + (own ? " is-current" : " is-missing");
      pill.textContent = m[0];
      pill.title = own ? "This style" : "Not in the Styles database";
      wrap.appendChild(pill);
      continue;
    }
    const target = colors.find(c => c.color.toUpperCase() === style.color.toUpperCase()) ?? colors[0];
    const link = document.createElement("button");
    link.type = "button";
    link.className = "style-pane-memo-style";
    link.textContent = m[0];
    link.title = `Open ${target.styleNo} · ${target.color}`;
    link.addEventListener("click", () => openStylePane(target.styleNo, target.color));
    wrap.appendChild(link);
  }
  if (last < memo.length) wrap.append(memo.slice(last));
  return wrap;
}

/** The category, with the season in a pill beside it. */
function createStylePaneCategory(style) {
  const wrap = document.createElement("span");
  wrap.className = "style-pane-category";
  const text = document.createElement("span");
  text.textContent = style.category || EMPTY_DISPLAY;
  wrap.appendChild(text);
  if (style.season) {
    const season = document.createElement("span");
    season.className = "style-pane-season";
    season.textContent = style.season;
    season.title = "Season";
    wrap.appendChild(season);
  }
  return wrap;
}

/** The header: Style # · Color (with a colour picker when there are several), the description, then N41 and Magento status. */
function renderStylePaneHeader(style) {
  const title = document.getElementById("stylePaneTitle");
  const name = document.createElement("span");
  name.className = "style-pane-name";
  name.dataset.copyStyleNo = style.styleNo;
  name.title = "Right-click to copy the style number";
  const deleted = Boolean(style.deletedAt);
  const fromDeletedView = paneStyle.deleted;
  const colors = getStylePaneColors(style.styleNo, fromDeletedView);
  // How many colours it comes in (Cancelled on N41 not counted), after the colour.
  const colorCount = deleted ? null : createColorCountBadge(style.styleNo);
  if (colors.length < 2) {
    name.textContent = `${style.styleNo} · ${style.color}`;
    title.replaceChildren(name);
  } else {
    // Several colours: a dropdown to pick one (← → step through them too).
    name.textContent = `${style.styleNo} ·`;
    const pick = document.createElement("span");
    pick.className = "style-pane-color-pick";
    const select = document.createElement("select");
    select.className = "style-pane-color-select";
    select.setAttribute("aria-label", "Colour");
    select.title = `${colors.length} colours — pick one`;
    colors.forEach(c => select.add(new Option(c.color, c.color, false, c.color === style.color)));
    select.addEventListener("change", () => {
      openStylePane(style.styleNo, select.value, { deleted: fromDeletedView });
    });
    pick.appendChild(select);
    title.replaceChildren(name, pick);
  }
  if (colorCount) title.appendChild(colorCount);
  document.getElementById("stylePaneSubtitle").textContent = style.description || "";

  const status = (label, el) => {
    const wrap = document.createElement("span");
    wrap.className = "style-pane-status";
    const l = document.createElement("span");
    l.className = "style-pane-status-label";
    l.textContent = label;
    wrap.append(l, el);
    return wrap;
  };
  const magento = status("Magento", createStyleMgStatusCell(style));
  const sku = styleMgSku(style);
  const indexed = sku ? mgIndex?.get(sku) : null;
  if (!deleted && indexed && (indexed.status === 1 || indexed.status === 2)) {
    const product = mgPage.items.find(p => p.sku === sku) ?? { ...indexed, sku };
    magento.appendChild(createMgStatusSwitch(product, {
      onSaved: () => {
        if (paneStyle?.styleNo === style.styleNo && paneStyle?.color === style.color) {
          renderStylePaneHeader(findStyle(style.styleNo, style.color) ?? style);
        }
      },
    }));
  }
  document.getElementById("stylePaneStatuses").replaceChildren(
    status("N41", createStyleStatusPill(style.status)),
    magento,
  );
}

const STYLE_PANE_EDIT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';

/** Notes: the text, with a pencil that opens the box to edit it; it folds away again after. */
function createStylePaneNotes(style) {
  const wrap = document.createElement("div");
  wrap.className = "style-pane-notes";
  const text = document.createElement("span");
  text.className = "style-pane-notes-text";
  const showText = () => {
    const note = findStyle(style.styleNo, style.color)?.notes ?? "";
    text.textContent = note || EMPTY_DISPLAY;
    text.classList.toggle("is-empty", !note);
  };
  showText();
  const edit = document.createElement("button");
  edit.type = "button";
  edit.className = "item-pane-icon-btn style-pane-notes-edit";
  edit.title = "Edit the note";
  edit.setAttribute("aria-label", "Edit the note");
  edit.innerHTML = STYLE_PANE_EDIT_ICON;
  const box = createStyleNotesInput(style, {
    multiline: true,
    onSaved: () => {
      showText();
      // The Styles, Need to Shoot and POs tables show notes too.
      const view = getCurrentAppView();
      if (view === "styles") applyStyleFilters({ keepShown: true });
      else if (view === "needToShoot") renderNeedTable();
      else if (view === "pos") renderPoView();
      // A shoot's rows show them as well.
      const shoot = paneShootId && getPhotoshootById(paneShootId);
      if (shoot) renderShootPane(shoot);
    },
  });
  box.hidden = true;
  const fold = () => {
    box.hidden = true;
    text.hidden = false;
    edit.hidden = false;
  };
  edit.addEventListener("click", () => {
    text.hidden = true;
    edit.hidden = true;
    box.hidden = false;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  });
  // The box saves when it loses focus (Esc undoes); then it folds away.
  box.addEventListener("blur", () => setTimeout(fold, 0));
  wrap.append(text, edit, box);
  return wrap;
}

/**
 * No model photos: under the note, the sample photo — or a box to drag one
 * into (js/sample-photos.js). Dropping on a shown sample replaces it.
 */
function renderStylePaneSample(style, noteEl) {
  const wrap = document.getElementById("stylePanePhotos");
  if (samplePhotoState === "unsupported") return;
  const box = document.createElement("div");
  box.className = "style-pane-sample";
  if (!style.deletedAt) box.dataset.sampleDrop = "";
  box.dataset.style = style.styleNo;
  box.dataset.color = style.color;
  const [sample] = getSamplePhotoEntries(style.styleNo, style.color);
  if (sample) {
    const fig = document.createElement("figure");
    fig.className = "style-pane-photo is-sample";
    const cap = document.createElement("figcaption");
    cap.textContent = `Sample photo · ${sample.path[sample.path.length - 1]}`;
    cap.title = `${sample.path.join(" / ")}${sample.linked ? " (linked by hand)" : " (named after the style)"}`;
    fig.appendChild(cap);
    box.appendChild(fig);
    const forStyle = paneStyle;
    getSamplePhotoFile(sample).then(file => {
      if (paneStyle !== forStyle) return;
      const url = URL.createObjectURL(file);
      stylePaneUrls.push(url);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      link.title = "Open full size";
      const img = document.createElement("img");
      img.src = url;
      img.alt = cap.textContent;
      link.appendChild(img);
      fig.prepend(link);
    }).catch(() => fig.classList.add("is-error"));
  } else if (style.deletedAt) {
    return;
  } else {
    box.classList.add("is-empty");
    const title = document.createElement("strong");
    title.textContent = "Sample photo";
    const hint = document.createElement("span");
    hint.textContent = samplePhotoState === "none"
      ? "Link the folder your sample photos are in, then pick one for this style."
      : samplePhotoState === "needs-permission"
        ? "Reconnect the sample photo folder to pick one."
        : "Browse the sample photo folder, or drag an image file here.";
    box.append(title, hint);
  }

  if (style.deletedAt) {
    wrap.replaceChildren(...(noteEl ? [noteEl] : []), box);
    return;
  }

  // Pick from the folder, or get the folder going first (the click lets the browser ask).
  const actions = document.createElement("div");
  actions.className = "style-pane-sample-actions";
  const button = (label, onClick, primary = false) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = primary ? "btn btn-primary" : "btn";
    b.textContent = label;
    b.addEventListener("click", onClick);
    actions.appendChild(b);
  };
  const { styleNo, color } = style;
  if (samplePhotoState === "none") button("Link Sample Photo Folder", () => linkSamplePhotoFolder(), true);
  else if (samplePhotoState === "needs-permission") button("Reconnect Sample Photo Folder", () => reconnectSamplePhotoFolder(), true);
  else {
    button(sample ? "Change…" : "Browse sample photos…", () => openSampleBrowser(styleNo, color), !sample);
    if (sample?.linked) {
      button("Unlink", async () => {
        if (await linkSamplePhoto(styleNo, color, "")) showIndicator(`Sample photo unlinked (the file stays in the folder)`, "success");
      });
    }
  }
  box.appendChild(actions);
  wrap.replaceChildren(...(noteEl ? [noteEl] : []), box);
}

/** No model photos: the shoot buttons go on top of the Photos section. */
function renderStylePanePhotos(style) {
  renderStylePanePhotoList(style);
  const shoot = document.getElementById("stylePaneShoot");
  const hasPhotos = getStyleImageEntries(style.styleNo, style.color).length > 0;
  shoot.hidden = hasPhotos || Boolean(style.deletedAt);
  // Beside the shoot: which sample goes to it, as a dropdown (only samples it has).
  shoot.replaceChildren(...(shoot.hidden ? [] : [createStyleShootCell(style, { editSample: true })]));
}

function renderStylePanePhotoList(style) {
  const wrap = document.getElementById("stylePanePhotos");
  const count = document.getElementById("stylePanePhotoCount");
  revokeStylePaneUrls();
  const note = text => {
    const div = document.createElement("div");
    div.className = "style-gallery-empty";
    div.textContent = text;
    wrap.replaceChildren(div);
    return div;
  };
  const entries = getStyleImageEntries(style.styleNo, style.color);
  count.textContent = arePhotosKnown() ? String(entries.length) : "";
  if (styleImageState === "needs-permission") return renderStylePaneSample(style, note("Reconnect the image folder (Styles → menu ⋮) to see photos."));
  if (styleImageState !== "ready" && styleImageState !== "scanning") return renderStylePaneSample(style, note("Link the image folder (Styles → menu ⋮) to see photos."));
  if (!entries.length) return renderStylePaneSample(style, note(`No model photos named "${style.styleNo} ${style.color.replace(/\//g, ".")} …" yet.`));

  const forStyle = paneStyle;
  wrap.replaceChildren(...entries.map(entry => {
    const fig = document.createElement("figure");
    fig.className = "style-pane-photo";
    const cap = document.createElement("figcaption");
    cap.textContent = entry.path[entry.path.length - 1];
    cap.title = entry.path.join(" / ");
    fig.appendChild(cap);
    getStyleImageFile(entry).then(file => {
      if (paneStyle !== forStyle) return; // another style opened meanwhile
      const url = URL.createObjectURL(file);
      stylePaneUrls.push(url);
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      link.title = "Open full size";
      const img = document.createElement("img");
      img.src = url;
      img.alt = cap.textContent;
      img.loading = "lazy";
      link.appendChild(img);
      fig.prepend(link);
    }).catch(() => fig.classList.add("is-error"));
    return fig;
  }));
}

function findStylePaneRecord(styleNo, color, deleted) {
  const deletedStyle = deleted
    ? getDeletedStyles().find(style => style.styleNo === styleNo && style.color === color)
    : null;
  return deletedStyle ?? findStyle(styleNo, color);
}

function getStylePaneColors(styleNo, deleted) {
  const active = getStyleColors(styleNo);
  if (!deleted) return active;
  return [...active, ...getDeletedStyles().filter(style => style.styleNo === styleNo)]
    .sort((a, b) => a.color.localeCompare(b.color));
}

function renderStylePane() {
  const style = paneStyle && findStylePaneRecord(paneStyle.styleNo, paneStyle.color, paneStyle.deleted);
  if (!style) return closeStylePane();
  renderStylePaneSummary(style); // the header too
  renderStylePanePhotos(style);
  renderStylePaneHistory(style); // js/activity.js
}

/** Mark the open style's rows in whichever table is showing. */
function syncStylePaneRows() {
  document.querySelectorAll("tr.is-pane-open, .shoot-style-row.is-pane-open").forEach(tr => tr.classList.remove("is-pane-open"));
  if (!paneStyle) return;
  document.querySelectorAll("#stylesTableBody tr, #needTableBody tr, #completeTableBody tr, #poTableBody tr, #poDetailBody tr.po-detail-color-row, #shootPaneStyles .shoot-style-row").forEach(tr => {
    if (tr.dataset.styleNo === paneStyle.styleNo && tr.dataset.color === paneStyle.color) tr.classList.add("is-pane-open");
  });
}

function openStylePane(styleNo, color, { deleted = false } = {}) {
  const pane = document.getElementById("stylePane");
  if (!pane || !findStylePaneRecord(styleNo, color, deleted)) return;
  // One pane at a time.
  closeItemPane();
  // The Photoshoots page keeps its docked shoot open; the style pane sits over its right side.
  if (!isShootPaneDocked()) closeShootPane();
  paneStyle = { styleNo, color, deleted };
  renderStylePane();
  pane.hidden = false;
  pane.querySelector(".item-pane-body")?.scrollTo({ top: 0 });
  syncStylePaneRows();
}

function closeStylePane() {
  if (!paneStyle) return;
  paneStyle = null;
  document.body.classList.remove("has-po-detail-pane");
  revokeStylePaneUrls();
  const pane = document.getElementById("stylePane");
  if (pane) pane.hidden = true;
  syncStylePaneRows();
}

/** After data or photos change: redraw the open pane, and re-mark its rows. */
function refreshStylePane() {
  if (!paneStyle) return;
  renderStylePane();
  syncStylePaneRows();
}

/** After a field edit: redraw just the details, so the photos don't reload. */
function refreshStylePaneSummary() {
  const style = paneStyle && findStylePaneRecord(paneStyle.styleNo, paneStyle.color, paneStyle.deleted);
  if (style) {
    renderStylePaneSummary(style);
    renderStylePaneHistory(style); // the edit just made (js/activity.js)
  }
}

// ── Keyboard: ↑ ↓ the next style in the list on screen, ← → its colours ─────

/** Each page's clickable style rows, in the order they show. */
const STYLE_PANE_ROW_LISTS = [
  "#poDetailBody tr.po-detail-color-row", // first: the PO detail covers the page's own list
  "#stylesTableBody tr[data-style-no]",
  "#needTableBody tr[data-style-no]",
  "#completeTableBody tr.clickable-row[data-style-no]",
  "#poTableBody tr.po-color-row",
  "#shootPaneStyles .shoot-style-row",
];

const isStylePaneRow = (el, styleNo, color) => el.dataset.styleNo === styleNo && (color === undefined || el.dataset.color === color);

/** The rows on screen the open style belongs to (else the first list showing). */
function getStylePaneRowList() {
  const selectors = paneStyle?.deleted ? ["#stylesTableBody tr[data-style-no]"] : STYLE_PANE_ROW_LISTS;
  const lists = selectors
    .map(sel => [...document.querySelectorAll(sel)].filter(el => el.offsetParent !== null))
    .filter(rows => rows.length);
  if (!paneStyle) return lists[0] ?? [];
  return lists.find(rows => rows.some(el => isStylePaneRow(el, paneStyle.styleNo, paneStyle.color)))
    ?? lists.find(rows => rows.some(el => isStylePaneRow(el, paneStyle.styleNo)))
    ?? lists[0] ?? [];
}

/** ↑ / ↓: the style above or below in the list on screen. */
function moveStylePane(dir) {
  const rows = getStylePaneRowList();
  if (!rows.length) return;
  let i = rows.findIndex(el => isStylePaneRow(el, paneStyle.styleNo, paneStyle.color));
  // Showing a colour the list doesn't have: step from its style's row.
  if (i < 0) i = rows.findIndex(el => isStylePaneRow(el, paneStyle.styleNo));
  const next = rows[i < 0 ? 0 : i + dir];
  const { deleted } = paneStyle;
  if (!next || !findStylePaneRecord(next.dataset.styleNo, next.dataset.color, deleted)) return;
  openStylePane(next.dataset.styleNo, next.dataset.color, { deleted });
  next.scrollIntoView({ block: "nearest" });
  // A row picked by click (js/row-quick-select.js) moves along with it.
  if (quickRows.size === 1 && next.parentElement === quickBody) {
    setQuickRows([next]);
    quickAnchor = next;
  }
}

/** ← / →: the style's other colours, round and round. */
function cycleStylePaneColor(dir) {
  if (!paneStyle) return;
  const { deleted } = paneStyle;
  const colors = getStylePaneColors(paneStyle.styleNo, deleted);
  if (colors.length < 2) return;
  const i = colors.findIndex(c => c.color === paneStyle.color);
  const next = colors[(i + dir + colors.length) % colors.length];
  openStylePane(next.styleNo, next.color, { deleted });
  const row = getStylePaneRowList().find(el => isStylePaneRow(el, next.styleNo, next.color));
  row?.scrollIntoView({ block: "nearest" });
}

function initStylePane() {
  document.getElementById("stylePaneClose")?.addEventListener("click", closeStylePane);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !paneStyle) return;
    if (document.querySelector(".modal-backdrop.open")) return;
    closeStylePane();
  });
  // Caught first, while the pane is open: ← → here step colours rather than
  // turn the table's page (js/shortcuts.js), and ↑ ↓ move the pane, not just
  // the row highlight (js/row-quick-select.js).
  document.addEventListener("keydown", e => {
    if (!paneStyle || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (document.querySelector(".modal-backdrop.open")) return;
    // The PO detail page is over it, unless the pane was opened from a colour there.
    if (isPoDetailOpen() && !document.body.classList.contains("has-po-detail-pane")) return;
    // Not while typing or picking from a list.
    if (e.target.closest?.("input, textarea, select, [contenteditable='true']")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === "ArrowUp") moveStylePane(-1);
    else if (e.key === "ArrowDown") moveStylePane(1);
    else cycleStylePaneColor(e.key === "ArrowLeft" ? -1 : 1);
  }, true);
}
