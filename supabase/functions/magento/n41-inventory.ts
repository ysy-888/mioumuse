type RequestMagento = (path: string, init?: RequestInit) => Promise<any>;
type StyleAts = { style_no: string; color: string; category?: string; n41_ats: number | null };
type Target = { sku: string; packs: number };
type SavedTarget = Target & { packSize: number; units: number; styleNo: string; color: string };

function search(page: number, size: number, fields: string, filters: Array<[string, string, string]> = [], sort = "") {
  const params = new URLSearchParams({
    "searchCriteria[currentPage]": String(page), "searchCriteria[pageSize]": String(size), fields,
  });
  filters.forEach(([field, value, condition], index) => {
    const prefix = `searchCriteria[filter_groups][0][filters][${index}]`;
    params.set(prefix + "[field]", field);
    params.set(prefix + "[value]", value);
    params.set(prefix + "[condition_type]", condition);
  });
  if (sort) {
    params.set("searchCriteria[sortOrders][0][field]", sort);
    params.set("searchCriteria[sortOrders][0][direction]", "ASC");
  }
  return params;
}

async function pages(request: RequestMagento, path: string, fields: string, filters: Array<[string, string, string]>, sort: string, size: number) {
  const get = (page: number) => request(`${path}?${search(page, size, fields, filters, sort)}`);
  const first = await get(1);
  const total = Number(first.total_count);
  if (!Number.isSafeInteger(total) || total < 0) throw new Error(`Magento did not report a total for ${path}.`);
  const rows = [...(first.items ?? [])];
  const last = Math.ceil(total / size);
  for (let page = 2; page <= last; page += 3) {
    const batch = await Promise.all(Array.from({ length: Math.min(3, last - page + 1) }, (_, i) => get(page + i)));
    for (const body of batch) rows.push(...(body.items ?? []));
  }
  if (rows.length !== total || new Set(rows.map(row => path === "/inventory/source-items" ? JSON.stringify([row.sku, row.source_code]) : row.id ?? row.entity_id)).size !== total) {
    throw new Error(`Magento's ${path} list changed while reading it. Retry the sync.`);
  }
  return rows;
}

const key = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, "");
const skuKey = (value: string) => value.trim().toUpperCase();
const productFields = "items[id,sku,type_id,status,custom_attributes[attribute_code,value],product_links[link_type,linked_product_sku]],total_count";

function prepack(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!/^\d+(?:\s*,\s*\d+)*$/.test(text)) return null;
  const total = text.split(",").reduce((sum, part) => sum + Number(part), 0);
  return Number.isSafeInteger(total) && total > 0 ? total : null;
}

