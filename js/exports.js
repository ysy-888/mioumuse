/**
 * Exports — CSV downloads and printable (Save as PDF) reports.
 *
 * CSV: a UTF-8 file with a byte-order mark and Windows line endings, so
 * Excel opens accents and line breaks correctly.
 *
 * PDF: the report is laid out as its own page in a hidden frame and handed
 * to the browser's print window, where "Save as PDF" writes the file. Style
 * photos are included when the image folder is linked.
 *
 * What's exported:
 *   Need to Shoot   CSV or PDF: the list as it's showing (filters and search applied)
 *   a photoshoot    CSV or PDF: its details and every style in it, in order
 *   Platforms       PDF: the banners showing, with their images
 *   POs             PDF: the month's colours as showing, with their POs
 *   header menu     Export CSV / PDF follow the page you're on
 *
 * The three style reports (Need to Shoot, a photoshoot, POs) are landscape
 * and share their columns: photo, Style #, Color, Description, Type (from
 * the PO), Available, Shoot (Photoshoot / CG) and Notes. A photoshoot's own
 * report has Sample (TOP / SHOW / PP) after Color in place of Shoot.
 * A set's pieces are boxed together and kept on one page.
 */

// ── CSV ──────────────────────────────────────────────────────────────────────

function csvValue(value) {
  const s = String(value ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** `rows` are arrays in header order. */
function downloadCsv(fileBase, header, rows) {
  const lines = [header, ...rows].map(row => row.map(csvValue).join(","));
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  downloadBlob(blob, `${safeFileName(fileBase)}.csv`);
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** File names can't hold \ / : * ? " < > | — keep the rest. */
function safeFileName(name) {
  return String(name).replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
}

// ── Printable report ─────────────────────────────────────────────────────────

const REPORT_CSS = `
  @page { size: letter portrait; margin: 0.5in; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif; color: #1a1a18; font-size: 10.5px; }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; padding-bottom: 10px; border-bottom: 2px solid #1a1a18; margin-bottom: 10px; }
  .brand { font-size: 10px; font-weight: 700; letter-spacing: 0.12em; color: #8b929c; }
  h1 { margin: 2px 0 0; font-size: 20px; letter-spacing: -0.01em; }
  /* "Photoshoot" before a shoot's name: the label bold, the name lighter. */
  h1 .title-label { margin-right: 8px; }
  h1 .title-name { font-weight: 500; color: #8b929c; }
  .sub { margin-top: 3px; color: #4b5563; font-size: 11.5px; }
  .generated { color: #8b929c; font-size: 10px; text-align: right; white-space: nowrap; }
  .meta { display: grid; grid-template-columns: repeat(4, auto); justify-content: start; gap: 4px 28px; margin: 0 0 12px; }
  .meta div { display: flex; flex-direction: column; gap: 1px; }
  .meta b { font-size: 8.5px; letter-spacing: 0.06em; text-transform: uppercase; color: #8b929c; }
  .meta span { font-size: 11.5px; font-weight: 600; }
  /* Quantities (a shoot's Colors, Outfits, Styles, sample statuses): one shaded box,
     each label over its number; the totals larger, a line before the rest. */
  .meta .meta-qty { flex-direction: row; align-items: flex-end; gap: 14px; padding: 4px 11px; border-radius: 6px; background: #eef0f3; }
  .meta-qty .qty { align-items: center; text-align: center; }
  .meta-qty .qty span { font-variant-numeric: tabular-nums; }
  .meta-qty .qty.total span { font-weight: 700; }
  .meta-qty .qty.total b { color: #4b5563; }
  .meta-qty .qty.total + .qty:not(.total) { padding-left: 14px; border-left: 1px solid #c9ced4; }
  /* What a count is made of, under it: small white chips, an icon or label and a number. */
  .meta .meta-breakdown { display: flex; gap: 6px; margin-top: 2px; }
  /* The count and method icon share one baseline. */
  .meta .meta-chip { display: inline-block; white-space: nowrap; line-height: 1.2; }
  .meta .meta-chip-label { display: inline; margin-right: 2px; font-size: 6.5px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: #6b7280; }
  .meta .meta-chip-label .report-camera { width: 8px; height: 8px; vertical-align: -1px; }
  .meta .meta-chip-value { font-size: 8px; font-weight: 700; color: #1a1a18; font-variant-numeric: tabular-nums; }
  .notes { margin: -4px 0 12px; padding: 8px 10px; background: #f7f7f8; border-radius: 6px; white-space: pre-wrap; }
  /* Borders don't collapse: when printed, collapsed borders of different
     widths meet unevenly (steps, slivers, a group's edge left on the wrong page). */
  table { width: 100%; border-collapse: separate; border-spacing: 0; }
  thead { display: table-header-group; }
  th { text-align: left; font-size: 8.5px; letter-spacing: 0.06em; text-transform: uppercase; color: #4b5563; background: #eef1f4; padding: 6px; border-bottom: 1px solid #cbd0d6; }
  td { padding: 5px 6px; border-bottom: 1px solid #e5e7eb; vertical-align: middle; }
  tr { page-break-inside: avoid; break-inside: avoid; }
  td.photo { width: 54px; padding: 3px 6px; }
  td.photo img { display: block; width: 46px; height: 46px; object-fit: cover; border-radius: 4px; border: 1px solid #e5e7eb; }
  td.photo .none { width: 46px; height: 46px; border: 1px dashed #d4d9df; border-radius: 4px; }
  /* Eight-style shooting lists: tall portrait photos, cropped to 2:3. */
  table.shooting-list tbody:not(.gap) tr { height: var(--report-row-height, 72px); }
  table.shooting-list { table-layout: fixed; }
  table.shooting-list th, table.shooting-list td { width: auto; min-width: 0; overflow-wrap: anywhere; white-space: normal; }
  table.shooting-list .method-sub { white-space: normal; }
  table.shooting-list td.desc { color: #9aa0a8; }
  table.shooting-list td.style-no { font-size: 12px; }
  table.shooting-list .po-line { max-width: 100%; }
  table.shooting-list td.photo { padding: 3px 6px; }
  table.shooting-list td.photo img,
  table.shooting-list td.photo .none { width: calc(var(--report-photo-size, 64px) * 2 / 3); max-width: 100%; height: var(--report-photo-size, 64px); }
  table.shooting-list td.photo img { object-fit: cover; object-position: center; }
  table.shooting-list tbody.gap td { height: 4px; }
  td.banner { width: 190px; padding: 4px 6px; }
  td.banner img { display: block; width: 178px; max-height: 90px; object-fit: contain; border-radius: 4px; border: 1px solid #e5e7eb; }
  td.strong { font-weight: 700; white-space: nowrap; }
  td.nowrap { white-space: nowrap; }
  td.check { width: 34px; text-align: center; font-size: 15px; color: #8b929c; }
  .warn { color: #c81e1e; font-weight: 700; }
  .sub-note { color: #8b929c; font-size: 9px; }
  /* A scheduled shoot on the POs report: the app's purple Studio pill, two lines. */
  .pill.scheduled.two-line { background: #ece6fb; color: #5a3aa8; border-radius: 6px; padding: 2px 8px; line-height: 1.25; text-align: center; }
  .pill.two-line span { font-weight: 500; }
  .po-line { display: inline-flex; align-items: center; gap: 4px; width: 80px; padding: 1px 7px; border-radius: 9px; background: #d3efe2; color: #0b6648; font-size: 9.5px; font-weight: 600; white-space: nowrap; }
  .po-line-icons { display: inline-flex; gap: 2px; }
  .po-line-icons svg { display: block; width: 10px; height: 10px; }
  .po-line[data-kind="newColor"] { background: #d4edf2; color: #0e687a; }
  .po-line[data-kind="recut"] { background: #dce6f7; color: #2b559a; }
  .available-pill { display: inline-block; padding: 1px 6px; border-radius: 5px; background: #f1f3f5; box-shadow: inset 0 0 0 1px #e3e6ea; color: #4b5563; font-size: 9.5px; font-weight: 600; letter-spacing: 0.04em; white-space: nowrap; }
  .avail-stack { display: inline-flex; flex-direction: column; align-items: center; }
  .ihd-under { margin-top: 2px; color: #4b5563; font-size: 9px; font-variant-numeric: tabular-nums; }
  .available-pill.is-mismatch { background: #fef3c7; box-shadow: inset 0 0 0 1px #f5c56b; color: #92400e; }
  .pill { display: inline-block; padding: 1px 7px; border-radius: 9px; background: #eef0f3; font-size: 9.5px; font-weight: 600; white-space: nowrap; }
  .pill.needed { background: #fdf0d5; color: #8a5a00; }
  .pill.scheduled { background: #e1ecfb; color: #1f56a5; }
  .pill.shot { background: #e1f5ee; color: #0f6e56; }
  footer { margin-top: 10px; color: #8b929c; font-size: 9.5px; }
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .po-line[data-kind="other"] { background: #eef0f3; color: #4b5563; }
  td.desc { min-width: 150px; }
  td.desc.muted { color: #9aa0a8; }
  th.center, td.center { text-align: center; }
  td.note-col { width: 24%; min-width: 150px; white-space: pre-wrap; overflow-wrap: anywhere; }
  th.note-col { width: 24%; }
  table.shooting-list :is(th, td).note-col { width: auto; min-width: 0; }
  table.shooting-list td.desc { min-width: 0; }
  /* Photoshoot / CG. A scheduled Photoshoot carries its date and shoot under it. */
  .method { display: inline-block; padding: 1px 8px; border-radius: 9px; font-size: 9.5px; font-weight: 700; white-space: nowrap; }
  .method.photoshoot { background: none; color: #4b5563; padding-inline: 0; }
  .report-camera { display: inline-block; vertical-align: middle; }
  .report-camera[data-shoot-method="photoshoot"] { color: #171b24; }
  .report-camera[data-shoot-method="cg"] { color: #7b8490; }
  .meta .meta-chip:has([data-shoot-method="photoshoot"]) .meta-chip-value { color: #171b24; font-weight: 800; }
  .meta .meta-chip:has([data-shoot-method="cg"]) .meta-chip-value { color: #7b8490; font-weight: 500; }
  .method.cg { background: none; color: #4b5563; padding-inline: 0; }
  .method.none { background: none; padding-left: 0; color: #8b929c; font-weight: 500; }
  .method-sub { margin-top: 2px; color: #4b5563; font-size: 9px; white-space: nowrap; }
  /* A style group (a Style # in several colours, or a set): in one grey box, kept on one page. */
  tbody.group { break-inside: avoid; page-break-inside: avoid; }
  tbody.group td { background: #f7f8f9; }
  tbody.group tr:not(:last-child) td { border-bottom-color: #e6e8eb; }
  /* Its edges: 1px all round in a neutral grey, corners rounded. */
  tbody.group td:first-child { border-left: 1px solid #a3a9b1; }
  tbody.group td:last-child { border-right: 1px solid #a3a9b1; }
  tbody.group tr:last-child td { border-bottom: 1px solid #a3a9b1; }
  tbody.group tr:first-child td { border-top: 1px solid #a3a9b1; }
  tbody.group tr:first-child td:first-child { border-top-left-radius: 6px; }
  tbody.group tr:first-child td:last-child { border-top-right-radius: 6px; }
  tbody.group tr:last-child td:first-child { border-bottom-left-radius: 6px; }
  tbody.group tr:last-child td:last-child { border-bottom-right-radius: 6px; }
  /* Before and after each group: a small gap, so each is its own box. */
  tbody.gap td { height: 6px; padding: 0; border: 0; background: none; }
  /* A set's pieces (one colour): a rounded [ in front of their Style #s, tagged SET.
     Every Style # leaves room for it, so they line up. */
  td.style-no { position: relative; padding-left: 16px; }
  tr:is(.set-first, .set-mid, .set-last) td.style-no::before { content: ""; position: absolute; left: 6px; width: 5px; border-left: 1.5px solid #b3b9c2; z-index: 1; }
  tr.set-first td.style-no::before { top: 50%; bottom: -1px; border-top: 1.5px solid #b3b9c2; border-top-left-radius: 5px; }
  tr.set-mid td.style-no::before { top: -1px; bottom: -1px; }
  tr.set-last td.style-no::before { top: -1px; bottom: 50%; border-bottom: 1.5px solid #b3b9c2; border-bottom-left-radius: 5px; }
  .report-color { display: inline-grid; grid-template-columns: 25px minmax(0, 1fr); align-items: center; gap: 4px; max-width: 100%; }
  .report-color > span:last-child { overflow: hidden; text-overflow: ellipsis; }
  .color-count-slot { text-align: right; }
  .color-count.is-missing-photos { background: #fef3c7; border-color: #f5c56b; color: #92400e; }
  .color-count { display: inline-block; padding: 0 5px; border: 1px solid #d4d8dd; border-radius: 8px; background: #f6f7f9; color: #4b5563; font-size: 7.5px; font-weight: 700; line-height: 11px; vertical-align: 1px; font-variant-numeric: tabular-nums; }
  .set-tag { display: inline-block; margin-left: 5px; padding: 0 4px; border-radius: 3px; background: #fbe5ee; color: #a3365f; font-size: 7.5px; font-weight: 700; letter-spacing: 0.06em; vertical-align: 1px; }
  header .meta { margin: 0; justify-content: end; grid-template-columns: none; grid-auto-flow: column; }
`;

function escapeReportHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Each row's thumbnail ("" when it has no photo). Every one means reading a
 * full-size photo from the image folder and shrinking it, so a long list
 * (Need to Shoot) loads a few photos at a time.
 * Thumbnails already made for the tables are reused.
 */
async function loadReportThumbs(rows) {
  const thumbs = new Array(rows.length).fill("");
  const hasModel = r => getStyleImageEntries(r.styleNo, r.color).length > 0;
  // No model photos yet: the sample photo stands in.
  const todo = rows.map((r, i) => i).filter(i => hasModel(rows[i]) || hasSamplePhoto(rows[i].styleNo, rows[i].color));
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const i = todo[next++];
      thumbs[i] = await (hasModel(rows[i]) ? getStyleThumbUrl : getSampleThumbUrl)(rows[i].styleNo, rows[i].color).catch(() => "");
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker));
  return thumbs;
}

/**
 * Lay out a report and open the print window for it.
 *
 * columns: [{ label, cell(row) → { text, html?, className? } }]
 * rows:    whatever `cell` reads; each needs styleNo / color for its photo
 * noun:    what a row is, for the count at the top
 * landscape: lay the page sideways (the style reports, which have more columns)
 * metaInHeader: the meta fields sit on the right of the header, in place of
 *          the "Generated" date and row count (shoot and Need to Shoot)
 * groupKey: row → its style group ("" for none) — the Style #, or a set's
 *          pieces, any colour. Rows next to each other with the same key
 *          (two or more) are boxed together and kept on one page.
 * setKey:  row → what set it's in ("" for none). Rows next to each other
 *          with the same key (one colour's pieces) are joined by a bracket
 *          in front of the Style # — the column marked `bracket: true`.
 * extraHtml / extraCss: more pages after the list (a shoot's photo pages).
 */
async function printReport({ fileTitle, title, titleLabel = "", subtitle = "", details = [], meta = [], notes = "", columns, rows, photos, footnote = "", noun = "style", metaInHeader = false, landscape = false, groupKey = null, setKey = null, extraHtml = "", extraCss = "", rowsPerPage = 0 }) {
  if (!rows.length) {
    showIndicator("Nothing to export", "error");
    return;
  }
  showIndicator("Preparing the report…");

  // Photos come from the linked image folder, as small thumbnails.
  const thumbs = photos ? await loadReportThumbs(rows) : [];

  // Use the same order for headings, cells and print widths.
  if (photos) {
    columns = [...columns];
    columns.splice(columns[0]?.beforePhoto ? 1 : 0, 0, {
      label: "", width: 72, cell: (_, i) => ({
        className: "photo", html: thumbs[i] ? `<img src="${thumbs[i]}" alt="">` : '<div class="none"></div>',
      }),
    });
  }
  const head = columns.map(c => `<th class="${c.className ?? ""}">${escapeReportHtml(c.label)}</th>`).join("");
  /** Each row's place among neighbours with the same `keyOf` (two or more of them): "first" | "mid" | "last", or "". */
  const placesBy = keyOf => {
    const keys = rows.map(r => keyOf?.(r) ?? "");
    return keys.map((k, i) => {
      if (!k) return "";
      const before = keys[i - 1] === k;
      const after = keys[i + 1] === k;
      return before && after ? "mid" : after ? "first" : before ? "last" : "";
    });
  };
  const groupPlace = placesBy(groupKey);
  const setPlace = placesBy(setKey);
  const rowHtml = (row, i) => {
    const cells = columns.map(c => {
      const cell = c.cell(row, i);
      const className = [cell.className, c.bracket ? "style-no" : ""].filter(Boolean).join(" ");
      return `<td class="${className}">${cell.html ?? escapeReportHtml(cell.text)}</td>`;
    }).join("");
    return `<tr${setPlace[i] ? ` class="set-${setPlace[i]}"` : ""}>${cells}</tr>`;
  };
  // One <tbody> per style group (boxed, kept on one page); the rows between
  // groups share plain ones.
  const runs = [];
  rows.forEach((row, i) => {
    const grouped = Boolean(groupPlace[i]);
    const last = runs[runs.length - 1];
    if (last && (grouped ? groupPlace[i] !== "first" : !last.grouped)) last.html.push(rowHtml(row, i));
    else runs.push({ grouped, html: [rowHtml(row, i)] });
  });
  const columnCount = columns.length;
  const gap = `<tbody class="gap"><tr><td colspan="${columnCount}"></td></tr></tbody>`;
  // Explicit pages for the shooting lists. Keep groups together where they
  // fit; a group larger than a page must be split to respect the row limit.
  const pages = [[]];
  let pageRows = 0;
  runs.forEach(run => {
    const chunks = rowsPerPage
      ? (run.grouped
        ? Array.from({ length: Math.ceil(run.html.length / rowsPerPage) }, (_, i) => run.html.slice(i * rowsPerPage, (i + 1) * rowsPerPage))
        : run.html.map(html => [html]))
      : [run.html];
    chunks.forEach(html => {
      if (rowsPerPage && pageRows && pageRows + html.length > rowsPerPage) {
        pages.push([]);
        pageRows = 0;
      }
      pages[pages.length - 1].push({ grouped: run.grouped, html });
      pageRows += html.length;
    });
  });
  // One column plan shared by every printed page, independent of its text
  // and of the larger photo heights on pages without the report header.
  // A column can set its own `width` (Need to Shoot's Notes, last, takes the room Description had).
  const columnWidths = { "Style #": 96, "Color": 140, "Type": 100, "Available": 104, "Shoot": 64, "Notes": 128, "Description": 208, "Sample": 64, "Shot": 34, "#": 32 };
  const widths = columns.map(c => c.width || columnWidths[c.label] || 80);
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  const colgroup = rowsPerPage ? `<colgroup>${widths.map(width => `<col style="width:${(width / totalWidth * 100).toFixed(6)}%">`).join("")}</colgroup>` : "";
  const tables = pages.map((page, p) => {
    const body = page.map((run, r) =>
      (r > 0 && (run.grouped || page[r - 1].grouped) ? gap : "") +
      `<tbody${run.grouped ? ' class="group"' : ""}>${run.html.join("")}</tbody>`).join("");
    return `<table${rowsPerPage ? ' class="shooting-list"' : ""}${p ? ' style="break-before:page;page-break-before:always"' : ""}>${colgroup}<thead><tr>${head}</tr></thead>${body}</table>`;
  }).join("");

  const generated = `${formatReportDate(todayYmd())} ${new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  // [label, value, { qty, total, breakdown }]: a run of qty items shares one
  // shaded box, its totals (Colors, Outfits, Styles) larger and set off from
  // the rest by a line. `breakdown` ([{ label, html?, value }]) puts small
  // chips under the number — what it's made of (Need to Shoot's Colors:
  // Shoot, CG, To decide); `html` stands in for the label (an icon).
  const breakdownHtml = parts => `<span class="meta-breakdown">${parts.map(p =>
    `<span class="meta-chip" title="${escapeReportHtml(p.label)}"><span class="meta-chip-label">${p.html ?? escapeReportHtml(p.label)}</span><span class="meta-chip-value">${escapeReportHtml(p.value)}</span></span>`).join("")}</span>`;
  const metaItem = ([k, v, { qty = false, total = false, breakdown = null } = {}]) =>
    `<div${qty ? ` class="qty${total ? " total" : ""}"` : ""}><b>${escapeReportHtml(k)}</b><span>${escapeReportHtml(v)}</span>${breakdown ? breakdownHtml(breakdown) : ""}</div>`;
  const metaParts = [];
  meta.forEach(item => {
    const qty = Boolean(item[2]?.qty);
    const group = item[2]?.group || "";
    const last = metaParts[metaParts.length - 1];
    if (last && (group ? last.group === group : qty && last.qty && !last.group)) last.items.push(item);
    else metaParts.push({ qty, group, items: [item] });
  });
  const metaHtml = meta.length ? `<div class="meta">${metaParts.map(part => part.group
    ? `<div class="meta-group"><b class="meta-group-label">${escapeReportHtml(part.group)}</b><div class="meta-group-items">${part.items.map(metaItem).join("")}</div></div>`
    : part.qty
    ? `<div class="meta-qty">${part.items.map(metaItem).join("")}</div>`
    : part.items.map(metaItem).join("")).join("")}</div>` : "";
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeReportHtml(fileTitle)}</title><style>${REPORT_CSS}${landscape ? "@page { size: letter landscape; }" : ""}${extraCss}${typeof monthChipCss === "function" ? monthChipCss() : ""}</style></head><body>
    <header>
      <div><div class="brand">${escapeReportHtml(APP_NAME)}</div><h1>${titleLabel ? `<span class="title-label">${escapeReportHtml(titleLabel)}</span><span class="title-name">${escapeReportHtml(title)}</span>` : escapeReportHtml(title)}</h1>${subtitle ? `<div class="sub">${escapeReportHtml(subtitle)}</div>` : ""}</div>
      ${details.length ? `<dl class="shoot-details">${details.map(([label, value]) =>
        `<div><dt>${escapeReportHtml(label)}</dt><dd>${escapeReportHtml(value)}</dd></div>`).join("")}</dl>` : ""}
      ${metaInHeader ? metaHtml : `<div class="generated">Generated ${escapeReportHtml(generated)}<br>${rows.length} ${rows.length === 1 ? noun : `${noun}s`}</div>`}
    </header>
    ${metaInHeader ? "" : metaHtml}
    ${notes ? `<div class="notes">${escapeReportHtml(notes)}</div>` : ""}
    ${tables}
    ${footnote ? `<footer>${escapeReportHtml(footnote)}</footer>` : ""}
    ${extraHtml}
  </body></html>`;
  await printHtml(html, fileTitle, rowsPerPage ? {
    pageWidth: landscape ? 960 : 720,
    pageHeight: landscape ? 720 : 960,
    rowsPerPage,
  } : null);
}

/** Fill the Letter print area (0.5in margins) with eight larger photo rows.
 * Measure at print width after images/fonts load: the first page also has
 * the report header, month totals and notes; later pages have the table head.
 */
function fitShootingReportPages(doc, { pageHeight, rowsPerPage }) {
  const tables = [...doc.querySelectorAll("table.shooting-list")];
  tables.forEach((table, page) => {
    const rows = [...table.querySelectorAll("tbody:not(.gap) > tr")];
    // Re-measure after photo height changes; column widths stay fixed.
    for (let pass = 0; pass < 4; pass++) {
      const top = page ? 0 : table.getBoundingClientRect().top - doc.body.getBoundingClientRect().top;
      const available = pageHeight - top - 2; // rounding allowance at the page edge
      const overhead = table.getBoundingClientRect().height - rows.reduce((sum, row) => sum + row.getBoundingClientRect().height, 0);
      const height = Math.max(1, Math.floor((available - overhead) / rowsPerPage));
      table.style.setProperty("--report-row-height", height + "px");
      table.style.setProperty("--report-photo-size", Math.max(1, height - 8) + "px");
    }
  });
}

/** Write a page into a hidden frame and open the print window for it (Save as PDF). */
async function printHtml(html, fileTitle, layout = null) {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;";
  if (layout) {
    frame.style.width = layout.pageWidth + "px";
    frame.style.height = layout.pageHeight + "px";
  }
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(html);
  doc.close();

  // Every photo has to be in before the page is printed.
  await Promise.all([...doc.images].map(img => img.complete ? null : new Promise(res => { img.onload = img.onerror = res; })));

  if (layout) {
    await doc.fonts.ready;
    fitShootingReportPages(doc, layout);
  }

  // Chrome names the saved PDF after the page title.
  const pageTitle = document.title;
  document.title = fileTitle;
  const cleanUp = () => {
    document.title = pageTitle;
    setTimeout(() => frame.remove(), 100);
  };
  frame.contentWindow.addEventListener("afterprint", cleanUp, { once: true });
  clearIndicator();
  frame.contentWindow.focus();
  frame.contentWindow.print();
  // Fallback for browsers that don't fire afterprint from a frame.
  setTimeout(() => {
    if (!frame.isConnected) return;
    if (document.title === fileTitle) document.title = pageTitle;
    frame.remove();
  }, 60 * 1000);
}

/** "2026-10-28" → "10/28/26", the date format reports print in. */
function formatReportDate(value) {
  const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})$/.exec(String(value ?? ""));
  return m ? `${m[2]}/${m[3]}/${m[1]}` : "";
}

