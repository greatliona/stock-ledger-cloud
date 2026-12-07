const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const html = fs.readFileSync(__dirname + '/quote_bridge/index.html', 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const messages = [], delivered = [], timers = new Map(), handlers = {};
let timerId = 0, now = 1000, writes = 0;
const frameWindow = {postMessage: message => delivered.push(message)};
const frame = {
  style: {}, contentWindow: frameWindow,
  set srcdoc(_) { writes++; },
  contentDocument: {body: {getBoundingClientRect: () => ({height: 100}), scrollHeight: 100}, addEventListener() {}},
  addEventListener: (name, handler) => { handlers['frame:' + name] = handler; }
};
const parent = {postMessage: message => messages.push(message)};
const context = {
  parent, document: {getElementById: () => frame},
  window: {addEventListener: (name, handler) => { handlers[name] = handler; }},
  ResizeObserver: class {observe() {} disconnect() {}},
  requestAnimationFrame: () => 1,
  Date: {now:() => now},
  setTimeout: (callback, delay) => { assert.equal(delay,1000); const id = ++timerId; timers.set(id, callback); return id; },
  clearTimeout: id => timers.delete(id),
};
vm.runInNewContext(script, context);
context.requestAnimationFrame = cb => { cb(); return 0; };
handlers.message({source:parent,data:{type:'streamlit:render',args:{html:'<p>ledger</p>',reply:null}}});
assert.equal(messages.filter(m=>m.type==='streamlit:setFrameHeight').length,1,'no measurement of unloaded empty document');
assert.equal(messages.find(m=>m.type==='streamlit:setFrameHeight').height,0,'no placeholder height before the inner ledger loads');
context.requestAnimationFrame = () => 1;
handlers.message({source: parent, data: {type: 'streamlit:render', args: {html: '<p>ledger</p>', reply: null}}});
handlers['frame:load']();
assert.equal(messages.filter(m=>m.type==='streamlit:setFrameHeight').at(-1).height,100,'first load expands synchronously even if RAF never runs');
const values = () => messages.filter(message => message.type === 'streamlit:setComponentValue').map(m => m.value);
const render = reply => handlers.message({source:parent,data:{type:'streamlit:render',args:{reply}}});
const start = id => handlers.message({source:frameWindow,data:{type:'ledger-us-quotes-request',id,symbols:['SOXL']}});
const poll = () => {
  assert.equal(timers.size,1);
  const [id,callback] = timers.entries().next().value;
  timers.delete(id);
  now += 1000;
  callback();
};
assert.deepEqual(values(),[],'an idle ledger does not ask for any quotes');
assert.equal(timers.size,0);
start('one'); start('one');
assert.equal(values().length,1);
assert.equal(values()[0].symbols[0],'SOXL');
assert.equal(timers.size,0,'wait for backend ACK before checking progress');
render({id:'old',pollSequence:0,phase:'running'});
assert.equal(delivered.length,1);
assert.equal(delivered[0].phase,'bridge');
render({id:'one',pollSequence:0,phase:'running'});
assert.equal(delivered[1].phase,'accepted');
poll();
assert.equal(values().at(-1).pollSequence,1);
assert.equal(values().at(-1).symbols,undefined,'checking status cannot start a new quote');
render({id:'one',pollSequence:0,phase:'running'});
assert.equal(timers.size,0,'do not treat the old response as a new ACK');
render({id:'one',pollSequence:1,quotes:{SOXL:{price:100}}});
assert.equal(delivered.length,3);
assert.equal(delivered[2].id,'one');
assert.equal(delivered[2].type,'ledger-us-quotes-result');
assert.equal(timers.size,0);
assert.equal(writes,1,'the quote flow never resets the loaded ledger');
start('two'); render({id:'two',pollSequence:0,error:'not available'});
assert.equal(timers.size,0,'provider errors terminate the wait');
start('three'); render({id:'three',pollSequence:0,phase:'running'});
handlers.message({source:frameWindow,data:{type:'ledger-us-quotes-cancel',id:'three'}});
assert.equal(timers.size,0,'the app timeout cancels pending status checks');
start('four'); render({id:'four',pollSequence:0,phase:'running'});
const before = values().length;
now += 35000; poll();
assert.equal(values().length,before,'bridge deadline stops checks even without a cancel message');
assert.equal(timers.size,0);
console.log('PASS: idle silence, click-only quote, bounded status checks, no duplicate provider request or ledger reload');