export async function planN41Inventory(request: RequestMagento, styles: StyleAts[]) {
  const products = await pages(request, "/products", productFields, [], "entity_id", 500);
  const byStyle = new Map<string, StyleAts[]>();
  for (const style of styles) {
    const id = `${skuKey(style.style_no)}|${key(style.color)}`;
    const matches = byStyle.get(id) ?? [];
    matches.push(style);
    byStyle.set(id, matches);
  }
  const skuCounts = new Map<string, number>();
  const parentPacks = new Map<string, Set<number>>();
  for (const product of products) {
    const sku = skuKey(product.sku);
    skuCounts.set(sku, (skuCounts.get(sku) ?? 0) + 1);
    if (product.type_id !== "grouped") continue;
    const size = prepack(product.custom_attributes?.find((a: any) => a.attribute_code === "prepack")?.value);
    if (!size) continue;
    for (const link of product.product_links ?? []) {
      if (link.link_type !== "associated") continue;
      const child = skuKey(link.linked_product_sku);
      const sizes = parentPacks.get(child) ?? new Set<number>();
      sizes.add(size);
      parentPacks.set(child, sizes);
    }
  }
  const targets: SavedTarget[] = [];
  const skipped = { missingAts: 0, ambiguous: 0 };
  const catalog = [...new Map(products.map(p => [p.id, p])).values()];
  for (const product of catalog) {
    if (product.type_id !== "simple" || Number(product.status) !== 1) continue;
    const sku = skuKey(product.sku);
    const matches = new Set<StyleAts>();
    for (let i = sku.indexOf("-"); i > 0; i = sku.indexOf("-", i + 1)) {
      const prefix = sku.slice(0, i);
      const color = key(sku.slice(i + 1));
      const styles = byStyle.get(`${prefix}|${color}`) ?? byStyle.get(`${prefix.replace(/ST$/, "")}|${color}`) ?? [];
      for (const style of styles) matches.add(style);
    }
    if (matches.size > 1 || skuCounts.get(sku) !== 1) { skipped.ambiguous++; continue; }
    const style = matches.values().next().value;
    if (!style || typeof style.n41_ats !== "number" || !Number.isFinite(style.n41_ats)) {
      skipped.missingAts++;
      continue;
    }
    const ownPack = prepack(product.custom_attributes?.find((a: any) => a.attribute_code === "prepack")?.value);
    const sizes = parentPacks.get(sku);
    if (!ownPack && sizes && sizes.size > 1) { skipped.ambiguous++; continue; }
    const pack = ownPack ?? sizes?.values().next().value ?? (/\bsocks?\b/i.test(style.category ?? "") ? 5 : 6);
    const packs = Math.max(0, Math.floor(style.n41_ats / pack));
    if (!Number.isSafeInteger(packs)) { skipped.ambiguous++; continue; }
    targets.push({ sku: product.sku, packs, packSize: pack, units: style.n41_ats, styleNo: style.style_no, color: style.color });
  }
  return { targets, skipped };
}

// On-order packs belong in Qty, but only complete N41 ATS packs can be sold.
function stockTarget(packs: number, open: number) {
  return { quantity: packs + open, status: packs > 0 ? 1 : 0 };
}

export async function updateN41InventoryPlan(request: RequestMagento, styles: StyleAts[], saved: SavedTarget[], salable: Record<string, number> = {}) {
  // An unchanged report can still require a write after orders, manual edits,
  // or a failed import. Read live stock in bulk, then recheck before writing.
  const [plan, stock, reserved, sources] = await Promise.all([
    planN41Inventory(request, styles),
    websiteStock(request),
    openPacks(request),
    pages(request, "/inventory/source-items", "items[sku,source_code,quantity,status],total_count", [], "sku", 500),
  ]);
  const live = new Map<string, { quantity: number; status: number } | null>();
  for (const source of sources) {
    if (!stock.sources.has(source.source_code)) continue;
    live.set(source.sku, live.has(source.sku) ? null : source);
  }
  const previous = new Map(saved.map(target => [target.sku, target]));
  const targets = plan.targets.filter(target => {
    const old = previous.get(target.sku);
    if (salable[target.sku] !== target.packs || !old || old.units !== target.units || old.packSize !== target.packSize ||
        old.styleNo !== target.styleNo || old.color !== target.color || old.packs !== target.packs) return true;
    const source = live.get(target.sku);
    const { quantity, status } = stockTarget(target.packs, reserved.get(skuKey(target.sku)) ?? 0);
    return !source || Number(source.quantity) !== quantity || Number(source.status) !== status;
  });
  const styleKey = (style: string, color: string) => JSON.stringify([skuKey(style), key(color)]);
  const cleared = new Set(styles.filter(row => row.n41_ats === null).map(row => styleKey(row.style_no, row.color)));
  const removed = saved.filter(t => cleared.has(styleKey(t.styleNo, t.color))).map(t => t.sku);
  return { ...plan, targets, removed };
}

export async function n41ChangedOrderSkus(request: RequestMagento, since: string) {
  const from = new Date(since);
  if (!Number.isFinite(from.getTime())) throw new Error("Invalid Magento order checkpoint.");
  const until = new Date();
  const format = (value: Date) => value.toISOString().slice(0, 19).replace("T", " ");
  const orders = await pages(request, "/orders", "items[entity_id,items[sku]],total_count",
    [["updated_at", format(from), "gte"]], "entity_id", 100);
  return { skus: [...new Set(orders.flatMap(order => (order.items ?? []).map((item: any) => String(item.sku))))],
    checkedThrough: until.toISOString() };
}