/** Photos in reports only when the folder is linked and readable. */
function reportHasPhotos() {
  return canReadModelPhotos() || samplePhotoState === "ready" || samplePhotoState === "scanning";
}

// ── Shared style fields ──────────────────────────────────────────────────────

function styleExportFields(styleNo, color) {
  const style = findStyle(styleNo, color);
  const status = describeShootStatus(styleNo, color);
  return {
    styleNo,
    color,
    style,
    description: style?.description ?? "",
    category: style?.category ?? "",
    season: style?.season ?? "",
    n41: style?.status ?? "",
    ihd: style?.ihd ?? "",
    availableDate: style?.availableDate ?? "",
    notes: style?.notes ?? "",
    // TOP / SHOW / PP, "" for none.
    sampleStatus: style?.sampleStatus ?? "",
    // From its PO, not chosen (js/store.js getShootType).
    type: getShootType(styleNo, color),
    // Photoshoot / CG — "" until it's decided.
    method: getShootMethod(styleNo, color),
    status,
    // The planned shoot it's in (the soonest).
    shoot: status?.tone === "scheduled" ? status.shoots[0] : null,
  };
}

function shootStatusText(styleNo, color) {
  return describeShootStatus(styleNo, color)?.label ?? "";
}

/** A set's key for a report row (one colour's pieces) — rows with the same one get the bracket. */
function reportSetKey(r) {
  return styleSetKey(r.styleNo, r.color);
}

