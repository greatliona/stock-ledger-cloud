const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const source = fs.readFileSync(__dirname + "/app.js", "utf8");
function target(detail) {
  const listeners = {}, attrs = {};
  return {
    attrs, dataset:{dailyDetail:detail}, style:{}, offsetWidth:285, offsetHeight:115,
    addEventListener(name, callback) { listeners[name] = callback; },
    setAttribute(name, value) { attrs[name] = value; },
    removeAttribute(name) { delete attrs[name]; if (name === "tabindex") delete this.tabIndex; },
    contains(node) { return node === this; },
    getBoundingClientRect() { return {left:270, top:365, bottom:387}; },
    dispatch(name, fields = {}) { listeners[name]?.({target:this, preventDefault(){}, ...fields}); },
  };
}
const partial = target("比較 2026-12-02 最後紀錄；已比較 6/7 筆。\n未計入：\nNEW：無前一日最後紀錄價");
const missing = target("缺少完整分項比較基準：無前一日現金紀錄。");
const normal = target("");
const popup = target();
const document = Object.assign(target(), {querySelectorAll:()=>[partial,missing,normal], createElement:()=>popup, body:{append(node) { assert.equal(node,popup); }}});
const window = Object.assign(target(), {innerWidth:320, innerHeight:400});
let runObserver, timerId = 0;
const timers = new Map();
const context = vm.createContext({document,window,
  MutationObserver:class { constructor(cb){runObserver=cb;} observe(){} },
  setTimeout:fn=>{timers.set(++timerId,fn); return timerId;},
  clearTimeout:id=>timers.delete(id),
});
vm.runInContext(source.match(/^function setupCategoryDailyDetails\([^]*?^}/m)[0],context);
context.setupCategoryDailyDetails();
assert(popup.hidden);
assert.equal(partial.tabIndex,0);
assert.equal(normal.tabIndex,undefined);
assert.equal(normal.attrs.role,undefined);
normal.dispatch("pointerenter",{pointerType:"mouse"});
normal.dispatch("click");
assert(popup.hidden, "ordinary DPnL never opens a detail box");
partial.dispatch("pointerenter",{pointerType:"mouse"});
assert(!popup.hidden, "mouse hover opens the app tooltip immediately");
assert.match(popup.textContent,/已比較 6\/7 筆.*\n未計入：\nNEW：無前一日/);
assert.equal(partial.attrs["aria-describedby"],popup.id);
assert.equal(popup.style.left,"27px", "narrow screens keep popup within horizontal bounds");
assert.equal(popup.style.top,"244px", "switch above anchor when space below runs out");
partial.dispatch("pointerleave");
popup.dispatch("pointerenter");
assert.equal(timers.size,0, "entering the tooltip keeps it open");
popup.dispatch("pointerleave");
assert.equal(timers.size,1);
[...timers.values()][0]();
assert(popup.hidden);
partial.dispatch("pointerenter",{pointerType:"touch"});
assert(popup.hidden, "touch waits for tap");
partial.dispatch("click");
partial.dispatch("pointerleave");
missing.dispatch("pointerenter",{pointerType:"mouse"});
assert.equal(popup.textContent,partial.dataset.dailyDetail, "click pins the detail");
partial.dataset.dailyDetail = "更新後的未計入項目";
runObserver([{target:partial}]);
assert.equal(popup.textContent,partial.dataset.dailyDetail);
document.dispatch("pointerdown");
assert(popup.hidden, "outside click closes");
missing.dispatch("keydown",{key:"Enter"});
assert.equal(popup.textContent,missing.dataset.dailyDetail);
assert(!popup.hidden);
document.dispatch("keydown",{key:"Escape"});
assert(popup.hidden);
assert.equal(missing.attrs["aria-expanded"],"false");
missing.dispatch("click");
missing.dataset.dailyDetail = "";
runObserver([{target:missing}]);
assert(popup.hidden, "resolving an exception closes the pinned popup");
assert.equal(missing.attrs.role,undefined);
assert.equal(missing.tabIndex,undefined);
normal.dataset.dailyDetail = "今日資料更新後出現缺項";
runObserver([{target:normal}]);
assert.equal(normal.attrs.role,"button");
normal.dispatch("click");
assert.equal(popup.textContent,normal.dataset.dailyDetail);
console.log("PASS: exception-only DPnL popup, hover/tap/keyboard, viewport fit and live state transitions");
