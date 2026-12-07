import json
import hmac
import re
import importlib
import time
import logging
from pathlib import Path
from PIL import Image

import streamlit as st
import quote_backend
from quote_job import QuoteJob

# HTML/JS are read on every rerun; keep the imported quote code in sync too.
importlib.invalidate_caches()
quote_backend = importlib.reload(quote_backend)


ROOT = Path(__file__).parent


def read_text(filename: str) -> str:
    return (ROOT / filename).read_text(encoding="utf-8")


def background_asset_path() -> str:
    folder = ROOT / "assets"
    filename = next((name for name in ("background.webp", "background.png") if (folder / name).is_file()), "")
    if not filename:
        return ""
    # Only public artwork is registered here. Both the preloader and the ledger
    # resolve the same sibling URL, including the Cloud /~/+/ prefix.
    assets = st.components.v1.declare_component("ledger_assets", path=str(folder))
    return f"../{assets.name}/{filename}?v=1"


def ledger_component():
    return st.components.v1.declare_component("ledger_quote_bridge", path=str(ROOT / "quote_bridge"))


def preload_login_background(theme_storage_key="stock-ledger-theme"):
    key = "ledger-background-preload"
    probe = st.session_state.get(key)
    nonce = probe.get("loginProbe") if isinstance(probe, dict) else None
    # Echo only a strictly formatted liveness nonce, never login credentials.
    ack = nonce if isinstance(nonce, str) and re.fullmatch(r"[0-9a-f]{32}", nonce) else None
    ledger_component()(preloadBackground=background_asset_path(), themeStorageKey=theme_storage_key,
                       loginProbeAck=ack, height=0, key=key, default=None)


def build_page() -> str:
    html = read_text("index.html")
    css = read_text("styles.css")
    path = background_asset_path()
    css = css.replace('url("assets/background.png?v=1")', f'url("{path}")' if path else "none")
    xlsx = read_text("xlsx.mini.min.js").replace("</script", "<\\/script")
    js = read_text("app.js")

    supabase = st.secrets.get("supabase", {})
    config = {
        "url": supabase.get("url", ""),
        "anonKey": supabase.get("anon_key", ""),
        "table": supabase.get("table", "stock_ledger_state"),
        "rowId": supabase.get("row_id", "main"),
    }

    html = re.sub(
        r'<link\s+rel="stylesheet"\s+href="styles\.css[^"]*"\s*/>',
        lambda _: f"<style>{css}</style>",
        html,
        count=1,
    )
    html = re.sub(
        r'<script\s+src="xlsx\.mini\.min\.js[^"]*"></script>',
        lambda _: f"<script>{xlsx}</script>",
        html,
        count=1,
    )
    html = re.sub(
        r'<script\s+src="app\.js[^"]*"></script>',
        lambda _: (
            "<script>"
            "window.STOCK_LEDGER_QUOTE_BRIDGE = true;"
            f"window.STOCK_LEDGER_SUPABASE = {json.dumps(config, ensure_ascii=False)};"
            "</script>"
            f"<script>{js}</script>"
        ),
        html,
        count=1,
    )
    return html


def check_password(theme_storage_key="stock-ledger-theme") -> bool:
    app_config = st.secrets.get("app", {})
    expected_password = app_config.get("password", "")

    if not expected_password:
        st.warning("請先在 Streamlit Secrets 設定 app.password。")
        return False

    if st.session_state.get("password_ok"):
        return True

    # Widget callbacks execute before Streamlit redraws the page. Authenticate
    # here so a successful submission never emits another password widget.
    def submit_password():
        password = st.session_state.get("ledger_login_password", "")
        # A public decorative image is not an authentication prerequisite.
        # Re-read the configured password instead of relying on an old callback.
        expected = st.secrets.get("app", {}).get("password", "")
        if expected and password and hmac.compare_digest(password, expected):
            st.session_state["password_ok"] = True
            st.session_state.pop("ledger_login_password", None)
            st.session_state.pop("ledger_login_error", None)
            return
        st.session_state["ledger_login_error"] = bool(password)

    # A reconnect or another rerun may have the submitted widget value without
    # a fresh on_change event. Validate that server-side value before drawing.
    if st.session_state.get("ledger_login_password"):
        submit_password()
        if st.session_state.get("password_ok"):
            return True

    # Reserve the password slot first; the public background loads in parallel.
    login = st.container(key="ledger-login")
    preload_login_background(theme_storage_key)
    with login:
        st.text_input("Ledger, passwords please!", type="password",
                      key="ledger_login_password", on_change=submit_password)
        if st.session_state.get("ledger_login_error"):
            st.error("密碼不正確")
    return False


favicon_path = Path(__file__).with_name("favicon.png")
st.set_page_config(
    page_title="Stock Ledger!",
    page_icon=Image.open(favicon_path) if favicon_path.is_file() else "💰",
    layout="wide",
)