/** A report row's style group — boxed with its neighbours, as in the app (js/store.js styleFamilyKey). */
function reportGroupKey(r) {
  return styleFamilyKey(r.styleNo);
}

/** On Need to Shoot a group also stays within its Available month. */
function reportNeedGroupKey(r) {
  return `${/^\d{4}-\d{2}/.exec(r.availableDate ?? "")?.[0] ?? ""}\u0000${styleFamilyKey(r.styleNo)}`;
}

/**
 * The columns the style reports pick from: Style #, Color, Sample,
 * Description, Type, Available, Shoot, Notes. `rows` is the report's rows (a
 * set's SET tag only shows when another of its pieces is in the report).
 */
function reportStyleColumns(rows, { leadingSet = false } = {}) {
  const setCounts = new Map();
  rows.forEach(r => {
    const key = reportSetKey(r);
    if (key) setCounts.set(key, (setCounts.get(key) ?? 0) + 1);
  });
  const inSet = r => (setCounts.get(reportSetKey(r)) ?? 0) > 1;
  return {
    styleNo: {
      label: "Style #",
      bracket: true,
      cell: r => {
        const tag = inSet(r) ? '<span class="set-tag">SET</span>' : "";
        const styleNo = escapeReportHtml(r.styleNo);
        const html = leadingSet ? `<span class="report-style-number"><span>${tag}</span><span>${styleNo}</span></span>` : styleNo + tag;
        return { html, className: "strong" };
      },
    },
    // With how many colours the style comes in (Cancelled on N41 not
    // counted; only when 2 or more), as beside the Color in the app.
    color: { label: "Color", cell: r => {
      return { text: r.color, html: reportColorHtml(r), className: "nowrap" };
    } },
    sample: { label: "Sample", className: "center", cell: r => ({ text: getSampleStatusLabel(r.sampleStatus) || "–", className: "nowrap center" }) },
    description: { label: "Description", cell: r => ({ text: r.description, className: "desc" }) },
    type: { label: "Type", cell: r => ({ html: shootTypePillHtml(r.type) || "–", className: "nowrap" }) },
    available: { label: "Available", className: "center", cell: r => ({ html: reportAvailableHtml(r), className: "nowrap center" }) },
    // The same, with the IHD (when there is one) under the pill.
    availableIhd: {
      label: "Available",
      className: "center",
      cell: r => {
        const ihd = r.style ? ihdSortValue(r.style) : "";
        // The pill and the date centred on each other.
        return { html: `<span class="avail-stack">${reportAvailableHtml(r)}${ihd ? `<span class="ihd-under">${escapeReportHtml(formatReportDate(ihd))}</span>` : ""}</span>`, className: "nowrap center" };
      },
    },
    shoot: { label: "Shoot", cell: r => ({ html: reportMethodHtml(r) }) },
    notes: { label: "Notes", className: "note-col", cell: r => ({ text: r.notes, className: "note-col" }) },
  };
}

