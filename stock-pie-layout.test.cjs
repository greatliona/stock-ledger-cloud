const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
const slices = [
  ['南電凱基63售08', '南電', 294670], ['帆宣凱基61售06', '帆宣', 290000],
  ['華碩凱基66售03', '華碩', 240000], ['事欣科元大68購01', '事欣科', 198000],
  ['天鈺凱基64購01', '天鈺', 187600], ['南亞凱基66購06', '南亞', 145000],
];

function draw(width, entries = slices, cash = 125541) {
  const traces = Object.fromEntries(['pieChart', 'usStockPieChart', 'cryptoPieChart', 'categoryPieChart'].map(key => {
    const arcs = [], labels = [], lines = [];
    const context = new Proxy({
      arc: (...args) => arcs.push(args),
      fillText: (...args) => labels.push(args),
      lineTo: (...args) => lines.push(args),
      measureText: s => ({width:[...s].length * 8}),
    }, {get:(target, key) => key in target ? target[key] : ()=>{}});
    const canvas = {style:{}, getContext:()=>context, getBoundingClientRect:()=>({width})};
    return [key, {arcs, labels, lines, canvas}];
  }));
  const state = {
    holdings:entries.map(([name, group, currentPrice], i) => ({id:String(i), name, group, symbol:'TEST'+i, shares:1, avgCost:100, currentPrice})),
    usHoldings:[{symbol:'VOO', shares:1, avgCost:100, currentPrice:110}],
    cryptoContracts:[{name:'BTCUSDT', side:'long', quantity:1, marginUsdt:500, leverage:2, currentPrice:125, entryPrice:100}],
    funds:[{cost:300, currentValue:400}], cash, usdTwdRate:32, cryptoCashUsdt:75, usCashUsd:0,
  };
  const scope = vm.createContext({
    state, els:Object.fromEntries(Object.entries(traces).map(([key, trace])=>[key, trace.canvas])),
    window:{devicePixelRatio:2}, chineseNameSorter:new Intl.Collator('zh-TW'),
    getComputedStyle:()=>({getPropertyValue:()=> '#ababab'}), document:{documentElement:{dataset:{theme:'redfish'}}},
  });
  vm.runInContext(source.match(/^function \w+\([^]*?^}/gm).join('\n'), scope);
  scope.getHoldingGroupName = holding => holding.group;
  scope.getGroupedPieColor = () => '#ff0000';
  scope.assignPieColorFamilies = () => new Map();
  scope.getPieGroupBaseColor = () => '#ff0000';
  scope.drawPieChart();
  scope.drawCategoryPieChart();
  scope.drawCryptoPieChart();
  scope.drawUsStockPieChart();
  return traces;
}

for (const width of [220, 280, 320, 390, 430, 719]) {
  const trace = draw(width);
  const stock = trace.pieChart;
  assert.equal(stock.arcs.length, 7, 'cash plus six stock slices');
  assert(stock.arcs[0][2] >= Math.min(width * .38, 160), 'mobile pie uses most of its available width');
  assert.equal(stock.canvas.width, width * 2);
  assert.deepEqual(stock.labels.slice(1).filter((_, i)=>i % 2 === 0).map(row=>row[0]), ['Cash', ...slices.map(row=>row[0])]);
  assert(stock.labels.some(([label])=>label.includes('8%  $125,541')));
  assert.equal(trace.cryptoPieChart.labels[1][0], 'USDT');
  for (const {arcs, labels, lines, canvas} of Object.values(trace)) {
    const [, y, radius] = arcs[0];
    assert.equal(lines.length, 0, 'no mobile leader lines');
    assert(labels.every(row=>row[2] > y + radius && row[2] < parseInt(canvas.style.height)), 'all legend text below pie and inside canvas');
    assert(labels.every((row, i)=>!i || row[2] - labels[i-1][2] >= 14), 'distinct text lines');
  }
}
const duplicate = draw(320, [...slices, ['南電另一檔', '南電', 1000]]).pieChart;
assert(duplicate.labels.some(row=>row[0]==='中文股名小計'), 'group subtotal remains when multiple warrants share a company');
assert(duplicate.labels.some(row=>row[0]==='南電另一檔'), 'every underlying slice is identified');
const empty = draw(280, [], 0).pieChart;
assert.equal(empty.canvas.style.height, '96px');
assert.equal(empty.arcs.length, 0);
assert.equal(draw(1280).pieChart.arcs[0][2], 210);
assert.equal(draw(1280).pieChart.canvas.style.height, '952px', 'existing dense desktop result');
console.log('PASS: mobile 220–719px, screenshot-like holdings, USDT/cash order, no label overlap, subtotals, desktop');
