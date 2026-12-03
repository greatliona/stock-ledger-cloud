const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/app.js','utf8'),html=fs.readFileSync(__dirname+'/index.html','utf8');
const modes=[...html.matchAll(/data-asset-chart="([^"]+)"/g)].map(m=>m[1]);
assert.deepEqual(modes,['combined','cash','stock','crypto','fund','usStock','cashStock']);
const state={holdings:[{id:'a',symbol:'TEST',shares:1000,avgCost:850,currentPrice:920}],usHoldings:[],funds:[{cost:2000,currentValue:9000000}],cryptoContracts:[],cash:120000,usdTwdRate:32,usCashUsd:500,cryptoCashUsdt:500,
  history:[{date:'2026-11-30',cash:180000,cashRecorded:true,stockTotal:123456,fundTotal:9000000}],
  dailyPriceHistory:[{date:'2026-11-30',prices:{'["tw","a","TEST"]':{price:930}}}]};
const colors={cashFill:'#fee2e2',cashLine:'#f87171',stockFill:'#ffedd5',stockLine:'#fb923c',fundFill:'#dcfce7',fundLine:'#4ade80',cryptoFill:'#fff2b8',cryptoLine:'#ffcc00',usStockFill:'#bfdbfe',usStockLine:'#6ea8fe'};
const names=['cash','stockTotal'].map(chartValue=>({dataset:{chartValue}}));
const totalNode={dataset:{categoryTotal:'cashStockTotal'}},dailyNode={dataset:{categoryDaily:'cashStock'}};
const scope=vm.createContext({state,assetChartColors:colors,els:new Proxy({},{get:()=>({})}),
  document:{documentElement:{dataset:{theme:'light'}},querySelectorAll:s=>s==='[data-chart-value]'?names:s==='[data-category-total]'?[totalNode]:s==='[data-category-daily]'?[dailyNode]:[]},window:{devicePixelRatio:1,innerWidth:1280}});