function reportColorCount(row, includeSingle = false) {
  const count = getLiveColorCount(row.styleNo);
  const missingPhotos = count > 1 && isMissingColorPhoto(row.styleNo, row.color);
  const label = `${count} color options${missingPhotos ? " · This color is missing model photos" : ""}`;
  return count > 1 || (includeSingle && count === 1) ? `<span class="color-count${missingPhotos ? " is-missing-photos" : ""}" aria-label="${label}">${count}</span>` : "";
}

function reportColorHtml(row) {
  return `<span class="report-color"><span class="color-count-slot">${reportColorCount(row)}</span><span>${escapeReportHtml(row.color)}</span></span>`;
}

/** A row's Available month as the pill (amber when it disagrees with the PO), "–" without one. */
function reportAvailableHtml(r) {
  return r.availableDate
    ? `<span data-month="${escapeReportHtml(formatAvailableMonth(r.availableDate))}" class="available-pill${r.style?.availMismatch ? " is-mismatch" : ""}">${escapeReportHtml(formatAvailableMonth(r.availableDate))}</span>`
    : "–";
}

function reportMethodHtml(r, { iconOnly = false } = {}) {
  const { status } = r;
  const method = status?.tone === "shot" ? status.method || "photoshoot" : r.method;
  if (!method) return !iconOnly && status ? '<span class="method none">To decide</span>' : "";
  const icon = shootMethodIcon(method, { report: true });
  const pill = `<span class="method ${method}">${icon}</span>`;
  if (iconOnly) return pill;
  if (status?.tone === "shot") return `${pill}<div class="method-sub">${escapeReportHtml(status.label)}</div>`;
  if (!r.shoot || method !== "photoshoot") return pill;
  const more = status?.shoots.length > 1 ? ` +${status.shoots.length - 1}` : "";
  const date = r.shoot.date ? formatReportDate(r.shoot.date) : "No date";
  return `${pill}<div class="method-sub">${escapeReportHtml(`${date} · ${getPhotoshootTitle(r.shoot)}${more}`)}</div>`;
}

/**
 * A colour's samples for a CSV, as its sample pills show them: the one chosen
 * for the shoot (TOP / SHOW / PP, "" for none), then the ones in ("TOP, PP").
 */
const SAMPLE_EXPORT_HEADERS = ["Sample", "Samples In"];
function sampleExportCells(r) {
  return [
    getSampleStatusLabel(r.sampleStatus),
    NEED_SAMPLE_STATUSES.filter(({ key }) => hasSample(r.style, key)).map(s => s.label).join(", "),
  ];
}

/** The same as words, for a CSV. */
function methodExportText(r) {
  if (r.status?.tone === "shot") return r.status.label;
  return getShootMethodLabel(r.method) || (r.status ? "To decide" : "");
}

// ── Need to Shoot ────────────────────────────────────────────────────────────

/** The rows the Need to Shoot table is showing right now, sets together. */
function getNeedExportRows() {
  renderNeedTable(); // brings filteredNeedRows up to date
  return filteredNeedRows.map(r => ({ ...styleExportFields(r.styleNo, r.color), addedAt: r.addedAt }));
}

function exportNeedCsv() {
  const rows = getNeedExportRows();
  if (!rows.length) {
    showIndicator("Nothing to export", "error");
    return;
  }
  downloadCsv(`Need to Shoot ${todayYmd()}`,
    ["Style #", "Color", "Description", "Type", "Available", ...SAMPLE_EXPORT_HEADERS, "Shoot", "Shoot Date", "Photoshoot", "Notes", "Category", "Season", "N41 Status", "IHD", "Added"],
    rows.map(r => [
      r.styleNo, r.color, r.description, getShootReasonLabel(r.type), formatMonYY(r.availableDate), ...sampleExportCells(r),
      methodExportText(r),
      r.shoot?.date ?? "",
      r.shoot ? getPhotoshootTitle(r.shoot) : "",
      r.notes, r.category, r.season, r.n41, r.ihd,
      r.addedAt ? r.addedAt.slice(0, 10) : "",
    ]));
  showIndicator(`Exported ${rows.length} ${rows.length === 1 ? "style" : "styles"}`, "success");
}

const SHOOT_LIST_REPORT_CSS = `
  .report-style-number { display: inline-grid; grid-template-columns: 28px minmax(0, 1fr); gap: 4px; align-items: center; }
  .report-style-number > span:first-child { text-align: right; }
  .report-style-number .set-tag { margin-left: 0; }
  table.shooting-list th.style-number-heading { padding-left: 48px; }
  table.shooting-list th.color-heading { padding-left: 35px; }
  table.shooting-list td.check { text-align: center; padding-inline: 2px; }
  .po-line.type-icon { width: 21px; height: 18px; padding: 0; justify-content: center; flex: none; }
  .type-icon svg { width: 13px; height: 13px; }
  .need-sample-pills { display: inline-flex; gap: 3px; }
  .need-sample-pills .sample-check { display: inline-flex; align-items: center; gap: 3px; padding: 2px 4px; border: 1px solid #c3c8cf; border-radius: 999px; color: #69717d; font-size: 9px; font-weight: 700; }
  .need-sample-pills .sample-check.is-unavailable { border: 1px dashed #bdc3ca; background: #fff; color: #737a84; }
  .need-sample-pills .sample-check.is-available { border-color: #c5cbd2; background: #eef0f2; color: #272d36; }
  .sample-check.is-on .need-sample-box { background: #374151; border-color: #374151; color: #fff; }
  .need-sample-box { display: inline-grid; place-items: center; width: 10px; height: 10px; border: 1px solid currentColor; border-radius: 2px; }
  .sample-check.is-on .need-sample-box::after { content: ''; width: 3px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: translateY(-1px) rotate(45deg); }
  /* In the header, right of the title: the boxes wrap onto more lines, right-aligned. */
  header .meta { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: stretch; gap: 6px; margin: 0; }
  header > div:first-child { flex: 0 0 auto; }
  header h1 { white-space: nowrap; }
  .meta .meta-group { gap: 2px; padding: 4px 8px 5px; border-radius: 6px; background: #eef0f3; }
  .meta .meta-group:first-child { background: #e3e6ea; }
  .meta .meta-group-items { flex-direction: row; gap: 4px; }
  /* Each of Styles / Outfits / Colors, with its Photoshoot / CG counts, in its own white box. */
  .meta-group-items > div { align-items: flex-start; padding: 3px 6px 4px; border: 1px solid #d4d8dd; border-radius: 4px; background: #fff; }
  .meta-group-items > div > span:not(.meta-breakdown) { font-size: 12px; font-weight: 700; font-variant-numeric: tabular-nums; }
  .meta .meta-group-label { color: #1a1a18; font-weight: 800; }
  .meta .meta-chip-value { color: #6b7280; font-weight: 600; }
`;

function shootListReportCounts(rows) {
  return needCountBoxes(rows).flatMap(box => STYLE_COUNT_KINDS.map(kind => [kind.label, kind.count(box.rows).toLocaleString(), {
    group: box.label,
    breakdown: countByNeedMethod(box.rows, kind).map(({ key, label, value }) => ({
      label,
      html: shootMethodIcon(key, { report: true }),
      value: value.toLocaleString(),
    })),
  }]));
}

function shootReportIcon(type) {
  if (!type) return "";
  return `<span class="po-line type-icon" role="img" aria-label="${escapeReportHtml(getShootReasonLabel(type))}" data-kind="${SHOOT_TYPE_PILL_KIND[type] ?? "other"}">${shootReasonIcon(type)}</span>`;
}

function shootListReportColumns(rows, { checkbox = false, method = false } = {}) {
  const cols = reportStyleColumns(rows, { leadingSet: true });
  const shot = { beforePhoto: true, label: "", width: 26, cell: () => ({ html: '<span role="img" aria-label="Shot checkbox">☐</span>', className: "check" }) };
  const shoot = { label: "Shoot", className: "center", cell: r => ({ html: reportMethodHtml(r, { iconOnly: true }), className: "center" }) };
  const sample = {
    label: "Sample Status", width: 154, className: "center",
    cell: r => ({ html: needSampleStatusPillsHtml(r.style), className: "nowrap center" }),
  };
  return [
    ...(checkbox ? [shot] : []),
    { ...cols.styleNo, width: 146, className: "style-number-heading" },
    { ...cols.color, width: 160, className: "color-heading" },
    sample, cols.availableIhd,
    checkbox ? { label: "Type", width: rows.some(r => r.type === "recut" || r.type === "reshoot") ? 100 : 64, className: "center", cell: r => ({
      html: (["newStyle", "newColor"].includes(r.type) ? shootReportIcon(r.type) : shootTypePillHtml(r.type)) || "–",
      className: "center",
    }) } : cols.type,
    ...(method ? [shoot] : []),
    { ...cols.notes, width: 195 },
  ];
}

/** Need to Shoot as a printable list. */
function exportNeedPdf() {
  const rows = getNeedExportRows();
  printReport({
    fileTitle: `Need to Shoot ${todayYmd()}`,
    rowsPerPage: 8,
    title: "Need to Shoot",
    metaInHeader: true,
    meta: shootListReportCounts(rows),
    extraCss: SHOOT_LIST_REPORT_CSS,
    landscape: true,
    photos: reportHasPhotos(),
    rows,
    groupKey: reportNeedGroupKey,
    setKey: reportSetKey,
    columns: shootListReportColumns(rows, { method: true }),
  });
}

// ── One photoshoot ───────────────────────────────────────────────────────────

/** A shoot's styles in its order — each set's pieces together, as its pane shows them. */
function getShootExportRows(shoot) {
  return getShootBlocks(shoot).flat(2).map(s => ({ ...styleExportFields(s.styleNo, s.color), confirmed: s.confirmed, photocard: s.photocard }));
}

function shootFileBase(shoot) {
  return `Photoshoot ${shoot.date || "undated"} ${getPhotoshootTitle(shoot)}`;
}

