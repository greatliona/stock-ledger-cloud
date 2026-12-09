const fs = require('node:fs'), vm = require('node:vm'), assert = require('node:assert/strict');
const source = fs.readFileSync(__dirname + '/app.js', 'utf8');
const slices = [
  ['南電凱基63售08', '南電', 294670], ['帆宣凱基61售06', '帆宣', 290000],
  ['華碩凱基66售03', '華碩', 240000], ['事欣科元大68購01', '事欣科', 198000],
  ['天鈺凱基64購01', '天鈺', 187600], ['南亞凱基66購06', '南亞', 145000],
];

function draw(width, entries = slices, cash = 125541) {
  const arcs = [], labels = [], lines = [];
  const context = new Proxy({
    arc: (...args) => arcs.push(args),
    fillText(label, x, y, limit) { labels.push({label, x, y, limit, align:this.textAlign}); },
    lineTo: (...args) => lines.push(args),
    measureText: s => ({width:[...s].length * 8}),
  }, {get:(target, key) => key in target ? target[key] : ()=>{}});
  const canvas = {style:{}, getContext:()=>context, getBoundingClientRect:()=>({width})};
  const state = {
    holdings:entries.map(([name, group, currentPrice], i) => ({id:String(i), name, group, symbol:'TEST'+i, shares:1, avgCost:100, currentPrice})),
    cash,
  };
  const scope = vm.createContext({
    state, els:{pieChart:canvas},
    window:{devicePixelRatio:2}, chineseNameSorter:new Intl.Collator('zh-TW'),
    getComputedStyle:()=>({getPropertyValue:()=> '#ababab'}), document:{documentElement:{dataset:{theme:'redfish'}}},
  });
  vm.runInContext(source.match(/^function \w+\([^]*?^}/gm).join('\n'), scope);
  scope.getHoldingGroupName = holding => holding.group;
  scope.getGroupedPieColor = () => '#ff0000';
  scope.assignPieColorFamilies = () => new Map();
  scope.getPieGroupBaseColor = () => '#ff0000';
  scope.drawPieChart();
  return {arcs, labels, lines, canvas};
}

for (const width of [220, 280, 320, 390, 430, 719]) {
  const stock = draw(width);
  assert.equal(stock.arcs.length, 7, 'cash plus six stock slices');
  const [centerX, centerY, radius] = stock.arcs[0];
  assert.equal(radius, Math.max(12, Math.min((width - 208) / 2, 76)), 'preserve L1.5.108 dense radius');
  assert.equal(centerY, 320, 'preserve chart placement');
  assert.equal(stock.canvas.style.height, '828px', 'preserve chart and subtotal dimensions');
  assert.equal(stock.canvas.width, width * 2);
  const labels = stock.labels.filter(row => row.y < 640);
  assert.equal(labels.length, 21, 'seven complete three-line callouts');
  assert(stock.lines.length >= 7, 'each label has a leader');
  for (const name of ['Cash', ...slices.map(row=>row[0])]) assert(labels.some(row=>row.label===name));
  assert(labels.some(row=>row.label==='$125,541'));
  assert(stock.labels.some(row=>row.label==='中文股名小計' && row.y>640));
  for (const label of labels) {
    assert(Number.isFinite(label.limit));
    assert(label.align === 'right' ? label.x < centerX - radius : label.x > centerX + radius);
    assert(label.align === 'right' ? label.x - label.limit >= 8 : label.x + label.limit <= width - 8);
  }
  for (const side of ['left','right']) {
    const sameSide = labels.filter(row=>row.align===side).sort((a,b)=>a.y-b.y);
    assert(sameSide.every((row,i)=>!i || row.y - sameSide[i-1].y >= 9), 'mobile text stays separated');
  }
}
const sparse = draw(390, slices.slice(0,5));
assert.equal(sparse.arcs[0][2], 180, 'cash never counts as an extra holding');
assert.equal(sparse.lines.length, 0, 'sparse layout is unchanged');
assert.equal(draw(1280).arcs[0][2], 210);
assert.equal(draw(1280).canvas.style.height, '952px', 'dense desktop is unchanged');
console.log('PASS: L1.5.108 circles and subtotal dimensions; seven separated mobile callouts at 220–719px');
