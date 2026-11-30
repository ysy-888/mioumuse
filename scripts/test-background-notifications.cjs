const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync('js/notifications.js', 'utf8');
function makeContext(saved = new Map(), tab = new Map()) {
  const storage = map => ({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)});
  const ctx = {
    localStorage:storage(saved), sessionStorage:storage(tab),
    document:{getElementById:()=>null},
    setTimeout:()=>0,clearTimeout:()=>{},setInterval:()=>0,clearInterval:()=>{},
  };
  vm.createContext(ctx);vm.runInContext(source,ctx);
  ctx.entries=()=>JSON.parse(vm.runInContext('JSON.stringify(notifications)',ctx));
  return ctx;
}
const saved=new Map(),tab=new Map(),ctx=makeContext(saved,tab);
const a=ctx.startBackgroundTask({key:'remove',title:'Removing from Tops',total:50});
const b=ctx.startBackgroundTask({key:'orders',title:'Shipping an order',category:'orders'});
assert.equal(ctx.entries().length,2);
assert.equal(ctx.entries().every(n=>n.status==='running'),true);
assert.equal(ctx.startBackgroundTask({key:'remove',title:'Duplicate'}),null);
a.update({completed:25});
assert.equal(ctx.entries().find(n=>n.title==='Removing from Tops').completed,25);
ctx.markAllNotificationsRead();ctx.clearNotifications();ctx.removeNotification(a.entry.id);
assert.equal(ctx.entries().length,2,'reading/clearing cannot hide active work');
for(let i=0;i<220;i++)ctx.addNotification('notice '+i,'success');
assert.equal(ctx.entries().length,200);
assert.equal(ctx.entries().filter(n=>n.status==='running').length,2,'running jobs survive history limits');
a.finish({msg:'Removed 50 products'});
assert.equal(ctx.getBackgroundTask('remove'),null);
assert.equal(ctx.entries().find(n=>n.id===a.entry.id).status,'complete');
b.finish({msg:'Shipment failed',type:'error'});
assert.equal(ctx.entries().find(n=>n.id===b.entry.id).status,'failed');
assert.equal(ctx.entries().find(n=>n.id===b.entry.id).read,false);
const active=ctx.startBackgroundTask({key:'scan',title:'Scanning images',toast:false});
const markup=ctx.notificationItemHtml(active.entry,{removable:true});
assert.match(markup,/Running/);assert.doesNotMatch(markup,/data-remove/);
const restored=makeContext(saved,tab);
assert.equal(restored.entries().find(n=>n.id===active.entry.id).status,'interrupted','reload must not leave an abandoned job spinning forever');
console.log('Passed running notifications, progress, duplicate prevention, protected active jobs, terminal states and reload recovery.');