function exportShootCsv(id) {
  const shoot = getPhotoshootById(id);
  if (!shoot) return;
  const rows = getShootExportRows(shoot);
  if (!rows.length) {
    showIndicator("This shoot has no styles yet", "error");
    return;
  }
  downloadCsv(shootFileBase(shoot),
    ["Shoot", "Shoot Date", "Shoot Type", "Model", "Status", "#", "Style #", "Color", "Description", "Type", "Available",
      ...SAMPLE_EXPORT_HEADERS, "Confirmed", "Photocard", "Notes", "Category", "Season", "N41 Status", "IHD"],
    rows.map((r, i) => [
      getPhotoshootTitle(shoot), shoot.date, getPhotoshootTypeLabel(shoot.type), shoot.model,
      shoot.status === "complete" ? "Complete" : "Planned",
      i + 1, r.styleNo, r.color, r.description, getShootReasonLabel(r.type), formatMonYY(r.availableDate),
      ...sampleExportCells(r), r.confirmed ? "Yes" : "No", r.photocard ? "Yes" : "No", r.notes,
      r.category, r.season, r.n41, r.ihd,
    ]));
  showIndicator(`Exported ${rows.length} ${rows.length === 1 ? "style" : "styles"}`, "success");
}

/** The orders a shoot's PDF can print in, besides the shoot's own (the ⋮ menu). */
const SHOOT_PDF_ORDERS = {
  available: "By Available",
  sample: "By Sample",
  style: "By Style",
};