async function openPacks(request: RequestMagento) {
  const orders = await pages(request, "/orders",
    "items[entity_id,items[item_id,parent_item_id,sku,product_type,qty_ordered,qty_shipped,qty_canceled,qty_refunded]],total_count",
    [["state", "complete,closed,canceled", "nin"]], "entity_id", 100);
  const reserved = new Map<string, number>();
  for (const order of orders) {
    for (const item of order.items ?? []) {
      if (item.parent_item_id) continue;
      const child = item.product_type === "configurable"
        ? (order.items ?? []).find((row: any) => Number(row.parent_item_id) === Number(item.item_id)) : null;
      const sku = skuKey(child?.sku ?? item.sku);
      const open = Math.max(0, Number(item.qty_ordered ?? 0) - Number(item.qty_canceled ?? 0)
        - Math.max(Number(item.qty_shipped ?? 0), Number(item.qty_refunded ?? 0)));
      reserved.set(sku, (reserved.get(sku) ?? 0) + open);
    }
  }
  return reserved;
}

async function websiteStock(request: RequestMagento) {
  const response = await request(`/inventory/stocks?${search(1, 100, "items[stock_id,extension_attributes[sales_channels[type]]],total_count")}`);
  if (Number(response.total_count) > 100) throw new Error("Too many Magento stocks to resolve the website stock.");
  const stocks = (response.items ?? []).filter((stock: any) =>
    (stock.extension_attributes?.sales_channels ?? []).some((channel: any) => channel.type === "website"));
  const stockId = Number(stocks[0]?.stock_id);
  if (stocks.length !== 1 || !stockId) throw new Error("The ATS sync requires one shared Magento website stock.");
  const links = await request(`/inventory/stock-source-links?${search(1, 100, "items[source_code],total_count", [["stock_id", String(stockId), "eq"]])}`);
  if (Number(links.total_count) > 100) throw new Error("Too many sources on the Magento website stock.");
  const sources = (links.items ?? []).map((row: any) => String(row.source_code));
  if (!sources.length && stockId === 1) sources.push("default");
  if (!sources.length) throw new Error("Magento did not return sources for the website stock.");
  return { stockId, sources: new Set<string>(sources) };
}

