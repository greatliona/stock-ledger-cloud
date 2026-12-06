const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const XLSX = require("./xlsx.mini.min.js");
const source = fs.readFileSync(__dirname + "/app.js", "utf8");
const html = fs.readFileSync(__dirname + "/index.html", "utf8");
const contract = {id:"open", name:"BTCUSDT", side:"long", leverage:4, quantity:2,
  entryPrice:100, currentPrice:110, marginUsdt:50, openDate:"2026-11-01"};
const state = {cryptoContracts:[contract], usdTwdRate:32, tradeHistory:[]};
const els = Object.fromEntries(["Dialog","Name","OpenDate","Date","Price","FxRate","Cashflow",
  "Error","Cost","Proceeds","Pnl","PnlPct"].map(key=>["cryptoClose"+key, {}]));
const context = vm.createContext({console, crypto:require("node:crypto").webcrypto, Blob, state, els});
vm.runInContext('const LEGACY_PURCHASE_DATE="2026-09-05"; const expandedTradeGroups=new Set(); let pendingCryptoCloseId="";\n'
  + source.match(/^function \w+\([^]*?^}/gm).join("\n"), context);
context.todayISO = () => "2026-12-06";
context.showTradeDialog = () => {};
assert.match(html, /交易手續費／資金流水（USDT）<input id="cryptoCloseCashflow" type="text"/);
assert.equal(context.parseCryptoTradeCashflow(""),0);
assert.equal(context.parseCryptoTradeCashflow("+5.125"),5.125);
assert.equal(context.parseCryptoTradeCashflow("−3.50"),-3.5);
assert.equal(context.parseCryptoTradeCashflow("＋２"),2);
assert.equal(context.parseCryptoTradeCashflow("1e-7"),1e-7);
assert(Number.isNaN(context.parseCryptoTradeCashflow("a fee")));
context.openCryptoCloseDialog(contract);
assert.equal(els.cryptoCloseCashflow.value,"","each new close starts blank");
assert.equal(els.cryptoClosePnl.textContent,"+$640");
els.cryptoCloseCashflow.value = "-23.5";
context.renderCryptoClosePreview();
assert.equal(els.cryptoClosePnl.textContent,"-$112");
assert.equal(els.cryptoClosePnl.className,"loss");
assert.equal(els.cryptoCloseProceeds.textContent,"$2,240","closing equity stays separate");
const values = context.readCryptoCloseValues(contract);
assert.equal(context.validateCryptoCloseValues(values),"");
const first = context.createCryptoTradeRecord(values);
assert.equal(first.cashflowUsdt,-23.5);
assert.equal(first.cashflowTwd,-752);
assert.equal(first.pnlNative,-3.5);
assert.ok(Math.abs(first.pnlPct + 7) < 1e-10);
assert.match(context.renderTradeRecord(first), /交易手續費／資金流水<\/small>-\$752.*-23\.5 USDT/);
assert.match(context.renderTradeEditForm(first), /data-trade-field="cashflowUsdt"[^>]+value="-23\.5"/);
els.cryptoCloseCashflow.value = "not numeric";
context.renderCryptoClosePreview();
assert.equal(els.cryptoClosePnl.textContent,"—");
assert.match(context.validateCryptoCloseValues(context.readCryptoCloseValues(contract)), /手續費／資金流水/);
context.openCryptoCloseDialog(contract);
assert.equal(els.cryptoCloseCashflow.value,"");

const formValues = {
  symbol:"BTCUSDT", side:"long", buyDate:"2026/11/01", sellDate:"2026/12/06", shares:"2",
  marginUsdt:"50", avgCost:"100", sellPrice:"110", fxRate:"32", cashflowUsdt:"+5",
};
const errorNode = {};
const form = {querySelector(selector) {
  if (selector === "[data-trade-edit-error]") return errorNode;
  return {value:formValues[selector.match(/'([^']+)'/)[1]]};
}};
assert.equal(context.readTradeEditForm(form,first).pnlNative,25,"edit recalculates rather than reapplying an old fee");
formValues.cashflowUsdt = "";
assert.equal(context.readTradeEditForm(form,first).pnlNative,20);
formValues.cashflowUsdt = "x";
assert.equal(context.readTradeEditForm(form,first),null);
assert.match(errorNode.textContent,/手續費／資金流水/);

const second = context.createCryptoTradeRecord({...values, sellPrice:100, fxRate:30, cashflowUsdt:5});
const zeroBalance = context.createCryptoTradeRecord({...values, sellPrice:0, cashflowUsdt:-2});
assert.equal(zeroBalance.proceedsNative,0);
assert.equal(zeroBalance.pnlNative,-52,"fees are not erased by the position's margin floor");
assert.equal(zeroBalance.pnlPct,-104);
const [group] = context.aggregateTradeRecords([first,second]);
assert.equal(group.cashflowUsdt,-18.5);
assert.equal(group.cashflowTwd,-602,"sum separately converted adjustments, not their weighted FX");
assert.equal(group.pnlTwd,38);
assert.match(context.formatTradeFilterStats([first]), /勝率 0\.00%.*平均獲利率 -7\.00%/);
assert.match(context.formatTradeFilterStats([group]), /勝率 100\.00%.*平均獲利率 \+1\.23%/);
const {cashflowUsdt:_, cashflowTwd:__, ...legacy} = first;
const restored = context.migrateState({holdings:[],history:[],tradeHistory:[first,legacy]});
assert.equal(restored.tradeHistory[0].pnlNative,-3.5,"reloading must apply the cashflow only once");
assert.equal(restored.tradeHistory[1].cashflowUsdt,0,"old records treat missing input as zero");
assert.equal(restored.tradeHistory[1].pnlNative,20);

const stock = context.createTradeRecord({...values, market:"tw", symbol:"T", id:"stock",
  shares:1, avgCost:100, sellPrice:100});
assert.doesNotMatch(context.renderTradeEditForm(stock), /cashflowUsdt/);
state.tradeHistory = [first,second,stock];
context.window = {XLSX};
context.setStatus = () => {};
context.showTradeExportFeedback = () => {};
let download;
context.downloadBlob = blob => { download = blob; };
context.exportTradeHistoryExcel();
assert(download);
(async () => {
  const workbook = XLSX.read(new Uint8Array(await download.arrayBuffer()),{type:"array"});
  const rows = name => XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,defval:""});
  assert.equal(rows("交易紀錄")[0][17],"交易手續費／資金流水（USDT）");
  const combined = rows("交易紀錄").find(row=>row[4]==="BTCUSDT");
  assert.equal(combined[15],38);
  assert.equal(combined[17],-18.5);
  assert.equal(rows("交易紀錄").find(row=>row[4]==="T")[17],"");
  assert.deepEqual(rows("逐筆明細").filter(row=>row[4]==="BTCUSDT").map(row=>row[17]).sort((a,b)=>a-b),[-23.5,5]);
  const monthly = rows("每月績效")[1];
  assert.equal(monthly[1],2,"one grouped crypto trade and one stock trade");
  assert.equal(monthly[2],1);
  assert.equal(monthly[6],38);
  console.log("PASS: signed crypto cashflow in close preview, edits, grouped stats, reload and real Excel export");
})().catch(error=>{console.error(error);process.exitCode=1;});
