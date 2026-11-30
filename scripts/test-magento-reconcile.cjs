// Exercises the production helper without calling Magento or Supabase.
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const { stripTypeScriptTypes } = require("node:module");
const source = fs.readFileSync("supabase/functions/magento/index.ts", "utf8");
const quantities = source.slice(source.indexOf("function closedOrderQuantities("), source.indexOf("const actions:"));
const action = source.slice(source.indexOf("  /** Ship-only pane action"), source.indexOf("  /** How many orders have each status"));
const item = changes => ({ item_id: 11, sku: "SKU", product_type: "simple", qty_ordered: 10, qty_invoiced: 6, qty_canceled: 0, qty_shipped: 0, qty_refunded: 0, ...changes });

async function run({ items = [item()], n41Status = "Closed", cancelError = false, shipError = false, status = "processing", sourceRows = null, pane = false, productError = false, availableSkus=[], simpleStatus=2, groupReady=false, groups = [{sku:'GROUP',type_id:'grouped',product_links:[{link_type:'associated',linked_product_sku:'SKU'}]}] } = {}) {
  const order = { increment_id: "00000716", status, items: structuredClone(items) };
  const writes = [];
  const productUpdates = [];
  let groupScans = 0;
  let shipmentCount = 0;
  const ctx = {
    UserError: class extends Error {},
    listParam: ids => ids,
    criteria: () => "test=1",
    skuBatches: skus => [skus],
    getProduct: async sku => groups.some(g=>g.sku===sku)?{sku,type_id:'grouped',status:groupReady?1:2,extension_attributes:{stock_item:{is_in_stock:groupReady}}}:{sku,type_id:'simple',status:simpleStatus},
    allProductPages: async () => {groupScans++;return groups;},
    eachLimited: async (ids, limit, fn) => Promise.all(ids.map(fn)),
    mg: async (path, init) => {
      if (path.startsWith("/inventory/source-items?")) return { items: sourceRows ?? order.items.map(i => ({ sku: i.sku, source_code: "warehouse", quantity: 100, status: 1 })) };
      if (!init) return structuredClone(order);
      writes.push({ path, body: init.body && JSON.parse(init.body) });
      if (path.endsWith("/cancel")) {
        if (cancelError) throw new Error("Cancel failed");
        for (const i of order.items) i.qty_canceled += Math.max(0, i.qty_ordered - i.qty_invoiced - i.qty_canceled);
      } else if (path.endsWith("/ship")) {
        if (shipError) throw new Error("Ship permission denied");
        const body = JSON.parse(init.body);
        assert.equal(body.notify, false);
        assert.equal(body.arguments.extension_attributes.source_code, "warehouse");
        for (const shipped of body.items) {
          const i = order.items.find(i => i.item_id === shipped.order_item_id);
          assert.ok(shipped.qty > 0 && shipped.qty <= i.qty_invoiced - i.qty_shipped - i.qty_refunded);
          i.qty_shipped += shipped.qty;
        }
        shipmentCount++;
      } else throw new Error(`Unexpected path ${path}`);
      if (order.items.every(i => i.qty_invoiced + i.qty_canceled >= i.qty_ordered && (i.is_virtual || i.qty_shipped + i.qty_refunded >= i.qty_invoiced))) order.status = order.items.some(i => i.qty_invoiced) ? "complete" : "canceled";
      return path.endsWith("/ship") ? shipmentCount : true;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(stripTypeScriptTypes(`${quantities}\nconst actions = {${action}};`), ctx);
  vm.runInContext('actions',ctx).update = async update => {
    if (productError) throw new Error('Product enable failed');
    productUpdates.push(structuredClone(update));
  };
  const client = { from: table => {
    assert.equal(table, "n41_so_headers");
    return { select: () => ({ eq: (field, key) => {
      assert.equal(field, "web_order_key"); assert.equal(key, "716");
      return Promise.resolve({ data: (Array.isArray(n41Status) ? n41Status : [n41Status]).map(status => ({ status })) });
    } }) };
  } };
  const reconcile = () => vm.runInContext("actions", ctx).reconcileClosedOrders({ ids: [7], _n41Client: client,availableSkus });
  const result = pane ? await vm.runInContext('actions',ctx).shipOrder({id:7,availableSkus}) : (await reconcile()).results[0];
  return { result, writes, order, reconcile, productUpdates,groupScans };
}

(async () => {
  let r = await run();
  assert.equal(r.result.ok, true); assert.equal(r.result.canceled, 4); assert.equal(r.result.shipmentId, 1); assert.equal(r.result.status, "complete");
  assert.equal(r.writes[0].path, "/orders/7/cancel"); assert.equal(r.writes[1].path, "/order/7/ship");
  assert.deepEqual(r.productUpdates,[{sku:'SKU',changes:{status:1,inStock:true,qty:99}},{sku:'GROUP',changes:{status:1,inStock:true}}]);
  await r.reconcile(); assert.equal(r.writes.length, 2, "retry must not duplicate writes");
  r = await run({ items: [item({ qty_ordered: 6, qty_shipped: 2 })] });
  assert.equal(r.writes[0].body.items[0].qty, 4, "ship only remaining invoiced units");
  r = await run({ items: [item({ qty_ordered: 6, qty_refunded: 2 })] });
  assert.equal(r.writes[0].body.items[0].qty, 4, "exclude refunded units");
  r = await run({ items: [item({ qty_ordered: 6, qty_shipped: 6 })] }); assert.equal(r.writes.length, 0);
  r = await run({ items: [item({ qty_invoiced: 0 })] }); assert.equal(r.result.status, "canceled"); assert.equal(r.writes.length, 1);
  r = await run({ items: [item({ is_virtual: 1 })] }); assert.equal(r.writes.length, 1, "virtual items are canceled but never shipped");
  r = await run({ items: [item({ product_type: "configurable", qty_ordered: 6 }), item({ item_id: 12, parent_item_id: 11, qty_ordered: 6 })] });
  assert.equal(r.writes[0].body.items.length, 1, "do not double-count configurable children");
  r = await run({ n41Status: "Open" }); assert.equal(r.result.ok, false); assert.equal(r.writes.length, 0);
  r = await run({ n41Status: [] }); assert.equal(r.result.ok, false); assert.equal(r.writes.length, 0);
  r = await run({ n41Status: ["Closed", "Open"] }); assert.equal(r.result.ok, false); assert.equal(r.writes.length, 0);
  r = await run({ items: [item({ product_type: "bundle" })] }); assert.equal(r.result.ok, false); assert.equal(r.writes.length, 0);
  r = await run({ cancelError: true }); assert.equal(r.result.ok, false); assert.equal(r.writes.length, 1);
  r = await run({ shipError: true }); assert.equal(r.result.ok, false); assert.equal(r.result.canceled, 4); assert.match(r.result.error, /permission/);
  assert.equal(r.result.shipmentId, null);
  r = await run({ sourceRows: [] }); assert.equal(r.result.ok, false); assert.match(r.result.error, /No single inventory source/);
  r = await run({ sourceRows: [{sku:'SKU',source_code:'a'},{sku:'SKU',source_code:'b'}] }); assert.match(r.result.error, /multiple inventory sources/);
  r = await run({ shipError: true, sourceRows: [{sku:'SKU',source_code:'warehouse',quantity:0,status:0}] });
  assert.match(r.result.error, /source qty 0, Out of Stock/); assert.match(r.result.error, /Source: warehouse/);
  r = await run({pane:true,n41Status:'Open'});assert.equal(r.result.ok,true);assert.equal(r.writes.length,1);assert.equal(r.writes[0].path,'/order/7/ship');assert.equal(r.order.items[0].qty_canceled,0);
  assert.equal(r.result.preparedProducts.length,2);
  r = await run({pane:true,items:[item({qty_invoiced:0})]});assert.equal(r.result.skipped,true);assert.equal(r.productUpdates.length,0);assert.equal(r.writes.length,0);
  r = await run({pane:true,productError:true});assert.equal(r.result.ok,false);assert.equal(r.writes.length,0);
  r = await run({pane:true,groups:[]});assert.equal(r.result.ok,true);assert.equal(r.productUpdates.length,1);
  r = await run({pane:true,status:'complete'});assert.equal(r.result.ok,false);assert.equal(r.productUpdates.length,0);
  r = await run({pane:true,shipError:true});assert.equal(r.result.ok,false);assert.deepEqual(Array.from(r.result.preparedProducts),['SKU','GROUP']);
  r=await run({pane:true,simpleStatus:1,availableSkus:['SKU']});assert.equal(r.result.ok,true);assert.equal(r.productUpdates.length,0);assert.equal(r.groupScans,0,'Available Simple bypasses parent scan');
  r=await run({pane:true,simpleStatus:1,groupReady:true});assert.equal(r.productUpdates.length,0,'ready Simple and Grouped stock must not be rewritten');
  r=await run({pane:true,simpleStatus:1});assert.deepEqual(r.productUpdates,[{sku:'GROUP',changes:{status:1,inStock:true}}]);
  r=await run({pane:true,simpleStatus:1,availableSkus:['SKU'],sourceRows:[{sku:'SKU',source_code:'warehouse',quantity:2,status:1}]});assert.equal(r.productUpdates[0].sku,'SKU','insufficient stock must still be prepared despite availability hint');
  r=await run({pane:true,simpleStatus:1,availableSkus:['SKU'],sourceRows:[{sku:'SKU',source_code:'warehouse',quantity:100,status:0}]});assert.equal(r.productUpdates[0].sku,'SKU');
  console.log("Passed 28 mocked shipment preparation, availability fast-path and source-selection scenarios; no live orders changed.");
})().catch(err => { console.error(err); process.exitCode = 1; });
