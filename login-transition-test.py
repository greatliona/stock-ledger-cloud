"""Test the actual password function's Streamlit layout and session flow.

Only synthetic credentials and a simulated public background preloader are
used. Production secrets, ledger data and quote endpoints are never loaded.
"""
import ast
from pathlib import Path
from streamlit.testing.v1 import AppTest

root = Path(__file__).resolve().parent
tree = ast.parse((root / "streamlit_app.py").read_text())
auth = ast.unparse(next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "check_password"))
script = """
import hmac
import streamlit as streamlit
from types import SimpleNamespace
st = SimpleNamespace(
    secrets={"app": {"password": "test-only"}},
    session_state=streamlit.session_state,
    empty=streamlit.empty,
    text_input=streamlit.text_input,
    error=streamlit.error,
    warning=streamlit.warning,
    rerun=streamlit.rerun,
)
def preload_login_background(theme_storage_key):
    streamlit.markdown("SYNTHETIC PRELOADER")
    return streamlit.session_state.get("ready", True)
""" + "\n" + auth + """
if check_password():
    streamlit.markdown("SYNTHETIC LEDGER")
"""

app = AppTest.from_string(script)
app.session_state["ready"] = False
app.run()
assert not app.exception
assert len(app.text_input) == 1 and app.text_input[0].proto.disabled
assert [child.type for child in app.main] == ["main", "flex_container", "text_input", "markdown"], [child.type for child in app.main]
app.session_state["ready"] = True
app.run()
assert not app.text_input[0].proto.disabled
app.text_input[0].set_value("incorrect").run()
assert not app.exception and app.error[0].value == "密碼不正確"
assert len(app.text_input) == 1
assert not any(m.value == "SYNTHETIC LEDGER" for m in app.markdown)
app.text_input[0].set_value("test-only").run()
assert not app.exception
assert app.session_state["password_ok"] is True
assert len(app.text_input) == 0 and len(app.error) == 0
# The intermediate rerun may still carry the stale trailing preloader.
# It cannot push the already-removed password slot up.
assert app.markdown[0].value == "SYNTHETIC LEDGER"
app.run()
assert len(app.text_input) == 0 and [m.value for m in app.markdown] == ["SYNTHETIC LEDGER"]
print("PASS: password slot precedes background, waits for decode, incorrect password stays in place, correct password clears login and mounts ledger")