def render_host_style():
    # The first delta of every full run also retires any stale login UI.
    # Keep the original public wallpaper and toolbar untouched.
    hide_login = '''<style>
.st-key-ledger-login {
  visibility: hidden !important; opacity: 0 !important;
  pointer-events: none !important; transition: none !important; animation: none !important;
}
</style>''' if st.session_state.get("password_ok") else ""
    st.markdown('''<style>
html:not([data-ledger-toolbar-open]) [data-testid="stHeader"] {
  visibility: hidden !important; pointer-events: none !important;
}
/* Streamlit renders a grey skeleton before a custom component is ready.
   Keep the public background visible instead: real widgets and errors are
   unaffected, including the eventual ledger iframe. */
:is([data-testid="stSkeleton"], .stSkeleton) {
  visibility: hidden !important; opacity: 0 !important;
  background: transparent !important; animation: none !important;
  transition: none !important; pointer-events: none !important;
}
/* Stale login widgets must disappear immediately, not fade through a grey
   placeholder. This is scoped to the password container, never the ledger. */
[data-stale="true"] .st-key-ledger-login,
.st-key-ledger-login[data-stale="true"],
.st-key-ledger-login:has([data-stale="true"]),
.st-key-ledger-login [data-stale="true"] {
  visibility: hidden !important; opacity: 0 !important;
  pointer-events: none !important; transition: none !important; animation: none !important;
}
/* Both BaseWeb and newer native Streamlit input structures. Clear every
   nested surface first, then tint exactly the outer input wrapper once. */
html[data-stock-ledger-theme="redfish"] [data-testid="stTextInput"],
html[data-stock-ledger-theme="redfish"] [data-testid="stTextInput"] :is(div, input, button) {
  background: transparent !important; background-image: none !important;
  box-shadow: none !important; color: #30261f !important;
}
html[data-stock-ledger-theme="redfish"] [data-testid="stTextInput"] [data-testid="stTextInputRootElement"],
html[data-stock-ledger-theme="redfish"] [data-testid="stTextInput"] [data-baseweb="input"] {
  background: rgba(255, 253, 247, .20) !important;
  border: 1px solid rgba(91, 64, 43, .20) !important;
  border-radius: 8px !important;
  transition: border-color .18s ease, box-shadow .18s ease, background-color .18s ease !important;
}
html[data-stock-ledger-theme="redfish"] [data-testid="stTextInput"] :is([data-baseweb="input"], [data-testid="stTextInputRootElement"]):focus-within {
  border-color: #963526 !important;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, .13) !important;
  outline: 2px solid #963526; outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  html[data-stock-ledger-theme="redfish"] [data-testid="stTextInput"] :is([data-baseweb="input"], [data-testid="stTextInputRootElement"]) { transition: none !important; }
}
</style>''' + hide_login, unsafe_allow_html=True)


render_host_style()

@st.fragment
def render_ledger():
    # The bridge requests status only after a manual quote request. Reading
    # the keyed widget state first lets this same fragment run acknowledge it.
    request = st.session_state.get("ledger")
    job = st.session_state.get("quote_job")
    reply = None
    if isinstance(request, dict) and isinstance(request.get("id"), str):
        identifier = request["id"]
        symbols = request.get("symbols")
        rejection = st.session_state.get("quote_rejection")
        if isinstance(symbols, list) and 0 < len(symbols) <= 50 and (
            identifier != st.session_state.get("quote_request_id") and (not job or job.id != identifier)
        ):
            st.session_state["quote_request_id"] = identifier
            if job and job.snapshot().get("phase") == "running":
                rejection = {"id":identifier, "error":"上一筆後端查詢尚未結束；未重複送出", "quotes":{}, "errors":{}}
                st.session_state["quote_rejection"] = rejection
            else:
                job = QuoteJob(identifier, quote_backend.fetch_us_quotes, symbols,
                               dict(st.secrets.get("futu", {})), quote_backend.QUOTE_PROGRESS)
                st.session_state["quote_job"] = job
                st.session_state.pop("quote_rejection", None)
                rejection = None
        if rejection and rejection["id"] == identifier:
            reply = rejection
        elif job and job.id == identifier:
            reply = job.snapshot()
        if reply is not None:
            reply = {**reply, "pollSequence":request.get("pollSequence", 0)}
    ledger = ledger_component()
    # Initial zero height prevents the framework's default 44px loading
    # skeleton. The bridge reports the measured height after HTML loads.
    ledger(html=st.session_state["ledger_html"], reply=reply, height=0, key="ledger")


if check_password():
    # Keep the component input byte-identical across quote-triggered reruns.
    # Rebuild on a release change, not on every price refresh.
    if st.session_state.get("ledger_page_version") != "L1.5.108":
        st.session_state["ledger_html"] = build_page()
        st.session_state["ledger_page_version"] = "L1.5.108"
    # Keep the mounted ledger visible while its read-only quote request runs.
    # Streamlit normally dims stale components during a rerun.
    st.markdown("""<style>
    [data-testid="stCustomComponentV1"] { opacity: 1 !important; }
    [data-testid="stElementContainer"]:has([data-testid="stCustomComponentV1"]) {
      opacity: 1 !important;
    }
    [data-stale="true"]:has([data-testid="stCustomComponentV1"]),
    [data-testid="stCustomComponentV1"][data-stale="true"] {
      opacity: 1 !important; visibility: visible !important;
      animation: none !important; transition: none !important;
    }
    </style>""", unsafe_allow_html=True)
    render_ledger()
