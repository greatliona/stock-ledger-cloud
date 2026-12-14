const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/app.js','utf8');
const now=new Date('2026-11-23T02:00:00Z');
// Settlement stock total deliberately differs from last recorded per-position
// prices. This reproduces the mixed-baseline bug without personal ledger data.
const previous={date:'2026-11-22',cash:180000,cashRecorded:true,stockTotal:920000,usStockTotal:182400,usStockMarketValue:166400,usCashUsd:500,usCashTwd:16000,fundTotal:169000,cryptoTotal:80000,cryptoCashUsdt:500,cryptoCashTwd:16000};
const state={cash:120000,usdTwdRate:32,usCashUsd:500,cryptoCashUsdt:500,
 holdings:[{id:'t',symbol:'TW',shares:1000,avgCost:850,currentPrice:920}],
 usHoldings:[{id:'u',symbol:'US',shares:10,avgCost:500,currentPrice:530}],
 funds:[{id:'f',cost:150000,currentValue:173000}],
 cryptoContracts:[{id:'c',name:'TESTUSDT',quantity:1,entryPrice:100,currentPrice:100,marginUsdt:2000,leverage:1}],
 history:[previous],dailyPriceHistory:[{date:'2026-11-22',prices:{'["tw","t","TW"]':{price:930},'["us","u","US"]':{price:520},'["fund","f",""]':{price:169000,cost:150000},'["crypto","c","TESTUSDT"]':{price:100}}}]};
const nodes=['pie-stock','pie-category','pie-crypto','pie-usStock','tw','cash'].map(market=>({dataset:{categoryDaily:market}}));
const scope=vm.createContext({state,document:{querySelectorAll:()=>nodes}});
vm.runInContext(source.match(/^function \w+\([^]*?^}/gm).join('\n'),scope);
previous.total=1351400;
const pie=kind=>scope.getPieDailyChange(kind,now);
assert.equal(pie('stock').amount,-60000,'cash only; last individual price is irrelevant');
assert.equal(pie('stock').basis,1100000);
assert.equal(pie('usStock').amount,3200);
assert.equal(pie('category').amount,scope.getPortfolioTotals().value-previous.total);
assert.equal(pie('crypto').amount,0);
state.cash=previous.cash;
state.holdings=[{id:'new',symbol:'NEW',shares:1000,currentPrice:957.6,avgCost:1}];
assert.equal(pie('stock').amount,37600);
assert.equal(pie('stock').amount,scope.getCategoryDailyChange('tw',now).amount);
assert.equal(pie('stock').amount,pie('cashStock').amount);
state.cash-=10000;
assert.equal(pie('stock').amount,27600);
state.usCashUsd=-100;
assert.equal(pie('usStock').amount,0,'positive yesterday cash excluded, negative today deducted');
state.dailyPriceHistory=[];
scope.renderCategoryDailyChanges(now);
for (const node of nodes) assert.doesNotMatch(node.textContent,/部分|DPnL —/);
assert.equal(nodes[1].textContent,scope.categoryDailyChangeContent('all',now).text);
assert.equal(nodes[2].textContent,scope.categoryDailyChangeContent('crypto',now).text);
assert.equal(nodes[0].textContent,scope.categoryDailyChangeContent('cashStock',now).text);
state.history=[];
for(const kind of ['stock','category','crypto','usStock'])assert.equal(pie(kind).available,false);
console.log('PASS: pie settlement totals, trades and cash scopes');