export async function syncN41InventoryBatch(request: RequestMagento, targets: Target[]) {
  if (!Array.isArray(targets) || targets.length < 1 || targets.length > 50 ||
      targets.some(t => !t || typeof t.sku !== "string" || !t.sku.trim() || !Number.isSafeInteger(t.packs) || t.packs < 0) ||
      new Set(targets.map(t => skuKey(t.sku))).size !== targets.length) {
    throw new Error("Send 1ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã…â€œ50 unique Magento SKUs with nonnegative whole ATS packs.");
  }
  const plain = targets.map(t => t.sku).filter(sku => !sku.includes(","));
  const filters: Array<[string, string, string]> = targets.filter(t => t.sku.includes(",")).map(t => ["sku", t.sku, "eq"]);
  if (plain.length) filters.push(["sku", plain.join(","), "in"]);
  const getSources = () => request(`/inventory/source-items?${search(1, 500, "items[sku,source_code,quantity,status],total_count", filters)}`);
  const [catalog, stock, reserved, before] = await Promise.all([
    request(`/products?${search(1, 200, "items[id,sku,type_id,status],total_count", filters)}`),
    websiteStock(request), openPacks(request), getSources(),
  ]);
  if (catalog.total_count > 200 || before.total_count > 500) throw new Error("Magento returned too many results for this inventory batch.");
  const errors: Array<{ sku: string; error: string }> = [];
  // Only an active, positive balance exposes the source-to-salable offset.
  // Out-of-stock products may return zero regardless of their reservations.
  const candidates = [];

  for (const { sku, packs } of targets) {
    const products = (catalog.items ?? []).filter((p: any) => skuKey(p.sku) === skuKey(sku));
    if (products.length !== 1 || products[0].type_id !== "simple" || Number(products[0].status) !== 1) {
      errors.push({ sku, error: "Expected one enabled simple product." });
      continue;
    }
    const assigned = (before.items ?? []).filter((s: any) => s.sku === sku);
    const sources = assigned.filter((s: any) => stock.sources.has(s.source_code));
    const source = sources[0] ?? (!assigned.length && stock.sources.size === 1
      ? { source_code: stock.sources.values().next().value } : null);
    if (!source || sources.length > 1) {
      errors.push({ sku, error: "Expected exactly one assigned website inventory source." });
      continue;
    }
    const open = reserved.get(skuKey(sku)) ?? 0;
    candidates.push({ sku, packs, open, source });
  }
  const measured = candidates.filter(({ source, packs }) =>
    packs > 0 && Number(source.status) === 1 && Number(source.quantity) > 0);
  async function balances() {
    const values = new Map<string, number>();
    const queue = measured.slice();
    await Promise.all(Array.from({ length: Math.min(5, queue.length) }, async () => {
      while (queue.length) {
        const { sku } = queue.pop()!;
        try {
          const value = await request(`/inventory/get-product-salable-quantity/${encodeURIComponent(sku)}/${stock.stockId}`);
          if (Number.isSafeInteger(value)) values.set(sku, value);
        } catch {
          // Missing reads must never be treated as zero.
        }
      }
    }));
    return values;
  }
  const first = await balances();
  if (measured.length) await new Promise(resolve => setTimeout(resolve, 750));
  const second = await balances();
  const latest = measured.length ? await getSources() : before;
  const planned = [];
  for (const { sku, packs, open, source } of candidates) {
    const current = (latest.items ?? []).filter((row: any) => row.sku === sku && stock.sources.has(row.source_code));
    const balance = second.get(sku);
    const active = packs > 0 && Number(source.status) === 1 && Number(source.quantity) > 0;
    if ((active && (balance === undefined || balance !== first.get(sku))) ||
        (source.quantity !== undefined && (current.length !== 1 || current[0].source_code !== source.source_code ||
          Number(current[0].quantity) !== Number(source.quantity) || Number(current[0].status) !== Number(source.status))) ||
        (source.quantity === undefined && current.length)) {
      errors.push({ sku, error: "Magento inventory changed or could not be confirmed. Retry after stock settles." });
      continue;
    }
    const offset = balance !== undefined && balance > 0 ? Number(source.quantity) - balance : open;
    const { quantity, status } = stockTarget(packs, offset);
    if (!Number.isSafeInteger(quantity) || quantity < 0 || (packs > 0 && quantity === 0)) {
      errors.push({ sku, error: "Invalid Magento quantity." });
      continue;
    }
    const changed = Number(source.quantity) !== quantity || Number(source.status) !== status;
    planned.push({ sku, packs, open, source_code: source.source_code, quantity, status, changed });
  }
  const writes = planned.filter(p => p.changed).map(({ sku, source_code, quantity, status }) => ({ sku, source_code, quantity, status }));
  if (writes.length) await request("/inventory/source-items", { method: "POST", body: JSON.stringify({ sourceItems: writes }) });
  const after = writes.length ? await getSources() : latest;
  const items = planned.filter(p => {
    const actual = (after.items ?? []).find((row: any) => row.sku === p.sku && row.source_code === p.source_code);
    if (actual && Number(actual.quantity) === p.quantity && Number(actual.status) === p.status) return true;
    errors.push({ sku: p.sku, error: "Magento did not verify the requested Qty and Stock Status." });
    return false;
  });
  return { items, errors, stockId: stock.stockId };
}

