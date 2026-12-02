/** Style-only category imports: exact grouped SKUs, never colour/simple products. */
function parseMgCategoryStyleRows(rows) {
  const header = value => String(value ?? '').trim().toLowerCase().replace(/[\s_#.-]/g, '');
  const first = rows.findIndex(row => row.some(value => String(value ?? '').trim()));
  if (first < 0) return [];
  const col = rows[first].findIndex(value => ['style', 'styleno', 'stylenumber', 'sku'].includes(header(value)));
  return [...new Set(rows.slice(first + (col >= 0 ? 1 : 0))
    .map(row => String(row[col >= 0 ? col : 0] ?? '').trim()).filter(Boolean))];
}

function matchMgCategoryStyles(styles, rows, categoryId) {
  const byStyle = new Map();
  for (const row of rows) {
    const key = String(row[0]).trim().toUpperCase();
    if (!byStyle.has(key)) byStyle.set(key, []);
    byStyle.get(key).push(row);
  }
  return styles.map(style => {
    const matches = byStyle.get(style.toUpperCase()) ?? [];
    if (!matches.length) return { style, status: 'No grouped product found' };
    if (matches.length !== 1) return { style, status: 'Ambiguous SKU — review in Magento' };
    const row = matches[0];
    if (row[1] !== 'grouped') return { style, status: 'No grouped product found' };
    const exists = String(row[9] ?? '').split(',').includes(String(categoryId));
    return { style, sku: String(row[0]), status: exists ? 'Already in category' : 'Ready to add' };
  });
}

function openMgCategoryStyleImport(category) {
  const id = category.id, name = category.path;
  const dialog = document.createElement('dialog');
  dialog.className = 'mg-category-style-import';
  const title = document.createElement('h2');
  title.textContent = `Add Style #s to ${name}`;
  const help = document.createElement('p');
  help.textContent = 'Paste a Style # column from Google Sheets, or import .xlsx, .xls or .csv. Only exact matching grouped products are added. Existing products stay in the category.';
  const input = document.createElement('textarea');
  input.rows = 8; input.placeholder = 'Style #\nT1234\nP5678';
  input.setAttribute('aria-label', 'Style numbers');
  const file = document.createElement('input');
  file.type = 'file'; file.accept = '.xlsx,.xls,.csv,.tsv';
  file.setAttribute('aria-label', 'Import style spreadsheet');
  const report = document.createElement('pre'); report.setAttribute('aria-live', 'polite');
  const actions = document.createElement('div'); actions.className = 'mg-category-style-actions';
  const preview = document.createElement('button'); preview.textContent = 'Preview matches';
  const add = document.createElement('button'); add.textContent = 'Add grouped products'; add.disabled = true;
  const close = document.createElement('button'); close.textContent = 'Close';
  for (const button of [preview, add, close]) { button.type = 'button'; button.className = 'btn'; }
  actions.append(preview, add, close);
  dialog.append(title, help, input, file, report, actions);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  close.onclick = () => dialog.close();
  let matches = [], reading = false;
  const invalidate = () => { matches = []; add.disabled = true; report.textContent = ''; };
  input.oninput = invalidate;
  file.onchange = async () => {
    if (!file.files[0]) return;
    invalidate(); reading = true; preview.disabled = true;
    try {
      await loadSheetJs();
      const book = XLSX.read(await file.files[0].arrayBuffer(), { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, raw: false, defval: '' });
      input.value = parseMgCategoryStyleRows(rows).join('\n');
      report.textContent = 'First worksheet loaded. Preview matches to continue.';
    } catch (err) { report.textContent = err.message || 'Could not read the spreadsheet.'; }
    finally { reading = false; preview.disabled = false; }
  };
  preview.onclick = async () => {
    if (reading) return;
    invalidate(); preview.disabled = true; input.disabled = true; file.disabled = true;
    try {
      const styles = parseMgCategoryStyleRows(input.value.split(/\r?\n/).map(line => line.split('\t')));
      if (!styles.length) throw new Error('Paste or import at least one Style #.');
      report.textContent = 'Checking grouped products in Magento…';
      const catalog = await callMagento('catalogIndex');
      if (!Array.isArray(catalog?.products)) throw new Error('Magento did not return a catalog. Try again.');
      matches = matchMgCategoryStyles(styles, catalog.products, id);
      const ready = matches.filter(m => m.status === 'Ready to add');
      report.textContent = `${ready.length} grouped products ready to add.\n` + matches.map(m => `${m.style}: ${m.status}`).join('\n');
      add.disabled = !ready.length;
    } catch (err) { report.textContent = err.message; }
    finally { preview.disabled = false; input.disabled = false; file.disabled = false; }
  };
  add.onclick = async () => {
    const skus = [...new Set(matches.filter(m => m.status === 'Ready to add').map(m => m.sku))];
    const key = `mg-add-category:${id}`;
    if (!skus.length || getBackgroundTask(key)) return;
    const task = startBackgroundTask({ key, title: `Adding grouped products to ${name}`, category: 'inventory', total: skus.length });
    if (!task) return;
    dialog.close();
    const results = []; let error = '';
    try {
      for (let i = 0; i < skus.length; i += 25) {
        const batch = skus.slice(i, i + 25);
        const response = await callMagento('bulk', { skus: batch, op: 'addCategory', categoryId: id });
        const checked = mgBulkResults(batch, response);
        results.push(...checked);
        for (const result of checked.filter(r => r.ok)) {
          const product = mgIndex?.get(result.sku);
          if (product) product.categoryIds = [...new Set([...(product.categoryIds ?? []), String(id)])];
        }
        task.update({ completed: results.length });
      }
    } catch (err) { error = err.message || 'Connection lost; refresh before retrying.'; }
    const added = results.filter(r => r.ok).length;
    const failed = results.filter(r => !r.ok);
    try {
      mgCategories = await callMagento('categories');
      mgCategoryById = new Map(mgCategories.map(c => [c.id, c]));
      if (getCurrentAppView() === 'magento' && mgSubview === 'categories') {
        renderMgCategoriesTable();
        if (mgCatSelectedId === id) await loadMgCategoryDetail(id);
      }
    } catch (err) { error += ` Refresh categories: ${err.message}`; }
    task.finish({ msg: `${added} of ${skus.length} grouped products added to ${name}.${failed.length ? ' Failed: ' + failed.map(r => `${r.sku}: ${r.error || 'Failed'}`).join('; ') : ''}${error ? ' ' + error : ''}`, type: error || failed.length ? 'error' : 'success' });
  };
  dialog.showModal();
}

