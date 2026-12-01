"""Isolated real-Streamlit smoke test; never imports secrets or the production app.

Run: streamlit run redfish_streamlit_preview.py --server.enableStaticServing=false
Use ?missing=1 to deliberately return a missing background image.
"""
import ast
import hmac
import json
import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from pathlib import Path
from types import SimpleNamespace
import streamlit as st
import streamlit.components.v1 as components

ROOT = Path(__file__).parent
st.set_page_config(page_title="紅魚版隔離測試", layout="wide")
st.caption("隔離測試資料・真正 Streamlit・靜態檔案服務關閉")
if st.query_params.get("traceLogin") == "1":
    # Observe actual painted-frame candidates in this synthetic preview only.
    # Record visibility and geometry, never the submitted text.
    components.html("""
<script>
const host = parent.document;
if (!host.getElementById("login-transition-trace")) {
  const trace = host.createElement("pre");
  trace.id = "login-transition-trace";
  trace.hidden = true;
  host.body.append(trace);
  function visible(node) {
    if (!node || node.getBoundingClientRect().height <= 0) return false;
    for (let el = node; el; el = el.parentElement) {
      const css = parent.getComputedStyle(el);
      if (css.display === "none" || css.visibility === "hidden" || Number(css.opacity) <= .001) return false;
    }
    return true;
  }
  host.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.target.type !== "password") return;
    delete trace.dataset.done;
    const start = parent.performance.now(), changes = [];
    let previous = "", frames = 0, skeletonFrames = 0;
    function sample() {
      const slot = host.querySelector(".st-key-ledger-login");
      const field = slot?.querySelector('[data-testid="stTextInput"]');
      const state = visible(field) ? "field" : visible(slot) ? "slot-only" : "hidden";
      const skeletons = [...host.querySelectorAll('[data-testid="stSkeleton"], .stSkeleton')].filter(visible)
        .map(el => ({width: Math.round(el.getBoundingClientRect().width), height: Math.round(el.getBoundingClientRect().height), background: parent.getComputedStyle(el).backgroundColor}));
      if (skeletons.length) skeletonFrames++;
      const signature = JSON.stringify({state, skeletons});
      if (signature !== previous) {
        changes.push({state, skeletons, ms: Math.round(parent.performance.now()-start), y: visible(field) ? field.getBoundingClientRect().top : null});
        previous = signature;
      }
      frames++;
      trace.textContent = JSON.stringify({changes, frames, skeletonFrames});
      if (parent.performance.now()-start < 3000) parent.requestAnimationFrame(sample);
      else trace.dataset.done = "true";
    }
    sample();
  }, true);
}
</script>
""", height=0)
tree = ast.parse((ROOT / "streamlit_app.py").read_text())
functions = ast.Module(body=[n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in (
    "read_text", "build_page", "background_asset_path", "ledger_component",
    "preload_login_background", "check_password", "render_host_style",
)], type_ignores=[])
scope = dict(ROOT=ROOT, json=json, re=re, hmac=hmac, __name__=__name__,
             st=SimpleNamespace(secrets={"app": {"password": "test-only"}}, session_state=st.session_state,
                 text_input=st.text_input, error=st.error, container=st.container, markdown=st.markdown,
                 components=SimpleNamespace(v1=components)))
exec(compile(functions, __file__, "exec"), scope)
scope["render_host_style"]()
if st.query_params.get("login") == "1" and not scope["check_password"]("redfish-streamlit-proof-theme"):
    st.stop()
page = scope["build_page"]()
page = page.replace("stock-ledger-v1", "redfish-streamlit-proof-ledger")
page = page.replace("stock-ledger-theme", "redfish-streamlit-proof-theme")
fixture = dict(holdings=[dict(id="test",symbol="2330.TW",name="台積電",shares=1000,
               avgCost=850,currentPrice=920,side="long")], usHoldings=[], funds=[],
               cryptoContracts=[],tradeHistory=[],cash=120000,usdTwdRate=32,
               history=[dict(date="2026-11-15",cash=100000,cashRecorded=True,stockTotal=900000,stockCost=850000),
                        dict(date="2026-11-16",cash=120000,cashRecorded=True,stockTotal=920000,stockCost=850000)])
if st.query_params.get("daily") == "1":
    yesterday = (datetime.now(ZoneInfo("Asia/Taipei")) - timedelta(days=1)).date().isoformat()
    fixture["history"] = [row for row in fixture["history"] if row["date"] != yesterday]
    fixture["history"].append(dict(date=yesterday, cash=180000, cashRecorded=True,
                                   stockTotal=900000, stockCost=850000))
    fixture.update(
        usHoldings=[dict(id="us-test", symbol="VOO", shares=2, avgCost=500, currentPrice=550, side="long")],
        funds=[dict(id="fund-test", name="測試基金", cost=167000, currentValue=350000)],
        cryptoContracts=[dict(id="crypto-test", name="BTCUSDT", side="short", leverage=4,
            marginUsdt=5000, quantity=.2, entryPrice=67000, currentPrice=64000)],
        dailyPriceHistory=[dict(date=yesterday, prices={
            json.dumps(["tw", "test", "2330.TW"], separators=(",", ":")): dict(price=900),
            json.dumps(["us", "us-test", "VOO"], separators=(",", ":")): dict(price=540),
            json.dumps(["fund", "fund-test", ""], separators=(",", ":")): dict(price=340000, cost=167000),
            json.dumps(["crypto", "crypto-test", "BTCUSDT"], separators=(",", ":")): dict(price=66000),
        })])
if "pieCount" in st.query_params:
    count = min(40, max(0, int(st.query_params["pieCount"])))
    fixture["holdings"] = [dict(id=f"pie-{i}", symbol=f"TEST{i}", name=f"測試公司{i+1}",
        shares=1000, avgCost=100, currentPrice=100 + 20*i, side="long") for i in range(count)]
    fixture["usHoldings"] = [dict(id=f"us-pie-{i}", symbol=f"US{i}",
        shares=10, avgCost=100, currentPrice=100 + 20*i, side="long") for i in range(count)]
seed = "<script>localStorage.setItem('redfish-streamlit-proof-theme','redfish');"
seed += "localStorage.setItem('redfish-streamlit-proof-ledger'," + json.dumps(json.dumps(fixture)) + ");</script>"
page = page.replace("<body>", "<body>" + seed, 1)
if st.query_params.get("missing") == "1":
    page = page.replace("/background.webp?v=", "/absent-background.webp?v=").replace("/background.png?v=", "/absent-background.png?v=")
bridge = scope["ledger_component"]()
bridge(html=page, reply=None, height=0, key="redfish-proof")
