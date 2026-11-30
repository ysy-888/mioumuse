const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync('js/magento-sales.js','utf8');
async function test({confirm=true,ok=true}={}) {
  const calls=[],notices=[],confirmations=[];
  const ctx={
    startBackgroundTask:()=>({update:()=>{},finish:n=>notices.push(n)}),
    confirm:msg=>{confirmations.push(msg);return confirm;},notify:n=>notices.push(n),
    renderMgSalesPane:()=>{},syncMgN41FlaggedButton:()=>{},forgetMgSkuList:()=>{},
    loadMgIndex:async()=>{},loadMgOpenOrders:async()=>{},getCurrentAppView:()=> 'styles',
    mgShipmentAvailableSkus:()=>['SKU'],
    callMagento:async(action,params)=>{
      calls.push(action);
      if(action==='shipOrder') return {ok,shipmentId:ok?8:null,preparedProducts:['SKU','GROUP'],error:ok?'':'shipment failed'};
      if(action==='order') return {id:'7',items:[],status:'processing'};
      throw new Error('Unexpected action '+action);
    },
  };
  vm.createContext(ctx);vm.runInContext("const mgShippingOrders=new Set();const mgCancelingOrders=new Set();let mgCancelAllBusy=false;let mgSalesPane={kind:'orders',id:'7',data:null};",ctx);
  for(const name of ['mgOrderUnshippedInvoicedQty','shipMgOrder'])vm.runInContext(source.match(new RegExp('(async )?function '+name+'\\([\\s\\S]*?\\n\\}'))[0],ctx);
  assert.equal(ctx.mgOrderUnshippedInvoicedQty({qtyOrdered:10,qtyInvoiced:6,qtyShipped:2,qtyRefunded:1}),3);
  assert.equal(ctx.mgOrderUnshippedInvoicedQty({qtyOrdered:10,qtyInvoiced:6,isVirtual:true}),0);
  await ctx.shipMgOrder({id:'7',number:'716',items:[{sku:'SKU',qtyOrdered:2,qtyInvoiced:1,qtyShipped:0}]});
  if(confirm){assert.deepEqual(calls,['shipOrder','order']);assert.match(confirmations[0],/Qty 99/);assert.equal(notices.at(-1).type,ok?'success':'error');assert.equal(vm.runInContext('mgSalesPane.data.id',ctx),'7');}
  else assert.equal(calls.length,0);
  assert.equal(vm.runInContext('mgShippingOrders.size',ctx),0);
}
(async()=>{await test();await test({ok:false});await test({confirm:false});console.log('Passed Ship pane confirmation, quantity eligibility, completion/failure refresh and cancellation checks.');})().catch(e=>{console.error(e);process.exitCode=1;});