// Run only after normal writes and delayed salable verification. Magento masks
// nonpositive balances as zero. Raise Qty one pack at a time until the offset
// is observable, then use the exact remaining difference. Never stack retries.
export async function repairZeroBalances(request: RequestMagento, targets: Target[], since: string,
  pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {
  if (!targets.length || targets.length > 20 || !Number.isFinite(Date.parse(since)) ||
      targets.some(t => !Number.isSafeInteger(t.packs) || t.packs < 1 || !t.sku || t.sku.includes(",")) ||
      new Set(targets.map(t => skuKey(t.sku))).size !== targets.length) throw Error("Invalid ATS repair batch.");
  const stock = await websiteStock(request);
  const query = search(1, 500, "items[sku,source_code,quantity,status],total_count",
    [["sku", targets.map(t => t.sku).join(","), "in"]]);
  const sources = async () => {
    const data = await request("/inventory/source-items?" + query);
    if (data.total_count !== data.items.length) throw Error("Incomplete source list.");
    return data.items.filter((s: any) => stock.sources.has(s.source_code));
  };
  const changedOrders = async () => new Set((await n41ChangedOrderSkus(request, since)).skus.map(skuKey));
  const balance = async (sku: string) => {
    const qty = await request("/inventory/get-product-salable-quantity/" + encodeURIComponent(sku) + "/" + stock.stockId);
    if (!Number.isSafeInteger(qty)) throw Error("Missing salable quantity.");
    return qty as number;
  };
  const write = (items: any[]) => request("/inventory/source-items", {
    method: "POST", body: JSON.stringify({ sourceItems: items.map(({sku, source_code, quantity}) =>
      ({ sku, source_code, quantity, status: 1 })) }),
  });
  const [initial, open, recent] = await Promise.all([sources(), openPacks(request), changedOrders()]);
  const work = targets.flatMap(({sku, packs}) => {
    const rows = initial.filter((s:any) => s.sku === sku);
    if (rows.length !== 1 || Number(rows[0].status) !== 1 || Number(rows[0].quantity) !== packs ||
        open.get(skuKey(sku)) || recent.has(skuKey(sku))) return [];
    return [{ sku, packs, source_code: rows[0].source_code, quantity: packs, sale: 0 }];
  });
  type Entry = typeof work[number];
  const matches = (rows: any[], item: Entry) => {
    const found = rows.filter(s => s.sku === item.sku);
    return found.length === 1 && found[0].source_code === item.source_code &&
      Number(found[0].quantity) === item.quantity && Number(found[0].status) === 1;
  };
  const read = async (items: Entry[]) => {
    const values = new Map<string, number>();
    for (let i = 0; i < items.length; i += 5) {
      await Promise.all(items.slice(i, i+5).map(async item => values.set(item.sku, await balance(item.sku))));
    }
    return values;
  };
  const verified: Entry[] = [];
  const maxAdjustment = 10;
  const deadline = Date.now() + 105_000;
  let pending = work;
  try {
    for (let step = 0; step <= maxAdjustment && pending.length; step++) {
      const first = await read(pending);
      await pause(1200);
      const second = await read(pending);
      const [rows, orders] = await Promise.all([sources(), changedOrders()]);
      const updates: Entry[] = [];
      for (const item of pending) {
        const sale = second.get(item.sku)!;
        if (!matches(rows, item) || orders.has(skuKey(item.sku)) || sale !== first.get(item.sku) ||
            sale < item.sale || sale > item.packs) continue;
        if (sale === item.packs) { verified.push(item); continue; }
        if (Date.now() > deadline || step === maxAdjustment || (!step && sale !== 0)) continue;
        const quantity = item.quantity + (sale === 0 ? 1 : item.packs - sale);
        if (quantity > item.packs + maxAdjustment) continue;
        item.sale = sale;
        item.quantity = quantity;
        updates.push(item);
      }
      pending = updates;
      if (updates.length) {
        await write(updates);
        await pause(2500);
      }
    }
  } finally {
    const failed = work.filter(item => item.quantity !== item.packs && !verified.includes(item));
    if (failed.length) {
      const rows = await sources();
      const undo = failed.filter(item => matches(rows, item)).map(item => ({...item, quantity:item.packs}));
      if (undo.length) await write(undo);
    }
  }
  return verified.map(({sku, packs, quantity}) => ({sku, packs, quantity}));
}
