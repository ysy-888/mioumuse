const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('js/magento-sales.js','utf8');
async function test({confirm=true,ok=true}={}) {
  const calls=[],notices=[],confirmations=[];
  const ctx={
    startBackgroundTask:()=>({update:()=>{},finish:n=>notices.push(n)}),
    confirm:msg=>{confirmations.push(msg);return confirm;},notify:n=>notices.push(n),
    renderMgSalesPane:()=>{},syncMgN41FlaggedButton:()=>{},forgetMgSkuList:()=>{},
    loadMgIndex:async()=>{},loadMgOpenOrders:async()=>{},getCurrentAppView:()=> 'styles',
    describeMgCancelResults:results=>results[0].ok?'Canceled uninvoiced quantities':'Nothing canceled',
    callMagento:async(action,params)=>{
      calls.push({action,params});
      if(action==='cancelOrders')return {results:[{id:7,ok}]};
      if(action==='order')return {id:'7',status:'processing',items:[]};
      throw new Error('Unexpected action '+action);
    },
  };
  vm.createContext(ctx);vm.runInContext("const mgShippingOrders=new Set(),mgCancelingOrders=new Set();let mgCancelAllBusy=false;let mgSalesPane={kind:'orders',id:'7',data:null};",ctx);
  for(const name of ['mgOrderUninvoicedQty','cancelMgOrder'])vm.runInContext(source.match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0],ctx);
  assert.equal(ctx.mgOrderUninvoicedQty({qtyOrdered:10,qtyInvoiced:6,qtyCanceled:2,qtyShipped:3}),2);
  assert.equal(ctx.mgOrderUninvoicedQty({qtyOrdered:10,qtyInvoiced:10}),0);
  assert.equal(ctx.mgOrderUninvoicedQty({qtyOrdered:10,qtyInvoiced:0,qtyShipped:10}),0);
  await ctx.cancelMgOrder({id:7,number:'716',items:[{sku:'SKU',qtyOrdered:10,qtyInvoiced:6,qtyCanceled:2,qtyShipped:3}]});
  if(confirm){
    assert.deepEqual(calls.map(c=>c.action),['cancelOrders','order']);
    assert.deepEqual(Array.from(calls[0].params.ids),[7]);
    assert.match(confirmations[0],/SKU: 2/);assert.match(confirmations[0],/Invoiced quantities are kept/);
    assert.equal(notices.at(-1).type,ok?'success':'error');
    assert.equal(vm.runInContext('mgSalesPane.data.status',ctx),'processing');
  }else assert.equal(calls.length,0);
  assert.equal(vm.runInContext('mgCancelingOrders.size',ctx),0);
}
(async()=>{await test();await test({ok:false});await test({confirm:false});console.log('Passed Cancel pane eligibility, confirmation, request scope, result refresh and error checks. No live orders changed.');})().catch(e=>{console.error(e);process.exitCode=1;});
