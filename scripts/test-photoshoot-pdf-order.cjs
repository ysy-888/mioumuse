const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const entries = [
  ["T40","WOVEN TOP","top","02","01","RED"],
  ["T10","KNITTED TOP","show","01","10"],
  ["D20","WOVEN DRESS","show","01","10"],
  ["P15","WOVEN TROUSERS","pp","01","10"],
  ["T2","WOVEN TOP","show","01","10"],
  ["D3","KNITTED DRESS","show","01","20"],
  ["T15","KNITTED TOP","show","01","10"],
  ["T40","WOVEN TOP","top","01","05","BLUE"],
  ["D1","WOVEN DRESS","","01",""],
  ["T1","KNITTED TOP","top","",""],
  ["T5","KNITTED TOP","pp","01","07"],
].map(([styleNo,category,sampleStatus,month,day,color="BLACK"])=>({
  styleNo,color,category,sampleStatus,availableDate:month && "2027-"+month+"-01",
  ihd:day && "2027-"+month+"-"+day,
}));
const shoot={styles:entries.map(({styleNo,color})=>({styleNo,color}))};
const before=JSON.stringify(shoot);
const ctx=vm.createContext({
  styleSetKey:no=>["T15","P15"].includes(no)?"pair":"",
  findStyle:(no,color)=>entries.find(s=>s.styleNo===no && s.color===color),
  ihdSortValue:s=>s?.ihd, SAMPLE_STATUS_KEYS:["top","show","pp"],
});
for (const [file,start,end] of [
  ["store","function groupBySet(items)","\n}"],
  ["photoshoots","function compareSortValues(","\n}"],
  ["photoshoots","const SHOOT_SORTS =","const SHOOT_SORT_TITLES"],
]) {
  const src=fs.readFileSync("js/"+file+".js","utf8");
  const i=src.indexOf(start);
  vm.runInContext(src.slice(i,src.indexOf(end,i)+(end==="\n}"?2:0)),ctx);
}
vm.runInContext(fs.readFileSync("js/exports.js","utf8"),ctx);
const order=key=>ctx.shootStylesInOrder(shoot,key).map(s=>s.styleNo+(s.color==="BLACK"?"":s.color)).join(" ");
assert.equal(order("available"),"T40BLUE T5 T15 P15 D20 T2 T10 D3 D1 T40RED T1");
assert.equal(order("sample"),"T40BLUE T40RED T1 T15 P15 D3 D20 T2 T10 T5 D1");
assert.equal(JSON.stringify(shoot),before);
console.log("Available and Sample PDF orders passed");
