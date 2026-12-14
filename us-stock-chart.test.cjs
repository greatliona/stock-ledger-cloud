const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const source = fs.readFileSync(__dirname + "/app.js", "utf8");
const html = fs.readFileSync(__dirname + "/index.html", "utf8");
const now = new Date("2026-12-04T02:00:00Z");
const state = {
  cash:0, usdTwdRate:32, usCashUsd:-100, cryptoCashUsdt:0,
  holdings:[], funds:[], cryptoContracts:[],
  usHoldings:[{id:"v", symbol:"VOO", shares:5, avgCost:90, currentPrice:100}],
  history:[
    {date:"2026-12-03", usStockTotal:13000, usStockMarketValue:14500, usCashTwd:-1500, usCashUsd:-50},
    {date:"2026-12-04", usStockTotal:1, usCashTwd:-99999},
  ],
  dailyPriceHistory:[{date:"2026-12-03", prices:{'["us","v","VOO"]':{price:90}}}],
};
const line = {dataset:{categoryTotal:"usStockTotal"}}, pie = {dataset:{pieTotal:"usStock"}};
const deductions = [{hidden:true}, {hidden:true}];
const context = vm.createContext({
  state, els:new Proxy({}, {get:()=>({})}),
  window:{devicePixelRatio:1}, assetChartColors:{usStockFill:"#abc",usStockLine:"#def"},
  document:{querySelectorAll:s=>({
    "[data-category-total]":[line], "[data-pie-total]":[pie], "[data-us-cash-deduction]":deductions,
  })[s] || []},
});
vm.runInContext(source.match(/^function \w+\([^]*?^}/gm).join("\n"), context);
context.todayISO = () => "2026-12-04";
const stockDpnl = context.categoryDailyChangeContent("us", now).text;
const pieDpnl = context.categoryDailyChangeContent("pie-usStock", now).text;
assert.equal(stockDpnl,"DPnL -$0.2K -1.54%");
assert.equal(stockDpnl,pieDpnl);
const historyBefore = JSON.stringify(state.history);
assert.equal(context.getPortfolioTotals().usStockMarketValue,16000);
assert.equal(context.getPortfolioTotals().usStockTotal,12800);
assert.equal(context.getPieChartTotals().usStock,12800);
context.renderSummary();
assert.equal(line.textContent,"目前總值 $12,800");
assert.equal(pie.textContent,line.textContent);
for (const node of deductions) {
  assert.equal(node.hidden,false);
  assert.equal(node.textContent,"美元現金扣減 -$3,200");
}
let [yesterday, today] = context.getChartHistoryWithLivePoint("usStock");
assert.equal(context.getAssetChartValue(yesterday,"usStock"),13000,"historical chart total was already net at the recorded FX");
assert.equal(context.getAssetChartValue(today,"usStock"),12800,"same-day point uses current net, not historical cash");
assert.equal(today.usCashTwd,-3200);
const rows = context.getAssetChartTooltipRows({item:today,value:12800},"usStock");
assert.equal(rows[0].value,12800);
assert.equal(rows[1].value,-3200);
assert.equal(JSON.stringify(state.history),historyBefore,"rendering must not change settlements");

for (const usd of [0, 100]) {
  state.usCashUsd = usd;
  context.renderSummary();
  assert.equal(pie.textContent,"目前總值 $16,000","zero or positive cash does not add to pie holdings");
  assert.equal(context.getPortfolioTotals().usStockTotal,16000 + usd*32,"line keeps positive cash rule");
  assert(deductions.every(node=>node.hidden && node.textContent === ""));
  assert.equal(context.categoryDailyChangeContent("us", now).text,usd ? "DPnL +$6.2K +47.69%" : "DPnL +$3.0K +23.08%");
  assert.equal(context.categoryDailyChangeContent("pie-usStock", now).text,"DPnL +$3.0K +23.08%");
}
state.usCashUsd = -600;
context.renderSummary();
assert.equal(line.textContent,"目前總值 -$3,200");
assert.equal(pie.textContent,line.textContent,"a negative net balance is not clamped to zero");
assert.equal(context.getUsStockPieHoldingTotal(),16000,"pie slice subtotal never subtracts debt");
assert.equal(context.categoryDailyChangeContent("pie-usStock", now).text,"DPnL -$16.2K -124.62%");
const labels = [];
let drawing;
context.updateAssetChartHoverData = (_, mode, points, bounds) => { drawing = {points,bounds}; };
context.fillStackedArea = (_, points, baselineY) => { drawing.baselineY = baselineY; };
context.drawAssetLine = () => {};
context.drawAssetLegend = () => {};
context.canvasThemeColor = () => "#333";
const canvasContext = {
  scale(){}, clearRect(){}, beginPath(){}, moveTo(){}, lineTo(){}, stroke(){},
  fillText(label) { labels.push(label); },
};
context.drawAssetChart({getContext:()=>canvasContext,getBoundingClientRect:()=>({width:1000})},"usStock");
assert.equal(drawing.points.at(-1).value,-3200);
assert(drawing.points.at(-1).valueY > drawing.baselineY && drawing.points.at(-1).valueY < drawing.bounds.bottom);
assert(labels.includes("-0.1M"),"negative axis ticks are drawn");
const arcs = [];
Object.assign(canvasContext, {
  arc(_x,_y,_r,start,end) { arcs.push(end-start); },
  closePath(){}, fill(){}, measureText(text){ return {width:text.length*6}; },
});
context.els = {usStockPieChart:{style:{},getContext:()=>canvasContext,getBoundingClientRect:()=>({width:1000})}};
context.assignPieColorFamilies = () => new Map();
context.getGroupedPieColor = () => "#456";
context.pieThemeColor = color => color;
context.buildPieGroupSummary = (slices,_names,_colors,total) => {
  assert.equal(total,16000,"slice denominator is the holdings subtotal, not negative net");
  assert.equal(slices.length,1,"USD debt is not a pie slice");
  return [];
};
context.drawPieGroupSummary = () => {};
context.drawUsStockPieChart();
assert.deepEqual(arcs,[2*Math.PI],"debt does not distort the 100% holding wedge");
state.history = [];
state.usCashUsd = -500;
assert.equal(context.getPortfolioTotals().value,0);
assert.equal(context.getChartHistoryWithLivePoint("usStock")[0].usStockTotal,0,"cash netting exactly to zero still produces a point");
assert.equal((html.match(/data-us-cash-deduction hidden/g) || []).length,2);
console.log("PASS: US line and allocation net negative USD once, signed chart axis, positive cash scope and daily totals");
