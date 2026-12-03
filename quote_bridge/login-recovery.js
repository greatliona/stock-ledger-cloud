// Only runs on the locked login page. Probes travel over the same Streamlit
// connection as Enter; a successful HTTP health check would not prove that.
function createLedgerLoginRecovery(host, sendProbe) {
  const view = host.defaultView;
  const now = () => view.Date.now();
  const marker = "stock-ledger-login-reload:" + view.location.pathname;
  const scope = ".st-key-ledger-login";
  let lastTick = now(), hiddenAt = host.hidden ? lastTick : null;
  let pending, probeTimer, submitTimer, statusTimer, reloading = false;
  let status;
  const locked = () => {
    const field = host.querySelector(scope + " input");
    return field && view.getComputedStyle(field).visibility !== "hidden";
  };
  function show(text, retry = false) {
    if (!status) {
      status = host.createElement("div");
      status.setAttribute("role", "status");
      status.style.cssText = "position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:1000;width:max-content;max-width:calc(100% - 32px);padding:8px 12px;border-radius:8px;background:var(--ledger-host-bg,#f4eddd);color:var(--ledger-host-ink,#30261f);box-shadow:0 0 0 1px #8885;font-size:.88rem";
      host.body.append(status);
    }
    status.textContent = text;
    if (retry) {
      const button = host.createElement("button");
      button.type = "button";
      button.textContent = "重新連線";
      button.addEventListener("click", reload);
      status.append(" ", button);
    }
  }
  function dismiss() {
    status?.remove();
    status = null;
    view.clearTimeout(statusTimer);
  }
  function lastReload() {
    try { return Number(view.sessionStorage.getItem(marker)) || 0; } catch (_) { return 0; }
  }
  function reload() {
    if (reloading || !locked()) return;
    reloading = true;
    try { view.sessionStorage.setItem(marker, String(now())); } catch (_) {}
    view.location.reload();
  }
  function probe() {
    if (reloading || pending || host.hidden || !locked()) return;
    if (view.navigator.onLine === false) {
      show("目前離線，網路恢復後會自動檢查連線。");
      return;
    }
    pending = Array.from(view.crypto.getRandomValues(new Uint8Array(16)), byte =>
      byte.toString(16).padStart(2, "0")).join("");
    probeTimer = view.setTimeout(() => {
      pending = null;
      if (host.hidden || !locked()) return;
      if (view.navigator.onLine === false) {
        show("目前離線，網路恢復後會自動檢查連線。");
      } else if (lastReload() && now() - lastReload() < 30000) {
        show("登入連線沒有回應。", true);
      } else {
        reload();
      }
    }, 4000);
    sendProbe(pending);
  }
  function checkWake() {
    const time = now(), gap = time - lastTick;
    lastTick = time;
    if (gap >= 5000) probe();
  }
  function onVisibility() {
    if (host.hidden) { hiddenAt = now(); return; }
    const wasHidden = hiddenAt !== null && now() - hiddenAt >= 5000;
    hiddenAt = null;
    checkWake();
    if (wasHidden) probe();
  }
  function onPageShow(event) {
    if (event.persisted) probe();
  }
  function onKey(event) {
    if (event.key !== "Enter" || event.repeat || event.isComposing ||
        !event.target.matches(scope + " input") || !locked()) return;
    // Never capture, save or resend the password. Let the native widget handle
    // Enter and test the connection only if the login page remains displayed.
    view.clearTimeout(submitTimer);
    submitTimer = view.setTimeout(probe, 1500);
  }
  const heartbeat = view.setInterval(checkWake, 1000);
  host.addEventListener("visibilitychange", onVisibility);
  host.addEventListener("keydown", onKey, true);
  view.addEventListener("focus", checkWake);
  view.addEventListener("online", probe);
  view.addEventListener("pageshow", onPageShow);
  if (lastReload() && now() - lastReload() < 30000) {
    show("登入頁已重新連線，請輸入密碼。");
    statusTimer = view.setTimeout(dismiss, 4500);
  }
  return {
    acknowledge(nonce) {
      if (!pending || nonce !== pending) return;
      pending = null;
      view.clearTimeout(probeTimer);
      dismiss();
    },
    dispose() {
      view.clearInterval(heartbeat);
      view.clearTimeout(probeTimer);
      view.clearTimeout(submitTimer);
      host.removeEventListener("visibilitychange", onVisibility);
      host.removeEventListener("keydown", onKey, true);
      view.removeEventListener("focus", checkWake);
      view.removeEventListener("online", probe);
      view.removeEventListener("pageshow", onPageShow);
      dismiss();
    },
  };
}
