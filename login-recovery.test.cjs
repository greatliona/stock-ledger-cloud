const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const script = fs.readFileSync(__dirname + "/quote_bridge/login-recovery.js", "utf8");
function fixture(online = true) {
  let time = 100000, id = 0, nonce = 0, mounted = true;
  const timers = new Map(), intervals = new Map(), events = {}, probes = [], reloads = [], notices = [];
  const view = {
    Date: {now: () => time},
    location: {pathname: "/ledger", reload: () => reloads.push(time)},
    navigator: {onLine: online},
    getComputedStyle: () => ({visibility:"visible"}),
    crypto: {getRandomValues: bytes => bytes.fill(++nonce)},
    setTimeout: (fn, ms) => (timers.set(++id, {fn, at:time+ms}), id),
    clearTimeout: id => timers.delete(id),
    setInterval: fn => (intervals.set(++id, fn), id),
    clearInterval: id => intervals.delete(id),
    addEventListener: (name, fn) => { events[name] = fn; },
    removeEventListener: name => { delete events[name]; },
  };
  const host = {
    defaultView: view, hidden: false,
    querySelector: () => mounted ? {} : null,
    addEventListener: view.addEventListener, removeEventListener: view.removeEventListener,
    body: {append: node => notices.push(node)},
    createElement: () => ({
      style: {}, setAttribute(){}, append(_,button){ this.retry = button; },
      addEventListener(_,fn){ this.click = fn; }, remove(){ this.removed = true; }
    }),
  };
  const create = vm.runInNewContext(script + ";createLedgerLoginRecovery");
  const recovery = create(host, value => probes.push(value));
  const advance = ms => {
    time += ms;
    for (const [id, timer] of [...timers]) if (timers.has(id) && timer.at <= time) {
      timers.delete(id);
      timer.fn();
    }
  };
  return {view, host, recovery, events, probes, reloads, notices, advance, intervals,
    wake: () => [...intervals.values()].forEach(fn => fn()),
    enter: () => events.keydown({key:"Enter", target:{matches:()=>true,
      get value(){ throw Error("recovery must not read the password"); }}}),
    unlock: () => { mounted = false; },
  };
}

const healthy = fixture();
healthy.advance(1000);
healthy.wake();
assert.equal(healthy.probes.length, 0, "no polling while normally active");
healthy.advance(120000);
healthy.wake();
assert.match(healthy.probes[0], /^[0-9a-f]{32}$/);
healthy.recovery.acknowledge(healthy.probes[0]);
healthy.advance(5000);
assert.equal(healthy.reloads.length, 0, "healthy wake does not refresh");

const stale = fixture();
stale.advance(120000);
stale.events.focus();
stale.wake();
assert.equal(stale.probes.length, 1, "only one wake probe in flight");
stale.recovery.acknowledge("wrong nonce");
stale.advance(4000);
assert.equal(stale.reloads.length, 0, "unresponsive socket never refreshes automatically");
assert.equal(stale.notices.at(-1).retry.textContent, "重新連線");
stale.enter();
stale.advance(1500);
stale.advance(4000);
assert.equal(stale.reloads.length, 0, "repeated timeouts still do not reload");
stale.notices.at(-1).retry.click();
stale.notices.at(-1).retry.click();
assert.equal(stale.reloads.length, 1, "a deliberate click reloads at most once");

const dropped = fixture();
dropped.enter();
dropped.advance(1499);
assert.equal(dropped.probes.length, 0);
dropped.advance(1);
assert.equal(dropped.probes.length, 1);
dropped.advance(4000);
assert.equal(dropped.reloads.length, 0, "silent Enter does not refresh the page");
assert.equal(dropped.notices.at(-1).retry.textContent, "重新連線");
dropped.recovery.acknowledge(dropped.probes[0]);
assert(dropped.notices.at(-1).removed, "a late reply clears the retry prompt");

const success = fixture();
success.enter();
success.advance(1500);
success.unlock();
success.advance(4000);
assert.equal(success.reloads.length, 0);
success.recovery.dispose();
assert.equal(success.intervals.size, 0);
assert.equal(success.events.keydown, undefined);

const hidden = fixture();
hidden.host.hidden = true;
hidden.events.visibilitychange();
hidden.advance(6000);
hidden.wake();
assert.equal(hidden.probes.length, 0);
hidden.host.hidden = false;
hidden.events.visibilitychange();
assert.equal(hidden.probes.length, 1, "returning to a suspended tab checks once");

const offline = fixture(false);
offline.enter();
offline.advance(1500);
assert.match(offline.notices.at(-1).textContent, /離線/);
assert.equal(offline.probes.length, 0);
offline.view.navigator.onLine = true;
offline.events.online();
assert.equal(offline.probes.length, 1);
offline.recovery.acknowledge(offline.probes[0]);
assert(offline.notices.at(-1).removed);

console.log("PASS: wake, healthy/late/dead socket, Enter, offline, unlock and manual-only reconnect");