/** The Style # for sorting by it: letters, then the number as a number (T999 before T1000). */
function compareStyleNos(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

// Material prefixes (WOVEN, KNITTED, etc.) don't split garment categories.
const SHOOT_PDF_CATEGORIES = [
  /\bSETS?$/, /\bDRESS(ES)?$/, /\bTOPS?$/, /\bBLOUSES?/, /\bSWEATERS?/,
  /\bPULL ?OVERS?/, /\bVESTS?/, /JACKETS?$/, /\bBLAZERS?/, /\bBODYSUITS?/,
  /\bJUMPSUITS?/, /\bROMPERS?/, /\bSKIRTS?/, /\bSHORTS?/, /\b(TROUSERS?|PANTS?)/, /\bSOCKS?/,
];

function shootPdfCategory(outfit) {
  if (outfit.length > 1) return 0;
  const { styleNo, color } = outfit[0];
  const category = String(findStyle(styleNo, color)?.category ?? "").trim().toUpperCase();
  const index = SHOOT_PDF_CATEGORIES.findIndex(pattern => pattern.test(category));
  return index < 0 ? SHOOT_PDF_CATEGORIES.length : index;
}

/** Sort whole outfits per color without rearranging the saved shoot. */
function shootStylesInOrder(shoot, order) {
  const outfits = groupBySet(shoot.styles);
  if (order === "style") {
    const lowestNo = outfit => outfit.map(s => s.styleNo).sort(compareStyleNos)[0];
    const isSet = outfit => Boolean(styleSetKey(outfit[0].styleNo, outfit[0].color));
    return outfits.sort((a, b) => (isSet(b) - isSet(a)) || compareStyleNos(lowestNo(a), lowestNo(b)) ||
      String(a[0].color).localeCompare(String(b[0].color))).flat();
  }
  if (order !== "sample" && order !== "available") return outfits.flat();
  return outfits.map(outfit => {
    const [month, eta] = SHOOT_SORTS.avail(outfit);
    const keys = order === "sample" ? [SHOOT_SORTS.sample(outfit)[0], month] : [month, eta];
    return { outfit, keys: [...keys, shootPdfCategory(outfit), outfit[0].styleNo] };
  }).sort((a, b) => {
    for (let i = 0; i < a.keys.length; i++) {
      const diff = compareSortValues(a.keys[i], b.keys[i], 1);
      if (diff) return diff;
    }
    return 0;
  }).flatMap(entry => entry.outfit);
}

/**
 * A shoot's PDF report — in its own order, or one of SHOOT_PDF_ORDERS — then
 * its photo pages: every style's sample photo, big, in the list's order
 * (shootPhotoPagesHtml). Without the sample photo folder, just the list.
 */
async function exportShootPdf(id, order = "") {
  const shoot = getPhotoshootById(id);
  if (!shoot) return;
  const visible = filterShootPaneBlocks(shoot).flat(2);
  if (!visible.length) {
    showIndicator("No styles match the current filters.", "error");
    return;
  }
  const orderLabel = SHOOT_PDF_ORDERS[order] ?? "";
  const styles = orderLabel ? shootStylesInOrder({ ...shoot, styles: visible }, order) : visible;
  const ordered = styles.map(s => styleExportFields(s.styleNo, s.color));
  const rows = groupBySet(ordered).flat();

  let extraHtml = "";
  let urls = null;
  let missing = [];
  if (rows.length && isSamplePhotoReadable()) {
    const cards = rows.map(r => ({ styleNo: r.styleNo, color: r.color, entry: sampleSetPhotoEntry(r.styleNo, r.color) }));
    urls = await loadPhotocardImages(cards, getSamplePhotoFile);
    extraHtml = shootPhotoPagesHtml(shoot, rows, urls);
    missing = rows.filter(r => !urls.get(styleImageKey(r.styleNo, r.color))).map(r => `${r.styleNo} ${r.color}`);
  }

  await printReport({
    fileTitle: orderLabel ? `${shootFileBase(shoot)} ${orderLabel}` : shootFileBase(shoot),
    titleLabel: "Photoshoot",
    rowsPerPage: 8,
    title: getPhotoshootTitle(shoot),
    subtitle: orderLabel ? `Sorted ${orderLabel.replace(/^By /, "by ")}` : "",
    details: [
      ["Date", shoot.date ? formatReportDate(shoot.date) : "No date"],
      ["Type", getPhotoshootTypeLabel(shoot.type)],
      ["Model", shoot.model || "—"],
      ["Status", shoot.status === "complete" ? "Complete" : "Planned"],
    ],
    meta: [
      ...STYLE_COUNT_KINDS.map(kind => [kind.label, kind.count(rows).toLocaleString(), { group: "Total" }]),
      ...countSampleStatuses(rows).map(s => [s.label, String(s.count), { group: "Sample" }]),
    ],
    metaInHeader: true,
    landscape: true,
    notes: shoot.notes,
    photos: reportHasPhotos(),
    rows,
    groupKey: r => reportSetKey(r) || reportGroupKey(r),
    setKey: reportSetKey,
    columns: shootListReportColumns(rows, { checkbox: true }),
    extraHtml,
    extraCss: SHOOT_LIST_REPORT_CSS + `
      header { border: 0; padding: 0; align-items: center; gap: 20px; }
      header > div:first-child { flex: 0 1 auto; min-width: 0; }
      header h1 { white-space: normal; overflow-wrap: anywhere; }
      header .meta { flex: none; margin-left: auto; }
      .need-sample-pills .sample-check.is-unavailable:not(.is-on), .sp-sample.is-none { color: #eff0f2; }
      .need-sample-pills .is-unavailable:not(.is-on) .need-sample-box { border-color: #737a84; }
      .need-sample-pills .sample-check.is-available { border-color: #aeb6c0; background: #fff; }
      .need-sample-pills .sample-check.is-on { background: #e0e5eb; border-color: #a6afbb; color: #202833; }
      .shoot-details { display: flex; gap: 14px; margin: 0; }
      .shoot-details dt { color: #687180; font-size: 9px; text-transform: uppercase; letter-spacing: .06em; font-weight: 600; }
      .shoot-details dd { margin: 3px 0 0; font-size: 12px; font-weight: 600; overflow-wrap: anywhere; min-width: 45px; }
      .shoot-details > div:first-child dd { white-space: nowrap; }
      /* Draw each edge once so fractional column widths cannot offset adjacent strokes. */
      table.shooting-list tbody.group, table.shooting-list tbody.group tr { position: relative; }
      table.shooting-list tbody.group tr td { background: transparent; border: 0; }
      table.shooting-list tbody.group::after, table.shooting-list tbody.group tr:not(:last-child)::after {
        content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 2;
      }
      table.shooting-list tbody.group::after { z-index: 3; border: 1px solid #a3a9b1; border-radius: 6px; }
      table.shooting-list tbody.group tr:not(:last-child)::after { border-bottom: 1px solid #dce0e5; }
      .meta-group-items > div { overflow-wrap: anywhere; max-width: 110px; }
    ` + (extraHtml ? SHOOT_PHOTO_PAGE_CSS : ""),
  });
  if (!rows.length) return;
  if (!urls) showIndicator("Link the sample photo folder to add the photo pages", "error");
  else if (missing.length) showIndicator(`No sample photo for ${missing.join(", ")}`, "error");
  if (urls) setTimeout(() => urls.forEach(url => url && URL.revokeObjectURL(url)), 60 * 1000);
}

// ── A shoot's photo pages ────────────────────────────────────────────────────
//
// After the list: each style's sample photo (js/sample-photos.js), big, in
// the list's order. Landscape, eight to a page in four
// columns of two, read down each column. A set's pieces are one column, top
// over bottom, in one outline with one SET pill; the rest fill the columns
// in turn. A set never splits across columns or pages.

/** The sample photo a style's card shows, or null. */
function sampleSetPhotoEntry(styleNo, color) {
  return getSamplePhotoEntries(styleNo, color)[0] ?? null;
}

const SHOOT_PHOTO_COLS = 4;
const SHOOT_PHOTO_ROWS = 2;

/** The pages' HTML. `urls`: styleImageKey → photo URL ("" when there's none). */
function shootPhotoPagesHtml(shoot, rows, urls) {
  const perPage = SHOOT_PHOTO_COLS * SHOOT_PHOTO_ROWS;
  // The list's outfits, in order: a set (its pieces next to each other, two
  // or more of them) or one style, each with its number in the list.
  const items = [];
  rows.forEach((r, i) => {
    const entry = { row: r, no: i + 1 };
    const key = reportSetKey(r);
    const last = items[items.length - 1];
    if (key && last?.setKey === key) last.pieces.push(entry);
    else items.push({ setKey: key, pieces: [entry] });
  });

  // A set stands as it's worn: top (or jacket) over bottom (or skirt), each
  // keeping its number from the list.
  const pieceRank = ({ row }) => PHOTOCARD_PIECE_ORDER.indexOf(photocardPieceName(row.styleNo, row.color));
  items.forEach(item => item.pieces.sort((a, b) => pieceRank(a) - pieceRank(b) || a.no - b.no));

  // Placed column by column: a set starts at the top of a column.
  const pages = [];
  let page = null;
  let slot = perPage;
  items.forEach(item => {
    for (let start = 0; start < item.pieces.length; start += perPage) {
      place(item.pieces.slice(start, start + perPage), item.pieces.length > 1);
    }
  });
  function place(pieces, isSet) {
    if (isSet && slot % SHOOT_PHOTO_ROWS) slot++;
    const need = pieces.length;
    if (slot + need > perPage) {
      page = [];
      pages.push(page);
      slot = 0;
    }
    page.push({ pieces, isSet, slot });
    slot += isSet ? Math.ceil(need / SHOOT_PHOTO_ROWS) * SHOOT_PHOTO_ROWS : 1;
  }

  const card = ({ row: r }) => {
    const url = urls.get(styleImageKey(r.styleNo, r.color));
    const sample = getSampleStatusLabel(r.sampleStatus);
    const eta = r.style ? ihdSortValue(r.style) : "";
    return `<div class="sp-card${url ? " has-photo" : ""}">
      <div class="sp-photo">${url ? `<img src="${url}" alt="">` : `<div class="sp-missing">No sample photo</div>`}</div>
      <div class="sp-label">
        <div class="sp-line"><span class="sp-style">${escapeReportHtml(r.styleNo)}</span><span class="sp-color">${escapeReportHtml(r.color)}</span>${reportColorCount(r, true)}</div>
        <div class="sp-line">${shootReportIcon(r.type)}<span class="sp-sample${sample ? "" : " is-none"}">${escapeReportHtml(sample || "No sample")}</span>
          <span class="sp-eta">${eta ? escapeReportHtml(formatReportDate(eta)) : "—"}</span>
          ${r.availableDate ? reportAvailableHtml(r) : ""}</div>
      </div>
    </div>`;
  };
  const title = `${escapeReportHtml(getPhotoshootTitle(shoot))}${shoot.date ? ` · ${escapeReportHtml(formatReportDate(shoot.date))}` : ""}`;
  return pages.map((items, p) => `<section class="sp-page">
      <div class="sp-head"><span><b>Photoshoot</b> ${title}</span><span>Photos ${p + 1} / ${pages.length}</span></div>
      <div class="sp-grid">${items.map(item => {
        const col = Math.floor(item.slot / SHOOT_PHOTO_ROWS) + 1;
        const row = (item.slot % SHOOT_PHOTO_ROWS) + 1;
        if (!item.isSet) return `<div class="sp-cell" style="grid-column:${col};grid-row:${row}">${card(item.pieces[0])}</div>`;
        const span = Math.ceil(Math.min(item.pieces.length, SHOOT_PHOTO_COLS * SHOOT_PHOTO_ROWS) / SHOOT_PHOTO_ROWS);
        return `<div class="sp-cell sp-set" style="grid-column:${col} / span ${span};grid-row:1 / span ${SHOOT_PHOTO_ROWS};grid-template-columns:repeat(${span}, minmax(0,1fr))">
          <span class="sp-set-pill">SET</span>${item.pieces.map(card).join("")}</div>`;
      }).join("")}</div>
    </section>`).join("");
}

/** Letter landscape with 0.5in margins: a 10in × 7.5in page to fill. */
const SHOOT_PHOTO_PAGE_CSS = `
  .sp-page { break-before: page; page-break-before: always; height: 7.45in; display: flex; flex-direction: column; }
  .sp-head { flex: 0 0 auto; display: flex; justify-content: space-between; align-items: baseline; padding-bottom: 5px; margin-bottom: 14px; font-size: 10px; color: #8b929c; }
  .sp-head b { color: #1a1a18; margin-right: 4px; }
  .sp-grid { margin: 0 7px 7px; flex: 1; min-height: 0; display: grid; grid-template-columns: repeat(${SHOOT_PHOTO_COLS}, minmax(0,1fr)); grid-template-rows: repeat(${SHOOT_PHOTO_ROWS}, minmax(0,1fr)); gap: 0.16in 0.16in; }
  .sp-cell { min-width: 0; min-height: 0; display: flex; }
  /* A set: its pieces top over bottom, on one tinted background, one SET pill on it. */
  .sp-set { position: relative; display: grid; grid-auto-flow: column; grid-template-rows: repeat(${SHOOT_PHOTO_ROWS}, minmax(0,1fr)); gap: 0.16in 0.16in; background: #f5f5f6; box-shadow: 0 0 0 5px #f5f5f6, 0 0 0 6px #d2d3d7; border-radius: 4px; }
  .sp-set-pill { position: absolute; z-index: 1; top: 0; left: 50%; transform: translate(-50%, -50%); padding: 1px 8px; border-radius: 9px; background: #fbe5ee; box-shadow: 0 0 0 2px #fff; color: #a3365f; font-size: 8.5px; font-weight: 700; letter-spacing: 0.08em; }
  .sp-card { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; border: 1px solid #d9dde2; border-radius: 5px; overflow: hidden; background: #fff; }
  .sp-photo { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; background: #fafafa; }
  .sp-photo img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .sp-missing { color: #9aa0a8; font-size: 10px; }
  .sp-label { flex: 0 0 auto; padding: 5px 8px 6px; border-top: 1px solid #e5e7eb; }
  .sp-card.has-photo .sp-label { background: #fff; border: 1px solid #cdd2d9; border-radius: 5px; margin-top: 4px; }
  .sp-card.has-photo { border: none; border-radius: 0; background: transparent; }
  .sp-card.has-photo .sp-photo { background: transparent; }
  .sp-line .color-count { margin-left: auto; flex: none; font-size: 9px; line-height: 13px; }
  .sp-line + .sp-line { margin-top: 4px; }
  .sp-eta { margin-left: auto; font-size: 10px; color: #4b5563; white-space: nowrap; }
  .sp-line { display: flex; align-items: center; gap: 6px; }
  .sp-style { white-space: nowrap; font-size: 12px; font-weight: 700; letter-spacing: 0.02em; }
  .sp-sample { padding: 1px 6px; border-radius: 5px; background: #eef0f3; color: #4b5563; font-size: 9px; font-weight: 700; letter-spacing: 0.04em; white-space: nowrap; }
  .sp-sample.is-none { background: white; border: 1px dashed #bdc3ca; font-weight: 500; }
  .sp-color { margin-top: 1px; color: #6b7280; font-size: 9.5px; letter-spacing: 0.06em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
`;

// ── Photocards ───────────────────────────────────────────────────────────────
//
// Cards for a shoot's sets, to print and cut: 3.5" × 5", four to a portrait
// letter page. The front is the piece's photo #4; the back is the logo with
// the set's pieces under it ("TOP: T6469ST", "BOTTOM: P6468ST"). Each piece
// gets two cards. Pages go front, back, front, back… — printed double-sided
// (flip on long edge), each back lands behind its own front.

const PHOTOCARD_PHOTO_NUM = 4;
const PHOTOCARD_COPIES = 2;
/** Piece names, in the order they're listed on the back. */
const PHOTOCARD_PIECE_ORDER = ["TOP", "JACKET", "VEST", "DRESS", "BOTTOM", "SKIRT"];

/** What a set piece is called on a card, from its category ("WOVEN TROUSERS" → BOTTOM). */
function photocardPieceName(styleNo, color) {
  const style = findStyle(styleNo, color);
  const text = `${style?.category ?? ""} ${style?.description ?? ""}`.toUpperCase();
  const category = String(style?.category ?? "").toUpperCase();
  const test = s => /\b(SKIRT|SKORT)/.test(s) ? "SKIRT"
    : /\b(TROUSER|PANT|SHORT|JEAN|LEGGING|JOGGER|BOTTOM)/.test(s) ? "BOTTOM"
    : /\b(JACKET|BLAZER|COAT)/.test(s) ? "JACKET"
    : /\bVEST/.test(s) ? "VEST"
    : /\bDRESS/.test(s) ? "DRESS"
    : /\b(TOP|BLOUSE|SHIRT|PULL ?OVER|SWEATER|CARDIGAN|TEE|CAMI|TANK)/.test(s) ? "TOP"
    : "";
  // The category says it best; the description when there's none.
  return test(category) || test(text) || "TOP";
}

/** A piece's photo #4, fourth photo, or first available photo. */
function photocardPhotoEntry(styleNo, color) {
  const entries = getStyleImageEntries(styleNo, color);
  return entries.find(e => e.num === PHOTOCARD_PHOTO_NUM) ?? entries[PHOTOCARD_PHOTO_NUM - 1] ?? entries[0] ?? null;
}

/**
 * A photo, sized for a card at 300 dpi, as a JPEG object URL ("" if it can't
 * be read). `readFile` is the folder it's in: model photos, or sample photos.
 */
async function loadPhotocardImage(entry, readFile = getStyleImageFile) {
  if (!entry) return "";
  try {
    const file = await readFile(entry);
    const bitmap = await createImageBitmap(file);
    // Just big enough to fit inside 1050 × 1500 px (3.5" × 5" at 300 dpi); never enlarged.
    const scale = Math.min(1, 1050 / bitmap.width, 1500 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.9));
    return blob ? URL.createObjectURL(blob) : "";
  } catch {
    return "";
  }
}