vm.runInContext(source.match(/^function \w+\([^]*?^}/gm).join('\n'),scope);
const now=new Date('2026-12-01T02:00:00Z');
assert.equal(scope.getPortfolioTotals().cashStockTotal,1040000);
assert.equal(scope.getAssetChartValue({date:'2026-11-30',stockTotal:900000,cash:200000,cashRecorded:true,fundTotal:9000000,cryptoTotal:8000000,usStockTotal:7000000},'cashStock'),1100000);
assert.equal(scope.getAssetChartValue({date:'2026-06-01',stockTotal:900000,cash:999999,cashRecorded:false},'cashStock'),900000,'unrecorded cash is not included');
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'DPnL -$70.0K -6.31%');
assert.equal(scope.categoryDailyChangeContent('cashStock',now).title,'','ordinary DPnL needs no explanation');
scope.renderSummary();assert.equal(totalNode.textContent,'目前總值 $1,040,000');assert.deepEqual(names.map(n=>n.textContent),['$120,000','$920,000']);
// An old holding was sold and a new one bought. It has no prior price,
// but the saved cash and stock totals still cover the same asset scope.
const baseline = state.history[0];
const oldHoldings = state.holdings;
baseline.stockTotal = 900000;
state.holdings = [{id:'replacement',symbol:'NEW',shares:1000,avgCost:900,currentPrice:920}];
let change = scope.getPieDailyChange('cashStock',now);
assert.equal(change.basis,1080000,'use same-date cash + TW settlement, not unrelated assets');
assert.equal(change.amount,-40000,'compare all holdings even after buys and sells');
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'DPnL -$40.0K -3.7%（總額）');
assert.match(scope.categoryDailyChangeContent('cashStock',now).title,/改比 2026-11-30 結帳淨額（含台幣現金）：\$1,040,000 − \$1,080,000/);
assert.doesNotMatch(scope.categoryDailyChangeContent('pie-stock',now).title,/負值部位/,'only explain the net/positive difference when it occurs');
assert.equal(scope.categoryDailyChangeContent('pie-stock',now).text,'DPnL -$40.0K -3.7%（結帳總額）','stock pie gets the same settlement fallback');
state.holdings.push({id:'negative',symbol:'SHORT',shares:1000,avgCost:10,currentPrice:120,side:'short'});
assert.equal(scope.getPieChartTotals().stock,1040000,'allocation still shows its positive slices only');
assert.equal(scope.getPieDailyChange('stock',now).current,940000,'compare net to net, not positive slices to net history');
assert.equal(scope.categoryDailyChangeContent('pie-stock',now).text,'DPnL -$140.0K -12.96%（結帳總額）');
assert.match(scope.categoryDailyChangeContent('pie-stock',now).title,/圓餅總額未計負值部位/);
state.holdings.pop();
state.cash = 160000;
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'DPnL +$0.0K +0%（總額）','moving cash to a new position alone is not a loss');
state.cash = 120000;
const savedHistory = state.history;
state.history = [
  {date:'2026-11-28',cash:0,cashRecorded:true,stockTotal:1000000},
  {date:'2026-11-30',cash:0,cashRecorded:false,stockTotal:2000000},
  {date:'2026-12-01',cash:320000,cashRecorded:true,stockTotal:920000},
  {date:'2026-11-29',cash:50000,cashRecorded:true},
  {date:'2026-11-25',cash:200000,cashRecorded:true,stockTotal:800000},
];
change = scope.getPieDailyChange('cashStock',now);
assert.equal(change.comparisonDate,'2026-11-28','take the latest complete past point, regardless of ordering');
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'總額變動 +$40.0K +4%（較 2026-11-28）');
assert.equal(scope.categoryDailyChangeContent('pie-stock',now).text,'總額變動 +$40.0K +4%（較 2026-11-28）');
state.history = state.history.filter(item => !['2026-11-28','2026-11-25'].includes(item.date));
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'DPnL —','no full history means no fabricated zero baseline');
assert.equal(scope.categoryDailyChangeContent('pie-stock',now).text,'DPnL —','same missing full baseline for the stock pie');
state.history.push({date:'2026-11-30',cash:0,cashRecorded:true,stockTotal:0});
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'DPnL +$1040.0K —（總額）','zero baseline supports an amount but not a nonzero percentage');
state.history = savedHistory;
state.holdings = oldHoldings;
baseline.stockTotal = 123456;
assert.equal(scope.categoryDailyChangeContent('cashStock',now).text,'DPnL -$70.0K -6.31%','complete data retains original per-position calculation');
const history=[{date:'2026-11-29',stockTotal:900000,cash:200000,cashRecorded:true,fundTotal:9000000},{date:'2026-11-30',stockTotal:1000000,cash:0,cashRecorded:true,cryptoTotal:8000000}];
scope.getChartHistoryWithLivePoint=()=>history;
const calls={fills:[],bands:[],lines:[],rects:[],labels:[]};
scope.updateAssetChartHoverData=(_,mode,points)=>{calls.points=points;};
scope.fillStackedArea=(_,points,base,key,color)=>calls.fills.push({base,key,color});
scope.fillStackedBand=(_,points,top,bottom,color)=>calls.bands.push({top,bottom,color});
scope.drawAssetLine=(_,points,key,color)=>calls.lines.push({key,color});
scope.drawGrid=(_,padding,w,h,max)=>{calls.max=max;};
scope.canvasThemeColor=()=> '#333';
const context={scale(){},clearRect(){},fillText(label){calls.labels.push(label);},measureText(s){return {width:s.length*10};},fillRect(x,y,w,h){calls.rects.push({color:this.fillStyle,h});},strokeRect(){}};
const canvas={getContext:()=>context,getBoundingClientRect:()=>({width:1000})};
scope.drawAssetChart(canvas,'cashStock');
assert.equal(calls.max,1500000,'axis uses only stock + cash');
assert.deepEqual(calls.fills,[{base:290,key:'stockOnlyY',color:colors.stockFill}]);
assert.deepEqual(calls.bands,[{top:'valueY',bottom:'stockOnlyY',color:colors.cashFill}]);
assert.deepEqual(calls.lines,[{key:'stockOnlyY',color:colors.stockLine},{key:'valueY',color:colors.cashLine}]);
assert.equal(calls.points[0].value,1100000);
assert.ok(calls.points[0].valueY < calls.points[0].stockOnlyY);
assert.equal(calls.points[1].valueY,calls.points[1].stockOnlyY,'zero cash has zero band height');
assert.deepEqual(calls.labels.slice(-2),['現金','台灣股市']);
const rows=scope.getAssetChartTooltipRows(calls.points[1],'cashStock');
assert.equal(rows.length,3);assert.equal(rows[1].value,0);assert.equal(rows[1].missing,false);
assert.equal(rows[2].value,1000000);
const missingRows=scope.getAssetChartTooltipRows({value:900000,cash:0,stockTotal:900000,item:{date:'2026-06-01'}},'cashStock');
assert.equal(missingRows[1].missing,true);
history.pop();calls.rects=[];
scope.drawAssetChart(canvas,'cashStock');
assert.equal(calls.rects[0].color,colors.stockFill);assert.equal(calls.rects[1].color,colors.cashFill);
assert.ok(calls.rects[0].h>0 && calls.rects[1].h>0,'one point renders both area bands as a column');
console.log('PASS: stacked cash/TW chart, unchanged complete DPnL, total-change fallback after trades, older dated baseline and no fabricated history');
