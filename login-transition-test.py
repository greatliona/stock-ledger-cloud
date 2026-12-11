"""Test the actual password function's Streamlit layout and session flow.

Only synthetic credentials and a simulated public background preloader are
used. Production secrets, ledger data and quote endpoints are never loaded.
"""
import ast
from pathlib import Path
from streamlit.testing.v1 import AppTest

root = Path(__file__).resolve().parent
tree = ast.parse((root / "streamlit_app.py").read_text())
auth = "\n".join(ast.unparse(node) for node in tree.body if isinstance(node, ast.FunctionDef)
                 and node.name in ("check_password", "render_host_style"))
script = """
import hmac
import streamlit as streamlit
from types import SimpleNamespace
st = SimpleNamespace(
    secrets={"app": {"password": "test-only"}},
    session_state=streamlit.session_state,
    container=streamlit.container,
    markdown=streamlit.markdown,
    text_input=streamlit.text_input,
    error=streamlit.error,
    warning=streamlit.warning,
)
def preload_login_background(theme_storage_key):
    streamlit.markdown("SYNTHETIC PRELOADER")
    return streamlit.session_state.get("ready", True)
""" + "\n" + auth + """
streamlit.session_state["runs"] = streamlit.session_state.get("runs", 0) + 1
render_host_style()
if check_password():
    streamlit.markdown("SYNTHETIC LEDGER")
"""

app = AppTest.from_string(script)
app.session_state["ready"] = False
app.run()
assert not app.exception
assert len(app.text_input) == 1 and not app.text_input[0].proto.disabled
assert '[data-stale="true"]:has(.st-key-ledger-login)' in app.markdown[0].value
assert ".st-key-ledger-login {" not in app.markdown[0].value
assert [child.type for child in app.main] == ["main", "markdown", "flex_container", "text_input", "markdown"], [child.type for child in app.main]
app.session_state["ready"] = True
app.run()
assert not app.text_input[0].proto.disabled
app.text_input[0].set_value("incorrect").run()
assert not app.exception and app.error[0].value == "密碼不正確"
assert len(app.text_input) == 1
assert '[data-stale="true"]:has(.st-key-ledger-login)' in app.markdown[0].value
assert not any(m.value == "SYNTHETIC LEDGER" for m in app.markdown)
runs_before = app.session_state["runs"]
app.text_input[0].set_value("test-only").run()
assert not app.exception
assert app.session_state["password_ok"] is True
assert len(app.text_input) == 0 and len(app.error) == 0
assert app.session_state["runs"] == runs_before + 1, "success must not perform an intermediate redraw/rerun"
assert ".st-key-ledger-login {" in app.markdown[0].value
assert '[data-stale="true"]:has(.st-key-ledger-login)' not in app.markdown[0].value
assert [m.value for m in app.markdown[1:]] == ["SYNTHETIC LEDGER"]
app.run()
assert len(app.text_input) == 0 and [m.value for m in app.markdown[1:]] == ["SYNTHETIC LEDGER"]
stalled = AppTest.from_string(script)
stalled.session_state["ready"] = False
stalled.run()
stalled.text_input[0].set_value("test-only").run()
assert stalled.session_state["password_ok"] is True and len(stalled.text_input) == 0
reconnect = AppTest.from_string(script)
reconnect.session_state["ledger_login_password"] = "test-only"
reconnect.session_state["ready"] = False
reconnect.run()
assert reconnect.session_state["password_ok"] is True and len(reconnect.text_input) == 0
assert "SYNTHETIC LEDGER" in [m.value for m in reconnect.markdown]
wrong = AppTest.from_string(script)
wrong.session_state["ledger_login_password"] = "incorrect"
wrong.run()
assert len(wrong.text_input) == 1 and wrong.error[0].value == "密碼不正確"
assert not any(m.value == "SYNTHETIC LEDGER" for m in wrong.markdown)
print("PASS: password callback and submitted-value recovery, failed/stalled public preload never blocks correct password, wrong password remains locked")
