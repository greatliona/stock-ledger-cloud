const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const source = fs.readFileSync(__dirname + "/app.js", "utf8");
const now = new Date("2026-12-06T09:36:41Z");
const prior = {date:"2026-12-05", cryptoTotal:1330000, cryptoCashUsdt:488500/32, cryptoCashTwd:488500};
const state = {
  cash:0, usdTwdRate:32, cryptoCashUsdt:1058618/32,
  holdings:[], usHoldings:[], funds:[], cryptoContracts:[],
  history:[prior, {date:"2026-12-06", cryptoTotal:1600000}],
  // Settled losses may already be reflected in cash; never add them twice.
  tradeHistory:[{market:"crypto", sellDate:"2026-12-06", pnlTwd:-271382}],
};
const line = {dataset:{categoryDaily:"cryptoTotal"}};
const pie = {dataset:{categoryDaily:"pie-crypto"}};
const dom = {querySelectorAll:()=>[line,pie]};
const context = vm.createContext({state,document:dom});
vm.runInContext(source.match(/^function \w+\([^]*?^}/gm).join("\n"),context);
context.todayISO = () => "2026-12-06";

assert.equal(context.getPortfolioTotals().cryptoTotal,1058618);
assert.equal(context.getPieChartTotals().crypto,1058618);
assert.equal(context.getCategoryDailyChange("crypto",now).amount,-271382,"category includes idle cash after closing all positions");
assert.equal(context.getCryptoTotalDailyChange(now).amount,-271382);
assert.equal(context.getCryptoTotalDailyChange(now).basis,1330000);
context.renderCategoryDailyChanges(now);
assert.equal(line.textContent,"DPnL -$271.3K -20.4%");
assert.equal(line.textContent,pie.textContent,"both visible labels compare identical totals");
assert.match(pie.className,/loss/);
assert.equal(line.dataset.dailyDetail,"","no generic hover for the regular total comparison");
const live = context.getChartHistoryWithLivePoint("crypto").at(-1);
assert.equal(context.getAssetChartValue(live,"crypto"),1058618,"today's stored point does not replace the live total");

state.cryptoCashUsdt -= 500;
state.cryptoContracts = [{id:"new",name:"BTCUSDT",marginUsdt:500,quantity:1,entryPrice:100,currentPrice:100}];
assert.equal(context.getCryptoTotalDailyChange(now).amount,-271382,"moving USDT to a new position is not profit or loss");
state.history = [{date:"2026-12-05",cryptoTotal:0,cryptoTotalRecorded:false}, {date:"2026-12-04",cryptoTotal:1200000}, {date:"2026-12-06",cryptoTotal:1600000}];
context.renderCategoryDailyChanges(now);
assert.equal(line.textContent,"總額變動 -$141.3K -11.78%（較 2026-12-04）");
assert.equal(line.textContent,pie.textContent);
assert.match(pie.dataset.dailyDetail,/2026-12-04 結帳總額/);

state.history = [{date:"2026-12-05",cryptoTotal:0,cryptoTotalRecorded:true}];
context.renderCategoryDailyChanges(now);
assert.equal(line.textContent,"DPnL +$1058.6K —");
assert.match(line.dataset.dailyDetail,/無法計算百分比/);
state.usdTwdRate = 0;
context.renderCategoryDailyChanges(now);
assert.equal(line.textContent,"DPnL —","do not read missing FX as a complete loss");
assert.match(line.dataset.dailyDetail,/缺少有效匯率/);
state.usdTwdRate = 32;

const restore = history => context.migrateState({holdings:[],cryptoContracts:[],history});
const empty = restore([{date:"2026-12-05"},{date:"2026-12-04",cryptoTotal:null}]);
assert(empty.history.every(row=>row.cryptoTotal === 0 && row.cryptoTotalRecorded === false));
state.history = restore(JSON.parse(JSON.stringify(empty.history))).history;
context.renderCategoryDailyChanges(now);
assert.equal(line.textContent,"DPnL —","missing and normalized zero survive reload without creating a basis");
assert.match(pie.dataset.dailyDetail,/沒有可比較的加密結帳總額/);
const validOld = restore([{date:"2026-12-05",cryptoTotal:"1330000"}]);
assert.equal(validOld.history[0].cryptoTotalRecorded,true);
state.history = validOld.history;
state.cryptoCashUsdt = 0;
state.cryptoContracts = [];
context.renderCategoryDailyChanges(now);
assert.equal(line.textContent,"DPnL -$1330.0K -100%");
assert.equal(context.getChartHistoryWithLivePoint("crypto").at(-1).cryptoTotal,0,"a zero live total is plotted too");
console.log("PASS: matching crypto total DPnL after closing all positions, no double-count, fallback dates, zero and missing baselines");