/** One card per displayed style and color, in display order, with two copies by default. */
function buildPhotocards(styles, { copies = PHOTOCARD_COPIES, entryOf = photocardPhotoEntry } = {}) {
  return styles.flatMap(style => {
    const { styleNo, color } = style;
    const back = withSetMates([style])
      .map(piece => ({ name: photocardPieceName(piece.styleNo, piece.color), styleNo: piece.styleNo }))
      .sort((a, b) => PHOTOCARD_PIECE_ORDER.indexOf(a.name) - PHOTOCARD_PIECE_ORDER.indexOf(b.name)
        || a.styleNo.localeCompare(b.styleNo));
    const card = { styleNo, color, entry: entryOf(styleNo, color), back };
    return Array.from({ length: copies }, () => card);
  });
}

/** Each card's photo, loaded once (4 at a time): styleImageKey → object URL ("" if unreadable). */
async function loadPhotocardImages(cards, readFile) {
  const urls = new Map();
  const todo = [...new Set(cards.filter(c => c.entry).map(c => styleImageKey(c.styleNo, c.color)))];
  const entryOf = new Map(cards.map(c => [styleImageKey(c.styleNo, c.color), c.entry]));
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const key = todo[next++];
      urls.set(key, await loadPhotocardImage(entryOf.get(key), readFile));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, worker));
  return urls;
}

const PHOTOCARD_WIDTH_IN = 10 / 3;
const PHOTOCARD_HEIGHT_IN = 5;
const PHOTOCARD_CENTER_IN = 8.5 / 2;
const PHOTOCARD_LEFT_IN = PHOTOCARD_CENTER_IN - PHOTOCARD_WIDTH_IN;
const PHOTOCARD_CSS = `
  @page { size: letter portrait; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 8.5in; }
  body { font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #1a1a18; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { position: relative; width: 8.5in; height: 11in; overflow: hidden; break-after: page; page-break-after: always; }
  .sheet:last-child { break-after: auto; page-break-after: auto; }
  /* Both 2:3 cards meet at the center cut line. */
  .card { position: absolute; width: ${PHOTOCARD_WIDTH_IN}in; height: ${PHOTOCARD_HEIGHT_IN}in; overflow: hidden; }
  .card.c0 { right: 50%; } .card.c1 { left: 50%; }
  .card.r0 { top: 0.5in; } .card.r1 { top: 5.5in; }
  .card img.photo { display: block; width: 100%; height: 100%; object-fit: cover; object-position: center; }
  .card.back { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding: 0.3in; }
  .card.back img.logo { width: 2.3in; height: auto; margin-bottom: 0.32in; }
  .card.back .pieces { font-size: 13pt; line-height: 1.6; letter-spacing: 0.04em; }
  .card.back .pieces b { font-weight: 700; }
  .card.back .color { margin-top: 0.14in; font-size: 9.5pt; letter-spacing: 0.08em; color: #6b7280; }
  /* Crop marks in the margins, on the cut lines. */
  .mark { position: absolute; background: #9ca3af; }
  .mark.v { width: 0.5pt; height: 0.3in; }
  .mark.h { height: 0.5pt; width: 0.45in; }
`;

/** Crop marks for one sheet: at each cut line, in the margins. */
function photocardCropMarks() {
  const xs = [PHOTOCARD_LEFT_IN, PHOTOCARD_CENTER_IN, PHOTOCARD_CENTER_IN + PHOTOCARD_WIDTH_IN];
  const ys = [0.5, 5.5, 10.5];
  const v = xs.flatMap(x => [0.1, 10.6].map(y => `<div class="mark v" style="left:${x}in;top:${y}in"></div>`));
  const h = ys.flatMap(y => [PHOTOCARD_LEFT_IN - 0.55, xs[2] + 0.1].map(x => `<div class="mark h" style="left:${x}in;top:${y}in"></div>`));
  return v.concat(h).join("");
}

