import { updateN41InventoryPlan, syncN41InventoryBatch } from "../supabase/functions/magento/n41-inventory.ts";

Deno.test("repeat ATS import repairs drift, preserves reservations and retries missing matches", async () => {
  const style = { style_no: "A", color: "RED", n41_ats: 13 };
  const target = { sku: "A-RED", styleNo: "A", color: "RED", units: 13, packs: 2, packSize: 6 };
  const source = { sku: target.sku, source_code: "default", quantity: 9, status: 1 };
  const list = (...items: unknown[]) => ({ items, total_count: items.length });
  let writes = 0;
  let held = 1;
  async function request(path: string, init?: RequestInit) {
    switch (path.split("?")[0]) {
      case "/inventory/get-product-salable-quantity/A-RED/1": return Math.max(0, source.quantity - held);
      case "/products": return list({ id: 1, sku: target.sku, type_id: "simple", status: 1 });
      case "/orders": return list({ entity_id: 1, items: [{ sku: target.sku, qty_ordered: 1 }] });
      case "/inventory/stocks": return list({ stock_id: 1, extension_attributes: { sales_channels: [{ type: "website" }] } });
      case "/inventory/stock-source-links": return list({ source_code: "default" });
      case "/inventory/source-items":
        if (init?.method === "POST") {
          writes++;
          Object.assign(source, JSON.parse(String(init.body)).sourceItems[0]);
        }
        return list(source);
      default: throw Error(path);
    }
  }
  const plan = () => updateN41InventoryPlan(request, [style], [target], { "A-RED": 2 });
  const first = await plan();
  const result = await syncN41InventoryBatch(request, first.targets);
  if (result.errors.length || writes !== 1 || source.quantity !== 3) throw Error("wrong reserved quantity");
  if ((await plan()).targets.length) throw Error("matching SKU queued again");
  held = 2;
  const mismatch = await updateN41InventoryPlan(request, [style], [target], { "A-RED": 1 });
  await syncN41InventoryBatch(request, mismatch.targets);
  if (source.quantity !== 3 || writes !== 1) throw Error("salable variance changed on-order Qty");
  for (const units of [-12, 0, 5]) {
    const zero = { ...target, units, packs: 0 };
    const report = [{ ...style, n41_ats: units }];
    source.quantity = 1;
    source.status = 1;
    const retry = () => updateN41InventoryPlan(request, report, [zero], { "A-RED": 0 });
    const repair = await retry();
    const synced = await syncN41InventoryBatch(request, repair.targets);
    if (synced.errors.length || source.quantity !== 1 || source.status !== 0) throw Error("on-order stock remained sellable");
    if ((await retry()).targets.length) throw Error("zero-pack target queued again");
  }
  held = 1;
  const restored = await syncN41InventoryBatch(request, [target]);
  if (restored.errors.length || Number(source.status) !== 1 || Number(source.quantity) !== 3) throw Error("restock failed");
  const missing = await updateN41InventoryPlan(request, [style], [{ ...target, sku: "B-RED", styleNo: "B" }]);
  if (missing.targets[0]?.sku !== target.sku || missing.removed.length) throw Error("retry or partial report failed");
  source.status = 0;
  if (!(await plan()).targets.length) throw Error("stock status drift missed");
  const cleared = await updateN41InventoryPlan(request, [{ ...style, n41_ats: null }], [target]);
  if (cleared.targets.length || cleared.removed[0] !== target.sku) throw Error("blank ATS treated as zero");
});
