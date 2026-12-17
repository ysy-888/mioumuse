const fs = require("node:fs"), vm = require("node:vm"), assert = require("node:assert/strict");
const rows = Array.from({length:8}, (_, i) => ({
  styleNo: "MMP" + (1745+i), color: i < 2 ? "FADE BLACK" : "LIGHT DENIM BLUE",
  type: i % 2 ? "newColor" : "newStyle", sampleStatus: i === 7 ? "" : "TOP", availableDate: i < 3 ? "2027-01" : "2027-02",
  style: { topSample: i !== 7, sampleStatus: i === 7 ? "" : "top", ppSamples: 1, ihd: i < 3 ? "2027-01-15" : "2027-02-10" }
}));
const image = "data:image/svg+xml;base64," + fs.readFileSync("logo.svg").toString("base64");
let html;
const ctx = {
  setTimeout(){}, APP_NAME:"MIOU MUSE", todayYmd:()=>"2026-12-17", showIndicator(){},
  getPhotoshootById:()=>({date:"2027-01-08",model:"Michelle"}), getPhotoshootTitle:()=>"Spring Collection",
  getPhotoshootTypeLabel:()=>"Studio", groupBySet:r=>[r],
  isSamplePhotoReadable:()=>true, getSamplePhotoEntries:()=>[], getSamplePhotoFile(){},
  styleImageKey:s=>s, styleSetKey:s=>s===rows[0].styleNo||s===rows[1].styleNo?"pair":"",
  styleFamilyKey:s=>s, findStyle:()=>null, canReadModelPhotos:()=>true,
  STYLE_COUNT_KINDS:["Styles","Outfits","Colors"].map(label=>({label,count:()=>label==="Outfits"?7:8})),
  countSampleStatuses:()=>["TOP","SHOW","PP","None"].map((label,i)=>({label,count:i?0:8})),
  getSampleStatusLabel:s=>s, ihdSortValue:s=>s.ihd, formatAvailableMonth:d=>d.endsWith("01")?"JAN":"FEB",
  monthChipCss:()=>'.available-pill[data-month="JAN"]{background:#d0eae6}',
  getLiveColorCount:no=>no===rows[0].styleNo?1:3, isMissingColorPhoto:()=>false,
  getShootReasonLabel:key=>key==="newStyle"?"New Style":"New Color",
  NEED_SAMPLE_STATUSES:["pp","show","top"].map(key=>({key,label:key.toUpperCase()})), showSampleCount:()=>0,
};
vm.createContext(ctx);
for (const [file, start, end] of [
  ["photoshoots","const SHOOT_REASON_ICON_PATHS","function shootTypePillHtml"],
  ["styles","function hasSample(","function mountNeedSampleStatus"],
]) {
  const src = fs.readFileSync("js/"+file+".js","utf8");
  vm.runInContext(src.slice(src.indexOf(start),src.indexOf(end)),ctx);
}
vm.runInContext(fs.readFileSync("js/exports.js","utf8"),ctx);
ctx.getShootExportRows=()=>rows;
ctx.loadPhotocardImages=async()=>new Map(rows.slice(0,7).map(r=>[r.styleNo,image]));
ctx.loadReportThumbs=async()=>rows.map(()=>image);
ctx.printHtml=async page=>{ html=page; };
(async()=>{
  await ctx.exportShootPdf("1");
  assert.deepEqual([...html.matchAll(/class="meta-group-label">([^<]+)/g)].map(m=>m[1]),["Total","Sample"]);
  assert.match(html,/<dl class="shoot-details">.*Date<\/dt>.*Type<\/dt>.*Model<\/dt>.*Status<\/dt>.*<\/dl>/);
  assert.doesNotMatch(html, /<b>(Date|Type|Model|Status)<\/b>/);
  assert.equal((html.match(/class="sp-card has-photo"/g)||[]).length,7);
  assert.match(html,/sp-style">MMP1745<\/span><span class="sp-color">FADE BLACK/);
  assert.match(html,/data-month="JAN"/);
  assert.match(html, /<td class="check">.*?<\/td><td class="photo">/);
  assert.match(html, /sp-eta">01\/15\/27<\/span>\s*<span data-month="JAN"/);
  assert.doesNotMatch(html, />ETA |>(New Style|New Color)</);
  const cards = html.slice(html.indexOf('<section class="sp-page">'));
  assert.match(cards, /FADE BLACK<\/span><span class="color-count".*?>1<\/span>/);
  assert.match(cards, /aria-label="New Color".*?<svg.*?sp-sample/);
  assert.match(html,/is-available is-on/);
  assert.match(html,/is-available" role=/);
  assert.match(html,/is-unavailable" role=/);
  assert.match(html,/class="sp-cell sp-set"/);
  assert.match(html,/class="set-first"/);
  if(process.argv[2]) fs.writeFileSync(process.argv[2],html.replace("</body>",`<script>onload=()=> (${ctx.fitShootingReportPages})(document,{pageHeight:720,rowsPerPage:8})</script></body>`));
  console.log("Photoshoot PDF checks passed");
})().catch(e=>{console.error(e.message.slice(0,250),e.stack.split("\n").slice(-3));process.exitCode=1;});