async function exportShootPhotocards(id, { uncheckedOnly = false } = {}) {
  try {
    await photoshootWrites.get(id);
  } catch {
    return; // The edit handler reports the failed save.
  }
  const shoot = getPhotoshootById(id);
  if (!shoot) return;
  if (!canReadModelPhotos()) {
    showIndicator("Link the model photo folder to print photocards", "error");
    return;
  }
  const visible = filterShootPaneBlocks(shoot).flat(2);
  const rows = uncheckedOnly ? visible.filter(style => !style.photocard) : visible;
  const pieces = buildPhotocards(rows);
  if (!pieces.length) {
    showIndicator(uncheckedOnly ? "No unchecked styles in the displayed list" : "No styles in the displayed list", "error");
    return;
  }

  // Each piece's photo once, though it's on two cards.
  const urls = await loadPhotocardImages(pieces, getStyleImageFile);
  const cards = pieces.filter(card => urls.get(styleImageKey(card.styleNo, card.color)));
  if (!cards.length) {
    showIndicator("No model photos available for photocards", "error");
    return;
  }

  const logo = new URL("logo.svg", location.href).href;
  const place = (i, mirrored) => `c${mirrored ? 1 - (i % 2) : i % 2} r${Math.floor(i / 2)}`;
  const front = (card, i) => {
    const url = urls.get(styleImageKey(card.styleNo, card.color));
    return `<div class="card ${place(i, false)}"><img class="photo" src="${url}" alt=""></div>`;
  };
  // Backs are mirrored left to right, so after a long-edge flip each one is behind its front.
  const back = (card, i) => `<div class="card back ${place(i, true)}">
      <img class="logo" src="${logo}" alt="${escapeReportHtml(APP_NAME)}">
      <div class="pieces">${card.back.map(p => `<div><b>${escapeReportHtml(p.name)}:</b> ${escapeReportHtml(p.styleNo)}</div>`).join("")}</div>
      <div class="color">${escapeReportHtml(card.color)}</div>
    </div>`;
  const sheets = [];
  for (let p = 0; p < cards.length; p += 4) {
    const page = cards.slice(p, p + 4);
    sheets.push(`<div class="sheet">${photocardCropMarks()}${page.map(front).join("")}</div>`);
    sheets.push(`<div class="sheet">${photocardCropMarks()}${page.map(back).join("")}</div>`);
  }
  const fileTitle = `${shootFileBase(shoot)} Photocards${uncheckedOnly ? " - Unchecked" : ""}`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeReportHtml(fileTitle)}</title><style>${PHOTOCARD_CSS}</style></head><body>${sheets.join("")}</body></html>`;

  try {
    await printHtml(html, fileTitle);
  } catch {
    showIndicator("Couldn't open the Photocard PDF print dialog.", "error");
    return;
  } finally {
    setTimeout(() => urls.forEach(url => url && URL.revokeObjectURL(url)), 60 * 1000);
  }

  // Set backs may list other pieces. Only rows with a card front were exported.
  const exportedKeys = new Set(cards.map(card => styleKey(card.styleNo, card.color)));
  try {
    const updated = await setPhotoshootPhotocards(id, rows.filter(row => exportedKeys.has(styleKey(row.styleNo, row.color))), true);
    if (paneShootId === id) renderShootPane(updated);
  } catch {
    showIndicator("Photocard PDF opened, but the checkboxes couldn't be saved.", "error");
  }
}

// ── POs ──────────────────────────────────────────────────────────────────────

/**
 * The POs page as it's showing — the month picked (or every month when
 * searching them all, or the deleted POs), filters and search applied —
 * one row per colour with the PO(s) it's on.
 */
function exportPoPdf() {
  const groups = poMonth || isPoSearchingAll() || poShowDeleted ? buildPoGroups() : [];
  const rows = [];
  groups.forEach(g => {
    const posOf = color => g.pos.filter(po => po.colors.includes(color.trim().toUpperCase()));
    g.colors.forEach(s => rows.push({ group: g, style: s, styleNo: s.styleNo, color: s.color, pos: posOf(s.color) }));
    // On a PO but not in the style database.
    g.missingColors.forEach(c => rows.push({ group: g, style: null, styleNo: g.styleNo, color: c, pos: posOf(c) }));
  });
  const scope = poShowDeleted ? "Deleted POs" : isPoSearchingAll() ? "All months" : formatPoMonth(poMonth);
  const poCount = new Set(groups.flatMap(g => g.pos.map(po => po.poNo))).size;
  // The shared columns read a row's own fields; the Type here is the colour's
  // kind on the POs showing (as on the page), not just its newest PO's.
  rows.forEach(r => {
    Object.assign(r, styleExportFields(r.styleNo, r.color));
    r.type = PO_KIND_SHOOT_TYPE[poColorKind(r.group, { color: r.color })] ?? "";
  });
  const cols = reportStyleColumns(rows);
  printReport({
    fileTitle: `POs ${poShowDeleted ? "deleted" : isPoSearchingAll() ? "all months" : poMonth} ${todayYmd()}`,
    title: "POs",
    subtitle: scope,
    meta: [
      ["Styles", String(groups.length)],
      ["Colors", String(rows.length)],
      ["POs", String(poCount)],
    ],
    metaInHeader: true,
    landscape: true,
    photos: reportHasPhotos(),
    rows,
    noun: "color",
    columns: [
      cols.styleNo, cols.color, cols.description,
      {
        label: "PO #",
        cell: r => ({
          html: r.pos.map(po => po.statuses.size === 1 && po.statuses.has("Closed") ? `<s>${escapeReportHtml(po.poNo)}</s>` : escapeReportHtml(po.poNo)).join("<br>"),
          className: "nowrap",
        }),
      },
      cols.type, cols.availableIhd,
      { label: "N41", cell: r => ({ text: r.n41, className: "nowrap" }) },
      cols.shoot, cols.notes,
    ],
  });
}

// ── Styles and banners (for the header menu) ─────────────────────────────────

/** Visible Style Master columns, including individual visible N41 quantity subcolumns. */
function styleMasterPdfColumns(rows, thumbs = []) {
  const hidden = getTableView("stylesTable")?.hidden ?? [];
  const photoByRow = new Map(rows.map((row, i) => [row, thumbs[i] ?? ""]));
  return [...document.querySelectorAll("#stylesTable thead th[data-col]")].flatMap(th => {
    const col = th.dataset.col;
    if (col === "select") return [];
    if (col === "qtys") return STYLE_QTY_FIGURES.filter(f => !hidden.includes(`qtys.${f.col}`)).map(f => ({
      label: f.label, weight: 0.8, className: "numeric",
      cell: s => ({ text: styleQtyFigures(s).find(v => v.col === f.col)?.text ?? EMPTY_DISPLAY, className: "numeric" }),
    }));
    const label = (th.querySelector(".th-label") ?? th).textContent.trim();
    if (col === "image") return [{ label: label || "Photo", weight: 1.4, cell: s => ({ className: "photo", html: photoByRow.get(s) ? `<img src="${escapeReportHtml(photoByRow.get(s))}" alt="">` : '<div class="none"></div>' }) }];
    if (col === "shoot") return [{ label, weight: 1.6, cell: s => ({ text: shootStatusText(s.styleNo, s.color) }) }];
    if (col === "magento") return [{ label, weight: 1.3, className: "magento-status", cell: s => ({ className: "magento-status", html: createStyleMgStatusCell(s).outerHTML }) }];
    if (col === "status") return [{ label, weight: 1.4, cell: s => ({ text: s.status, className: "n41-status" }) }];
    if (col === "available") return [{ label, weight: 1.5, cell: s => ({ html: `<span class="avail-stack">${formatAvailableMonth(s.availableDate) ? reportAvailableHtml({ availableDate: s.availableDate, style: s }) : escapeReportHtml(EMPTY_DISPLAY)}${ihdSortValue(s) ? `<span class="ihd-under">${formatReportDate(ihdSortValue(s))}</span>` : ""}</span>` }) }];
    const column = STYLE_COLUMNS[col];
    if (!column) return [];
    return [{ label, className: column.numeric ? "numeric" : "", weight: col === "description" || col === "notes" ? 2.6 : col === "styleNo" || col === "color" ? 1.6 : 1,
      bracket: col === "styleNo", cell: s => ({ text: (column.display ?? column.value)(s), className: column.numeric ? "numeric" : col === "notes" ? "notes-cell" : "" }) }];
  });
}

async function exportStylesPdf() {
  const rows = [...filteredStyles];
  if (!rows.length) { showIndicator("No styles match the current filters to export", "error"); return; }
  try {
    showIndicator("Preparing the Style Master PDF…");
    const imageShown = Boolean(document.querySelector('#stylesTable thead th[data-col="image"]'));
    const thumbs = imageShown && reportHasPhotos() ? await loadReportThumbs(rows) : [];
    const columns = styleMasterPdfColumns(rows, thumbs);
    if (!columns.length) { showIndicator("Show at least one data column to export", "error"); return; }
    const setOf = new Map();
    completeStyleSetBlocks(rows).forEach((block, i) => { if (block.length > 1) block.forEach(row => setOf.set(row, String(i))); });
    const meta = [];
    const search = document.getElementById("styleSearchInput")?.value.trim();
    if (search) meta.push(["Search", search]);
    if (styleShowDeleted) meta.push(["View", "Deleted styles"]);
    else {
      if (styleNoPhotosOnly && arePhotosKnown()) meta.push(["Photos", "No photos"]);
      if (styleAtsAvailableOnly) meta.push(["Magento", "ATS ≤ 0, Available"]);
      if (styleAtsUnavailableOnly) meta.push(["Magento", "ATS ≥ 6, OH ≥ 6, Not available"]);
      if (styleMagentoNoPhotoOnly) meta.push(["Magento photo", "None"]);
      for (const entry of columnFilters.values()) {
        if (!entry.th.closest("#stylesTable")) continue;
        const col = entry.th.dataset.col;
        if (!isColumnFilterActive("stylesTable", col)) continue;
        const selected = new Set(getColumnFilterSelection("stylesTable", col) ?? []);
        const labels = entry.options().filter(o => selected.has(o.key)).map(o => o.label);
        meta.push([(entry.th.querySelector(".th-label") ?? entry.th).textContent.trim(), labels.join(", ") || "None"]);
      }
    }
    const totalWeight = columns.reduce((sum, c) => sum + c.weight, 0);
    const widths = columns.map((c, i) => `th:nth-child(${i + 1}) { width: ${(c.weight / totalWeight * 100).toFixed(3)}%; }`).join("\n");
    await printReport({
      fileTitle: `Style Master ${todayYmd()}`, title: "Style Master", subtitle: "Current table view", rows, columns,
      photos: false, landscape: false, meta,
      groupKey: row => setOf.has(row) ? setOf.get(row) : "",
      setKey: row => setOf.has(row) ? setOf.get(row) : "",
      extraCss: `
        @page { size: letter portrait; margin: 0.4in; }
        table { table-layout: fixed; width: 100%; }
        th, td { min-width: 0 !important; padding: 4px 3px; overflow-wrap: anywhere; white-space: normal; }
        th { font-size: ${columns.length > 14 ? 6.5 : 8}px; letter-spacing: 0; }
        td { font-size: ${columns.length > 14 ? 7 : 9}px; }
        ${widths}
        th.numeric, td.numeric { text-align: center; font-variant-numeric: tabular-nums; }
        td.numeric { white-space: nowrap; overflow-wrap: normal; }
        td.notes-cell { white-space: pre-wrap; }
        td.n41-status { white-space: nowrap; overflow-wrap: normal; }
        td.photo { width: auto; padding: 3px; }
        td.photo img, td.photo .none { width: 100%; max-width: none; height: auto; aspect-ratio: 4 / 3; object-fit: cover; object-position: center; }
        .meta { display: flex; flex-wrap: wrap; gap: 6px 16px; }
        .meta div { max-width: 100%; overflow-wrap: anywhere; }
        .meta span { font-size: 9px; }
        th.magento-status { font-size: ${columns.length > 14 ? 6 : 8}px; overflow-wrap: normal; }
        .mg-avail-pill { display: inline-block; padding: 1px 2px; border-radius: 5px; font-size: ${columns.length > 14 ? 6 : 8}px; overflow-wrap: normal; word-break: normal; }
        .mg-avail-pill.is-yes { background: #dff3e6; color: #13703a; }
        .mg-avail-pill.is-no { background: #eef0f3; color: #6b7280; }
        .mg-avail-pill.is-ats-mismatch { background: #fee2e2; color: #b91c1c; }
        .available-pill, .ihd-under { font-size: inherit; }
      `,
    });
  } catch (err) { showIndicator(err.message || "Couldn't export the Style Master PDF", "error"); }
}

function exportStylesCsv() {
  const rows = filteredStyles.length ? filteredStyles : getAllStyles();
  if (!rows.length) {
    showIndicator("Nothing to export", "error");
    return;
  }
  downloadCsv(`Styles ${todayYmd()}`,
    ["Style #", "Color", "Description", "Category", "Season", "N41 Status", "Magento Qty", "Magento ATS", "IHD", "Shoot Status"],
    rows.map(s => [s.styleNo, s.color, s.description, s.category, s.season, s.status, styleMagentoFigure(s, "qty") ?? "", styleMagentoFigure(s, "ats") ?? "", s.ihd, shootStatusText(s.styleNo, s.color)]));
  showIndicator(`Exported ${rows.length.toLocaleString()} styles`, "success");
}

/** Platforms: the banners showing, each with its image, name and styles. */
function exportBannersPdf() {
  const banners = filteredBanners.length ? filteredBanners : getAllBanners();
  printReport({
    fileTitle: `Banners ${todayYmd()}`,
    title: "Banners",
    meta: [
      ["Banners", String(banners.length)],
      ...PLATFORMS.map(p => [p.label, String(banners.filter(b => b.platforms.includes(p.key)).length)]),
    ],
    rows: banners,
    noun: "banner",
    columns: [
      {
        label: "Image",
        cell: b => {
          const url = getBannerImageUrl(b);
          return { html: url ? `<img src="${escapeReportHtml(url)}" alt="">` : "", className: "banner" };
        },
      },
      { label: "Banner", cell: b => ({ text: b.name, className: "strong" }) },
      { label: "Type", cell: b => ({ text: getBannerTypeLabel(b.type), className: "nowrap" }) },
      { label: "Platforms", cell: b => ({ text: b.platforms.map(getPlatformLabel).join(", ") }) },
      { label: "Size", cell: b => ({ text: formatBannerSize(b), className: "nowrap" }) },
      { label: "Styles", cell: b => ({ text: b.styles.map(s => [s.styleNo, s.color].filter(Boolean).join(" ")).join(", ") }) },
    ],
  });
}

/** Header menu → Export CSV: the records on the page you're on. */
function exportCurrentViewCsv() {
  switch (getCurrentAppView()) {
    case "campaigns": return exportScheduleCsv(ITEM_TYPE_CAMPAIGN);
    case "tradeShows": return exportScheduleCsv(ITEM_TYPE_TRADE_SHOW);
    case "needToShoot": return exportNeedCsv();
    case "styles": return exportStylesCsv();
    case "magento": return exportMagentoCsv(); // js/magento.js
  }
}

function initExports() {
  document.getElementById("headerMenuExportPdf")?.addEventListener("click", () => {
    closeHeaderMenu();
    const view = getCurrentAppView();
    if (view === "needToShoot") exportNeedPdf();
    else if (view === "styles") exportStylesPdf();
    else if (view === "pos") exportPoPdf();
    else exportBannersPdf();
  });
  document.getElementById("shootMenuExportCsv")?.addEventListener("click", () => {
    closeShootPaneMenu();
    if (paneShootId) exportShootCsv(paneShootId);
  });
  // PDF report (the shoot's order), or By Available / By Sample / By Style.
  document.querySelectorAll("[data-shoot-pdf-order]").forEach(btn => btn.addEventListener("click", () => {
    closeShootPaneMenu();
    if (paneShootId) exportShootPdf(paneShootId, btn.dataset.shootPdfOrder);
  }));
  document.getElementById("shootMenuPhotocards")?.addEventListener("click", () => {
    closeShootPaneMenu();
    if (paneShootId) exportShootPhotocards(paneShootId);
  });
  document.getElementById("shootMenuPhotocardsUnchecked")?.addEventListener("click", () => {
    closeShootPaneMenu();
    if (paneShootId) exportShootPhotocards(paneShootId, { uncheckedOnly: true });
  });
}
