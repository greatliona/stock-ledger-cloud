const STORAGE_KEY = "stock-ledger-v1";
const THEME_KEY = "stock-ledger-theme";
function normalizeTheme(theme) {
  return ["dark", "light", "redfish"].includes(theme) ? theme : "dark";
}
function applyTheme(theme) {
  theme = normalizeTheme(theme);
  document.documentElement.dataset.theme = theme;
  const select = document.getElementById("themeSelect");
  if (select) select.value = theme;
  if (typeof drawCharts === "function" && typeof els !== "undefined") drawCharts();
}
function canvasThemeColor(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
if (document.documentElement && typeof localStorage !== "undefined") document.documentElement.dataset.theme = normalizeTheme(localStorage.getItem(THEME_KEY));
document.addEventListener?.("DOMContentLoaded", () => {
  applyTheme(document.documentElement.dataset.theme);
  document.getElementById("themeSelect")?.addEventListener("change", (event) => {
    const next = normalizeTheme(event.target.value);
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  });
});
const CLOUD_CONFIG = window.STOCK_LEDGER_SUPABASE || {};
const CLOUD_TABLE = CLOUD_CONFIG.table || "stock_ledger_state";
const CLOUD_ROW_ID = CLOUD_CONFIG.rowId || "main";
const LEGACY_PURCHASE_DATE = "2026-09-05";
const RELOAD_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.3 8.5A9 9 0 1 0 21 12"/><path d="M20.3 3.5v5h-5"/></svg>';
let pendingUsQuoteRequest = null;
let quoteDiagnostic = null;
function showQuoteDiagnostic() {
  if (!quoteDiagnostic || !document.createElement) return;
  let detail = document.getElementById("quoteDiagnostic");
  if (!detail) {
    detail = document.createElement("details");
    detail.id = "quoteDiagnostic";
    detail.className = "quote-status";
    const summary = document.createElement("summary");
    summary.textContent = "查價診斷明細（可選取複製）";
    detail.append(summary, document.createElement("pre"));
    document.querySelector("#usQuoteStatus").after(detail);
  }
  detail.querySelector("pre").style.whiteSpace = "pre-wrap";
  detail.querySelector("pre").textContent = JSON.stringify(quoteDiagnostic, null, 2);
}

function reloadTimeLabel() {
  return "\n最近查詢時間 " + new Date().toLocaleString("sv-SE", {timeZone:"Asia/Taipei", hour12:false}).replace(/-/g, "/") + "（台灣）";
}

function refreshUsPrices() {
  if (pendingUsQuoteRequest) return;
  const status = document.querySelector("#usQuoteStatus");
  if (!window.STOCK_LEDGER_QUOTE_BRIDGE) { status.textContent = "請在 Streamlit 部署版使用美股更新。"; return; }
  if (editingUsHoldingId) { status.textContent = "請先儲存或取消修改。"; return; }
  const holdings = state.usHoldings.map(h => ({id:h.id, symbol:h.symbol, price:h.currentPrice}));
  const symbols = [...new Set(holdings.map(h => h.symbol))];
  if (!symbols.length) { status.textContent = "目前沒有美股持倉。"; return; }
  if (symbols.length > 50) { status.textContent = "一次最多更新 50 個代號。"; return; }
  const id = crypto.randomUUID();
  quoteDiagnostic = {version:"L1.5.109", id, startedAt:new Date().toISOString(), stage:"sent", trace:[]};
  showQuoteDiagnostic();
  const button = document.querySelector("#reloadUsPrices");
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  status.textContent = "正在取得富途報價…";
  const timer = setTimeout(() => {
    if (pendingUsQuoteRequest?.id !== id) return;
    pendingUsQuoteRequest = null;
    window.parent.postMessage({type:"ledger-us-quotes-cancel", id}, "*");
    button.disabled = false;
    button.removeAttribute("aria-busy");
    const phase = pendingUsQuoteRequestPhase;
    quoteDiagnostic.timedOut = true;
    quoteDiagnostic.browserOnline = typeof navigator === "undefined" ? null : navigator.onLine;
    quoteDiagnostic.note = "未收到完成回覆；最後階段只是已知證據，不一定是根因。";
    showQuoteDiagnostic();
    status.textContent = "查價逾時 · " + ({sent:"未收到頁面橋接確認",bridge:"已送出，但未收到後端確認（連線或服務狀態待查）",accepted:"後端已接收，但未收到完成回覆（需對照服務紀錄）"}[phase] || "階段未知") + " · 診斷 " + id.slice(0,8) + reloadTimeLabel();
  }, 35000);
  pendingUsQuoteRequest = {id, holdings, timer};
  pendingUsQuoteRequestPhase = "sent";
  window.parent.postMessage({type:"ledger-us-quotes-request", id, symbols}, "*");
}

let pendingUsQuoteRequestPhase = "sent";
window.addEventListener("message", event => {
  if (event.source === window.parent && event.data?.id === quoteDiagnostic?.id && ["ledger-us-quotes-progress","ledger-us-quotes-result"].includes(event.data?.type)) {
    quoteDiagnostic.lastReceivedAt = new Date().toISOString();
    quoteDiagnostic.stage = event.data.type === "ledger-us-quotes-result" ? "result_received" : event.data.phase;
    if (Array.isArray(event.data.trace)) quoteDiagnostic.trace = event.data.trace.map(item => {
      const labels = {backend_received:"後端已接收",credentials_check:"檢查富途設定",backend_complete:"後端處理完成",invalid_json:"富途回應不是有效JSON",auth_clock_check:"檢查富途伺服器時間",auth_clock_retry:"校時後重試簽章",auth_failed_after_clock:"校時後仍為 HTTP 401"};
      const stage = String(item.stage || "");
      const label = labels[stage] || (stage.startsWith("request_") ? "開始連線／等待富途標頭：" + stage.slice(8) : stage.startsWith("headers_") ? "已收到標頭／讀取資料：" + stage.slice(8) : stage.startsWith("body_") ? "已讀完資料：" + stage.slice(5) : stage.startsWith("http_") ? "富途HTTP錯誤：" + stage.slice(5) : stage);
      return {seconds:item.seconds, stage:label};
    });
    if (event.data.backendSeconds !== undefined) quoteDiagnostic.backendSeconds = event.data.backendSeconds;
    if (event.data.error) quoteDiagnostic.error = event.data.error;
    if (event.data.errors) quoteDiagnostic.errors = event.data.errors;
    if (quoteDiagnostic.timedOut && event.data.type === "ledger-us-quotes-result") {
      quoteDiagnostic.note = "逾時後收到完成回覆；未套用晚到價格。";
      document.querySelector("#usQuoteStatus").textContent = "查詢曾逾時，現已收到後端回覆；未套用晚到價格。展開下方診斷明細。 · 診斷 " + quoteDiagnostic.id.slice(0,8) + reloadTimeLabel();
    }
    showQuoteDiagnostic();
  }
  if (event.source === window.parent && event.data?.type === "ledger-us-quotes-progress" && pendingUsQuoteRequest?.id === event.data.id) {
    if (event.data.phase === "accepted" || (event.data.phase === "bridge" && pendingUsQuoteRequestPhase !== "accepted")) pendingUsQuoteRequestPhase = event.data.phase;
    return;
  }
  if (!window.STOCK_LEDGER_QUOTE_BRIDGE || event.source !== window.parent || event.data?.type !== "ledger-us-quotes-result") return;
  const pending = pendingUsQuoteRequest;
  if (!pending || event.data.id !== pending.id) return;
  clearTimeout(pending.timer);
  pendingUsQuoteRequest = null;
  const button = document.querySelector("#reloadUsPrices");
  button.disabled = false;
  button.removeAttribute("aria-busy");
  if (event.data.error) {
    document.querySelector("#usQuoteStatus").textContent = event.data.error + " · 診斷 " + pending.id.slice(0,8) + " · 後端 " + (event.data.backendSeconds ?? "?") + " 秒" + reloadTimeLabel();
    return;
  }
  if (event.data.quoteProtocol !== "futu-snapshot-v5") {
    document.querySelector("#usQuoteStatus").textContent = "報價服務仍是舊版，未更新任何價格。請重新啟動 Streamlit 服務後重整頁面。" + reloadTimeLabel();
    return;
  }
  let updated = 0;
  const failed = [];
  const updatedSymbols = new Set();
  const failureReasons = {};
  const times = [];
  const warnings = [];
  const sessions = new Set();
  let hasSnapshot = false;
  pending.holdings.forEach(original => {
    const holding = state.usHoldings.find(h => h.id === original.id);
    const quote = event.data.quotes?.[original.symbol];
    if (!holding || holding.symbol !== original.symbol || holding.currentPrice !== original.price || editingUsHoldingId === holding.id) {
      failed.push(original.symbol); failureReasons[original.symbol] = "資料已變更或正在編輯"; return;
    }
    const snapshot = quote?.timeKind === "sessionSnapshot";
    const snapshotFields = {"盤前":"pre_price", "盤後":"after_price", "夜盤":"overnight_price"};
    const validTime = snapshot
      ? Boolean(snapshotFields[quote.session]) && quote.time === null && quote.ageSeconds === null && quote.priceField === snapshotFields[quote.session] && Number.isFinite(Date.parse(quote.fetchedAt))
      : quote && ["trade", "quote", "minute"].includes(quote.timeKind) && Number.isFinite(Date.parse(quote.time)) && Number.isFinite(quote.ageSeconds) && quote.ageSeconds >= 0;
    if (!quote || !validTime || !["正常盤", "盤前", "盤後", "夜盤"].includes(quote.session) || quote.currency !== "USD" || !Number.isFinite(quote.price) || quote.price <= 0 || !Array.isArray(quote.checkedPeriods)) { failed.push(original.symbol); return; }
    const previousTime = /^Futu (?:正常盤|盤前|盤後|夜盤)(?: (?:報價|分時|成交))? (.+)$/.exec(holding.lastUpdated || "");
    if (!snapshot && previousTime && Date.parse(previousTime[1]) > Date.parse(quote.time)) {
      warnings.push(original.symbol + "：回傳成交比已存報價舊，保留原價");
      failed.push(original.symbol); failureReasons[original.symbol] = "回傳價格時間比已存報價舊";
      return;
    }
    holding.currentPrice = quote.price;
    updatedSymbols.add(original.symbol);
    sessions.add(quote.session);
    hasSnapshot ||= snapshot;
    const kind = {trade:"成交", quote:"報價", minute:"分時", sessionSnapshot:"快照"}[quote.timeKind];
    holding.lastUpdated = "Futu " + quote.session + " " + kind + " " + (snapshot ? "查詢 " + quote.fetchedAt : quote.time);
    times.push(original.symbol + " " + quote.session + (snapshot ? "快照（成交時間未提供）" : " " + kind + " " + new Date(quote.time).toLocaleString("zh-TW", {hour12:false})));
    if (event.data.warnings?.[original.symbol]) warnings.push(original.symbol + "：" + event.data.warnings[original.symbol]);
    updated++;
  });
  if (updated) saveAndRenderUsQuotePrices();
  const details = times.length ? " · " + times.join("；") : "";
  const failureGroups = new Map();
  [...new Set(failed)].forEach(symbol => {
    const reason = (failureReasons[symbol] || event.data.errors?.[symbol] || "報價缺漏或格式無效").replace(/[，；]?保留原價/g, "").replace(/[；，]+$/, "");
    if (!failureGroups.has(reason)) failureGroups.set(reason, []);
    failureGroups.get(reason).push(symbol);
  });
  const errors = [...failureGroups].map(([reason, symbols]) => symbols.join("、") + " 未更新：" + reason);
  const status = document.querySelector("#usQuoteStatus");
  status.textContent = (updatedSymbols.size ? [...updatedSymbols].join("、") + " 已更新" : "未更新任何價格") + (sessions.size ? " · " + [...sessions].join("／") : "")
    + (warnings.length ? " · 部分行情待確認" : "")
    + (errors.length ? "\n" + errors.join("\n") + "\n診斷 " + pending.id.slice(0,8) + " · 後端 " + (event.data.backendSeconds ?? "?") + " 秒" : "") + reloadTimeLabel();
  // Keep diagnostics available on hover without filling the page with repeated text.
  status.title = (details + (errors.length ? " · " + errors.join("；") : "") + (warnings.length ? " · " + [...new Set(warnings)].join("；") : "")).replace(/^ · /, "");
});

const state = loadState();
let cloudClient = null;
let cloudSaveTimer = null;
let editingHistoryDate = "";
const openHistoryMonths = new Set();
const openCryptoCards = new Set();
const openFundCards = new Set();
let editingCryptoId = "";
const refreshingCryptoIds = new Set();
const cryptoRefreshMessages = new Map();
let refreshingAllCrypto = false;

async function fetchBinanceContractPrices(symbols) {
  const wanted = new Set(symbols);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch("https://fapi.binance.com/fapi/v2/ticker/price", {
      signal: controller.signal, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer"
    });
    if (!response.ok) throw new Error(response.status === 429 || response.status === 418
      ? "行情請求受限，請稍後再試。" : "無法取得合約行情，請確認網路／地區限制。");
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error("行情資料無效，未更新現價。");
    const quotes = new Map();
    data.forEach(row => {
      if (!row || !wanted.has(row.symbol)) return;
      const price = Number(row.price), time = Number(row.time);
      if (!["string", "number"].includes(typeof row.price) || !Number.isFinite(price) || price <= 0 || !Number.isSafeInteger(row.time) || time <= 0 || time > Date.now() + 60000) return;
      if (!quotes.has(row.symbol) || quotes.get(row.symbol).time < time) quotes.set(row.symbol, {price, time});
    });
    return quotes;
  } finally { clearTimeout(timer); }
}

async function refreshAllCryptoPrices() {
  const status = document.querySelector("#cryptoQuoteStatus");
  if (refreshingAllCrypto) return;
  if (editingCryptoId) { status.textContent = "請先儲存或取消合約修改。"; return; }
  const originals = state.cryptoContracts.map(contract => ({contract, symbol:normalizeSymbol(contract.name), price:contract.currentPrice}));
  if (!originals.length) { status.textContent = "目前沒有加密合約。"; return; }
  const valid = originals.filter(item => /^[A-Z0-9]+USDT$/.test(item.symbol));
  const invalid = originals.filter(item => !valid.includes(item));
  invalid.forEach(({contract}) => cryptoRefreshMessages.set(contract.id, "請使用完整 USDT 合約代號，例如 BTCUSDT。"));
  if (!valid.length) { status.textContent = "沒有可查詢的 USDT 合約，保留原價。"; renderCryptoContracts(); return; }
  const button = document.querySelector("#reloadCryptoPrices");
  refreshingAllCrypto = true;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  valid.forEach(({contract}) => { refreshingCryptoIds.add(contract.id); cryptoRefreshMessages.set(contract.id, "正在取得最新成交價…"); });
  status.textContent = "正在取得全部合約最新成交價…";
  renderCryptoContracts();
  try {
    const quotes = await fetchBinanceContractPrices(valid.map(item => item.symbol));
    let updated = 0, skipped = 0;
    const failed = invalid.map(item => item.symbol || "未命名合約");
    valid.forEach(({contract, symbol, price}) => {
      if (findCryptoContract(contract.id) !== contract || normalizeSymbol(contract.name) !== symbol || contract.currentPrice !== price || editingCryptoId === contract.id) {
        skipped++;
        cryptoRefreshMessages.set(contract.id, "資料已變更，未覆寫現價。");
        return;
      }
      const quote = quotes.get(symbol);
      if (!quote) { failed.push(symbol); cryptoRefreshMessages.set(contract.id, "未取得有效成交價，保留原價。"); return; }
      contract.currentPrice = quote.price;
      cryptoRefreshMessages.set(contract.id, "成交時間 · " + new Date(quote.time).toLocaleString("zh-TW", {hour12:false}));
      updated++;
    });
    if (updated) {
      persistLocalState();
      renderSummary();
      renderSettlementRows();
      queueCloudSave();
      setStatus("已更新加密合約現價與損益。");
      window.requestAnimationFrame(drawCharts);
    }
    status.textContent = "已更新 " + updated + " 筆合約" + (skipped ? " · " + skipped + " 筆資料已變更，未覆寫" : "") + (failed.length ? " · " + [...new Set(failed)].join("、") + " 未更新，保留原價" : "") + " · 幣安最新成交價";
  } catch (error) {
    const message = error.name === "AbortError" ? "連線逾時，保留原現價。" : (error instanceof TypeError ? "行情連線失敗，保留原現價；請檢查網路或地區限制。" : error.message);
    status.textContent = message;
    valid.forEach(({contract}) => cryptoRefreshMessages.set(contract.id, message));
  } finally {
    valid.forEach(({contract}) => refreshingCryptoIds.delete(contract.id));
    status.textContent += reloadTimeLabel();
    refreshingAllCrypto = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
    renderCryptoContracts();
  }
}

let editingHoldingId = "";
let editingUsHoldingId = "";
let editingFundId = "";
let editingTradeId = "";
let pendingHoldingSale = null;
let pendingCryptoCloseId = "";
let pendingTradeDeleteId = "";
const expandedTradeGroups = new Set();
let tradeExportFeedbackTimer = 0;
let activeTradeDialogCleanup = null;
const assetChartInteractions = new WeakMap();

const pieColorFamilies = [
  ["#fee2e2", "#fecaca", "#fca5a5", "#f87171"],
  ["#ffedd5", "#fed7aa", "#fdba74", "#fb923c"],
  ["#fff2b8", "#ffd966", "#ffcc00"],
  ["#dcfce7", "#bbf7d0", "#86efac", "#4ade80"],
  ["#e0f2fe", "#bae6fd", "#7dd3fc", "#2563eb"],
  ["#e0e7ff", "#a5b4fc", "#6366f1", "#4338ca"],
  ["#fae8ff", "#f0abfc", "#a855f7", "#9333ea"],
];

const assetChartColorSequence = [
  { fill: "#fee2e2", line: "#f87171" },
  { fill: "#ffedd5", line: "#fb923c" },
  { fill: "#fff2b8", line: "#ffcc00" },
  { fill: "#dcfce7", line: "#4ade80" },
  { fill: "#bfdbfe", line: "#6ea8fe" },
  { fill: "#e0e7ff", line: "#4338ca" },
  { fill: "#fae8ff", line: "#9333ea" },
];

const assetChartColors = {
  cashFill: assetChartColorSequence[0].fill,
  cashLine: assetChartColorSequence[0].line,
  stockFill: assetChartColorSequence[1].fill,
  stockLine: assetChartColorSequence[1].line,
  cryptoFill: assetChartColorSequence[2].fill,
  cryptoLine: assetChartColorSequence[2].line,
  fundFill: assetChartColorSequence[3].fill,
  fundLine: assetChartColorSequence[3].line,
  usStockFill: assetChartColorSequence[4].fill,
  usStockLine: assetChartColorSequence[4].line,
};

const chineseNameSorter = new Intl.Collator("zh-Hant-u-co-stroke", {
  numeric: true,
  sensitivity: "base",
});

const stockCodeOrder = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

const els = {
  form: document.querySelector("#holdingForm"),
  usForm: document.querySelector("#usHoldingForm"),
  fundForm: document.querySelector("#fundForm"),
  cryptoForm: document.querySelector("#cryptoForm"),
  symbol: document.querySelector("#symbolInput"),
  name: document.querySelector("#nameInput"),
  shares: document.querySelector("#sharesInput"),
  cost: document.querySelector("#costInput"),
  price: document.querySelector("#priceInput"),
  usSymbol: document.querySelector("#usSymbolInput"),
  usShares: document.querySelector("#usSharesInput"),
  usCost: document.querySelector("#usCostInput"),
  usPrice: document.querySelector("#usPriceInput"),
  usCashUsd: document.querySelector("#usCashUsdInput"),
  fundName: document.querySelector("#fundNameInput"),
  fundCost: document.querySelector("#fundCostInput"),
  fundAmount: document.querySelector("#fundAmountInput"),
  cryptoName: document.querySelector("#cryptoNameInput"),
  cryptoSide: document.querySelector("#cryptoSideInput"),
  cryptoLeverage: document.querySelector("#cryptoLeverageInput"),
  cryptoMargin: document.querySelector("#cryptoMarginInput"),
  cryptoQuantity: document.querySelector("#cryptoQuantityInput"),
  cryptoEntryPrice: document.querySelector("#cryptoEntryPriceInput"),
  cryptoCurrentPrice: document.querySelector("#cryptoCurrentPriceInput"),
  cash: document.querySelector("#cashInput"),
  cryptoCashUsdt: document.querySelector("#cryptoCashUsdtInput"),
  usdTwdRate: document.querySelector("#usdTwdRateInput"),
  holdingsBody: document.querySelector("#holdingsBody"),
  usHoldingsBody: document.querySelector("#usHoldingsBody"),
  fundsBody: document.querySelector("#fundsBody"),
  cryptoList: document.querySelector("#cryptoList"),
  settlementDate: document.querySelector("#settlementDate"),
  settlementNote: document.querySelector("#settlementNote"),
  settlementRows: document.querySelector("#settlementRows"),
  settleBtn: document.querySelector("#settleBtn"),
  importBtn: document.querySelector("#importBtn"),
  importFile: document.querySelector("#importFile"),
  exportBtn: document.querySelector("#exportBtn"),
  totalValue: document.querySelector("#totalValue"),
  cashTotal: document.querySelector("#cashTotal"),
  cryptoCashUsdtTotal: document.querySelector("#cryptoCashUsdtTotal"),
  totalCost: document.querySelector("#totalCost"),
  stockTotal: document.querySelector("#stockTotal"),
  stockCost: document.querySelector("#stockCost"),
  usStockTotal: document.querySelector("#usStockTotal"),
  usStockCost: document.querySelector("#usStockCost"),
  fundTotal: document.querySelector("#fundTotal"),
  fundCost: document.querySelector("#fundCost"),
  cryptoTotal: document.querySelector("#cryptoTotal"),
  cryptoCost: document.querySelector("#cryptoCost"),
  stockPnl: document.querySelector("#stockPnl"),
  stockPnlPct: document.querySelector("#stockPnlPct"),
  usStockPnl: document.querySelector("#usStockPnl"),
  usStockPnlPct: document.querySelector("#usStockPnlPct"),
  fundPnl: document.querySelector("#fundPnl"),
  fundPnlPct: document.querySelector("#fundPnlPct"),
  cryptoPnl: document.querySelector("#cryptoPnl"),
  cryptoPnlPct: document.querySelector("#cryptoPnlPct"),
  totalPnl: document.querySelector("#totalPnl"),
  totalPnlPct: document.querySelector("#totalPnlPct"),
  statusText: document.querySelector("#statusText"),
  assetCharts: Array.from(document.querySelectorAll("[data-asset-chart]")),
  pieChart: document.querySelector("#stockPieChart"),
  categoryPieChart: document.querySelector("#categoryPieChart"),
  cryptoPieChart: document.querySelector("#cryptoPieChart"),
  usStockPieChart: document.querySelector("#usStockPieChart"),
  historyList: document.querySelector("#historyList"),
  tradeHistoryDetails: document.querySelector("#tradeHistoryDetails"),
  tradeHistorySummary: document.querySelector("#tradeHistorySummary"),
  tradeHistoryList: document.querySelector("#tradeHistoryList"),
  tradeMarketFilter: document.querySelector("#tradeMarketFilter"),
  tradeMonthFilter: document.querySelector("#tradeMonthFilter"),
  tradeFilterStats: document.querySelector("#tradeFilterStats"),
  clearTradeFiltersBtn: document.querySelector("#clearTradeFiltersBtn"),
  exportTradesBtn: document.querySelector("#exportTradesBtn"),
  tradeDecisionDialog: document.querySelector("#tradeDecisionDialog"),
  tradeDecisionForm: document.querySelector("#tradeDecisionForm"),
  tradeDecisionStock: document.querySelector("#tradeDecisionStock"),
  tradeBuyDate: document.querySelector("#tradeBuyDateInput"),
  tradeSellDate: document.querySelector("#tradeSellDateInput"),
  tradeShares: document.querySelector("#tradeSharesInput"),
  tradeAverageCostLabel: document.querySelector("#tradeAverageCostLabel"),
  tradeAverageCost: document.querySelector("#tradeAverageCostInput"),
  tradeSellPriceLabel: document.querySelector("#tradeSellPriceLabel"),
  tradeSellPrice: document.querySelector("#tradeSellPriceInput"),
  tradeFxRateField: document.querySelector("#tradeFxRateField"),
  tradeFxRate: document.querySelector("#tradeFxRateInput"),
  tradePreviewCost: document.querySelector("#tradePreviewCost"),
  tradePreviewProceeds: document.querySelector("#tradePreviewProceeds"),
  tradePreviewPnl: document.querySelector("#tradePreviewPnl"),
  tradePreviewPnlPct: document.querySelector("#tradePreviewPnlPct"),
  tradeDecisionError: document.querySelector("#tradeDecisionError"),
  cryptoCloseDialog: document.querySelector("#cryptoCloseDialog"),
  cryptoCloseForm: document.querySelector("#cryptoCloseForm"),
  cryptoCloseName: document.querySelector("#cryptoCloseName"),
  cryptoCloseOpenDate: document.querySelector("#cryptoCloseOpenDate"),
  cryptoCloseDate: document.querySelector("#cryptoCloseDate"),
  cryptoClosePrice: document.querySelector("#cryptoClosePrice"),
  cryptoCloseFxRate: document.querySelector("#cryptoCloseFxRate"),
  cryptoCloseCashflow: document.querySelector("#cryptoCloseCashflow"),
  cryptoCloseCost: document.querySelector("#cryptoCloseCost"),
  cryptoCloseProceeds: document.querySelector("#cryptoCloseProceeds"),
  cryptoClosePnl: document.querySelector("#cryptoClosePnl"),
  cryptoClosePnlPct: document.querySelector("#cryptoClosePnlPct"),
  cryptoCloseError: document.querySelector("#cryptoCloseError"),
  skipTradeBtn: document.querySelector("#skipTradeBtn"),
  cancelTradeBtn: document.querySelector("#cancelTradeBtn"),
  deleteTradeDialog: document.querySelector("#deleteTradeDialog"),
  deleteTradeDescription: document.querySelector("#deleteTradeDescription"),
  confirmDeleteTradeBtn: document.querySelector("#confirmDeleteTradeBtn"),
  cancelDeleteTradeBtn: document.querySelector("#cancelDeleteTradeBtn"),
  emptyTemplate: document.querySelector("#emptyTemplate"),
};

els.assetCharts.forEach(setupAssetChartHover);
setupCategoryDailyDetails();

els.settlementDate.value = formatDateForInput(todayISO());
els.cash.value = state.cash ? String(state.cash) : "";
els.cryptoCashUsdt.value = state.cryptoCashUsdt ? String(state.cryptoCashUsdt) : "";
els.usdTwdRate.value = state.usdTwdRate ? String(state.usdTwdRate) : "";
els.usCashUsd.value = state.usCashUsd ? String(state.usCashUsd) : "";

els.form.addEventListener("submit", (event) => {
  event.preventDefault();

  const holding = {
    id: crypto.randomUUID(),
    symbol: normalizeSymbol(els.symbol.value),
    side: document.querySelector("#holdingSideInput").value,
    name: els.name.value.trim(),
    shares: toNumber(els.shares.value),
    avgCost: toNumber(els.cost.value),
    currentPrice: toOptionalNumber(els.price.value),
    purchaseDate: todayISO(),
    lastUpdated: "",
  };

  state.holdings.push(holding);
  saveAndRender("已新增台股。");
  els.form.reset();
  els.symbol.focus();
});

document.querySelector("#reloadUsPrices").innerHTML = RELOAD_ICON;
document.querySelector("#reloadUsPrices").addEventListener("click", refreshUsPrices);
document.querySelector("#reloadCryptoPrices").innerHTML = RELOAD_ICON;
document.querySelector("#reloadCryptoPrices").addEventListener("click", refreshAllCryptoPrices);

els.usForm.addEventListener("submit", (event) => {
  event.preventDefault();
  state.usHoldings.push({
    id: crypto.randomUUID(),
    symbol: normalizeSymbol(els.usSymbol.value),
    side: document.querySelector("#usHoldingSideInput").value,
    shares: toNumber(els.usShares.value),
    avgCost: toNumber(els.usCost.value),
    currentPrice: toOptionalNumber(els.usPrice.value),
    purchaseDate: todayISO(),
    lastUpdated: "",
  });
  saveAndRender("已新增美股。");
  els.usForm.reset();
  els.usSymbol.focus();
});

els.fundForm.addEventListener("submit", (event) => {
  event.preventDefault();

  state.funds.push({
    id: crypto.randomUUID(),
    name: els.fundName.value.trim(),
    cost: toNumber(els.fundCost.value),
    currentValue: toNumber(els.fundAmount.value),
    lastUpdated: "",
  });
  saveAndRender("已新增基金。");
  els.fundForm.reset();
  els.fundName.focus();
});

els.cryptoForm.addEventListener("submit", (event) => {
  event.preventDefault();
  state.cryptoContracts.push({
    id: crypto.randomUUID(),
    name: normalizeSymbol(els.cryptoName.value),
    side: els.cryptoSide.value === "short" ? "short" : "long",
    leverage: Math.max(1, toNumber(els.cryptoLeverage.value)),
    marginUsdt: toNumber(els.cryptoMargin.value),
    quantity: toNumber(els.cryptoQuantity.value),
    entryPrice: toNumber(els.cryptoEntryPrice.value),
    currentPrice: toNumber(els.cryptoCurrentPrice.value),
    liquidationPrice: null,
    openDate: todayISO(),
  });
  saveAndRender("已新增加密貨幣合約。");
  els.cryptoForm.reset();
  els.cryptoName.focus();
});

els.cryptoList.addEventListener("click", (event) => {
  const edit = event.target.closest("[data-edit-crypto]");
  if (edit) { editingCryptoId = edit.dataset.editCrypto; renderCryptoContracts(); return; }
  if (event.target.closest("[data-cancel-crypto]")) { editingCryptoId = ""; renderCryptoContracts(); return; }
  const save = event.target.closest("[data-save-crypto]");
  if (!save) return;
  const contract = findCryptoContract(save.dataset.saveCrypto);
  if (!contract) return;
  const inputs = [...save.closest(".crypto-card").querySelectorAll("[data-crypto-field]")];
  if (inputs.some(input => !input.checkValidity())) { inputs.find(input => !input.checkValidity()).reportValidity(); return; }
  const changes = {};
  inputs.forEach(input => {
    const field = input.dataset.cryptoField;
    changes[field] = field === "side" ? input.value : field === "openDate" ? parseDateInput(input.value) : field === "liquidationPrice" ? toOptionalNumber(input.value) : toNumber(input.value);
  });
  Object.assign(contract, changes);
  editingCryptoId = "";
  saveAndRender("已更新加密貨幣合約。");
});

els.cryptoList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-delete-crypto-id]");
  if (!button) return;
  const contract = findCryptoContract(button.dataset.deleteCryptoId);
  if (!contract) return;
  openCryptoCloseDialog(contract);
});

els.cryptoCloseForm.addEventListener("input", renderCryptoClosePreview);
els.cryptoCloseForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const contract = findCryptoContract(pendingCryptoCloseId);
  if (!contract) { els.cryptoCloseError.textContent = "找不到合約，請重新操作。"; return; }
  const values = readCryptoCloseValues(contract);
  const error = validateCryptoCloseValues(values);
  if (error) { els.cryptoCloseError.textContent = error; return; }
  state.tradeHistory.push(createCryptoTradeRecord(values));
  removePendingCryptoContract();
  closeCryptoCloseDialog();
  els.tradeHistoryDetails.open = true;
  saveAndRender("已刪除合約並建立交易紀錄。", true);
});
document.querySelector("#cryptoCloseSkip").addEventListener("click", () => {
  removePendingCryptoContract();
  closeCryptoCloseDialog();
  saveAndRender("已刪除合約，未建立交易紀錄。");
});
document.querySelector("#cryptoCloseCancel").addEventListener("click", closeCryptoCloseDialog);
els.cryptoCloseDialog.addEventListener("cancel", () => { pendingCryptoCloseId = ""; els.cryptoCloseError.textContent = ""; });

els.holdingsBody.addEventListener("change", (event) => {
  const input = event.target.closest("[data-price-id]");
  if (!input) return;
  const holding = findHolding(input.dataset.priceId);
  if (!holding) return;
  holding.currentPrice = toOptionalNumber(input.value);
  holding.lastUpdated = holding.currentPrice === null ? "" : "手動";
  saveAndRender();
});

els.holdingsBody.addEventListener("click", (event) => {
  const editBtn = event.target.closest("[data-edit-id]");
  if (editBtn) {
    editingHoldingId = editBtn.dataset.editId;
    renderHoldings();
    return;
  }

  const cancelBtn = event.target.closest("[data-edit-cancel-id]");
  if (cancelBtn) {
    editingHoldingId = "";
    renderHoldings();
    return;
  }

  const saveBtn = event.target.closest("[data-edit-save-id]");
  if (saveBtn) {
    const holding = findHolding(saveBtn.dataset.editSaveId);
    const editRow = saveBtn.closest("[data-edit-row]");
    if (!holding || !editRow) return;
    const symbol = normalizeSymbol(editRow.querySelector("[data-edit-field='symbol']").value);
    if (!symbol) {
      setStatus("股號不能空白。");
      return;
    }
    holding.name = editRow.querySelector("[data-edit-field='name']").value.trim();
    holding.symbol = symbol;
    holding.shares = toNumber(editRow.querySelector("[data-edit-field='shares']").value);
    holding.avgCost = toNumber(editRow.querySelector("[data-edit-field='avgCost']").value);
    holding.purchaseDate = parseDateInput(editRow.querySelector("[data-edit-field='purchaseDate']").value) || holding.purchaseDate;
    editingHoldingId = "";
    saveAndRender("已更新股票資料。");
    return;
  }

  const deleteBtn = event.target.closest("[data-delete-id]");
  if (!deleteBtn) return;
  const holding = findHolding(deleteBtn.dataset.deleteId);
  if (!holding) return;
  openTradeDecision("tw", holding);
});

els.usHoldingsBody.addEventListener("change", (event) => {
  const priceInput = event.target.closest("[data-us-price-id]");
  if (!priceInput) return;
  const holding = findUsHolding(priceInput.dataset.usPriceId);
  if (!holding) return;
  holding.currentPrice = toOptionalNumber(priceInput.value);
  holding.lastUpdated = "手動";
  saveAndRender("已更新美股資料。");
});

els.usHoldingsBody.addEventListener("click", (event) => {
  const editBtn = event.target.closest("[data-edit-us-id]");
  if (editBtn) {
    editingUsHoldingId = editBtn.dataset.editUsId;
    renderUsHoldings();
    return;
  }
  const cancelBtn = event.target.closest("[data-edit-us-cancel-id]");
  if (cancelBtn) {
    editingUsHoldingId = "";
    renderUsHoldings();
    return;
  }
  const saveBtn = event.target.closest("[data-edit-us-save-id]");
  if (saveBtn) {
    const holding = findUsHolding(saveBtn.dataset.editUsSaveId);
    const editRow = saveBtn.closest("[data-edit-us-row]");
    if (!holding || !editRow) return;
    holding.symbol = normalizeSymbol(editRow.querySelector("[data-edit-us-field='symbol']").value);
    holding.shares = toNumber(editRow.querySelector("[data-edit-us-field='shares']").value);
    holding.avgCost = toNumber(editRow.querySelector("[data-edit-us-field='avgCost']").value);
    holding.purchaseDate = parseDateInput(editRow.querySelector("[data-edit-us-field='purchaseDate']").value) || holding.purchaseDate;
    editingUsHoldingId = "";
    saveAndRender("已更新美股資料。");
    return;
  }
  const deleteBtn = event.target.closest("[data-delete-us-id]");
  if (!deleteBtn) return;
  const holding = findUsHolding(deleteBtn.dataset.deleteUsId);
  if (!holding) return;
  openTradeDecision("us", holding);
});

els.fundsBody.addEventListener("change", (event) => {
  const valueInput = event.target.closest("[data-fund-value-id]");
  const costInput = event.target.closest("[data-fund-cost-id]");
  if (!valueInput && !costInput) return;
  const fund = findFund(valueInput?.dataset.fundValueId || costInput?.dataset.fundCostId);
  if (!fund) return;
  if (valueInput) fund.currentValue = toOptionalNumber(valueInput.value) ?? 0;
  if (costInput) fund.cost = toOptionalNumber(costInput.value) ?? 0;
  fund.lastUpdated = "手動";
  saveAndRender();
});

els.cryptoCashUsdt.addEventListener("change", () => {
  state.cryptoCashUsdt = Math.max(0, toNumber(els.cryptoCashUsdt.value));
  els.cryptoCashUsdt.value = state.cryptoCashUsdt ? String(state.cryptoCashUsdt) : "";
  saveAndRender("已更新閒置 USDT。");
});
els.cash.addEventListener("change", () => {
  state.cash = toNumber(els.cash.value);
  els.cash.value = state.cash ? String(state.cash) : "";
  saveAndRender("已更新現金水位。");
});

els.usdTwdRate.addEventListener("change", () => {
  state.usdTwdRate = toNumber(els.usdTwdRate.value);
  els.usdTwdRate.value = state.usdTwdRate ? String(state.usdTwdRate) : "";
  saveAndRender("已更新共用台幣匯率。");
});

els.usCashUsd.addEventListener("change", () => {
  state.usCashUsd = toNumber(els.usCashUsd.value);
  els.usCashUsd.value = state.usCashUsd ? String(state.usCashUsd) : "";
  saveAndRender("已更新美股美元現金。");
});

els.fundsBody.addEventListener("click", (event) => {
  const editBtn = event.target.closest("[data-edit-fund-id]");
  if (editBtn) {
    editingFundId = editBtn.dataset.editFundId;
    renderFunds();
    return;
  }

  const cancelBtn = event.target.closest("[data-edit-fund-cancel-id]");
  if (cancelBtn) {
    editingFundId = "";
    renderFunds();
    return;
  }

  const saveBtn = event.target.closest("[data-edit-fund-save-id]");
  if (saveBtn) {
    const fund = findFund(saveBtn.dataset.editFundSaveId);
    const editRow = saveBtn.closest("[data-edit-fund-row]");
    if (!fund || !editRow) return;
    const name = editRow.querySelector("[data-edit-fund-field='name']").value.trim();
    const invalid = [...editRow.querySelectorAll("input")].find(input => !input.checkValidity());
    if (invalid) { invalid.reportValidity(); return; }
    if (!name) {
      setStatus("基金名稱不能空白。");
      return;
    }
    fund.name = name;
    fund.cost = toNumber(editRow.querySelector("[data-edit-fund-field='cost']").value);
    fund.currentValue = toNumber(editRow.querySelector("[data-edit-fund-field='currentValue']").value);
    const netFlow = toOptionalNumber(editRow.querySelector("[data-edit-fund-field='netFlow']").value);
    fund.dailyFlow = {date:dailyPriceDate(), amount:netFlow};
    fund.lastUpdated = "手動";
    editingFundId = "";
    saveAndRender("已更新基金資料。");
    return;
  }

  const deleteBtn = event.target.closest("[data-delete-fund-id]");
  if (!deleteBtn) return;
  const fund = findFund(deleteBtn.dataset.deleteFundId);
  if (!fund) return;
  if (!confirm(`確定刪除 ${fund.name || "這筆基金"}？`)) return;
  const index = state.funds.findIndex((item) => item.id === deleteBtn.dataset.deleteFundId);
  if (index >= 0) {
    state.funds.splice(index, 1);
    if (editingFundId === deleteBtn.dataset.deleteFundId) editingFundId = "";
    saveAndRender("已刪除基金。");
  }
});

els.settleBtn.addEventListener("click", () => {
  state.cryptoCashUsdt = Math.max(0, toNumber(els.cryptoCashUsdt.value));
  state.cash = toNumber(els.cash.value);
  state.usdTwdRate = toNumber(els.usdTwdRate.value);
  state.usCashUsd = toNumber(els.usCashUsd.value);
  if (!state.holdings.length && !state.usHoldings.length && !state.funds.length && !state.cryptoContracts.length && !state.cash && !state.usCashUsd && !state.cryptoCashUsdt) {
    setStatus("請先新增台股、美股、基金、加密貨幣合約或現金水位。");
    return;
  }

  const date = parseDateInput(els.settlementDate.value) || todayISO();
  els.settlementDate.value = formatDateForInput(date);
  let stockTotal = 0;
  let fundTotal = 0;
  let stockCost = 0;
  let usStockTotal = 0;
  let usStockMarketValue = 0;
  let usStockCost = 0;
  let fundCost = 0;
  let cryptoTotal = 0;
  let cryptoCost = 0;
  const prices = {};
  const usPrices = {};
  const fundValues = {};
  const cryptoValues = {};

  for (const input of els.cryptoList.querySelectorAll("[data-crypto-field]")) {
    const contract = findCryptoContract(input.dataset.cryptoId);
    if (!contract) continue;
    const field = input.dataset.cryptoField;
    contract[field] = field === "side"
      ? (input.value === "short" ? "short" : "long")
      : field === "leverage"
        ? Math.max(1, toNumber(input.value))
        : toNumber(input.value);
  }

  for (const input of els.usHoldingsBody.querySelectorAll("[data-us-price-id]")) {
    const holding = findUsHolding(input.dataset.usPriceId);
    if (!holding) continue;
    holding.currentPrice = toOptionalNumber(input.value);
  }

  for (const holding of state.holdings) {
    const price = holding.currentPrice ?? holding.avgCost;
    prices[holding.id] = price;
    holding.currentPrice = price;
    stockTotal += stockBookValue(holding);
    stockCost += holding.shares * holding.avgCost;
  }

  for (const holding of state.usHoldings) {
    const price = holding.currentPrice ?? holding.avgCost;
    const fxRate = state.usdTwdRate || 0;
    usPrices[holding.id] = { price, fxRate };
    holding.currentPrice = price;
    usStockMarketValue += stockBookValue(holding) * fxRate;
    usStockCost += holding.shares * holding.avgCost * fxRate;
  }

  const usCashUsd = toNumber(state.usCashUsd);
  const usCashTwd = usCashUsd * (state.usdTwdRate || 0);
  usStockTotal = usStockMarketValue + usCashTwd;

  for (const fund of state.funds) {
    const value = fund.currentValue ?? 0;
    fundValues[fund.id] = value;
    fund.currentValue = value;
    fundTotal += value;
    fundCost += fund.cost || 0;
  }

  for (const contract of state.cryptoContracts) {
    const position = calculateCryptoPosition(contract);
    cryptoValues[contract.id] = position.currentValueTwd;
    cryptoTotal += position.currentValueTwd;
    cryptoCost += position.costTwd;
  }

  state.currentFundTotal = fundTotal;
  const cryptoCashUsdt = toNumber(state.cryptoCashUsdt);
  const cryptoCashTwd = cryptoCashUsdt * (state.usdTwdRate || 0);
  cryptoTotal += cryptoCashTwd;
  const existingIndex = state.history.findIndex((item) => item.date === date);
  const existingRecord = existingIndex >= 0 ? state.history[existingIndex] : null;
  const note = els.settlementNote.value.trim() || existingRecord?.note || "";
  const cash = toNumber(state.cash);
  const total = stockTotal + usStockTotal + fundTotal + cryptoTotal + cash;
  const cost = stockCost + usStockCost + fundCost + cryptoCost;
  const record = {
    date,
    total,
    stockTotal,
    usStockTotal,
    usStockMarketValue,
    usCashUsd,
    usCashTwd,
    fundTotal,
    cryptoTotal,
    cryptoTotalRecorded: canValueCryptoTotal() && Number.isFinite(cryptoTotal) && cryptoTotal >= 0,
    cash,
    cashRecorded: true,
    stockCost,
    usStockCost,
    fundCost,
    cryptoCost,
    cost,
    cryptoCashUsdt,
    cryptoCashTwd,
    pnl: stockTotal + usStockMarketValue + fundTotal + cryptoTotal - cryptoCashTwd - cost,
    prices,
    usPrices,
    fundValues,
    cryptoValues,
    note,
  };
  if (existingIndex >= 0) {
    state.history[existingIndex] = record;
  } else {
    state.history.push(record);
  }
  state.history.sort((a, b) => a.date.localeCompare(b.date));
  els.settlementNote.value = "";

  saveAndRender(`已記錄 ${date} 的資產總額。`, true);
});

els.exportBtn.addEventListener("click", async () => {
  const fileName = `stock-ledger-${todayISO()}.json`;
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });

  if (navigator.canShare && navigator.share) {
    const file = new File([blob], fileName, { type: "application/json" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: "股票記帳本資料備份" });
        setStatus("資料已匯出。");
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.target = "_blank";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  setStatus("資料已匯出。");
});

els.importBtn.addEventListener("click", () => {
  els.importFile.click();
});

els.importFile.addEventListener("change", async () => {
  const file = els.importFile.files?.[0];
  if (!file) return;

  try {
    const imported = migrateState(JSON.parse(await file.text()));
    if (!confirm("匯入會用備份檔覆蓋目前畫面中的資料，確定要匯入？")) return;
    state.holdings = imported.holdings;
    state.usHoldings = imported.usHoldings;
    state.funds = imported.funds;
    state.cryptoContracts = imported.cryptoContracts;
    state.history = imported.history;
    state.tradeHistory = imported.tradeHistory;
    state.currentFundTotal = imported.currentFundTotal;
    state.cash = imported.cash;
    state.cryptoCashUsdt = imported.cryptoCashUsdt;
    els.cryptoCashUsdt.value = state.cryptoCashUsdt ? String(state.cryptoCashUsdt) : "";
    state.usdTwdRate = imported.usdTwdRate;
    state.usCashUsd = imported.usCashUsd;
    els.cash.value = state.cash ? String(state.cash) : "";
    els.usdTwdRate.value = state.usdTwdRate ? String(state.usdTwdRate) : "";
    els.usCashUsd.value = state.usCashUsd ? String(state.usCashUsd) : "";
    saveAndRender("資料已匯入。");
  } catch {
    setStatus("匯入失敗，請確認檔案是本 app 匯出的 JSON。");
  } finally {
    els.importFile.value = "";
  }
});

[els.tradeBuyDate, els.tradeSellDate, els.tradeShares, els.tradeAverageCost, els.tradeSellPrice, els.tradeFxRate]
  .forEach((input) => input.addEventListener("input", updateTradeDecisionPreview));

els.tradeDecisionForm.addEventListener("submit", (event) => {
  event.preventDefault();
  recordPendingHoldingSale();
});

els.skipTradeBtn.addEventListener("click", () => {
  if (!pendingHoldingSale) return;
  const error = reducePendingHolding(toNumber(els.tradeShares.value));
  if (error) { els.tradeDecisionError.textContent = error; return; }
  closeTradeDecision();
  saveAndRender("已扣除指定股數，未建立交易紀錄。", true);
});

els.cancelTradeBtn.addEventListener("click", closeTradeDecision);
els.tradeDecisionDialog.addEventListener("cancel", () => {
  pendingHoldingSale = null;
  els.tradeDecisionError.textContent = "";
});

els.tradeMarketFilter.addEventListener("change", renderTradeHistory);
els.tradeMonthFilter.addEventListener("change", renderTradeHistory);
els.clearTradeFiltersBtn.addEventListener("click", () => {
  els.tradeMarketFilter.value = "all";
  els.tradeMonthFilter.value = "";
  renderTradeHistory();
});
els.exportTradesBtn.addEventListener("click", exportTradeHistoryExcel);

els.tradeHistoryList.addEventListener("click", (event) => {
  const button = event.target.closest("[data-trade-action]");
  if (!button) return;
  if (button.dataset.tradeAction === "toggle-group") {
    const id = button.dataset.tradeId;
    if (expandedTradeGroups.has(id)) expandedTradeGroups.delete(id);
    else expandedTradeGroups.add(id);
    renderTradeHistory();
    return;
  }
  const trade = findTradeRecord(button.dataset.tradeId);
  if (!trade) return;

  if (button.dataset.tradeAction === "edit") {
    editingTradeId = trade.id;
    els.tradeHistoryDetails.open = true;
    renderTradeHistory();
    return;
  }

  if (button.dataset.tradeAction === "cancel") {
    editingTradeId = "";
    renderTradeHistory();
    return;
  }

  if (button.dataset.tradeAction === "save") {
    const form = button.closest("[data-trade-edit-form]");
    if (!form) return;
    const updated = readTradeEditForm(form, trade);
    if (!updated) return;
    const index = state.tradeHistory.findIndex((item) => item.id === trade.id);
    if (index < 0) return;
    state.tradeHistory[index] = updated;
    editingTradeId = "";
    saveAndRender("已更新交易紀錄。", true);
    return;
  }

  if (button.dataset.tradeAction === "delete") {
    openDeleteTradeDialog(trade);
  }
});

els.tradeHistoryList.addEventListener("submit", (event) => {
  const form = event.target.closest("[data-trade-edit-form]");
  if (!form) return;
  event.preventDefault();
  const trade = findTradeRecord(form.dataset.tradeEditForm);
  if (!trade) return;
  const updated = readTradeEditForm(form, trade);
  if (!updated) return;
  const index = state.tradeHistory.findIndex((item) => item.id === trade.id);
  if (index < 0) return;
  state.tradeHistory[index] = updated;
  editingTradeId = "";
  saveAndRender("已更新交易紀錄。", true);
});

els.confirmDeleteTradeBtn.addEventListener("click", () => {
  const trade = findTradeRecord(pendingTradeDeleteId);
  if (!trade) {
    closeDeleteTradeDialog();
    return;
  }
  state.tradeHistory = state.tradeHistory.filter((item) => item.id !== trade.id);
  if (editingTradeId === trade.id) editingTradeId = "";
  closeDeleteTradeDialog();
  saveAndRender("已刪除交易紀錄；目前持股沒有變動。", true);
});

els.cancelDeleteTradeBtn.addEventListener("click", closeDeleteTradeDialog);
els.deleteTradeDialog.addEventListener("cancel", () => {
  pendingTradeDeleteId = "";
});

els.historyList.addEventListener("click", (event) => {
  const monthToggle = event.target.closest("[data-history-month-toggle]");
  if (monthToggle) {
    const month = monthToggle.dataset.historyMonthToggle;
    if (openHistoryMonths.has(month)) {
      openHistoryMonths.delete(month);
    } else {
      openHistoryMonths.add(month);
    }
    renderHistory();
    return;
  }

  const button = event.target.closest("[data-history-action]");
  if (!button) return;

  const date = button.dataset.historyDate;
  const action = button.dataset.historyAction;
  const record = state.history.find((item) => item.date === date);
  if (!record) return;

  if (action === "toggle-note") {
    const card = button.closest("[data-history-card]");
    const note = card?.querySelector("[data-history-note]");
    if (!note) return;
    const isOpen = note.hidden;
    note.hidden = !isOpen;
    button.setAttribute("aria-expanded", String(isOpen));
    return;
  }

  if (action === "unlock") {
    editingHistoryDate = date;
    openHistoryMonths.add(String(date || "").slice(0, 7));
    renderHistory();
    return;
  }

  if (action === "cancel") {
    editingHistoryDate = "";
    renderHistory();
    return;
  }

  if (action === "delete") {
    if (!confirm(`確定刪除 ${date} 的歷史紀錄？`)) return;
    state.history = state.history.filter((item) => item.date !== date);
    editingHistoryDate = "";
    saveAndRender(`已刪除 ${date} 的歷史紀錄。`);
    return;
  }

  if (action === "save") {
    const card = button.closest("[data-history-card]");
    const nextDate = parseDateInput(card.querySelector("[data-history-field='date']").value) || date;
    if (nextDate !== date && state.history.some((item) => item.date === nextDate)) {
      setStatus(`${nextDate} 已經有紀錄，請先改成其他日期。`);
      return;
    }

    const stockTotal = toNumber(card.querySelector("[data-history-field='stockTotal']").value);
    const usStockTotal = toNumber(card.querySelector("[data-history-field='usStockTotal']").value);
    const fundTotal = toNumber(card.querySelector("[data-history-field='fundTotal']").value);
    const stockCost = toNumber(card.querySelector("[data-history-field='stockCost']").value);
    const usStockCost = toNumber(card.querySelector("[data-history-field='usStockCost']").value);
    const fundCost = toNumber(card.querySelector("[data-history-field='fundCost']").value);
    const cryptoTotalInput = card.querySelector("[data-history-field='cryptoTotal']").value;
    const cryptoTotal = toNumber(cryptoTotalInput);
    const cryptoCost = toNumber(card.querySelector("[data-history-field='cryptoCost']").value);
    const cashInputValue = card.querySelector("[data-history-field='cash']").value;
    const cash = toNumber(cashInputValue);
    const note = card.querySelector("[data-history-field='note']").value.trim();
    record.date = nextDate;
    record.stockTotal = stockTotal;
    record.usStockTotal = usStockTotal;
    record.usStockMarketValue = usStockTotal - toNumber(record.usCashTwd);
    record.fundTotal = fundTotal;
    record.cash = cash;
    record.cashRecorded = cashInputValue !== "";
    record.stockCost = stockCost;
    record.usStockCost = usStockCost;
    record.fundCost = fundCost;
    record.cryptoTotal = cryptoTotal;
    record.cryptoTotalRecorded = hasRecordedCryptoTotal({cryptoTotal:cryptoTotalInput});
    record.cryptoCost = cryptoCost;
    record.total = stockTotal + usStockTotal + fundTotal + cryptoTotal + cash;
    record.cost = stockCost + usStockCost + fundCost + cryptoCost;
    record.pnl = stockTotal + record.usStockMarketValue + fundTotal + cryptoTotal - toNumber(record.cryptoCashTwd) - record.cost;
    record.note = note;
    state.history.sort((a, b) => a.date.localeCompare(b.date));
    editingHistoryDate = "";
    openHistoryMonths.add(String(nextDate || "").slice(0, 7));
    saveAndRender(`已更新 ${nextDate} 的歷史紀錄。`);
  }
});

window.addEventListener("resize", drawCharts);

function render() {
  renderSummary();
  renderHoldings();
  renderUsHoldings();
  renderFunds();
  renderCryptoContracts();
  renderSettlementRows();
  renderHistory();
  renderTradeHistory();
  drawCharts();
}

function renderSummary() {
  const totals = getPortfolioTotals();
  document.querySelectorAll("[data-category-total]").forEach((node) => {
    node.textContent = `目前總值 ${money(totals[node.dataset.categoryTotal])}`;
  });
  document.querySelectorAll("[data-chart-value]").forEach((node) => {
    node.textContent = money(totals[node.dataset.chartValue]);
  });
  const pieTotals = getPieChartTotals(totals);
  document.querySelectorAll("[data-pie-total]").forEach((node) => {
    node.textContent = `目前總值 ${money(pieTotals[node.dataset.pieTotal])}`;
  });
  document.querySelectorAll("[data-us-cash-deduction]").forEach((node) => {
    node.hidden = totals.usCashTwd >= 0;
    node.textContent = node.hidden ? "" : `美元現金扣減 ${money(totals.usCashTwd)}`;
  });
  renderCategoryDailyChanges();
  els.totalValue.textContent = money(totals.value);
  els.cashTotal.textContent = money(totals.cash);
  els.cryptoCashUsdtTotal.textContent = formatNumber(toNumber(state.cryptoCashUsdt));
  els.totalCost.textContent = money(totals.cost);
  els.stockTotal.textContent = money(totals.stockTotal);
  els.stockCost.textContent = money(totals.stockCost);
  els.usStockTotal.textContent = money(totals.usStockTotal);
  els.usStockCost.textContent = money(totals.usStockCost);
  els.fundTotal.textContent = money(totals.fundTotal);
  els.fundCost.textContent = money(totals.fundCost);
  els.cryptoTotal.textContent = money(totals.cryptoTotal);
  els.cryptoCost.textContent = money(totals.cryptoCost);
  els.stockPnl.textContent = signedMoney(totals.stockPnl);
  els.stockPnlPct.textContent = signedPercent(totals.stockPnlPct);
  els.usStockPnl.textContent = signedMoney(totals.usStockPnl);
  els.usStockPnlPct.textContent = signedPercent(totals.usStockPnlPct);
  els.fundPnl.textContent = signedMoney(totals.fundPnl);
  els.fundPnlPct.textContent = signedPercent(totals.fundPnlPct);
  els.cryptoPnl.textContent = signedMoney(totals.cryptoPnl);
  els.cryptoPnlPct.textContent = signedPercent(totals.cryptoPnlPct);
  els.totalPnl.textContent = signedMoney(totals.pnl);
  els.totalPnlPct.textContent = signedPercent(totals.pnlPct);
  els.stockPnl.className = totals.stockPnl >= 0 ? "gain" : "loss";
  els.stockPnlPct.className = totals.stockPnl >= 0 ? "gain" : "loss";
  els.usStockPnl.className = totals.usStockPnl >= 0 ? "gain" : "loss";
  els.usStockPnlPct.className = totals.usStockPnl >= 0 ? "gain" : "loss";
  els.fundPnl.className = totals.fundPnl >= 0 ? "gain" : "loss";
  els.fundPnlPct.className = totals.fundPnl >= 0 ? "gain" : "loss";
  els.cryptoPnl.className = totals.cryptoPnl >= 0 ? "gain" : "loss";
  els.cryptoPnlPct.className = totals.cryptoPnl >= 0 ? "gain" : "loss";
  els.totalPnl.className = totals.pnl >= 0 ? "gain" : "loss";
  els.totalPnlPct.className = totals.pnl >= 0 ? "gain" : "loss";
}

function renderHoldings() {
  els.holdingsBody.innerHTML = "";

  if (!state.holdings.length) {
    els.holdingsBody.append(els.emptyTemplate.content.cloneNode(true));
    return;
  }

  const sortedHoldings = [...state.holdings].sort(compareHoldingsByDisplayName);

  for (const holding of sortedHoldings) {
    const price = holding.currentPrice ?? 0;
    const marketValue = stockBookValue(holding);
    const costValue = holding.shares * holding.avgCost;
    const pnl = marketValue - costValue;
    const pnlPct = costValue ? (pnl / costValue) * 100 : 0;
    const row = document.createElement("tr");
    row.innerHTML = `
      <td>
        <strong>${escapeHTML(holding.name || holding.symbol)}</strong>
        <span class="stock-name">${escapeHTML(stockDisplaySymbol(holding))}</span>
      </td>
      <td class="shares-cell">${formatNumber(holding.shares, 3)}</td>
      <td class="cost-cell">${unitMoney(holding.avgCost)}</td>
      <td class="price-cell">
        <input data-price-id="${holding.id}" type="number" min="0" step="0.01" value="${holding.currentPrice ?? ""}" aria-label="${escapeHTML(holding.symbol)} 現價" />
      </td>
      <td class="amount-cell">${money(costValue)}</td>
      <td class="amount-cell">${money(marketValue)}${dailyChangeMarkup("tw", holding)}</td>
      <td class="pnl-cell ${pnl >= 0 ? "gain" : "loss"}">
        ${signedMoney(pnl)}
        <span class="stock-name">${formatNumber(pnlPct)}%</span>
      </td>
      <td>
        <div class="row-actions">
          <button class="mini-btn" data-edit-id="${escapeHTML(holding.id)}" type="button" aria-label="修改 ${escapeHTML(holding.symbol)}">${editIcon()}</button>
          <button class="mini-btn" data-delete-id="${escapeHTML(holding.id)}" type="button" aria-label="刪除 ${escapeHTML(holding.symbol)}">x</button>
        </div>
      </td>
    `;
    els.holdingsBody.append(row);

    if (editingHoldingId === holding.id) {
      const editRow = document.createElement("tr");
      editRow.className = "edit-holding-row";
      editRow.dataset.editRow = holding.id;
      editRow.innerHTML = `
        <td colspan="8">
          <div class="edit-holding-form">
            <label>
              中文名
              <input data-edit-field="name" autocomplete="off" value="${escapeHTML(holding.name || "")}" />
            </label>
            <label>
              股號
              <input data-edit-field="symbol" autocomplete="off" value="${escapeHTML(holding.symbol || "")}" />
            </label>
            <label>
              張數
              <input data-edit-field="shares" type="number" min="0" step="0.001" value="${holding.shares}" />
            </label>
            <label>
              買入價格
              <input data-edit-field="avgCost" type="number" min="0" step="0.01" value="${holding.avgCost}" />
            </label>
            <label>
              買入日期
              <input data-edit-field="purchaseDate" type="date" value="${escapeHTML(holding.purchaseDate || LEGACY_PURCHASE_DATE)}" />
            </label>
            <button class="primary-btn" data-edit-save-id="${escapeHTML(holding.id)}" type="button">儲存</button>
            <button class="secondary-btn" data-edit-cancel-id="${escapeHTML(holding.id)}" type="button">取消</button>
          </div>
        </td>
      `;
      els.holdingsBody.append(editRow);
    }
  }
}

function renderUsHoldings() {
  els.usHoldingsBody.innerHTML = "";
  if (!state.usHoldings.length) {
    const row = document.createElement("tr");
    row.innerHTML = '<td colspan="8" class="empty-cell">尚未新增美股</td>';
    els.usHoldingsBody.append(row);
    return;
  }

  for (const holding of [...state.usHoldings].sort(compareHoldingsByDisplayName)) {
    const price = holding.currentPrice ?? 0;
    const fxRate = state.usdTwdRate || 0;
    const costValue = holding.shares * holding.avgCost * fxRate;
    const marketValue = stockBookValue(holding) * fxRate;
    const pnl = marketValue - costValue;
    const pnlPct = costValue ? (pnl / costValue) * 100 : 0;
    const row = document.createElement("tr");
    row.innerHTML = `
      <td><strong>${escapeHTML(stockDisplaySymbol(holding))}</strong></td>
      <td class="shares-cell">${formatNumber(holding.shares, 3)}</td>
      <td class="cost-cell">${usdMoney(holding.avgCost)}</td>
      <td class="price-cell"><input data-us-price-id="${escapeHTML(holding.id)}" type="number" min="0" step="0.01" value="${holding.currentPrice ?? ""}" aria-label="${escapeHTML(holding.symbol)} 現價" /></td>
      <td class="amount-cell">${money(costValue)}</td>
      <td class="amount-cell">${money(marketValue)}${dailyChangeMarkup("us", holding)}</td>
      <td class="pnl-cell ${pnl >= 0 ? "gain" : "loss"}">${signedMoney(pnl)}<span class="stock-name">${signedPercent(pnlPct)}</span></td>
      <td><div class="row-actions"><button class="mini-btn" data-edit-us-id="${escapeHTML(holding.id)}" type="button" aria-label="修改 ${escapeHTML(holding.symbol)}">${editIcon()}</button><button class="mini-btn" data-delete-us-id="${escapeHTML(holding.id)}" type="button" aria-label="刪除 ${escapeHTML(holding.symbol)}">x</button></div></td>
    `;
    els.usHoldingsBody.append(row);

    if (editingUsHoldingId === holding.id) {
      const editRow = document.createElement("tr");
      editRow.className = "edit-holding-row";
      editRow.dataset.editUsRow = holding.id;
      editRow.innerHTML = `<td colspan="8"><div class="edit-holding-form us-edit-holding-form">
        <label>代號<input data-edit-us-field="symbol" autocomplete="off" value="${escapeHTML(holding.symbol || "")}" /></label>
        <label>股數<input data-edit-us-field="shares" type="number" min="0" step="0.001" value="${holding.shares}" /></label>
        <label>平均成本 USD<input data-edit-us-field="avgCost" type="number" min="0" step="0.01" value="${holding.avgCost}" /></label>
        <label>買入日期<input data-edit-us-field="purchaseDate" type="date" value="${escapeHTML(holding.purchaseDate || LEGACY_PURCHASE_DATE)}" /></label>
        <button class="primary-btn" data-edit-us-save-id="${escapeHTML(holding.id)}" type="button">儲存</button>
        <button class="secondary-btn" data-edit-us-cancel-id="${escapeHTML(holding.id)}" type="button">取消</button>
      </div></td>`;
      els.usHoldingsBody.append(editRow);
    }
  }
}

function renderFunds() {
  els.fundsBody.innerHTML = "";
  if (!state.funds.length) { els.fundsBody.innerHTML = '<p class="status-text">尚未新增基金</p>'; return; }
  for (const fund of state.funds) {
    const pnl = (fund.currentValue || 0) - (fund.cost || 0);
    const pct = fund.cost ? pnl / fund.cost * 100 : 0;
    const editing = editingFundId === fund.id;
    const date = dailyPriceDate();
    const flowInput = fund.dailyFlow?.date === date ? getFundDailyFlow(fund, date) ?? "" : 0;
    const card = document.createElement("details");
    card.className = "crypto-card fund-card";
    card.open = openFundCards.has(fund.id) || editing;
    card.innerHTML = `
      <summary class="crypto-card-toggle"><strong>${escapeHTML(fund.name)}</strong><span class="crypto-card-toggle-pnl ${pnl >= 0 ? "gain" : "loss"}"><span>${signedMoney(pnl)}</span><span>${signedPercent(pct)}</span></span></summary>
      <div class="crypto-card-content" data-edit-fund-row>
        ${editing ? `<label>基金名稱<input data-edit-fund-field="name" value="${escapeHTML(fund.name)}" required /></label>` : ""}
        <div class="fund-card-fields">
          <label>成本${editing ? `<input data-edit-fund-field="cost" type="number" min="0" step="any" required value="${fund.cost}" />` : `<strong>${money(fund.cost)}</strong>`}</label>
          <label>目前總額${editing ? `<input data-edit-fund-field="currentValue" type="number" min="0" step="any" required value="${fund.currentValue}" />` : `<span class="fund-current-line"><strong>${money(fund.currentValue)}</strong>${dailyChangeMarkup("fund", fund)}</span>`}</label>
        </div>
        ${editing ? `<label>今日申贖淨額（台幣）<input data-edit-fund-field="netFlow" type="number" step="any" value="${flowInput}" aria-describedby="fund-flow-help" /><small id="fund-flow-help">只改成本或更新市值填 0；申購填正數、贖回填負數，填今日累計淨額。不確定可留空。</small></label>` : ""}
        <div class="card-edit-actions">
          ${editing ? `<button type="button" class="secondary-btn" data-edit-fund-save-id="${escapeHTML(fund.id)}">儲存</button><button type="button" class="secondary-btn" data-edit-fund-cancel-id="${escapeHTML(fund.id)}">取消</button>` : `<button type="button" class="secondary-btn" data-edit-fund-id="${escapeHTML(fund.id)}">修改</button><button type="button" class="mini-btn" data-delete-fund-id="${escapeHTML(fund.id)}" aria-label="刪除 ${escapeHTML(fund.name)}">x</button>`}
        </div>
      </div>`;
    card.addEventListener("toggle", () => { if (card.open) openFundCards.add(fund.id); else openFundCards.delete(fund.id); });
    els.fundsBody.append(card);
  }
}

function renderCryptoContracts() {
  els.cryptoList.innerHTML = "";

  if (!state.cryptoContracts.length) {
    const empty = document.createElement("p");
    empty.className = "status-text";
    empty.textContent = "尚未新增加密貨幣合約";
    els.cryptoList.append(empty);
    return;
  }

  for (const contract of state.cryptoContracts) {
    const position = calculateCryptoPosition(contract);
    const baseAsset = getCryptoBaseAsset(contract.name);
    const card = document.createElement("details");
    card.className = "crypto-card";
    card.open = openCryptoCards.has(contract.id);
    card.innerHTML = `
      <summary class="crypto-card-toggle">
        <span class="crypto-card-identity">
          <strong>${escapeHTML(contract.name)}</strong>
          <span class="crypto-direction ${contract.side === "short" ? "is-short" : "is-long"}" aria-label="${contract.side === "short" ? "做空" : "做多"}" title="${contract.side === "short" ? "做空" : "做多"}">${contract.side === "short" ? "空" : "多"}</span>
        </span>
        <span class="crypto-card-toggle-pnl ${position.pnlTwd >= 0 ? "gain" : "loss"}">
          <span>${signedMoney(position.pnlTwd)}</span>
          <span>${signedPercent(position.pnlPct)}</span>
        </span>
      </summary>
      <div class="crypto-card-content">
      <div class="crypto-card-fields">
      <label>
        方向
        <select data-crypto-id="${escapeHTML(contract.id)}" data-crypto-field="side">
          <option value="long"${contract.side === "long" ? " selected" : ""}>做多</option>
          <option value="short"${contract.side === "short" ? " selected" : ""}>做空</option>
        </select>
      </label>
      <label>
        合約倍數
        <input data-crypto-id="${escapeHTML(contract.id)}" data-crypto-field="leverage" type="number" min="1" step="1" value="${contract.leverage}" />
      </label>
      <label>
        保證金 USDT
        <input data-crypto-id="${escapeHTML(contract.id)}" data-crypto-field="marginUsdt" type="number" min="0" step="0.01" value="${contract.marginUsdt}" />
      </label>
      <label>
        ${escapeHTML(baseAsset)}持倉數量
        <input data-crypto-id="${escapeHTML(contract.id)}" data-crypto-field="quantity" type="number" min="0" step="0.000001" value="${contract.quantity}" />
      </label>
      <div class="crypto-price-fields">
      <label>
        開倉價
        <input data-crypto-id="${escapeHTML(contract.id)}" data-crypto-field="entryPrice" type="number" min="0" step="0.01" value="${contract.entryPrice}" />
      </label>
      <label>
        目前價
        <input data-crypto-id="${escapeHTML(contract.id)}" data-crypto-field="currentPrice" type="number" min="0" step="0.01" value="${contract.currentPrice}" />
      </label>
      <label>強平價<input data-crypto-field="liquidationPrice" type="number" min="0" step="any" value="${contract.liquidationPrice ?? ""}" placeholder="未設定" /></label>
      </div>
      </div>
      <div class="crypto-position-details">
        <span>開倉部位 <strong>${formatNumber(position.notionalUsdt, 2)}</strong></span>
        <span>未實現損益 <strong class="${position.pnlUsdt >= 0 ? "gain" : "loss"}">${signedNumber(position.pnlUsdt, 2)}</strong></span>
        <span>目前權益 <strong>${formatNumber(position.equityUsdt, 2)}</strong></span>
      </div>
      <div class="crypto-card-bottom">
        <div class="crypto-card-metrics">
          <div class="crypto-cost-metric">
            <span class="crypto-pnl-label">成本</span>
            <span>${money(position.costTwd)}</span>
          </div>
          ${dailyChangeMarkup("crypto", contract)}
        </div>
        <div class="fund-bottom-line">
          <div class="row-actions">
            <button class="mini-btn" data-delete-crypto-id="${escapeHTML(contract.id)}" type="button" aria-label="刪除 ${escapeHTML(contract.name)}">x</button>
          </div>
        </div>
      </div>
      </div>
    `;
    const editing = editingCryptoId === contract.id;
    card.querySelectorAll("[data-crypto-field]").forEach(input => {
      if (editing) return;
      const value = document.createElement("strong");
      value.className = "contract-readonly-value";
      value.textContent = input.tagName === "SELECT" ? input.options[input.selectedIndex].text : (input.value || "未設定");
      input.replaceWith(value);
    });
    const actions = card.querySelector(".row-actions");
    actions.innerHTML = editing
      ? '<button type="button" class="secondary-btn" data-save-crypto="' + escapeHTML(contract.id) + '">儲存</button><button type="button" class="secondary-btn" data-cancel-crypto>取消</button>'
      : '<button type="button" class="secondary-btn" data-edit-crypto="' + escapeHTML(contract.id) + '">修改</button>' + actions.innerHTML;
    actions.classList.add("card-edit-actions");
    if (refreshingAllCrypto || refreshingCryptoIds.has(contract.id)) actions.querySelectorAll("button").forEach(button => { button.disabled = true; });
    const message = cryptoRefreshMessages.get(contract.id);
    if (message) {
      const status = document.createElement("small");
      status.className = "crypto-refresh-status";
      status.setAttribute("role", "status");
      status.textContent = message;
      card.querySelector(".crypto-card-content").append(status);
    }
    if (editing) card.open = true;
    card.addEventListener("toggle", () => {
      if (card.open) openCryptoCards.add(contract.id);
      else openCryptoCards.delete(contract.id);
    });
    els.cryptoList.append(card);
  }
}

function renderSettlementRows() {
  els.settlementRows.innerHTML = "";

  if (!state.holdings.length && !state.usHoldings.length && !state.funds.length && !state.cryptoContracts.length && !state.cash && !state.usCashUsd && !state.cryptoCashUsdt) {
    const empty = document.createElement("p");
    empty.className = "status-text";
    empty.textContent = "尚未新增台股、美股、基金、加密貨幣合約或現金水位";
    els.settlementRows.append(empty);
    return;
  }

  const totals = getPortfolioTotals();
  const summary = document.createElement("div");
  summary.className = "settlement-summary";
  summary.innerHTML = `
    <div>
      <span>現金</span>
      <strong>${money(totals.cash)}</strong>
    </div>
    <div>
      <span>台灣股市</span>
      <strong>${money(totals.stockTotal)}</strong>
    </div>
    <div>
      <span>基金</span>
      <strong>${money(totals.fundTotal)}</strong>
    </div>
    <div>
      <span>加密</span>
      <strong>${money(totals.cryptoTotal)}</strong>
    </div>
    <div>
      <span>美國股市</span>
      <strong>${money(totals.usStockTotal)}</strong>
    </div>
    <div>
      <span>損益</span>
      <strong class="${totals.pnl >= 0 ? "gain" : "loss"}">${signedMoney(totals.pnl)}</strong>
    </div>
  `;
  els.settlementRows.append(summary);
}

function getTradeDialogPlacement() {
  let left = 0, top = 0, right = window.innerWidth, bottom = window.innerHeight;
  let current = window, offsetX = 0, offsetY = 0;
  // A content-height iframe can be thousands of pixels tall. Intersect all
  // readable ancestor viewports, not just the equally tall bridge iframe.
  try {
    while (current.parent !== current && current.frameElement) {
      const rect = current.frameElement.getBoundingClientRect();
      offsetX += rect.left;
      offsetY += rect.top;
      current = current.parent;
      const viewport = current.visualViewport;
      const x = (viewport?.offsetLeft || 0) - offsetX;
      const y = (viewport?.offsetTop || 0) - offsetY;
      left = Math.max(left, x);
      top = Math.max(top, y);
      right = Math.min(right, x + (viewport?.width || current.innerWidth));
      bottom = Math.min(bottom, y + (viewport?.height || current.innerHeight));
    }
  } catch { /* Cross-origin ancestors cannot be inspected. */ }
  return {centerX: (left + right) / 2, centerY: (top + bottom) / 2,
    visibleHeight: Math.max(160, bottom - top)};
}
function positionTradeDialog(dialog) {
  const placement = getTradeDialogPlacement();
  dialog.style.setProperty("--trade-dialog-center-x", `${placement.centerX}px`);
  dialog.style.setProperty("--trade-dialog-center-y", `${placement.centerY}px`);
  dialog.style.setProperty("--trade-dialog-max-height", `${Math.max(160, placement.visibleHeight - 28)}px`);
}

function showTradeDialog(dialog) {
  if (activeTradeDialogCleanup) activeTradeDialogCleanup();
  const updatePosition = () => positionTradeDialog(dialog);
  const parentWindow = (() => {
    try {
      let parent = window;
      while (parent.parent !== parent && parent.parent.document) parent = parent.parent;
      return parent !== window ? parent : null;
    } catch {
      return null;
    }
  })();
  const parentViewport = (() => {
    try {
      return parentWindow?.visualViewport || null;
    } catch {
      return null;
    }
  })();

  updatePosition();
  if (!dialog.open) dialog.showModal();
  updatePosition();
  dialog.scrollTop = 0;

  window.addEventListener("resize", updatePosition);
  window.addEventListener("scroll", updatePosition, { passive: true });
  window.visualViewport?.addEventListener("resize", updatePosition);
  window.visualViewport?.addEventListener("scroll", updatePosition);
  parentWindow?.addEventListener("resize", updatePosition);
  parentWindow?.addEventListener("scroll", updatePosition, { passive: true });
  parentViewport?.addEventListener("resize", updatePosition);
  parentViewport?.addEventListener("scroll", updatePosition);

  const cleanup = () => {
    window.removeEventListener("resize", updatePosition);
    window.removeEventListener("scroll", updatePosition);
    window.visualViewport?.removeEventListener("resize", updatePosition);
    window.visualViewport?.removeEventListener("scroll", updatePosition);
    parentWindow?.removeEventListener("resize", updatePosition);
    parentWindow?.removeEventListener("scroll", updatePosition);
    parentViewport?.removeEventListener("resize", updatePosition);
    parentViewport?.removeEventListener("scroll", updatePosition);
    dialog.removeEventListener("close", cleanup);
    if (activeTradeDialogCleanup === cleanup) activeTradeDialogCleanup = null;
  };
  activeTradeDialogCleanup = cleanup;
  dialog.addEventListener("close", cleanup, { once: true });
  window.requestAnimationFrame(() => {
    updatePosition();
    dialog.focus({ preventScroll: true });
  });
}

function openTradeDecision(market, holding) {
  pendingHoldingSale = { market, holdingId: holding.id, side: holding.side };
  const isUs = market === "us";
  els.tradeDecisionStock.textContent = getTradeDisplayLabel({ market, ...holding });
  els.tradeBuyDate.value = tradeDate(holding.purchaseDate || LEGACY_PURCHASE_DATE);
  els.tradeSellDate.value = tradeDate(todayISO());
  els.tradeShares.value = String(holding.shares || "");
  els.tradeShares.max = String(holding.shares);
  els.tradeShares.title = "目前持有 " + holding.shares + " 股；填入本次賣出股數，剩餘持股會保留。";
  els.tradeAverageCost.value = String(holding.avgCost ?? "");
  els.tradeSellPrice.value = String(holding.currentPrice ?? holding.avgCost ?? "");
  els.tradeFxRate.value = String(isUs ? (state.usdTwdRate || "") : 1);
  els.tradeFxRateField.hidden = !isUs;
  els.tradeFxRate.disabled = !isUs;
  els.tradeFxRate.required = isUs;
  els.tradeAverageCostLabel.textContent = isUs ? "平均成本 USD" : "平均成本";
  els.tradeSellPriceLabel.textContent = isUs ? "賣出價格 USD" : "賣出價格";
  els.tradeDecisionError.textContent = "";
  updateTradeDecisionPreview();
  showTradeDialog(els.tradeDecisionDialog);
}

function closeTradeDecision() {
  pendingHoldingSale = null;
  els.tradeDecisionError.textContent = "";
  if (els.tradeDecisionDialog.open) els.tradeDecisionDialog.close();
}

function getTradeDecisionValues() {
  return {
    side: pendingHoldingSale?.side || "long",
    buyDate: parseDateInput(els.tradeBuyDate.value),
    sellDate: parseDateInput(els.tradeSellDate.value),
    shares: toNumber(els.tradeShares.value),
    avgCost: toNumber(els.tradeAverageCost.value),
    sellPrice: toNumber(els.tradeSellPrice.value),
    fxRate: pendingHoldingSale?.market === "us" ? toNumber(els.tradeFxRate.value) : 1,
  };
}

function updateTradeDecisionPreview() {
  const market = pendingHoldingSale?.market || "tw";
  const values = getTradeDecisionValues();
  const calculations = calculateTradeValues(market, values.shares, values.avgCost, values.sellPrice, values.fxRate, values.side);
  els.tradePreviewCost.textContent = money(calculations.costTwd);
  els.tradePreviewProceeds.textContent = money(calculations.proceedsTwd);
  els.tradePreviewPnl.textContent = signedMoney(calculations.pnlTwd);
  els.tradePreviewPnlPct.textContent = signedPercent(calculations.pnlPct);
  els.tradePreviewPnl.className = calculations.pnlTwd >= 0 ? "gain" : "loss";
  els.tradePreviewPnlPct.className = calculations.pnlTwd >= 0 ? "gain" : "loss";
}

function recordPendingHoldingSale() {
  if (!pendingHoldingSale) return;
  const holding = pendingHoldingSale.market === "us"
    ? findUsHolding(pendingHoldingSale.holdingId)
    : findHolding(pendingHoldingSale.holdingId);
  if (!holding) {
    els.tradeDecisionError.textContent = "找不到這筆持股，請關閉後重試。";
    return;
  }

  const values = getTradeDecisionValues();
  const error = validateTradeValues(pendingHoldingSale.market, values);
  if (error) {
    els.tradeDecisionError.textContent = error;
    return;
  }

  if (!Number.isFinite(values.shares) || values.shares > holding.shares) {
    els.tradeDecisionError.textContent = "賣出股數不可超過目前持有的 " + holding.shares + " 股。";
    return;
  }

  const trade = createTradeRecord({
    market: pendingHoldingSale.market,
    symbol: holding.symbol,
    name: holding.name || "",
    ...values,
  });
  const reductionError = reducePendingHolding(values.shares);
  if (reductionError) { els.tradeDecisionError.textContent = reductionError; return; }
  state.tradeHistory.push(trade);
  closeTradeDecision();
  els.tradeHistoryDetails.open = true;
  saveAndRender("已建立賣出紀錄，剩餘持股已保留；全數賣出則移除持股。", true);
}

function reducePendingHolding(shares) {
  if (!pendingHoldingSale) return "沒有待處理的持股。";
  const holding = pendingHoldingSale.market === "us" ? findUsHolding(pendingHoldingSale.holdingId) : findHolding(pendingHoldingSale.holdingId);
  if (!holding) return "找不到這筆持股，請關閉後重試。";
  if (!Number.isFinite(shares) || shares <= 0 || shares > holding.shares) return "股數必須大於 0，且不可超過目前持有的 " + holding.shares + " 股。";
  if (shares === holding.shares) removePendingHolding();
  else holding.shares = Number((holding.shares - shares).toPrecision(15));
  return "";
}

function removePendingHolding() {
  if (!pendingHoldingSale) return;
  const { market, holdingId } = pendingHoldingSale;
  if (market === "us") {
    state.usHoldings = state.usHoldings.filter((item) => item.id !== holdingId);
    if (editingUsHoldingId === holdingId) editingUsHoldingId = "";
  } else {
    state.holdings = state.holdings.filter((item) => item.id !== holdingId);
    if (editingHoldingId === holdingId) editingHoldingId = "";
  }
}

function validateTradeValues(market, values) {
  if (!values.buyDate || !values.sellDate) return "請確認買入日期與賣出日期。";
  if (values.sellDate < values.buyDate) return "賣出日期不能早於買入日期。";
  if (!(values.shares > 0)) return "股數必須大於 0。";
  if (values.avgCost < 0 || values.sellPrice < 0) return "成本與賣出價格不能小於 0。";
  if (market === "us" && !(values.fxRate > 0)) return "美股交易請填寫有效的賣出匯率。";
  return "";
}

function calculateTradeValues(market, shares, avgCost, sellPrice, fxRate, side = "long") {
  const safeShares = Math.max(0, toNumber(shares));
  const safeAverageCost = Math.max(0, toNumber(avgCost));
  const safeSellPrice = Math.max(0, toNumber(sellPrice));
  const safeFxRate = market === "us" ? Math.max(0, toNumber(fxRate)) : 1;
  const costNative = safeShares * safeAverageCost;
  const proceedsNative = safeShares * safeSellPrice;
  const pnlNative = (proceedsNative - costNative) * (side === "short" ? -1 : 1);
  const costTwd = costNative * safeFxRate;
  const proceedsTwd = proceedsNative * safeFxRate;
  const pnlTwd = pnlNative * safeFxRate;
  const pnlPct = costNative ? (pnlNative / costNative) * 100 : 0;
  return { costNative, proceedsNative, pnlNative, costTwd, proceedsTwd, pnlTwd, pnlPct };
}

function createTradeRecord(values) {
  const market = values.market === "us" ? "us" : "tw";
  const calculations = calculateTradeValues(market, values.shares, values.avgCost, values.sellPrice, values.fxRate, values.side);
  return {
    id: values.id || crypto.randomUUID(),
    market,
    symbol: normalizeSymbol(String(values.symbol || "")),
    side: values.side === "short" ? "short" : "long",
    name: String(values.name || "").trim(),
    buyDate: parseDateInput(values.buyDate) || LEGACY_PURCHASE_DATE,
    sellDate: parseDateInput(values.sellDate) || todayISO(),
    shares: Math.max(0, toNumber(values.shares)),
    avgCost: Math.max(0, toNumber(values.avgCost)),
    sellPrice: Math.max(0, toNumber(values.sellPrice)),
    fxRate: market === "us" ? Math.max(0, toNumber(values.fxRate)) : 1,
    currency: market === "us" ? "USD" : "TWD",
    ...calculations,
    recordedAt: String(values.recordedAt || new Date().toISOString()),
  };
}

function parseCryptoTradeCashflow(value) {
  const text = String(value ?? "").normalize("NFKC").trim().replace(/^−/, "-");
  if (!text) return 0;
  return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text) ? Number(text) : NaN;
}

function createCryptoTradeRecord(values) {
  const quantity = Math.max(0, toNumber(values.shares ?? values.quantity));
  const avgCost = Math.max(0, toNumber(values.avgCost ?? values.entryPrice));
  const sellPrice = Math.max(0, toNumber(values.sellPrice));
  const marginUsdt = Math.max(0, toNumber(values.marginUsdt));
  const fxRate = Math.max(0, toNumber(values.fxRate));
  const tradingPnl = Math.max(-marginUsdt, quantity * (sellPrice - avgCost) * (values.side === "short" ? -1 : 1));
  const cashflowUsdt = toNumber(values.cashflowUsdt);
  // The margin floor applies to the position, not a separate fee or funding flow.
  const pnlNative = tradingPnl + cashflowUsdt;
  const proceedsNative = marginUsdt + tradingPnl;
  const costTwd = marginUsdt * fxRate;
  const pnlTwd = pnlNative * fxRate;
  return {
    id: values.id || crypto.randomUUID(), market: "crypto", symbol: normalizeSymbol(String(values.symbol || "")),
    name: "", side: values.side === "short" ? "short" : "long",
    buyDate: parseDateInput(values.buyDate) || LEGACY_PURCHASE_DATE,
    sellDate: parseDateInput(values.sellDate) || todayISO(),
    shares: quantity, avgCost, sellPrice, marginUsdt, cashflowUsdt, cashflowTwd:cashflowUsdt * fxRate,
    leverage: Math.max(1, toNumber(values.leverage)), fxRate, currency: "USDT",
    costNative: marginUsdt, proceedsNative, pnlNative,
    costTwd, proceedsTwd: proceedsNative * fxRate, pnlTwd,
    pnlPct: marginUsdt ? (pnlNative / marginUsdt) * 100 : 0,
    recordedAt: String(values.recordedAt || new Date().toISOString()),
  };
}

function validateCryptoCloseValues(values) {
  if (!values.symbol) return "請填寫合約名稱。";
  if (!values.buyDate || !values.sellDate) return "請確認開倉與平倉日期。";
  if (values.sellDate < values.buyDate) return "平倉日期不能早於開倉日期。";
  if (!(values.shares > 0)) return "持倉數量必須大於 0。";
  if (!(values.marginUsdt > 0)) return "保證金必須大於 0。";
  if (values.avgCost < 0 || !Number.isFinite(values.avgCost)) return "請填寫有效的開倉價。";
  if (values.sellPrice < 0 || !Number.isFinite(values.sellPrice)) return "請填寫有效的平倉價。";
  if (!(values.fxRate > 0)) return "請填寫有效的台幣匯率。";
  if (values.cashflowUsdt !== undefined && !Number.isFinite(values.cashflowUsdt)) return "手續費／資金流水請填正負數字，或留空。";
  return "";
}

function openCryptoCloseDialog(contract) {
  pendingCryptoCloseId = contract.id;
  els.cryptoCloseName.textContent = `${contract.name} · ${contract.side === "short" ? "做空" : "做多"} · ${formatNumber(contract.quantity, 6)} ${getCryptoBaseAsset(contract.name)}`;
  els.cryptoCloseOpenDate.value = tradeDate(contract.openDate || todayISO());
  els.cryptoCloseDate.value = tradeDate(todayISO());
  els.cryptoClosePrice.value = contract.currentPrice;
  els.cryptoCloseFxRate.value = state.usdTwdRate || "";
  els.cryptoCloseCashflow.value = "";
  els.cryptoCloseError.textContent = "";
  renderCryptoClosePreview();
  showTradeDialog(els.cryptoCloseDialog);
}

function closeCryptoCloseDialog() {
  pendingCryptoCloseId = "";
  els.cryptoCloseError.textContent = "";
  if (els.cryptoCloseDialog.open) els.cryptoCloseDialog.close();
}

function readCryptoCloseValues(contract) {
  return {
    symbol: contract.name, side: contract.side, leverage: contract.leverage,
    shares: contract.quantity, avgCost: contract.entryPrice, marginUsdt: contract.marginUsdt,
    buyDate: parseDateInput(els.cryptoCloseOpenDate.value), sellDate: parseDateInput(els.cryptoCloseDate.value),
    sellPrice: els.cryptoClosePrice.value === "" ? NaN : Number(els.cryptoClosePrice.value),
    fxRate: els.cryptoCloseFxRate.value === "" ? NaN : Number(els.cryptoCloseFxRate.value),
    cashflowUsdt: parseCryptoTradeCashflow(els.cryptoCloseCashflow.value),
  };
}

function renderCryptoClosePreview() {
  const contract = findCryptoContract(pendingCryptoCloseId);
  if (!contract) return;
  const values = readCryptoCloseValues(contract);
  const trade = createCryptoTradeRecord(values);
  els.cryptoCloseCost.textContent = money(trade.costTwd);
  els.cryptoCloseProceeds.textContent = money(trade.proceedsTwd);
  const validCashflow = Number.isFinite(values.cashflowUsdt);
  els.cryptoClosePnl.textContent = validCashflow ? signedMoney(trade.pnlTwd) : "—";
  els.cryptoClosePnlPct.textContent = validCashflow ? signedPercent(trade.pnlPct) : "—";
  els.cryptoClosePnl.className = validCashflow ? (trade.pnlTwd >= 0 ? "gain" : "loss") : "";
  els.cryptoClosePnlPct.className = els.cryptoClosePnl.className;
}

function removePendingCryptoContract() {
  if (!pendingCryptoCloseId) return;
  openCryptoCards.delete(pendingCryptoCloseId);
  if (editingCryptoId === pendingCryptoCloseId) editingCryptoId = "";
  state.cryptoContracts = state.cryptoContracts.filter((item) => item.id !== pendingCryptoCloseId);
}

function renderTradeHistory() {
  const allTrades = aggregateTradeRecords(state.tradeHistory);
  const totalCost = allTrades.reduce((sum, trade) => sum + trade.costTwd, 0);
  const totalPnl = allTrades.reduce((sum, trade) => sum + trade.pnlTwd, 0);
  const totalPnlPct = totalCost ? (totalPnl / totalCost) * 100 : 0;
  els.tradeHistorySummary.textContent = allTrades.length
    ? `${allTrades.length} 筆 · ${signedMoney(totalPnl)} · ${signedPercent(totalPnlPct)}`
    : "尚無交易紀錄";
  els.tradeHistorySummary.className = "trade-history-summary" + (allTrades.length ? (totalPnl >= 0 ? " gain" : " loss") : "");
  els.exportTradesBtn.disabled = allTrades.length === 0;

  const marketFilter = els.tradeMarketFilter.value || "all";
  const monthFilter = els.tradeMonthFilter.value || "";
  const visibleTrades = allTrades.filter((trade) =>
    (marketFilter === "all" || trade.market === marketFilter)
    && (!monthFilter || trade.sellDate.startsWith(monthFilter))
  );
  els.tradeHistoryList.parentElement?.classList.toggle("has-crypto-trades", visibleTrades.some(trade => trade.market === "crypto"));
  els.tradeFilterStats.textContent = formatTradeFilterStats(visibleTrades);
  els.tradeFilterStats.innerHTML = formatTradeFilterStatsMarkup(visibleTrades);

  els.tradeHistoryList.innerHTML = "";
  if (!visibleTrades.length) {
    const empty = document.createElement("p");
    empty.className = "trade-record-empty";
    empty.textContent = allTrades.length ? "目前篩選條件沒有交易紀錄。" : "刪除持股並選擇「是，紀錄」後，交易會顯示在這裡。";
    els.tradeHistoryList.append(empty);
    return;
  }

  for (const trade of visibleTrades) {
    const record = document.createElement("article");
    record.className = "trade-record";
    record.dataset.tradeRecord = trade.id;
    if (trade.sourceIds.length > 1) {
      record.classList.add("trade-record-group");
      record.innerHTML = renderTradeRecord(trade);
    } else if (editingTradeId === trade.id) {
      record.classList.add("is-editing");
      record.innerHTML = renderTradeEditForm(trade);
    } else {
      record.innerHTML = renderTradeRecord(trade);
    }
    els.tradeHistoryList.append(record);
    if (trade.sourceIds.length > 1 && expandedTradeGroups.has(trade.id)) {
      for (const sourceId of trade.sourceIds) {
        const original = findTradeRecord(sourceId);
        if (!original) continue;
        const detail = document.createElement("article");
        detail.className = "trade-record trade-record-group-detail";
        detail.dataset.tradeRecord = original.id;
        if (editingTradeId === original.id) {
          detail.classList.add("is-editing");
          detail.innerHTML = renderTradeEditForm(original);
        } else detail.innerHTML = renderTradeRecord(original);
        els.tradeHistoryList.append(detail);
      }
    }
  }
}

function aggregateTradeRecords(trades) {
  const groups = new Map();
  const ordered = [...trades].sort(compareTradeRecords);
  const namesBySymbol = new Map();
  for (const trade of ordered) {
    const side = trade.side === "short" ? "short" : "long";
    const name = tradeGroupName(trade);
    if (!name) continue;
    const symbolKey = `${trade.market}|${trade.sellDate}|${side}|${tradeGroupSymbol(trade)}`;
    if (!namesBySymbol.has(symbolKey)) namesBySymbol.set(symbolKey, new Set());
    namesBySymbol.get(symbolKey).add(name);
  }
  for (const trade of ordered) {
    const side = trade.side === "short" ? "short" : "long";
    const symbol = tradeGroupSymbol(trade);
    const symbolKey = `${trade.market}|${trade.sellDate}|${side}|${symbol}`;
    const possibleNames = namesBySymbol.get(symbolKey);
    const name = tradeGroupName(trade) || (possibleNames?.size === 1 ? [...possibleNames][0] : "");
    const key = `${trade.market}|${trade.sellDate}|${side}|${name ? `name:${name}` : `symbol:${symbol}`}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  }
  return [...groups.values()].map((items) => {
    if (items.length === 1) return {...items[0], sourceIds: [items[0].id]};
    const first = items[0];
    const sum = (field) => items.reduce((total, item) => total + toNumber(item[field]), 0);
    const shares = sum("shares");
    const costNative = sum("costNative");
    const costTwd = sum("costTwd");
    const pnlTwd = sum("pnlTwd");
    const namedTrade = items.find((item) => String(item.name || "").trim()) || first;
    return {
      ...first,
      name: first.market === "tw" ? tradeCompanyName(namedTrade) : namedTrade.name,
      sourceIds: items.map((item) => item.id),
      symbols: [...new Set(items.map((item) => tradeGroupSymbol(item)))].sort(),
      buyDate: items.map((item) => item.buyDate).sort()[0],
      buyDateEnd: items.map((item) => item.buyDate).sort().at(-1),
      holdingDaysValue: shares ? items.reduce((total, item) => total + holdingDays(item) * item.shares, 0) / shares : 0,
      shares,
      ...(first.market === "crypto" ? {cashflowUsdt:sum("cashflowUsdt"), cashflowTwd:sum("cashflowTwd")} : {}),
      avgCost: shares ? items.reduce((total, item) => total + item.avgCost * item.shares, 0) / shares : 0,
      sellPrice: shares ? items.reduce((total, item) => total + item.sellPrice * item.shares, 0) / shares : 0,
      fxRate: costNative ? costTwd / costNative : first.fxRate,
      costNative,
      proceedsNative: sum("proceedsNative"),
      pnlNative: sum("pnlNative"),
      costTwd,
      proceedsTwd: sum("proceedsTwd"),
      pnlTwd,
      pnlPct: costTwd ? pnlTwd / costTwd * 100 : 0,
    };
  }).sort(compareTradeRecords);
}

function tradeGroupName(trade) {
  return tradeCompanyName(trade).toUpperCase();
}

function tradeCompanyName(trade) {
  const name = String(trade.name || "").normalize("NFKC").replace(/\s+/g, "");
  if (trade.market !== "tw") return name;
  // Remove a warrant's broker and series suffix, not broker words inside a company name.
  const warrant = name.match(/^(.+?)(?:中國信託|華南永昌|第一金|元大|凱基|群益|富邦|國泰|永豐|統一|兆豐|台新|元富|中信|玉山|日盛|康和|宏遠)[A-Z]*\d[A-Z0-9]*.*$/i);
  return warrant ? warrant[1] : name;
}

function tradeGroupSymbol(trade) {
  let symbol = String(trade.symbol || "").normalize("NFKC").trim().toUpperCase().replace(/\s*\((SHORT|LONG)\)$/, "");
  if (trade.market === "tw") symbol = symbol.replace(/\.(TW|TWO)$/, "");
  if (trade.market === "us") symbol = symbol.replace(/^US\./, "");
  if (trade.market === "crypto") symbol = symbol.replace(/[\s/\-]/g, "");
  return symbol;
}

function formatTradeFilterStats(trades) {
  if (!trades.length) return "勝率 —（0／0） · 平均獲利率 —";
  const wins = trades.filter((trade) => trade.pnlTwd > 0).length;
  const winRate = (wins / trades.length * 100).toFixed(2);
  const average = trades.reduce((sum, trade) => sum + toNumber(trade.pnlPct), 0) / trades.length;
  const averageText = `${average > 0 ? "+" : ""}${average.toFixed(2)}%`;
  return `勝率 ${winRate}%（${wins}／${trades.length}） · 平均獲利率 ${averageText}`;
}

function formatTradeFilterStatsMarkup(trades) {
  const text = formatTradeFilterStats(trades);
  if (!trades.length) return escapeHTML(text);
  const [winRate, averageLabel] = text.split(" · ");
  const average = trades.reduce((sum, trade) => sum + toNumber(trade.pnlPct), 0) / trades.length;
  return `${escapeHTML(winRate)} · <span class="${average >= 0 ? "gain" : "loss"}">${escapeHTML(averageLabel)}</span>`;
}

function compareTradeRecords(a, b) {
  return String(b.sellDate).localeCompare(String(a.sellDate))
    || String(b.recordedAt).localeCompare(String(a.recordedAt))
    || String(a.symbol).localeCompare(String(b.symbol));
}

function tradeDate(value) {
  return (parseDateInput(value) || "").replaceAll("-", "/");
}

function holdingDays(trade) {
  if (Number.isFinite(trade.holdingDaysValue)) return Math.round(trade.holdingDaysValue * 10) / 10;
  const buy = parseDateInput(trade.buyDate);
  const sell = parseDateInput(trade.sellDate);
  return buy && sell ? Math.max(0, Math.round((Date.parse(sell + "T00:00:00Z") - Date.parse(buy + "T00:00:00Z")) / 86400000)) : 0;
}

function renderTradeRecord(trade) {
  const symbolLabel = trade.symbols?.length > 1
    ? trade.symbols.map((symbol) => `${symbol}${trade.side === "short" ? "(short)" : ""}`).join("、")
    : stockDisplaySymbol(trade);
  const averageCost = trade.market === "crypto" ? `${formatNumber(trade.avgCost, 6)} USDT` : trade.market === "us" ? usdMoney(trade.avgCost) : unitMoney(trade.avgCost);
  const sellPrice = trade.market === "crypto" ? `${formatNumber(trade.sellPrice, 6)} USDT` : trade.market === "us" ? usdMoney(trade.sellPrice) : unitMoney(trade.sellPrice);
  const costNative = trade.market === "crypto" ? `<span class="trade-record-native">${formatNumber(trade.costNative, 2)} USDT</span>` : trade.market === "us" ? `<span class="trade-record-native">${usdMoney(trade.costNative)}</span>` : "";
  const proceedsNative = trade.market === "crypto" ? `<span class="trade-record-native">${formatNumber(trade.proceedsNative, 2)} USDT</span>` : trade.market === "us" ? `<span class="trade-record-native">${usdMoney(trade.proceedsNative)}</span>` : "";
  const pnlNative = trade.market === "crypto" ? `<span class="trade-record-native">${signedNumber(trade.pnlNative, 2)} USDT</span>` : trade.market === "us" ? `<span class="trade-record-native">${signedUsdMoney(trade.pnlNative)}</span>` : "";
  return `
    <span class="trade-record-field trade-record-sell-date"><small>賣出</small>${tradeDate(trade.sellDate)}</span>
    <span class="trade-record-field trade-record-buy-date"><small>買入</small>${tradeDate(trade.buyDate)}${trade.buyDateEnd && trade.buyDateEnd !== trade.buyDate ? `<span class="trade-record-native">至 ${tradeDate(trade.buyDateEnd)}</span>` : ""}</span>
    <span class="trade-record-field"><small>持有天數</small>${holdingDays(trade)} 天</span>
    <span class="trade-record-field trade-record-symbol-field">
      <small>${trade.market === "crypto" ? "標的" : "股名／股號"}</small>
      <span class="trade-record-symbol">${escapeHTML(trade.market === "us" ? symbolLabel : (trade.name || symbolLabel))}</span>
      ${trade.market !== "us" && trade.name ? `<span class="trade-record-code">${escapeHTML(symbolLabel)}</span>` : ""}
    </span>
    <span class="trade-record-field"><small>${trade.market === "crypto" ? "數量" : "股數"}</small>${formatNumber(trade.shares, 6)}</span>
    <span class="trade-record-field"><small>平均成本</small>${averageCost}</span>
    <span class="trade-record-field"><small>賣出價</small>${sellPrice}</span>
    <span class="trade-record-field"><small>總成本</small>${money(trade.costTwd)}${costNative}</span>
    <span class="trade-record-field"><small>賣出金額</small>${money(trade.proceedsTwd)}${proceedsNative}</span>
    ${trade.market === "crypto" ? `<span class="trade-record-field trade-record-cashflow"><small>交易手續費／資金流水</small>${signedMoney(toNumber(trade.cashflowTwd))}<span class="trade-record-native">${signedNumber(toNumber(trade.cashflowUsdt), 6)} USDT</span></span>` : `<span class="trade-record-cashflow-placeholder" aria-hidden="true"></span>`}
    <span class="trade-record-field ${trade.pnlTwd >= 0 ? "gain" : "loss"}"><small>獲利</small>${signedMoney(trade.pnlTwd)}${pnlNative}</span>
    <span class="trade-record-field ${trade.pnlTwd >= 0 ? "gain" : "loss"}"><small>獲利%</small>${signedPercent(trade.pnlPct)}</span>
    <span class="trade-record-actions">
      ${trade.sourceIds?.length > 1 ? `<button class="mini-btn trade-group-toggle" data-trade-action="toggle-group" data-trade-id="${escapeHTML(trade.id)}" type="button" aria-expanded="${expandedTradeGroups.has(trade.id)}" aria-label="${expandedTradeGroups.has(trade.id) ? "收合" : "展開"} ${trade.sourceIds.length} 筆交易">${expandedTradeGroups.has(trade.id) ? "收合" : `${trade.sourceIds.length}筆`}</button>` : `
      <button class="mini-btn" data-trade-action="edit" data-trade-id="${escapeHTML(trade.id)}" type="button" aria-label="修改 ${escapeHTML(trade.symbol)} 交易紀錄">${editIcon()}</button>
      <button class="mini-btn" data-trade-action="delete" data-trade-id="${escapeHTML(trade.id)}" type="button" aria-label="刪除 ${escapeHTML(trade.symbol)} 交易紀錄">x</button>`}
    </span>
  `;
}

function renderTradeEditForm(trade) {
  if (trade.market === "crypto") return `
    <form class="trade-edit-form" data-trade-edit-form="${escapeHTML(trade.id)}">
      <label>合約名稱<input data-trade-field="symbol" autocomplete="off" value="${escapeHTML(trade.symbol)}" required /></label>
      <label>方向<select data-trade-field="side"><option value="long"${trade.side === "long" ? " selected" : ""}>做多</option><option value="short"${trade.side === "short" ? " selected" : ""}>做空</option></select></label>
      <label>開倉日期<input data-trade-field="buyDate" type="text" placeholder="YYYY/MM/DD" value="${tradeDate(trade.buyDate)}" required /></label>
      <label>平倉日期<input data-trade-field="sellDate" type="text" placeholder="YYYY/MM/DD" value="${tradeDate(trade.sellDate)}" required /></label>
      <label>持倉數量<input data-trade-field="shares" type="number" min="0.000001" step="any" value="${trade.shares}" required /></label>
      <label>保證金 USDT<input data-trade-field="marginUsdt" type="number" min="0.000001" step="any" value="${trade.marginUsdt}" required /></label>
      <label>開倉價<input data-trade-field="avgCost" type="number" min="0" step="any" value="${trade.avgCost}" required /></label>
      <label>平倉價<input data-trade-field="sellPrice" type="number" min="0" step="any" value="${trade.sellPrice}" required /></label>
      <label>台幣匯率<input data-trade-field="fxRate" type="number" min="0.001" step="any" value="${trade.fxRate}" required /></label>
      <label class="crypto-cashflow-field">交易手續費／資金流水（USDT）<input data-trade-field="cashflowUsdt" type="text" placeholder="例：-3.5 或 +2" value="${trade.cashflowUsdt ? escapeHTML(String(trade.cashflowUsdt)) : ""}" /></label>
      <p class="trade-dialog-error" data-trade-edit-error></p>
      <div class="trade-edit-actions"><button class="primary-btn" data-trade-action="save" data-trade-id="${escapeHTML(trade.id)}" type="button">儲存</button><button class="secondary-btn" data-trade-action="cancel" data-trade-id="${escapeHTML(trade.id)}" type="button">取消</button></div>
    </form>`;
  return `
    <form class="trade-edit-form" data-trade-edit-form="${escapeHTML(trade.id)}">
      <label>市場<select data-trade-field="market"><option value="tw"${trade.market === "tw" ? " selected" : ""}>台股</option><option value="us"${trade.market === "us" ? " selected" : ""}>美股</option></select></label>
      <label>股票代號<input data-trade-field="symbol" autocomplete="off" value="${escapeHTML(trade.symbol)}" required /></label>
      <label>股票名稱<input data-trade-field="name" autocomplete="off" value="${escapeHTML(trade.name)}" /></label>
      <label>買入日期<input data-trade-field="buyDate" type="text" placeholder="YYYY/MM/DD" value="${tradeDate(trade.buyDate)}" required /></label>
      <label>賣出日期<input data-trade-field="sellDate" type="text" placeholder="YYYY/MM/DD" value="${tradeDate(trade.sellDate)}" required /></label>
      <label>股數<input data-trade-field="shares" type="number" min="0.000001" step="any" value="${trade.shares}" required /></label>
      <label>平均成本<input data-trade-field="avgCost" type="number" min="0" step="0.01" value="${trade.avgCost}" required /></label>
      <label>賣出價格<input data-trade-field="sellPrice" type="number" min="0" step="0.01" value="${trade.sellPrice}" required /></label>
      <label>美股賣出匯率<input data-trade-field="fxRate" type="number" min="0.001" step="0.001" value="${trade.fxRate}" /></label>
      <p class="trade-dialog-error" data-trade-edit-error></p>
      <div class="trade-edit-actions">
        <button class="primary-btn" data-trade-action="save" data-trade-id="${escapeHTML(trade.id)}" type="button">儲存</button>
        <button class="secondary-btn" data-trade-action="cancel" data-trade-id="${escapeHTML(trade.id)}" type="button">取消</button>
      </div>
    </form>
  `;
}

function readTradeEditForm(form, trade) {
  if (trade.market === "crypto") {
    const field = (name) => form.querySelector(`[data-trade-field='${name}']`).value;
    const numericField = (name) => field(name) === "" ? NaN : Number(field(name));
    const values = {
      id: trade.id, symbol: normalizeSymbol(field("symbol")), side: field("side"),
      buyDate: parseDateInput(field("buyDate")), sellDate: parseDateInput(field("sellDate")),
      shares: numericField("shares"), marginUsdt: numericField("marginUsdt"),
      avgCost: numericField("avgCost"), sellPrice: numericField("sellPrice"),
      fxRate: numericField("fxRate"), cashflowUsdt: parseCryptoTradeCashflow(field("cashflowUsdt")),
      leverage: trade.leverage, recordedAt: trade.recordedAt,
    };
    const error = validateCryptoCloseValues(values);
    form.querySelector("[data-trade-edit-error]").textContent = error;
    return error ? null : createCryptoTradeRecord(values);
  }
  const market = form.querySelector("[data-trade-field='market']").value === "us" ? "us" : "tw";
  const values = {
    id: trade.id,
    side: trade.side,
    market,
    symbol: normalizeSymbol(form.querySelector("[data-trade-field='symbol']").value),
    name: form.querySelector("[data-trade-field='name']").value.trim(),
    buyDate: parseDateInput(form.querySelector("[data-trade-field='buyDate']").value),
    sellDate: parseDateInput(form.querySelector("[data-trade-field='sellDate']").value),
    shares: toNumber(form.querySelector("[data-trade-field='shares']").value),
    avgCost: toNumber(form.querySelector("[data-trade-field='avgCost']").value),
    sellPrice: toNumber(form.querySelector("[data-trade-field='sellPrice']").value),
    fxRate: market === "us" ? toNumber(form.querySelector("[data-trade-field='fxRate']").value) : 1,
    recordedAt: trade.recordedAt,
  };
  const errorNode = form.querySelector("[data-trade-edit-error]");
  const error = !values.symbol ? "請填寫股票代號。" : validateTradeValues(market, values);
  errorNode.textContent = error;
  return error ? null : createTradeRecord(values);
}

function openDeleteTradeDialog(trade) {
  pendingTradeDeleteId = trade.id;
  els.deleteTradeDescription.textContent = `${getTradeDisplayLabel(trade)} · ${tradeDate(trade.buyDate)} → ${tradeDate(trade.sellDate)} · ${signedMoney(trade.pnlTwd)}`;
  showTradeDialog(els.deleteTradeDialog);
}

function closeDeleteTradeDialog() {
  pendingTradeDeleteId = "";
  if (els.deleteTradeDialog.open) els.deleteTradeDialog.close();
}

function findTradeRecord(id) {
  return state.tradeHistory.find((item) => item.id === id);
}

function getTradeDisplayLabel(trade) {
  const symbol = stockDisplaySymbol(trade);
  const name = String(trade.name || "").trim();
  if (trade.market === "us") return symbol;
  return [name, symbol].filter(Boolean).join(" / ");
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.target = "_blank";
  link.rel = "noopener";
  link.style.display = "none";
  document.body.append(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1000);
}

function showTradeExportFeedback(message, delay = 2400) {
  window.clearTimeout(tradeExportFeedbackTimer);
  els.exportTradesBtn.textContent = message;
  tradeExportFeedbackTimer = window.setTimeout(() => {
    els.exportTradesBtn.textContent = "匯出全部 Excel";
  }, delay);
}

function createMonthlyPerformanceSheet(trades) {
  const groups = new Map();
  for (const trade of trades) {
    const month = trade.sellDate.slice(0, 7);
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(trade);
  }
  const rows = [["賣出月份", "交易筆數", "獲利筆數", "勝率", "平均獲利率", "總成本（台幣）", "總獲利（台幣）", "整體獲利率"]];
  for (const month of [...groups.keys()].sort().reverse()) {
    const items = groups.get(month);
    const wins = items.filter((trade) => trade.pnlTwd > 0).length;
    const cost = items.reduce((sum, trade) => sum + trade.costTwd, 0);
    const pnl = items.reduce((sum, trade) => sum + trade.pnlTwd, 0);
    const average = items.reduce((sum, trade) => sum + trade.pnlPct, 0) / items.length / 100;
    rows.push([month, items.length, wins, wins / items.length, average, cost, pnl, cost ? pnl / cost : null]);
  }
  const sheet = window.XLSX.utils.aoa_to_sheet(rows);
  sheet["!cols"] = [12, 12, 12, 12, 16, 22, 22, 16].map((wch) => ({ wch }));
  sheet["!autofilter"] = { ref: `A1:H${rows.length}` };
  for (let row = 2; row <= rows.length; row += 1) {
    for (const col of ["D", "E", "H"]) if (sheet[`${col}${row}`]) sheet[`${col}${row}`].z = "0.00%";
    for (const col of ["F", "G"]) sheet[`${col}${row}`].z = "#,##0.00";
  }
  window.XLSX.utils.sheet_add_aoa(sheet, [
    ["統計口徑", "依賣出月份；同市場、同公司（台股忽略權證券商與尾碼）、同賣出日、同方向算一筆。"],
    ["勝率", "獲利大於 0 的筆數／總筆數；打平計入總筆數。"],
    ["平均獲利率", "各筆交易獲利率的算術平均。"],
    ["整體獲利率", "台幣總獲利／台幣總成本；總成本為 0 時留白。"],
  ], { origin: `A${rows.length + 3}` });
  return sheet;
}

function exportTradeHistoryExcel() {
  const rawTrades = [...state.tradeHistory].sort(compareTradeRecords);
  const trades = aggregateTradeRecords(rawTrades);
  if (!rawTrades.length) {
    setStatus("目前沒有可匯出的交易紀錄。");
    return;
  }
  if (!window.XLSX) {
    setStatus("Excel 匯出元件未載入，請重新整理後再試。" );
    return;
  }

  setStatus("正在產生交易紀錄 Excel...");
  showTradeExportFeedback("正在產生...");
  try {
    const hasCrypto = rawTrades.some(trade => trade.market === "crypto");
    const lastColumn = hasCrypto ? "R" : "Q";
    const headers = ["賣出／平倉", "買入／開倉", "持有天數", "股名", "代號／Ticker", "數量", "幣別", "平均成本", "賣出／平倉價", "賣出匯率", "原幣成本", "原幣賣出金額", "原幣獲利", "台幣成本", "台幣賣出金額", "台幣獲利", "獲利%"];
    if (hasCrypto) headers.push("交易手續費／資金流水（USDT）");
    const detailRow = (trade) => [
      tradeDate(trade.sellDate),
      trade.buyDateEnd && trade.buyDateEnd !== trade.buyDate ? `${tradeDate(trade.buyDate)}–${tradeDate(trade.buyDateEnd)}` : tradeDate(trade.buyDate),
      holdingDays(trade),
      trade.market === "us" ? "" : trade.name,
      trade.symbols?.length > 1 ? trade.symbols.join("、") : stockDisplaySymbol(trade),
      trade.shares,
      trade.currency,
      trade.avgCost,
      trade.sellPrice,
      trade.fxRate,
      trade.costNative,
      trade.proceedsNative,
      trade.pnlNative,
      trade.costTwd,
      trade.proceedsTwd,
      trade.pnlTwd,
      trade.pnlPct / 100,
      ...(hasCrypto ? [trade.market === "crypto" ? toNumber(trade.cashflowUsdt) : ""] : []),
    ];
    const rows = trades.map(detailRow);
    const detailRows = rawTrades.map(detailRow);
    const totalCost = trades.reduce((sum, trade) => sum + trade.costTwd, 0);
    const totalProceeds = trades.reduce((sum, trade) => sum + trade.proceedsTwd, 0);
    const totalPnl = trades.reduce((sum, trade) => sum + trade.pnlTwd, 0);
    const totalPnlPct = totalCost ? totalPnl / totalCost : 0;
    const totalRow = ["", "合計", "", "", "", "", "", "", "", "", "", "", "", totalCost, totalProceeds, totalPnl, totalPnlPct];
    if (hasCrypto) totalRow.push(trades.reduce((sum, trade) =>
      sum + (trade.market === "crypto" ? toNumber(trade.cashflowUsdt) : 0), 0));
    const worksheet = window.XLSX.utils.aoa_to_sheet([headers, ...rows, [], totalRow]);
    worksheet["!cols"] = [
      { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 22 }, { wch: 18 }, { wch: 12 },
      { wch: 8 }, { wch: 13 }, { wch: 13 }, { wch: 11 }, { wch: 15 }, { wch: 16 },
      { wch: 15 }, { wch: 15 }, { wch: 16 }, { wch: 15 }, { wch: 11 },
    ];
    if (hasCrypto) worksheet["!cols"].push({wch:32});
    worksheet["!autofilter"] = { ref: `A1:${lastColumn}${rows.length + 1}` };
    for (let row = 2; row <= rows.length + 1; row += 1) {
      ["F", "H", "I", "J", "K", "L", "M", "N", "O", "P"].forEach((column) => {
        if (worksheet[`${column}${row}`]) worksheet[`${column}${row}`].z = "#,##0.00";
      });
      if (worksheet[`Q${row}`]) worksheet[`Q${row}`].z = "0.00%";
      if (worksheet[`R${row}`]) worksheet[`R${row}`].z = "#,##0.######";
    }
    const totalRowNumber = rows.length + 3;
    ["N", "O", "P"].forEach((column) => {
      if (worksheet[`${column}${totalRowNumber}`]) worksheet[`${column}${totalRowNumber}`].z = "#,##0.00";
    });
    if (worksheet[`Q${totalRowNumber}`]) worksheet[`Q${totalRowNumber}`].z = "0.00%";
    if (worksheet[`R${totalRowNumber}`]) worksheet[`R${totalRowNumber}`].z = "#,##0.######";

    const workbook = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(workbook, worksheet, "交易紀錄");
    const detailWorksheet = window.XLSX.utils.aoa_to_sheet([headers, ...detailRows]);
    detailWorksheet["!cols"] = worksheet["!cols"];
    detailWorksheet["!autofilter"] = { ref: `A1:${lastColumn}${detailRows.length + 1}` };
    for (let row = 2; row <= detailRows.length + 1; row += 1) {
      for (const column of ["F", "H", "I", "J", "K", "L", "M", "N", "O", "P"]) {
        if (detailWorksheet[`${column}${row}`]) detailWorksheet[`${column}${row}`].z = "#,##0.00";
      }
      if (detailWorksheet[`Q${row}`]) detailWorksheet[`Q${row}`].z = "0.00%";
      if (detailWorksheet[`R${row}`]) detailWorksheet[`R${row}`].z = "#,##0.######";
    }
    window.XLSX.utils.book_append_sheet(workbook, detailWorksheet, "逐筆明細");
    window.XLSX.utils.book_append_sheet(workbook, createMonthlyPerformanceSheet(trades), "每月績效");
    const workbookData = window.XLSX.write(workbook, { bookType: "xlsx", type: "array", compression: true });
    const fileName = `stock-trades-${todayISO()}.xlsx`;
    const blob = new Blob([workbookData], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    downloadBlob(blob, fileName);
    setStatus(`已開始下載 ${fileName}。`);
    showTradeExportFeedback("Excel 已下載 ✓");
  } catch (error) {
    console.error(error);
    setStatus("Excel 匯出失敗，請重新整理後再試。");
    showTradeExportFeedback("匯出失敗", 3200);
  }
}

const historyExtremaMetrics = [
  { key: "total", label: "總資金", getValue: (item) => toNumber(item.total) },
  { key: "cash", label: "現金", getValue: (item) => getRecordedCash(item) },
  { key: "stockTotal", label: "台股", getValue: (item) => toNumber(item.stockTotal) },
  { key: "fundTotal", label: "基金", getValue: (item) => toNumber(item.fundTotal) },
  { key: "cryptoTotal", label: "加密", getValue: (item) => toNumber(item.cryptoTotal) },
  { key: "usStockTotal", label: "美股", getValue: (item) => toNumber(item.usStockTotal) },
];

function getHistoryExtrema(historyItems) {
  const extrema = {};

  for (const metric of historyExtremaMetrics) {
    let high = null;
    let low = null;

    for (const item of historyItems) {
      const value = metric.getValue(item);
      if (!Number.isFinite(value) || value === 0) continue;
      if (!high || value > high.value) high = { value, date: item.date };
      if (!low || value < low.value) low = { value, date: item.date };
    }

    if (high && low) extrema[metric.key] = { high, low };
  }

  return extrema;
}

function getHistoryExtremaClasses(extrema, key, date) {
  const classes = [];
  if (extrema[key]?.high.date === date) classes.push("is-ath");
  if (extrema[key]?.low.date === date) classes.push("is-atl");
  return classes.join(" ");
}

function getHistoryExtremaBadges(extrema, date) {
  const highLabels = historyExtremaMetrics
    .filter((metric) => extrema[metric.key]?.high.date === date)
    .map((metric) => metric.label);
  const lowLabels = historyExtremaMetrics
    .filter((metric) => extrema[metric.key]?.low.date === date)
    .map((metric) => metric.label);

  if (!highLabels.length && !lowLabels.length) return "";
  return `
    <span class="history-extrema-badges">
      ${highLabels.length ? `<span class="history-extrema-badge is-ath" title="ATH：${escapeHTML(highLabels.join("、"))}" aria-label="ATH：${escapeHTML(highLabels.join("、"))}">H</span>` : ""}
      ${lowLabels.length ? `<span class="history-extrema-badge is-atl" title="ATL：${escapeHTML(lowLabels.join("、"))}" aria-label="ATL：${escapeHTML(lowLabels.join("、"))}">L</span>` : ""}
    </span>
  `;
}

function getHistoryDailyChangeClass(change, percent) {
  return Math.abs(percent) > 15 ? " is-large-change " + (change > 0 ? "is-up" : "is-down") : "";
}

function renderHistory() {
  els.historyList.innerHTML = "";
  const historyItems = [...state.history].sort((a, b) => a.date.localeCompare(b.date));
  const historyExtrema = getHistoryExtrema(historyItems);
  const monthGroups = new Map();
  const monthLists = new Map();

  for (const item of historyItems) {
    const month = String(item.date || "").slice(0, 7) || "未分類";
    const monthItems = monthGroups.get(month) || [];
    monthItems.push(item);
    monthGroups.set(month, monthItems);
  }

  const monthTabs = document.createElement("div");
  monthTabs.className = "history-month-tabs";
  monthTabs.setAttribute("role", "tablist");
  els.historyList.append(monthTabs);

  for (const [month] of monthGroups) {
    const isOpen = openHistoryMonths.has(month) || Boolean(editingHistoryDate && editingHistoryDate.startsWith(month));
    const monthButton = document.createElement("button");
    monthButton.type = "button";
    monthButton.className = `history-month-tab${isOpen ? " is-active" : ""}`;
    monthButton.dataset.historyMonthToggle = month;
    monthButton.setAttribute("aria-expanded", String(isOpen));
    monthButton.setAttribute("aria-controls", `history-month-${month}`);
    monthButton.textContent = month;
    monthTabs.append(monthButton);

    const monthPanel = document.createElement("div");
    monthPanel.id = `history-month-${month}`;
    monthPanel.className = "history-month-panel history-month-list";
    monthPanel.hidden = !isOpen;
    monthPanel.innerHTML = `<div class="history-month-heading">${escapeHTML(month)}</div>`;
    els.historyList.append(monthPanel);
    monthLists.set(month, monthPanel);
  }

  for (const [index, item] of historyItems.entries()) {
    const node = document.createElement("div");
    node.className = "history-item";
    node.dataset.historyCard = item.date;

    if (editingHistoryDate === item.date) {
      node.classList.add("is-editing");
      node.innerHTML = `
        <label>
          日期
          <input data-history-field="date" type="text" inputmode="numeric" autocomplete="off" value="${escapeHTML(formatDateForInput(item.date))}" />
        </label>
        <label>
          現金
          <input data-history-field="cash" type="number" min="0" step="1" value="${hasRecordedCash(item) ? toNumber(item.cash) : ""}" />
        </label>
        <label>
          台灣股市總和
          <input data-history-field="stockTotal" type="number" min="0" step="1" value="${toNumber(item.stockTotal)}" />
        </label>
        <label>
          台灣股市成本
          <input data-history-field="stockCost" type="number" min="0" step="1" value="${toNumber(item.stockCost)}" />
        </label>
        <label>
          基金總和
          <input data-history-field="fundTotal" type="number" min="0" step="1" value="${toNumber(item.fundTotal)}" />
        </label>
        <label>
          基金成本
          <input data-history-field="fundCost" type="number" min="0" step="1" value="${toNumber(item.fundCost)}" />
        </label>
        <label>
          加密總和
          <input data-history-field="cryptoTotal" type="number" min="0" step="1" value="${hasRecordedCryptoTotal(item) ? toNumber(item.cryptoTotal) : ""}" />
        </label>
        <label>
          加密成本
          <input data-history-field="cryptoCost" type="number" min="0" step="1" value="${toNumber(item.cryptoCost)}" />
        </label>
        <label>
          美國股市總和
          <input data-history-field="usStockTotal" type="number" min="0" step="1" value="${toNumber(item.usStockTotal)}" />
        </label>
        <label>
          美國股市成本
          <input data-history-field="usStockCost" type="number" min="0" step="1" value="${toNumber(item.usStockCost)}" />
        </label>
        <label>
          備註
          <textarea data-history-field="note" rows="3" placeholder="記錄當天事件">${escapeHTML(item.note || "")}</textarea>
        </label>
        <div class="history-actions">
          <button type="button" data-history-action="save" data-history-date="${escapeHTML(item.date)}">鎖定</button>
          <button type="button" data-history-action="cancel" data-history-date="${escapeHTML(item.date)}">取消</button>
          <button type="button" data-history-action="delete" data-history-date="${escapeHTML(item.date)}">刪除</button>
        </div>
      `;
    } else {
      const noteId = `history-note-${escapeHTML(item.date)}`;
      const extremaBadges = getHistoryExtremaBadges(historyExtrema, item.date);
      const totalExtremaClasses = getHistoryExtremaClasses(historyExtrema, "total", item.date);
      const cashExtremaClasses = getHistoryExtremaClasses(historyExtrema, "cash", item.date);
      const stockExtremaClasses = getHistoryExtremaClasses(historyExtrema, "stockTotal", item.date);
      const fundExtremaClasses = getHistoryExtremaClasses(historyExtrema, "fundTotal", item.date);
      const cryptoExtremaClasses = getHistoryExtremaClasses(historyExtrema, "cryptoTotal", item.date);
      const usStockExtremaClasses = getHistoryExtremaClasses(historyExtrema, "usStockTotal", item.date);
      const previousItem = index > 0 ? historyItems[index - 1] : null;
      const dailyChange = (currentValue, previousValue, isCash = false) => {
        if (!previousItem) return "";
        const change = toNumber(currentValue) - toNumber(previousValue);
        if (change === 0) return "";
        const previousBase = Math.abs(toNumber(previousValue));
        const percent = previousBase ? (change / previousBase) * 100 : 0;
        const roundedThousands = Math.round(Math.abs(change) / 1000);
        const shortChange = isCash && Math.abs(change) < 1000
          ? signedMoney(change) : `${change >= 0 ? "+" : "-"}$${formatNumber(roundedThousands)}K`;
        const percentLabel = isCash && !previousBase
          ? "—" : `${percent >= 0 ? "+" : ""}${formatNumber(percent, 2)}%`;
        const largeChangeClass = getHistoryDailyChangeClass(change, percent);
        return `<small class="history-daily-pnl history-inline-daily${largeChangeClass}">${shortChange} ${percentLabel}</small>`;
      };
      const cashChange = previousItem && hasRecordedCash(item) && hasRecordedCash(previousItem)
        ? dailyChange(item.cash, previousItem.cash, true) : "";
      node.innerHTML = `
        <div class="history-card-head">
          <div class="history-date-line">
            <span>${escapeHTML(item.date)}</span>
            ${extremaBadges}
          </div>
          <div class="history-card-tools">
            ${item.note ? `
              <button class="icon-btn note-toggle" type="button" data-history-action="toggle-note" data-history-date="${escapeHTML(item.date)}" aria-label="查看 ${escapeHTML(item.date)} 重要事件" aria-expanded="false" aria-controls="${noteId}" title="重要事件">
                ${starIcon()}
              </button>
            ` : ""}
            <button class="icon-btn" type="button" data-history-action="unlock" data-history-date="${escapeHTML(item.date)}" aria-label="解鎖 ${escapeHTML(item.date)} 歷史紀錄" title="解鎖">
              ${keyIcon()}
            </button>
          </div>
        </div>
        <div class="history-total-line ${totalExtremaClasses}">
          <strong>${money(item.total)}</strong>
          ${dailyChange(item.total, previousItem?.total)}
        </div>
        <em class="history-value-row ${cashExtremaClasses}"><span>現金 ${money(item.cash || 0)}</span>${cashChange}</em>
        <em class="history-value-row ${stockExtremaClasses}"><span>台股 ${money(item.stockTotal || 0)}</span>${dailyChange(item.stockTotal, previousItem?.stockTotal)}</em>
        <em class="history-value-row ${fundExtremaClasses}"><span>基金 ${money(item.fundTotal || 0)}</span>${dailyChange(item.fundTotal, previousItem?.fundTotal)}</em>
        <em class="history-value-row ${cryptoExtremaClasses}"><span>加密 ${money(item.cryptoTotal || 0)}</span>${dailyChange(item.cryptoTotal, previousItem?.cryptoTotal)}</em>
        <em class="history-value-row ${usStockExtremaClasses}"><span>美股 ${money(item.usStockTotal || 0)}</span>${dailyChange(item.usStockTotal, previousItem?.usStockTotal)}</em>
        ${item.note ? `<p class="history-note" id="${noteId}" data-history-note hidden>${escapeHTML(item.note)}</p>` : ""}
      `;
    }

    const month = String(item.date || "").slice(0, 7) || "未分類";
    monthLists.get(month)?.append(node);
  }
}

function drawCharts() {
  drawAssetCharts();
  drawPieChart();
  drawCategoryPieChart();
  drawCryptoPieChart();
  drawUsStockPieChart();
}

function getUsStockPieHoldingTotal() {
  return state.usHoldings.reduce((sum, item) =>
    sum + Math.max(0, toNumber(stockBookValue(item) * (state.usdTwdRate || 0))), 0);
}

function getPieChartTotals(totals = getPortfolioTotals()) {
  // The US pie still shows holdings-only slices; deduct USD debt from its
  // headline total without introducing a negative slice or including cash assets.
  const positive = value => Math.max(0, toNumber(value));
  return {
    stock: state.holdings.reduce((sum, item) => sum + positive(stockBookValue(item)), 0) + positive(state.cash),
    category: [totals.cash, totals.stockTotal, totals.usStockTotal, totals.fundTotal, totals.cryptoTotal]
      .reduce((sum, value) => sum + positive(value), 0),
    crypto: state.cryptoContracts.reduce((sum, item) => sum + positive(calculateCryptoPosition(item).currentValueTwd), 0)
      + positive(toNumber(state.cryptoCashUsdt) * (state.usdTwdRate || 0)),
    usStock: getUsStockPieHoldingTotal() + Math.min(0, totals.usCashTwd),
  };
}

function drawAssetCharts() {
  for (const canvas of els.assetCharts) {
    drawAssetChart(canvas, canvas.dataset.assetChart || "combined");
  }
}

function drawAssetChart(canvas, mode = "combined") {
  const context = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  canvas.width = Math.max(320, Math.floor(rect.width * ratio));
  canvas.height = Math.floor(340 * ratio);
  context.scale(ratio, ratio);

  const width = rect.width;
  const height = 340;
  const compactChart = width < 720;
  context.clearRect(0, 0, width, height);

  const padding = compactChart
    ? { top: 54, right: 18, bottom: 50, left: 54 }
    : { top: 54, right: 76, bottom: 50, left: 76 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const history = getChartHistoryWithLivePoint(mode);

  if (history.length === 0) {
    updateAssetChartHoverData(canvas, mode, [], null);
    context.fillStyle = "#6c756f";
    context.font = "14px sans-serif";
    context.textAlign = "center";
    context.fillText("尚未有每日結帳紀錄", width / 2, height / 2);
    return;
  }

  const values = history.map((item) => getAssetChartValue(item, mode));
  const gridStep = getAssetChartGridStep(mode);
  const min = mode === "usStock" ? Math.min(0, Math.floor(Math.min(...values) / gridStep) * gridStep) : 0;
  const max = min < 0 ? Math.max(0, Math.ceil(Math.max(...values) / gridStep) * gridStep)
    : getAssetChartMax(values, mode, gridStep);
  const range = max - min || gridStep;
  const zeroY = padding.top + chartHeight + min / range * chartHeight;

  const points = history.map((item, index) => {
    const x = padding.left + (history.length === 1 ? chartWidth / 2 : (index / (history.length - 1)) * chartWidth);
    const stockTotal = toNumber(item.stockTotal);
    const fundTotal = toNumber(item.fundTotal);
    const cryptoTotal = toNumber(item.cryptoTotal);
    const cash = getRecordedCash(item);
    const value = getAssetChartValue(item, mode);
    const valueY = padding.top + chartHeight - ((value - min) / range) * chartHeight;
    const fundY = padding.top + chartHeight - ((fundTotal - min) / range) * chartHeight;
    const cryptoY = padding.top + chartHeight - ((fundTotal + cryptoTotal - min) / range) * chartHeight;
    const stockY = padding.top + chartHeight - ((fundTotal + cryptoTotal + stockTotal - min) / range) * chartHeight;
    const stockOnlyY = padding.top + chartHeight - ((stockTotal - min) / range) * chartHeight;
    const totalY = padding.top + chartHeight - ((cryptoTotal + stockTotal + fundTotal + cash - min) / range) * chartHeight;
    return { x, valueY, stockY, stockOnlyY, fundY, cryptoY, totalY, item, stockTotal, fundTotal, cryptoTotal, cash, value };
  });
  updateAssetChartHoverData(canvas, mode, points, {
    left: padding.left,
    right: padding.left + chartWidth,
    top: padding.top,
    bottom: padding.top + chartHeight,
  });

  if (mode === "combined") {
    if (points.length === 1) {
      drawSingleStackedColumn(context, points[0], padding, chartWidth, chartHeight);
    } else {
      fillStackedArea(context, points, padding.top + chartHeight, "fundY", assetChartColors.fundFill);
      fillStackedBand(context, points, "cryptoY", "fundY", assetChartColors.cryptoFill);
      fillStackedBand(context, points, "stockY", "cryptoY", assetChartColors.stockFill);
      fillStackedBand(context, points, "totalY", "stockY", assetChartColors.cashFill);
    }
  } else if (mode === "cashStock") {
    if (points.length === 1) drawSingleStackedColumn(context, points[0], padding, chartWidth, chartHeight, mode);
    else {
      fillStackedArea(context, points, padding.top + chartHeight, "stockOnlyY", assetChartColors.stockFill);
      fillStackedBand(context, points, "valueY", "stockOnlyY", assetChartColors.cashFill);
    }
  } else {
    fillStackedArea(context, points, zeroY, "valueY", getSingleAssetChartColor(mode, "fill"));
  }

  drawGrid(context, padding, chartWidth, chartHeight, max, gridStep, !compactChart, min);

  if (mode === "combined") {
    drawAssetLine(context, points, "fundY", assetChartColors.fundLine, 4.5);
    drawAssetLine(context, points, "cryptoY", assetChartColors.cryptoLine, 4.5, (point) => point.cryptoTotal > 0);
    drawAssetLine(context, points, "stockY", assetChartColors.stockLine, 4);
    drawAssetLine(context, points, "totalY", assetChartColors.cashLine, 4.5, (point) => point.cash > 0);
  } else if (mode === "cashStock") {
    drawAssetLine(context, points, "stockOnlyY", assetChartColors.stockLine, 4);
    drawAssetLine(context, points, "valueY", assetChartColors.cashLine, 4.5, point => point.cash > 0);
  } else {
    drawAssetLine(context, points, "valueY", getSingleAssetChartColor(mode, "line"), 4.5);
  }

  context.fillStyle = canvasThemeColor("--muted");
  context.font = compactChart ? "10px sans-serif" : "12px sans-serif";
  context.textAlign = "center";
  context.textBaseline = "top";
  points.forEach((point, index) => {
    if (!shouldDrawChartDateLabel(index, points.length, compactChart, chartWidth)) return;
    const previousDate = points[index - 1]?.item.date || "";
    const label = formatChartDateLabel(point.item.date, index, points[0].item.date, previousDate);
    context.fillText(label, point.x, padding.top + chartHeight + 22);
  });

  drawAssetLegend(context, padding.left, 24, mode);
}

function setupAssetChartHover(canvas) {
  const slide = canvas.closest(".asset-chart-slide");
  if (!slide) return;

  const tooltip = document.createElement("div");
  tooltip.className = "asset-chart-tooltip";
  tooltip.setAttribute("aria-hidden", "true");
  slide.append(tooltip);
  assetChartInteractions.set(canvas, {
    tooltip,
    mode: canvas.dataset.assetChart || "combined",
    points: [],
    bounds: null,
  });

  canvas.addEventListener("mousemove", (event) => {
    if (window.innerWidth <= 640) {
      hideAssetChartTooltip(canvas);
      return;
    }

    const interaction = assetChartInteractions.get(canvas);
    if (!interaction?.points.length) return;
    const canvasRect = canvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    const pointerX = (event.clientX - canvasRect.left) * (canvas.width / ratio / canvasRect.width);
    const pointerY = (event.clientY - canvasRect.top) * (canvas.height / ratio / canvasRect.height);
    const nearest = findHoveredAssetChartPoint(
      interaction.points,
      pointerX,
      pointerY,
      interaction.bounds,
    );
    if (!nearest) {
      hideAssetChartTooltip(canvas);
      return;
    }

    showAssetChartTooltip(canvas, nearest.point, event.clientX, event.clientY);
  });
  canvas.addEventListener("mouseleave", () => hideAssetChartTooltip(canvas));
}

function updateAssetChartHoverData(canvas, mode, points, bounds) {
  const interaction = assetChartInteractions.get(canvas);
  if (!interaction) return;
  interaction.mode = mode;
  interaction.points = points;
  interaction.bounds = bounds;
  hideAssetChartTooltip(canvas);
}

function findHoveredAssetChartPoint(points, pointerX, pointerY, bounds) {
  if (!points.length || !bounds) return null;
  if (
    pointerX < bounds.left
    || pointerX > bounds.right
    || pointerY < bounds.top
    || pointerY > bounds.bottom
  ) return null;

  return points.reduce((nearest, point) => {
    const distance = Math.abs(pointerX - point.x);
    return !nearest || distance < nearest.distance ? { point, distance } : nearest;
  }, null);
}

function getAssetChartTooltipRows(point, mode) {
  if (mode === "cashStock") {
    return [
      {label:"現金＋台股", value:point.value},
      {label:"現金", value:point.cash, color:assetChartColors.cashLine, missing:!hasRecordedCash(point.item)},
      {label:"台灣股市", value:point.stockTotal, color:assetChartColors.stockLine},
    ];
  }
  if (mode === "combined") {
    return [
      { label: "合併市值", value: point.value, color: "#17211c" },
      { label: "現金", value: point.cash, color: assetChartColors.cashLine },
      { label: "台灣股市", value: point.stockTotal, color: assetChartColors.stockLine },
      { label: "加密", value: point.cryptoTotal, color: assetChartColors.cryptoLine },
      { label: "基金", value: point.fundTotal, color: assetChartColors.fundLine },
    ];
  }

  if (mode === "usStock") {
    const rows = [{label:"美國股市", value:point.value}];
    if (point.item.usCashTwd < 0) rows.push({label:"美元現金扣減", value:point.item.usCashTwd});
    return rows;
  }
  const singleRows = {
    cash: { label: "現金", color: assetChartColors.cashLine },
    stock: { label: "台灣股市", color: assetChartColors.stockLine },
    crypto: { label: "加密", color: assetChartColors.cryptoLine },
    fund: { label: "基金", color: assetChartColors.fundLine },
  };
  const row = singleRows[mode] || singleRows.stock;
  return [{ ...row, value: point.value }];
}

function showAssetChartTooltip(canvas, point, pointerX, pointerY) {
  const interaction = assetChartInteractions.get(canvas);
  if (!interaction) return;

  const rows = getAssetChartTooltipRows(point, interaction.mode)
    .filter((row) => interaction.mode === "cashStock" || interaction.mode === "usStock" || toNumber(row.value) !== 0);
  if (!rows.length) {
    hideAssetChartTooltip(canvas);
    return;
  }

  interaction.tooltip.innerHTML = `
    <strong>${escapeHTML(point.item.date || "")}</strong>
    ${rows.map((row) => `
      <span class="asset-chart-tooltip-row">
        <span>${interaction.mode === "cashStock" && row.color ? `<i class="asset-chart-tooltip-swatch" style="background:${row.color}"></i>` : ""}${row.label}</span>
        <b>${row.missing ? "未紀錄" : money(row.value)}</b>
      </span>
    `).join("")}
  `;
  interaction.tooltip.classList.add("is-visible");
  interaction.tooltip.setAttribute("aria-hidden", "false");

  const tooltipWidth = interaction.tooltip.offsetWidth;
  const tooltipHeight = interaction.tooltip.offsetHeight;
  const left = Math.min(window.innerWidth - tooltipWidth - 8, Math.max(8, pointerX - tooltipWidth / 2));
  const top = Math.max(8, pointerY - tooltipHeight - 14);
  interaction.tooltip.style.left = `${left}px`;
  interaction.tooltip.style.top = `${top}px`;
}

function hideAssetChartTooltip(canvas) {
  const tooltip = assetChartInteractions.get(canvas)?.tooltip;
  if (!tooltip) return;
  tooltip.classList.remove("is-visible");
  tooltip.setAttribute("aria-hidden", "true");
}

function getChartHistoryWithLivePoint(mode) {
  const history = state.history.map((item) => ({ ...item }));
  const totals = getPortfolioTotals();
  if (!totals.value && !(mode === "usStock" && (totals.usStockMarketValue || totals.usCashTwd))
      && !(mode === "crypto" && history.some(hasRecordedCryptoTotal))) return history;

  const date = todayISO();
  const livePoint = {
    date,
    total: totals.value,
    stockTotal: totals.stockTotal,
    usStockTotal: totals.usStockTotal,
    usCashTwd: totals.usCashTwd,
    fundTotal: totals.fundTotal,
    cryptoTotal: totals.cryptoTotal,
    cash: totals.cash,
    cashRecorded: true,
  };
  const existingIndex = history.findIndex((item) => item.date === date);
  if (existingIndex >= 0) {
    history[existingIndex] = { ...history[existingIndex], ...livePoint };
  } else {
    history.push(livePoint);
  }
  return history.sort((a, b) => a.date.localeCompare(b.date));
}

function getAssetChartValue(item, mode) {
  const stockTotal = toNumber(item.stockTotal);
  const usStockTotal = toNumber(item.usStockTotal);
  const fundTotal = toNumber(item.fundTotal);
  const cryptoTotal = toNumber(item.cryptoTotal);
  const cash = getRecordedCash(item);
  if (mode === "stock") return stockTotal;
  if (mode === "cashStock") return stockTotal + cash;
  if (mode === "usStock") return usStockTotal; // Already includes signed USD cash; do not deduct twice.
  if (mode === "fund") return fundTotal;
  if (mode === "cash") return cash;
  if (mode === "crypto") return cryptoTotal;
  return stockTotal + fundTotal + cryptoTotal + cash;
}

function hasRecordedCash(item) {
  return Boolean(item.cashRecorded) || (String(item.date || "") >= "2026-07-15" && toNumber(item.cash) > 0);
}

function getRecordedCash(item) {
  return hasRecordedCash(item) ? toNumber(item.cash) : 0;
}

function getAssetChartGridStep(mode) {
  if (mode === "crypto") return 100000;
  return mode === "fund" || mode === "usStock" ? 100000 : 500000;
}

function getAssetChartMax(values, mode, gridStep) {
  const highest = Math.max(...values);
  if (mode === "fund" || mode === "crypto") {
    return Math.max(gridStep, Math.floor(highest / gridStep) * gridStep + 200000);
  }
  return Math.ceil(highest / gridStep) * gridStep || gridStep;
}

function getSingleAssetChartColor(mode, type) {
  if (mode === "fund") return type === "line" ? assetChartColors.fundLine : assetChartColors.fundFill;
  if (mode === "cash") return type === "line" ? assetChartColors.cashLine : assetChartColors.cashFill;
  if (mode === "crypto") return type === "line" ? assetChartColors.cryptoLine : assetChartColors.cryptoFill;
  if (mode === "usStock") return type === "line" ? assetChartColors.usStockLine : assetChartColors.usStockFill;
  return type === "line" ? assetChartColors.stockLine : assetChartColors.stockFill;
}

function shouldDrawChartDateLabel(index, total, compactChart, chartWidth = 320) {
  if (!compactChart) {
    if (total <= 7) return true;
    const desktopLabelIndexes = Array.from({ length: 7 }, (_, slot) =>
      Math.round((slot * (total - 1)) / 6)
    );
    return desktopLabelIndexes.includes(index);
  }
  if (total <= 4) return true;
  const mobileLabelIndexes = Array.from({ length: 4 }, (_, slot) =>
    Math.round((slot * (total - 1)) / 3)
  );
  return mobileLabelIndexes.includes(index);
}

function formatChartDateLabel(date, index, firstDate, previousDate) {
  const current = String(date || "");
  const [year, month, day] = current.split("-");
  if (!year || !month || !day) return current.replaceAll("-", "");
  if (index === 0) return `${year}${month}${day}`;

  const firstYear = String(firstDate || "").slice(0, 4);
  const previousYear = String(previousDate || "").slice(0, 4);
  if (year !== firstYear && year !== previousYear) return `${year}${month}${day}`;

  return `${month}${day}`;
}

function drawCompactAllocationPie(canvas, context, width, ratio, slices, total, title, emptyText, groupedRows = [], groupTitle = "中文股名小計") {
  // Narrow views have no leader-line gutters or labels inside wedges.
  // Use the available width for the pie; keep every slice's full legend below.
  const radius = Math.max(12, Math.min(width / 2 - 24, 160));
  const chartHeight = total ? 2 * radius + 32 : 96;
  const legendHeight = total ? 36 + slices.length * 36 : 0;
  const summaryHeight = groupedRows.length ? getPieGroupSummaryHeight(groupedRows, width, true) : 0;
  const height = chartHeight + legendHeight + summaryHeight;
  canvas.style.height = `${height}px`;
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);
  context.textBaseline = "middle";
  if (!total) {
    context.textAlign = "center";
    context.font = "14px sans-serif";
    context.fillStyle = canvasThemeColor("--muted");
    context.fillText(emptyText, width / 2, height / 2);
    return;
  }

  const cashAngle = slices[0]?.isCash ? 2 * Math.PI * slices[0].value / total : 0;
  let start = -Math.PI / 2 - cashAngle;
  for (const slice of slices) {
    const end = start + 2 * Math.PI * slice.value / total;
    context.fillStyle = pieThemeColor(slice.color);
    context.strokeStyle = "rgba(23, 33, 28, 0.32)";
    context.lineWidth = 0.8;
    context.beginPath();
    context.moveTo(width / 2, chartHeight / 2);
    context.arc(width / 2, chartHeight / 2, radius, start, end);
    context.closePath();
    context.fill();
    context.stroke();
    start = end;
  }

  context.fillStyle = canvasThemeColor("--chart-summary");
  context.strokeStyle = canvasThemeColor("--line");
  context.fillRect(12, chartHeight, width - 24, legendHeight - 8);
  context.strokeRect(12, chartHeight, width - 24, legendHeight - 8);
  context.textAlign = "left";
  context.font = "700 12px sans-serif";
  context.fillStyle = canvasThemeColor("--muted");
  context.fillText(title, 22, chartHeight + 14, width - 44);
  slices.forEach((slice, index) => {
    const rowY = chartHeight + 35 + index * 36;
    const details = `${formatNumber(slice.value / total * 100)}%  ${money(slice.value)}`;
    context.fillStyle = slice.color;
    context.fillRect(22, rowY - 4, 9, 9);
    context.fillStyle = canvasThemeColor("--chart-label");
    context.font = "700 12px sans-serif";
    context.fillText(slice.label, 38, rowY, width - 58);
    context.font = "11px sans-serif";
    context.fillText(details, 38, rowY + 14, width - 58);
  });
  if (summaryHeight) {
    drawPieGroupSummary(context, groupedRows, width, chartHeight + legendHeight, summaryHeight, true, groupTitle, true);
  }
}

function getStockPieLayout(width, holdingCount) {
  const compact = width < 720;
  const large = holdingCount <= 5;
  const chartHeight = large
    ? (compact ? Math.max(320, width) : Math.max(620, Math.min(760, width * 0.62)))
    : (compact ? 640 : 880);
  const labelRoom = compact ? (large ? 12 : 104) : 180;
  const radius = compact
    ? Math.min((width - labelRoom * 2) / 2, large ? 180 : 76)
    : Math.min((width - labelRoom * 2) / 2, chartHeight * 0.34, 210);
  return {large, chartHeight, radius:Math.max(12, radius)};
}

function drawPieChart() {
  const canvas = els.pieChart;
  const context = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || 320;
  const compactPie = width < 720;

  const slices = state.holdings
    .map((holding) => ({
      label: holding.name || holding.symbol,
      symbol: stockDisplaySymbol(holding),
      group: getHoldingGroupName(holding),
      value: stockBookValue(holding),
    }))
    .filter((slice) => slice.value > 0);
  const groupTotals = new Map();
  for (const slice of slices) {
    groupTotals.set(slice.group, (groupTotals.get(slice.group) || 0) + slice.value);
  }
  const stockGroupNames = [...groupTotals.keys()].sort((a, b) =>
    groupTotals.get(b) - groupTotals.get(a) || chineseNameSorter.compare(a, b)
  );
  const groupRanks = new Map(stockGroupNames.map((group, index) => [group, index]));
  slices.sort((a, b) =>
    groupRanks.get(a.group) - groupRanks.get(b.group)
      || b.value - a.value
      || chineseNameSorter.compare(a.label, b.label)
  );
  if (toNumber(state.cash) > 0) {
    slices.unshift({
      label: "Cash",
      symbol: "Cash",
      group: "Cash",
      value: toNumber(state.cash),
      isCash: true,
    });
  }
  const groupNames = toNumber(state.cash) > 0 ? ["Cash", ...stockGroupNames] : stockGroupNames;
  const groupColorFamilies = assignPieColorFamilies(slices);
  const groupCounts = {};
  const coloredSlices = slices
    .map((slice) => ({
      ...slice,
      color: getGroupedPieColor(slice.group, groupColorFamilies, groupCounts),
    }));
  slices.splice(0, slices.length, ...coloredSlices);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const summaryRows = buildPieGroupSummary(slices, groupNames, groupColorFamilies, total);
  if (compactPie) {
    const groupedRows = summaryRows.length < slices.length ? summaryRows : [];
    drawCompactAllocationPie(canvas, context, width, ratio, slices, total, "台股明細", "尚未有台灣股市市值", groupedRows);
    return;
  }
  const layout = getStockPieLayout(width, slices.filter(slice => !slice.isCash).length);
  const chartHeight = layout.chartHeight;
  const summaryHeight = getPieGroupSummaryHeight(summaryRows, width, compactPie);
  const height = chartHeight + summaryHeight;
  canvas.style.height = `${height}px`;
  canvas.width = Math.max(320, Math.floor(width * ratio));
  canvas.height = Math.floor(height * ratio);
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);

  if (!total) {
    context.fillStyle = "#6c756f";
    context.font = "14px sans-serif";
    context.textAlign = "center";
    context.fillText("尚未有台灣股市市值", width / 2, height / 2);
    return;
  }

  const radius = layout.radius;
  const centerX = width / 2;
  const centerY = chartHeight / 2;
  const cashAngle = slices[0]?.isCash ? (slices[0].value / total) * Math.PI * 2 : 0;
  let start = cashAngle ? -Math.PI / 2 - cashAngle : -Math.PI / 2;

  for (const slice of slices) {
    const angle = (slice.value / total) * Math.PI * 2;
    slice.start = start;
    slice.end = start + angle;
    context.beginPath();
    context.moveTo(centerX, centerY);
    context.arc(centerX, centerY, radius, start, start + angle);
    context.closePath();
    context.fillStyle = pieThemeColor(slice.color);
    context.fill();
    context.strokeStyle = "rgba(23, 33, 28, 0.32)";
    context.lineWidth = 0.8;
    context.stroke();
    start += angle;
  }

  const insideLabels = [];
  const outsideLabels = [];
  const insideLabelMids = slices
    .filter((slice) => (slice.value / total) * 100 >= (compactPie ? 16 : 12))
    .map((slice) => (slice.start + slice.end) / 2);
  for (const slice of slices) {
    const percent = (slice.value / total) * 100;
    const mid = (slice.start + slice.end) / 2;
    const lines = [slice.label, `${formatNumber(percent)}%`, money(slice.value)];
    if (compactPie && layout.large) {
      // Match the other large pies: keep labels inside the circle, using the
      // existing collision-aware label placement instead of reserving gutters.
      insideLabels.push({lines, mid, angle:slice.end - slice.start, percent});
    } else if (percent >= (compactPie ? 16 : 12)) {
      const labelRadius = radius * getInsidePieLabelRadiusFactor(
        mid,
        slice.end - slice.start,
        insideLabelMids,
        compactPie,
        0.58,
      );
      const x = centerX + Math.cos(mid) * labelRadius;
      const y = centerY + Math.sin(mid) * labelRadius;
      context.fillStyle = "#17211c";
      context.font = compactPie ? "700 8.5px sans-serif" : "700 11.5px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      drawPieLabelLines(context, lines, x, y, compactPie ? 10 : 14);
    } else {
      outsideLabels.push({
        lines,
        color: slice.color,
        side: Math.cos(mid) >= 0 ? "right" : "left",
        anchorX: centerX + Math.cos(mid) * radius,
        anchorY: centerY + Math.sin(mid) * radius,
        targetY: centerY + Math.sin(mid) * (radius + 30),
        compact: compactPie,
      });
    }
  }

  if (compactPie && layout.large) {
    drawSeparatedInsidePieLabels(context, insideLabels, centerX, centerY, radius, "700 8.5px sans-serif", 10);
  }
  if (compactPie) {
    drawMobileOutsidePieLabels(context, outsideLabels, centerX, centerY, radius, chartHeight, width);
  } else {
    drawOutsidePieLabels(context, outsideLabels, centerX, radius, chartHeight);
  }
  drawPieGroupSummary(context, summaryRows, width, chartHeight, summaryHeight, compactPie);
}

function drawCategoryPieChart() {
  const canvas = els.categoryPieChart;
  const context = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || 320;
  const compactPie = width < 720;
  const totals = getPortfolioTotals();
  const categorySlices = [
    { label: "Cash", group: "Cash", value: totals.cash, isCash: true },
    { label: "台灣股市", group: "台灣股市", value: totals.stockTotal },
    { label: "美國股市", group: "美國股市", value: totals.usStockTotal },
    { label: "基金", group: "基金", value: totals.fundTotal },
    { label: "加密合約", group: "加密合約", value: totals.cryptoTotal },
  ].filter((slice) => slice.value > 0);
  const cashSlice = categorySlices.find((slice) => slice.isCash);
  const slices = categorySlices
    .filter((slice) => !slice.isCash)
    .sort((a, b) => b.value - a.value || chineseNameSorter.compare(a.label, b.label));
  if (cashSlice) slices.unshift(cashSlice);
  const groupColorFamilies = assignPieColorFamilies(slices);
  const groupCounts = {};
  for (const slice of slices) {
    slice.color = getGroupedPieColor(slice.group, groupColorFamilies, groupCounts);
  }
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const summaryRows = slices.map((slice) => ({
    group: slice.label,
    value: slice.value,
    percent: total ? (slice.value / total) * 100 : 0,
    color: getPieGroupBaseColor(slice.group, groupColorFamilies),
  }));
  if (compactPie) {
    drawCompactAllocationPie(canvas, context, width, ratio, slices, total, "資產類別小計", "尚未有資產資料");
    return;
  }
  const chartHeight = compactPie ? Math.max(320, width) : Math.max(620, Math.min(760, width * 0.62));
  const summaryHeight = getPieFlowSummaryHeight(context, summaryRows, width, compactPie);
  const height = chartHeight + summaryHeight;

  canvas.style.height = `${height}px`;
  canvas.width = Math.max(320, Math.floor(width * ratio));
  canvas.height = Math.floor(height * ratio);
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);

  if (!total) {
    context.fillStyle = "#6c756f";
    context.font = "14px sans-serif";
    context.textAlign = "center";
    context.fillText("尚未有資產資料", width / 2, height / 2);
    return;
  }

  const labelRoom = compactPie ? 12 : 180;
  const radius = compactPie ? Math.min(width / 2 - labelRoom, 180) : Math.min((width - labelRoom * 2) / 2, chartHeight * 0.34, 210);
  const centerX = width / 2;
  const centerY = chartHeight / 2;
  const cashAngle = slices[0]?.isCash ? (slices[0].value / total) * Math.PI * 2 : 0;
  let start = cashAngle ? -Math.PI / 2 - cashAngle : -Math.PI / 2;

  for (const slice of slices) {
    const angle = (slice.value / total) * Math.PI * 2;
    slice.start = start;
    slice.end = start + angle;
    context.beginPath();
    context.moveTo(centerX, centerY);
    context.arc(centerX, centerY, radius, start, start + angle);
    context.closePath();
    context.fillStyle = pieThemeColor(slice.color);
    context.fill();
    context.strokeStyle = "rgba(23, 33, 28, 0.32)";
    context.lineWidth = 0.8;
    context.stroke();
    start += angle;
  }

  const insideLabels = [];
  const outsideLabels = [];
  const insideLabelMids = slices
    .filter((slice) => compactPie || (slice.value / total) * 100 >= 12)
    .map((slice) => (slice.start + slice.end) / 2);
  for (const slice of slices) {
    const percent = (slice.value / total) * 100;
    const mid = (slice.start + slice.end) / 2;
    const lines = [slice.label, `${formatNumber(percent)}%`, money(slice.value)];
    if (compactPie) {
      insideLabels.push({ lines, mid, angle: slice.end - slice.start, percent });
    } else if (percent >= 12) {
      const labelRadius = radius * getInsidePieLabelRadiusFactor(
        mid,
        slice.end - slice.start,
        insideLabelMids,
        compactPie,
        0.58,
      );
      context.fillStyle = "#17211c";
      context.font = compactPie ? "700 8px sans-serif" : "700 11.5px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      drawPieLabelLines(context, lines, centerX + Math.cos(mid) * labelRadius, centerY + Math.sin(mid) * labelRadius, compactPie ? 9 : 14);
    } else {
      outsideLabels.push({
        lines,
        color: slice.color,
        side: Math.cos(mid) >= 0 ? "right" : "left",
        anchorX: centerX + Math.cos(mid) * radius,
        anchorY: centerY + Math.sin(mid) * radius,
        targetY: centerY + Math.sin(mid) * (radius + 30),
      });
    }
  }

  if (compactPie) {
    drawSeparatedInsidePieLabels(context, insideLabels, centerX, centerY, radius, "700 8px sans-serif", 9);
    drawMobileOutsidePieLabels(context, outsideLabels, centerX, centerY, radius, chartHeight, width);
  } else {
    drawOutsidePieLabels(context, outsideLabels, centerX, radius, chartHeight);
  }
  drawPieGroupSummary(context, summaryRows, width, chartHeight, summaryHeight, compactPie, "資產類別小計", true);
}

function drawCryptoPieChart() {
  const canvas = els.cryptoPieChart;
  const context = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || 320;
  const compactPie = width < 720;
  const slices = state.cryptoContracts
    .map((contract) => {
      const position = calculateCryptoPosition(contract);
      const sideLabel = contract.side === "short" ? "做空" : "做多";
      const contractLabel = `${contract.name || "未命名合約"} X${formatNumber(contract.leverage)} ${sideLabel}`;
      return {
        label: contractLabel,
        group: contractLabel,
        value: position.currentValueTwd,
      };
    })
    .filter((slice) => slice.value > 0);

  const groupTotals = new Map();
  for (const slice of slices) {
    groupTotals.set(slice.group, (groupTotals.get(slice.group) || 0) + slice.value);
  }
  const groupNames = [...groupTotals.keys()].sort((a, b) =>
    groupTotals.get(b) - groupTotals.get(a) || chineseNameSorter.compare(a, b)
  );
  const groupRanks = new Map(groupNames.map((group, index) => [group, index]));
  slices.sort((a, b) =>
    groupRanks.get(a.group) - groupRanks.get(b.group)
      || b.value - a.value
      || chineseNameSorter.compare(a.label, b.label)
  );

  const idleUsdtValue = toNumber(state.cryptoCashUsdt) * (state.usdTwdRate || 0);
  if (idleUsdtValue > 0) {
    slices.unshift({label: "USDT", group: "USDT", value: idleUsdtValue, isCash: true});
    groupNames.unshift("USDT");
  }
  const groupColorFamilies = assignPieColorFamilies(slices);
  const groupCounts = {};
  for (const slice of slices) {
    slice.color = getGroupedPieColor(slice.group, groupColorFamilies, groupCounts);
  }

  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const summaryRows = buildPieGroupSummary(slices, groupNames, groupColorFamilies, total);
  if (compactPie) {
    drawCompactAllocationPie(canvas, context, width, ratio, slices, total, "加密合約明細", "尚未有加密合約資料",
      summaryRows.length < slices.length ? summaryRows : [], "加密合約小計");
    return;
  }
  const chartHeight = compactPie ? Math.max(320, width) : Math.max(620, Math.min(760, width * 0.62));
  const summaryHeight = getPieFlowSummaryHeight(context, summaryRows, width, compactPie);
  const height = chartHeight + summaryHeight;

  canvas.style.height = `${height}px`;
  canvas.width = Math.max(320, Math.floor(width * ratio));
  canvas.height = Math.floor(height * ratio);
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);

  if (!total) {
    context.fillStyle = "#6c756f";
    context.font = "14px sans-serif";
    context.textAlign = "center";
    context.fillText("尚未有加密合約資料", width / 2, height / 2);
    return;
  }

  const labelRoom = compactPie ? 12 : 180;
  const radius = compactPie ? Math.min(width / 2 - labelRoom, 180) : Math.min((width - labelRoom * 2) / 2, chartHeight * 0.34, 210);
  const centerX = width / 2;
  const centerY = chartHeight / 2;
  const cashAngle = slices[0]?.isCash ? (slices[0].value / total) * Math.PI * 2 : 0;
  let start = cashAngle ? -Math.PI / 2 - cashAngle : -Math.PI / 2;

  for (const slice of slices) {
    const angle = (slice.value / total) * Math.PI * 2;
    slice.start = start;
    slice.end = start + angle;
    context.beginPath();
    context.moveTo(centerX, centerY);
    context.arc(centerX, centerY, radius, start, start + angle);
    context.closePath();
    context.fillStyle = pieThemeColor(slice.color);
    context.fill();
    context.strokeStyle = "rgba(23, 33, 28, 0.32)";
    context.lineWidth = 0.8;
    context.stroke();
    start += angle;
  }

  const outsideLabels = [];
  const insideLabelMids = slices
    .filter((slice) => compactPie || (slice.value / total) * 100 >= 12)
    .map((slice) => (slice.start + slice.end) / 2);
  for (const slice of slices) {
    const percent = (slice.value / total) * 100;
    const mid = (slice.start + slice.end) / 2;
    const lines = [slice.label, `${formatNumber(percent)}%`, money(slice.value)];
    if (compactPie || percent >= 12) {
      const baseFactor = compactPie ? 0.62 : 0.58;
      const labelRadius = radius * getInsidePieLabelRadiusFactor(
        mid,
        slice.end - slice.start,
        insideLabelMids,
        compactPie,
        baseFactor,
      );
      context.fillStyle = "#17211c";
      context.font = compactPie ? "700 8px sans-serif" : "700 11.5px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      drawPieLabelLines(context, lines, centerX + Math.cos(mid) * labelRadius, centerY + Math.sin(mid) * labelRadius, compactPie ? 9 : 14);
    } else {
      outsideLabels.push({
        lines,
        color: slice.color,
        side: Math.cos(mid) >= 0 ? "right" : "left",
        anchorX: centerX + Math.cos(mid) * radius,
        anchorY: centerY + Math.sin(mid) * radius,
        targetY: centerY + Math.sin(mid) * (radius + 30),
      });
    }
  }

  if (compactPie) {
    drawMobileOutsidePieLabels(context, outsideLabels, centerX, centerY, radius, chartHeight, width);
  } else {
    drawOutsidePieLabels(context, outsideLabels, centerX, radius, chartHeight);
  }
  drawPieGroupSummary(context, summaryRows, width, chartHeight, summaryHeight, compactPie, "加密合約小計", true);
}

function drawUsStockPieChart() {
  const canvas = els.usStockPieChart;
  const context = canvas.getContext("2d");
  const ratio = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = rect.width || 320;
  const compactPie = width < 720;
  const slices = state.usHoldings
    .map((holding) => ({
      label: stockDisplaySymbol(holding),
      group: holding.symbol,
      value: stockBookValue(holding) * (state.usdTwdRate || 0),
    }))
    .filter((slice) => slice.value > 0)
    .sort((a, b) => b.value - a.value || chineseNameSorter.compare(a.label, b.label));
  const groupColorFamilies = assignPieColorFamilies(slices);
  const groupCounts = {};
  for (const slice of slices) slice.color = getGroupedPieColor(slice.group, groupColorFamilies, groupCounts);
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const groupNames = [...new Set(slices.map((slice) => slice.group))];
  const summaryRows = buildPieGroupSummary(slices, groupNames, groupColorFamilies, total);
  if (compactPie) {
    drawCompactAllocationPie(canvas, context, width, ratio, slices, total, "美股持股明細", "尚未有美股市值",
      summaryRows.length < slices.length ? summaryRows : [], "美股持股小計");
    return;
  }
  const chartHeight = compactPie ? Math.max(320, width) : Math.max(620, Math.min(760, width * 0.62));
  const summaryHeight = getPieGroupSummaryHeight(summaryRows, width, compactPie);
  const height = chartHeight + summaryHeight;

  canvas.style.height = `${height}px`;
  canvas.width = Math.max(320, Math.floor(width * ratio));
  canvas.height = Math.floor(height * ratio);
  context.scale(ratio, ratio);
  context.clearRect(0, 0, width, height);
  if (!total) {
    context.fillStyle = "#6c756f";
    context.font = "14px sans-serif";
    context.textAlign = "center";
    context.fillText("尚未有美股市值", width / 2, height / 2);
    return;
  }

  const labelRoom = compactPie ? 12 : 180;
  const radius = compactPie ? Math.min(width / 2 - labelRoom, 180) : Math.min((width - labelRoom * 2) / 2, chartHeight * 0.34, 210);
  const centerX = width / 2;
  const centerY = chartHeight / 2;
  let start = -Math.PI / 2;
  for (const slice of slices) {
    const angle = (slice.value / total) * Math.PI * 2;
    slice.start = start;
    slice.end = start + angle;
    context.beginPath();
    context.moveTo(centerX, centerY);
    context.arc(centerX, centerY, radius, start, start + angle);
    context.closePath();
    context.fillStyle = pieThemeColor(slice.color);
    context.fill();
    context.strokeStyle = "rgba(23, 33, 28, 0.32)";
    context.lineWidth = 0.8;
    context.stroke();
    start += angle;
  }

  const insideLabels = [];
  const outsideLabels = [];
  const insideLabelMids = slices
    .filter((slice) => compactPie || (slice.value / total) * 100 >= 12)
    .map((slice) => (slice.start + slice.end) / 2);
  for (const slice of slices) {
    const percent = (slice.value / total) * 100;
    const mid = (slice.start + slice.end) / 2;
    const lines = [slice.label, `${formatNumber(percent)}%`, money(slice.value)];
    if (compactPie) {
      insideLabels.push({ lines, mid, angle: slice.end - slice.start, percent });
    } else if (percent >= 12) {
      const labelRadius = radius * getInsidePieLabelRadiusFactor(
        mid,
        slice.end - slice.start,
        insideLabelMids,
        compactPie,
        0.58,
      );
      context.fillStyle = "#17211c";
      context.font = compactPie ? "700 8px sans-serif" : "700 11.5px sans-serif";
      context.textAlign = "center";
      context.textBaseline = "middle";
      drawPieLabelLines(context, lines, centerX + Math.cos(mid) * labelRadius, centerY + Math.sin(mid) * labelRadius, compactPie ? 9 : 14);
    } else {
      outsideLabels.push({
        lines,
        color: slice.color,
        side: Math.cos(mid) >= 0 ? "right" : "left",
        anchorX: centerX + Math.cos(mid) * radius,
        anchorY: centerY + Math.sin(mid) * radius,
        targetY: centerY + Math.sin(mid) * (radius + 30),
      });
    }
  }
  if (compactPie) {
    drawSeparatedInsidePieLabels(context, insideLabels, centerX, centerY, radius, "700 8px sans-serif", 9);
  }
  if (compactPie) drawMobileOutsidePieLabels(context, outsideLabels, centerX, centerY, radius, chartHeight, width);
  else drawOutsidePieLabels(context, outsideLabels, centerX, radius, chartHeight);
  drawPieGroupSummary(context, summaryRows, width, chartHeight, summaryHeight, compactPie, "美股持股小計");
}

function getHoldingGroupName(holding) {
  const rawName = String(holding.name || holding.symbol || "").trim();
  const compactName = stripBrokerNames(rawName.replace(/\s+/g, ""));
  const starred = compactName.match(/^([\u4e00-\u9fff]+)\*/);
  if (starred?.[1]) return `${starred[1]}*`;
  const matched = compactName.match(/^([\u4e00-\u9fff]+?)(?:[A-Z]*\d[A-Z0-9]*.*)$/i);
  if (matched?.[1]) return matched[1];
  return rawName || "未命名";
}

function compareHoldingsByDisplayName(a, b) {
  const groupCompare = chineseNameSorter.compare(getHoldingGroupName(a), getHoldingGroupName(b));
  if (groupCompare) return groupCompare;
  return compareStockCodes(getHoldingTailCode(a), getHoldingTailCode(b))
    || compareStockCodes(a.symbol, b.symbol);
}

function getHoldingTailCode(holding) {
  return getNameTailCode(holding.name || holding.symbol, holding.symbol);
}

function getNameTailCode(name, fallback = "") {
  const compactName = stripBrokerNames(String(name || "").replace(/\s+/g, "").toUpperCase());
  const matched = compactName.match(/([0-9A-Z]{4})$/);
  if (matched?.[1]) return matched[1];
  return String(fallback || "").toUpperCase().slice(-4);
}

function stripBrokerNames(name) {
  return name.replace(/(?:中國信託|華南永昌|第一金|元大|凱基|群益|富邦|國泰|永豐|統一|兆豐|台新|元富|中信|玉山|日盛|康和|宏遠)/g, "");
}

function assignPieColorFamilies(slices) {
  const visualGroups = [];
  for (const slice of slices) {
    if (visualGroups[visualGroups.length - 1] !== slice.group) visualGroups.push(slice.group);
  }

  const assignments = new Map();
  const usage = Array(pieColorFamilies.length).fill(0);

  visualGroups.forEach((group, index) => {
    const previousFamily = index > 0 ? assignments.get(visualGroups[index - 1]) : undefined;
    const firstFamily = assignments.get(visualGroups[0]);
    const forbidden = new Set();
    if (previousFamily !== undefined) forbidden.add(previousFamily);
    if (index === visualGroups.length - 1 && visualGroups.length > 1 && firstFamily !== undefined) {
      forbidden.add(firstFamily);
    }

    let selected = 0;
    let selectedUsage = Infinity;
    for (let familyIndex = 0; familyIndex < pieColorFamilies.length; familyIndex += 1) {
      if (forbidden.has(familyIndex)) continue;
      if (usage[familyIndex] < selectedUsage) {
        selected = familyIndex;
        selectedUsage = usage[familyIndex];
      }
    }

    assignments.set(group, selected);
    usage[selected] += 1;
  });

  return assignments;
}

function getGroupedPieColor(group, groupColorFamilies, groupCounts) {
  const groupIndex = groupColorFamilies.get(group) ?? 0;
  const family = pieColorFamilies[groupIndex % pieColorFamilies.length];
  const shadeIndex = groupCounts[group] || 0;
  groupCounts[group] = shadeIndex + 1;
  return family[shadeIndex % family.length];
}

function assignPieGroupOrder(groupNames) {
  const preferred = ["中砂", "同欣電", "佳必琪", "南亞科", "致茂", "智邦", "Cash"];
  return [...groupNames].sort((a, b) => {
    const preferredA = preferred.indexOf(a);
    const preferredB = preferred.indexOf(b);
    const rankA = preferredA >= 0 ? preferredA : preferred.length + groupNames.indexOf(a);
    const rankB = preferredB >= 0 ? preferredB : preferred.length + groupNames.indexOf(b);
    return rankA - rankB;
  });
}

function buildPieGroupSummary(slices, groupNames, groupColorFamilies, total) {
  const summary = new Map();
  for (const slice of slices) {
    const current = summary.get(slice.group) || 0;
    summary.set(slice.group, current + slice.value);
  }
  return groupNames
    .filter((group) => summary.has(group))
    .map((group) => ({
      group,
      value: summary.get(group),
      percent: total ? (summary.get(group) / total) * 100 : 0,
      color: getPieGroupBaseColor(group, groupColorFamilies),
    }))
    .sort((a, b) => {
      if (a.group === "USDT") return -1;
      if (b.group === "USDT") return 1;
      if (a.group === "Cash") return -1;
      if (b.group === "Cash") return 1;
      return b.value - a.value || chineseNameSorter.compare(a.group, b.group);
    });
}

function getPieGroupBaseColor(group, groupColorFamilies) {
  const groupIndex = groupColorFamilies.get(group) ?? 0;
  const family = pieColorFamilies[groupIndex % pieColorFamilies.length];
  return family[3] ?? family[family.length - 1];
}

function compareStockCodes(a = "", b = "") {
  const left = String(a).toUpperCase();
  const right = String(b).toUpperCase();
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    if (index >= left.length) return -1;
    if (index >= right.length) return 1;
    const leftRank = stockCodeOrder.indexOf(left[index] || "");
    const rightRank = stockCodeOrder.indexOf(right[index] || "");
    const safeLeftRank = leftRank >= 0 ? leftRank : stockCodeOrder.length + left.charCodeAt(index);
    const safeRightRank = rightRank >= 0 ? rightRank : stockCodeOrder.length + right.charCodeAt(index);
    if (safeLeftRank !== safeRightRank) return safeLeftRank - safeRightRank;
  }
  return 0;
}

function fillStackedArea(context, points, baselineY, key, color) {
  context.fillStyle = assetChartAreaColor(color);
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, baselineY);
    context.lineTo(point.x, point[key]);
  });
  for (let index = points.length - 1; index >= 0; index -= 1) {
    context.lineTo(points[index].x, baselineY);
  }
  context.closePath();
  context.fill();
}

function fillStackedBand(context, points, topKey, bottomKey, color) {
  context.fillStyle = assetChartAreaColor(color);
  context.beginPath();
  points.forEach((point, index) => {
    if (index === 0) context.moveTo(point.x, point[bottomKey]);
    context.lineTo(point.x, point[topKey]);
  });
  for (let index = points.length - 1; index >= 0; index -= 1) {
    context.lineTo(points[index].x, points[index][bottomKey]);
  }
  context.closePath();
  context.fill();
}

function pieThemeColor(color) {
  return document.documentElement.dataset.theme === "redfish" && /^#[0-9a-f]{6}$/i.test(color)
    ? `${color}b8` : color;
}

function assetChartAreaColor(color) {
  if (document.documentElement.dataset.theme === "light") return color;
  if (document.documentElement.dataset.theme === "redfish") {
    const fills = {
      [assetChartColors.cashFill]: "rgba(193, 60, 111, 0.26)",
      [assetChartColors.stockFill]: "rgba(215, 123, 36, 0.30)",
      [assetChartColors.cryptoFill]: "rgba(196, 158, 17, 0.30)",
      [assetChartColors.fundFill]: "rgba(29, 143, 94, 0.26)",
      [assetChartColors.usStockFill]: "rgba(45, 116, 184, 0.26)",
    };
    return fills[color] || color;
  }
  const darkFills = {
    [assetChartColors.cashFill]: "#632b4a",
    [assetChartColors.stockFill]: "#80512f",
    [assetChartColors.cryptoFill]: "#72611f",
    [assetChartColors.fundFill]: "#2e654b",
    [assetChartColors.usStockFill]: "#355a78",
  };
  return darkFills[color] || color;
}

function drawSingleStackedColumn(context, point, padding, chartWidth, chartHeight, mode = "combined") {
  const baselineY = padding.top + chartHeight;
  const columnWidth = Math.min(120, Math.max(54, chartWidth * 0.22));
  const x = point.x - columnWidth / 2;

  if (mode === "cashStock") {
    context.fillStyle = assetChartAreaColor(assetChartColors.stockFill);
    context.fillRect(x, point.stockOnlyY, columnWidth, baselineY - point.stockOnlyY);
    context.fillStyle = assetChartAreaColor(assetChartColors.cashFill);
    context.fillRect(x, point.valueY, columnWidth, point.stockOnlyY - point.valueY);
    context.lineWidth = 1.5;
    context.strokeStyle = assetChartColors.stockLine;
    context.strokeRect(x, point.stockOnlyY, columnWidth, baselineY - point.stockOnlyY);
    context.strokeStyle = assetChartColors.cashLine;
    context.strokeRect(x, point.valueY, columnWidth, point.stockOnlyY - point.valueY);
    return;
  }

  context.fillStyle = assetChartAreaColor(assetChartColors.fundFill);
  context.fillRect(x, point.fundY, columnWidth, baselineY - point.fundY);
  context.fillStyle = assetChartAreaColor(assetChartColors.cryptoFill);
  context.fillRect(x, point.cryptoY, columnWidth, point.fundY - point.cryptoY);
  context.fillStyle = assetChartAreaColor(assetChartColors.stockFill);
  context.fillRect(x, point.stockY, columnWidth, point.cryptoY - point.stockY);
  context.fillStyle = assetChartAreaColor(assetChartColors.cashFill);
  context.fillRect(x, point.totalY, columnWidth, point.stockY - point.totalY);

  context.strokeStyle = assetChartColors.fundLine;
  context.lineWidth = 1.5;
  context.strokeRect(x, point.fundY, columnWidth, baselineY - point.fundY);
  context.strokeStyle = assetChartColors.cryptoLine;
  context.strokeRect(x, point.cryptoY, columnWidth, point.fundY - point.cryptoY);
  context.strokeStyle = assetChartColors.stockLine;
  context.strokeRect(x, point.stockY, columnWidth, point.cryptoY - point.stockY);
  context.strokeStyle = assetChartColors.cashLine;
  context.strokeRect(x, point.totalY, columnWidth, point.stockY - point.totalY);
}

function drawAssetLine(context, points, key, color, pointRadius, shouldDraw = () => true) {
  const dark = document.documentElement.dataset.theme === "dark";
  const lineColor = dark && color === assetChartColors.cashLine ? "#ef5b91" : color;
  context.strokeStyle = lineColor;
  context.lineWidth = 2;
  context.beginPath();
  let hasLine = false;
  let isDrawing = false;
  for (const point of points) {
    if (!shouldDraw(point)) {
      isDrawing = false;
      continue;
    }
    if (!isDrawing) {
      context.moveTo(point.x, point[key]);
      isDrawing = true;
    } else {
      context.lineTo(point.x, point[key]);
    }
    hasLine = true;
  }
  if (hasLine) context.stroke();

  for (const point of points) {
    if (!shouldDraw(point)) continue;
    context.fillStyle = dark ? assetChartMarkerColor(color) : canvasThemeColor("--chart-marker");
    context.strokeStyle = dark ? canvasThemeColor("--chart-marker-outline") : lineColor;
    context.lineWidth = dark ? 1.4 : 2;
    context.beginPath();
    context.arc(point.x, point[key], pointRadius, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
}

function assetChartMarkerColor(lineColor) {
  const lighter = {
    [assetChartColors.cashLine]: "#ffb2d0",
    [assetChartColors.stockLine]: "#ffd0a0",
    [assetChartColors.cryptoLine]: "#ffeb9a",
    [assetChartColors.fundLine]: "#b5f3ca",
    [assetChartColors.usStockLine]: "#c2dcff",
  };
  return lighter[lineColor] || "#e8edf0";
}

function drawAssetLegend(context, x, y, mode = "combined") {
  const items = mode === "cashStock"
    ? [{label:"現金", color:assetChartColors.cashFill}, {label:"台灣股市", color:assetChartColors.stockFill}]
    : mode === "stock"
    ? [{ label: "台灣股市", color: assetChartColors.stockFill }]
    : mode === "fund"
      ? [{ label: "基金", color: assetChartColors.fundFill }]
      : mode === "cash"
      ? [{ label: "現金", color: assetChartColors.cashFill }]
      : mode === "crypto"
        ? [{ label: "加密", color: assetChartColors.cryptoFill }]
        : mode === "usStock"
          ? [{ label: "美國股市", color: assetChartColors.usStockFill }]
        : [
            { label: "現金", color: assetChartColors.cashFill },
            { label: "台灣股市", color: assetChartColors.stockFill },
            { label: "加密", color: assetChartColors.cryptoFill },
            { label: "基金", color: assetChartColors.fundFill },
          ];
  context.font = "12px sans-serif";
  context.textAlign = "left";
  context.textBaseline = "middle";
  for (const item of items) {
    context.fillStyle = assetChartAreaColor(item.color);
    context.fillRect(x, y - 7, 12, 12);
    context.fillStyle = canvasThemeColor("--muted");
    context.fillText(item.label, x + 18, y);
    x += 18 + context.measureText(item.label).width + 18;
  }
}

function drawWrappedLabel(context, text, x, y, maxWidth, lineHeight) {
  const words = text.split(" ");
  const lines = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (context.measureText(next).width > maxWidth && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  const offset = ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, index) => context.fillText(line, x, y - offset + index * lineHeight));
}

function drawPieLeaderLine(context, label, centerX, centerY, markerX, markerY, compact) {
  const outwardX = label.anchorX - centerX;
  const outwardY = label.anchorY - centerY;
  const directX = markerX - label.anchorX;
  const directY = markerY - label.anchorY;
  const directLengthSquared = directX ** 2 + directY ** 2;
  const closestPoint = directLengthSquared
    ? Math.min(1, Math.max(0, -(outwardX * directX + outwardY * directY) / directLengthSquared))
    : 0;
  const radius = Math.hypot(outwardX, outwardY);
  const closestDistance = Math.hypot(
    outwardX + directX * closestPoint,
    outwardY + directY * closestPoint
  );
  const penetration = radius - closestDistance;
  const needsBend = penetration > (compact ? 4 : 6);

  context.strokeStyle = canvasThemeColor("--chart-line");
  context.lineWidth = compact ? 0.9 : 1.05;
  context.lineJoin = "round";
  context.beginPath();
  context.moveTo(label.anchorX, label.anchorY);

  if (needsBend) {
    const length = Math.hypot(outwardX, outwardY) || 1;
    const offset = compact ? 6 : 9;
    context.lineTo(
      label.anchorX + (outwardX / length) * offset,
      label.anchorY + (outwardY / length) * offset
    );
  }

  context.lineTo(markerX, markerY);
  context.stroke();
}

function drawSeparatedInsidePieLabels(context, labels, centerX, centerY, radius, font, lineHeight) {
  const placed = [];
  const labelMids = labels.map((label) => label.mid);
  context.fillStyle = "#17211c";
  context.font = font;
  context.textAlign = "center";
  context.textBaseline = "middle";

  for (const label of labels) {
    const textWidth = Math.max(...label.lines.map((line) => context.measureText(line).width));
    const textHeight = lineHeight * label.lines.length;
    const baseFactor = label.percent < 10 ? 0.62 : 0.58;
    const preferredFactor = getInsidePieLabelRadiusFactor(
      label.mid,
      label.angle,
      labelMids,
      true,
      baseFactor,
    );
    const fallbackFactors = label.percent < 10
      ? [0.62, 0.8, 0.44, 0.9, 0.32]
      : [0.58, 0.72, 0.46];
    const radiusFactors = [preferredFactor, ...fallbackFactors.filter((factor) => factor !== preferredFactor)];
    let best = null;

    for (const factor of radiusFactors) {
      const x = centerX + Math.cos(label.mid) * radius * factor;
      const y = centerY + Math.sin(label.mid) * radius * factor;
      const rect = {
        left: x - textWidth / 2 - 4,
        right: x + textWidth / 2 + 4,
        top: y - textHeight / 2 - 4,
        bottom: y + textHeight / 2 + 4,
      };
      const overlap = placed.reduce((sum, other) => {
        const width = Math.max(0, Math.min(rect.right, other.right) - Math.max(rect.left, other.left));
        const height = Math.max(0, Math.min(rect.bottom, other.bottom) - Math.max(rect.top, other.top));
        return sum + width * height;
      }, 0);
      if (!best || overlap < best.overlap) best = { x, y, rect, overlap };
      if (overlap === 0) break;
    }

    placed.push(best.rect);
    drawPieLabelLines(context, label.lines, best.x, best.y, lineHeight);
  }
}

function getInsidePieLabelRadiusFactor(mid, angle, labelMids, compactPie, baseFactor) {
  const fullTurn = Math.PI * 2;
  const safeAngle = Math.min(fullTurn, Math.max(0, Math.abs(angle || 0)));
  const sectorCenterFactor = safeAngle > 0.0001
    ? (4 * Math.sin(safeAngle / 2)) / (3 * safeAngle)
    : 2 / 3;
  const visualCenterFactor = Math.min(
    compactPie ? 0.68 : 0.66,
    Math.max(baseFactor, sectorCenterFactor),
  );
  const nearestGap = labelMids.reduce((nearest, otherMid) => {
    if (otherMid === mid) return nearest;
    const rawGap = Math.abs(mid - otherMid) % fullTurn;
    return Math.min(nearest, Math.min(rawGap, fullTurn - rawGap));
  }, Infinity);
  const isolatedGap = compactPie ? Math.PI / 5.5 : Math.PI / 6;
  if (nearestGap < isolatedGap) return visualCenterFactor;
  return Math.min(compactPie ? 0.72 : 0.7, visualCenterFactor + 0.04);
}

function positionPieLabels(sideLabels, top, bottom, minGap) {
  const sorted = [...sideLabels].sort((a, b) => a.anchorY - b.anchorY);
  if (!sorted.length) return sorted;

  const gap = sorted.length > 1
    ? Math.min(minGap, (bottom - top) / (sorted.length - 1))
    : 0;
  const desired = sorted.map((label) =>
    Math.min(bottom, Math.max(top, label.targetY ?? label.anchorY))
  );
  const blocks = [];

  desired.forEach((value, index) => {
    blocks.push({ start: index, end: index, sum: value - index * gap, count: 1 });
    while (blocks.length > 1) {
      const current = blocks.at(-1);
      const previous = blocks.at(-2);
      if (previous.sum / previous.count <= current.sum / current.count) break;
      blocks.splice(-2, 2, {
        start: previous.start,
        end: current.end,
        sum: previous.sum + current.sum,
        count: previous.count + current.count,
      });
    }
  });

  const positions = new Array(sorted.length);
  const minLevel = top;
  const maxLevel = bottom - gap * (sorted.length - 1);
  blocks.forEach((block) => {
    const level = Math.min(maxLevel, Math.max(minLevel, block.sum / block.count));
    for (let index = block.start; index <= block.end; index += 1) {
      positions[index] = level + index * gap;
    }
  });

  sorted.forEach((label, index) => {
    label.markerY = positions[index];
  });

  return sorted;
}

function drawMobileOutsidePieLabels(context, labels, centerX, centerY, radius, height, width) {
  const top = 34;
  const bottom = height - 44;
  const lineHeight = 10;
  const markerSize = 7;

  for (const side of ["left", "right"]) {
    const sideLabels = positionPieLabels(
      labels.filter((label) => label.side === side),
      top - lineHeight,
      bottom - lineHeight,
      56
    );
    if (!sideLabels.length) continue;

    context.font = "700 8.5px sans-serif";
    const maxLineWidth = Math.max(...sideLabels.flatMap((label) => label.lines.map((line) => context.measureText(line).width)));
    const labelInset = Math.min(width / 2 - 18, Math.max(74, maxLineWidth + 8));

    for (const label of sideLabels) {
      const direction = side === "right" ? 1 : -1;
      const textX = side === "right" ? width - labelInset : labelInset;
      const markerX = textX - direction * 9;
      const markerY = label.markerY;
      label.y = markerY + lineHeight;
      drawPieLeaderLine(context, label, centerX, centerY, markerX, markerY, true);

      context.fillStyle = label.color;
      context.fillRect(markerX - markerSize / 2, markerY - markerSize / 2, markerSize, markerSize);
      context.strokeStyle = "rgba(23, 33, 28, 0.25)";
      context.strokeRect(markerX - markerSize / 2, markerY - markerSize / 2, markerSize, markerSize);

      context.fillStyle = canvasThemeColor("--chart-label");
      context.textAlign = side === "right" ? "left" : "right";
      context.textBaseline = "middle";
      drawPieLabelLines(context, label.lines, textX, label.y, lineHeight);
    }
  }
}

function drawOutsidePieLabels(context, labels, centerX, radius, height) {
  const top = 24;
  const bottom = height - 38;
  const centerY = height / 2;

  for (const side of ["left", "right"]) {
    const sideLabels = positionPieLabels(
      labels.filter((label) => label.side === side),
      top,
      bottom,
      72
    );

    for (const label of sideLabels) {
      const direction = side === "right" ? 1 : -1;
      const textX = centerX + direction * (radius + 66);
      const markerSize = 8;
      const markerX = textX - direction * 12;
      const markerY = Math.abs(label.markerY - label.anchorY) < 1 ? label.anchorY : label.markerY;
      label.y = markerY + 14;
      drawPieLeaderLine(context, label, centerX, centerY, markerX, markerY, false);

      context.fillStyle = label.color;
      context.fillRect(markerX - markerSize / 2, markerY - markerSize / 2, markerSize, markerSize);
      context.strokeStyle = "rgba(23, 33, 28, 0.25)";
      context.strokeRect(markerX - markerSize / 2, markerY - markerSize / 2, markerSize, markerSize);

      context.fillStyle = canvasThemeColor("--chart-label");
      context.font = "700 11.5px sans-serif";
      context.textAlign = side === "right" ? "left" : "right";
      context.textBaseline = "middle";
      drawPieLabelLines(context, label.lines, textX, label.y, 14);
    }
  }
}

function drawPieGroupSummary(context, rows, width, chartHeight, summaryHeight, compactPie, title = "中文股名小計", flowItems = false) {
  if (!rows.length) return;

  const x = 18;
  const y = chartHeight + 8;
  const panelWidth = width - 36;
  const panelHeight = summaryHeight - 16;

  context.fillStyle = canvasThemeColor("--chart-summary");
  context.strokeStyle = canvasThemeColor("--line");
  context.lineWidth = 1;
  context.fillRect(x, y, panelWidth, panelHeight);
  context.strokeRect(x, y, panelWidth, panelHeight);

  if (compactPie) {
    drawMobilePieGroupSummary(context, rows, x, y, panelWidth, title, flowItems);
    return;
  }

  context.textAlign = "left";
  context.textBaseline = "middle";
  const padding = 12;
  let cursorX = x + padding;
  let rowY = y + 18;
  context.fillStyle = canvasThemeColor("--muted");
  context.font = "700 13px sans-serif";
  context.fillText(title, cursorX, rowY);
  const titleWidth = context.measureText(title).width;
  const summaryTotal = rows.reduce((sum, row) => sum + row.value, 0);
  context.fillStyle = canvasThemeColor("--muted");
  context.font = "500 10.5px sans-serif";
  context.fillText(`總和：${money(summaryTotal)}`, cursorX + titleWidth + 8, rowY);
  const itemStartX = x + padding;
  const columnCount = 7;
  const columnWidth = (panelWidth - padding * 2) / columnCount;
  context.font = "700 11.5px sans-serif";
  const labels = rows.map((row) => `${row.group}: ${formatNumber(row.percent)}% ${money(row.value)}`);

  if (flowItems) {
    const maxX = x + panelWidth - padding;
    rowY = y + 44;
    rows.forEach((row, index) => {
      const labelWidth = context.measureText(labels[index]).width;
      const itemWidth = 12 + labelWidth;
      if (cursorX > itemStartX && cursorX + itemWidth > maxX) {
        cursorX = itemStartX;
        rowY += 24;
      }

      context.fillStyle = row.color;
      context.fillRect(cursorX, rowY - 4, 8, 8);
      context.strokeStyle = "rgba(23, 33, 28, 0.25)";
      context.strokeRect(cursorX, rowY - 4, 8, 8);

      context.fillStyle = canvasThemeColor("--chart-label");
      context.fillText(labels[index], cursorX + 12, rowY);
      cursorX += itemWidth + 18;
    });
    return;
  }

  rows.forEach((row, index) => {
    const column = index % columnCount;
    const line = Math.floor(index / columnCount);
    cursorX = itemStartX + column * columnWidth;
    rowY = y + 44 + line * 24;
    const label = trimCanvasText(context, labels[index], columnWidth - 16);

    context.fillStyle = row.color;
    context.fillRect(cursorX, rowY - 4, 8, 8);
    context.strokeStyle = "rgba(23, 33, 28, 0.25)";
    context.strokeRect(cursorX, rowY - 4, 8, 8);

    context.fillStyle = canvasThemeColor("--chart-label");
    context.fillText(label, cursorX + 12, rowY);
  });
}

function drawMobilePieGroupSummary(context, rows, x, y, width, title = "中文股名小計", showFullLabels = false) {
  const padding = 11;
  const rowGap = 20;
  let rowY = y + 18;

  context.fillStyle = canvasThemeColor("--muted");
  context.font = "700 11.5px sans-serif";
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.fillText(title, x + padding, rowY);
  const titleWidth = context.measureText(title).width;
  const summaryTotal = rows.reduce((sum, row) => sum + row.value, 0);
  context.fillStyle = canvasThemeColor("--muted");
  context.font = "500 9.5px sans-serif";
  context.fillText(`總和：${money(summaryTotal)}`, x + padding + titleWidth + 7, rowY);

  context.font = "700 10.5px sans-serif";
  rowY += 20;

  for (const row of rows) {
    const label = `${row.group}: ${formatNumber(row.percent)}% ${money(row.value)}`;
    const maxLabelWidth = width - padding * 2 - 14;
    let fontSize = 10.5;
    context.font = `700 ${fontSize}px sans-serif`;
    if (showFullLabels) {
      while (context.measureText(label).width > maxLabelWidth && fontSize > 7.5) {
        fontSize -= 0.5;
        context.font = `700 ${fontSize}px sans-serif`;
      }
    }
    context.fillStyle = row.color;
    context.fillRect(x + padding, rowY - 4, 8, 8);
    context.strokeStyle = "rgba(23, 33, 28, 0.25)";
    context.strokeRect(x + padding, rowY - 4, 8, 8);

    context.fillStyle = canvasThemeColor("--chart-label");
    context.fillText(showFullLabels ? label : trimCanvasText(context, label, maxLabelWidth), x + padding + 13, rowY);
    rowY += rowGap;
  }
}

function getPieGroupSummaryHeight(rows, width, compactPie) {
  if (compactPie) return Math.max(174, 48 + rows.length * 20);
  const lineCount = Math.max(1, Math.ceil(rows.length / 7));
  return Math.max(72, 48 + lineCount * 24);
}

function getPieFlowSummaryHeight(context, rows, width, compactPie) {
  if (compactPie) return getPieGroupSummaryHeight(rows, width, compactPie);
  context.font = "700 11.5px sans-serif";
  const availableWidth = width - 60;
  let cursorWidth = 0;
  let lineCount = 1;
  for (const row of rows) {
    const label = `${row.group}: ${formatNumber(row.percent)}% ${money(row.value)}`;
    const itemWidth = 12 + context.measureText(label).width + 18;
    if (cursorWidth > 0 && cursorWidth + itemWidth > availableWidth) {
      lineCount += 1;
      cursorWidth = 0;
    }
    cursorWidth += itemWidth;
  }
  return Math.max(72, 48 + lineCount * 24);
}

function drawPieLabelLines(context, lines, x, y, lineHeight) {
  const offset = ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, index) => context.fillText(line, x, y - offset + index * lineHeight));
}

function drawCompactPieLegend(context, slices, total, x, y, width, columns = 1) {
  context.textAlign = "left";
  context.textBaseline = "middle";
  context.font = "700 10px sans-serif";
  const gap = columns > 1 ? 24 : 0;
  const columnWidth = (width - gap * (columns - 1)) / columns;

  slices.forEach((slice, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const rowX = x + column * (columnWidth + gap);
    const rowY = y + row * 24;
    const percent = (slice.value / total) * 100;
    const valueText = money(slice.value);
    const label = `${slice.label} ${formatNumber(percent)}% ${valueText}`;

    context.fillStyle = slice.color;
    context.fillRect(rowX, rowY - 6, 10, 10);
    context.strokeStyle = "rgba(23, 33, 28, 0.35)";
    context.lineWidth = 0.8;
    context.strokeRect(rowX, rowY - 6, 10, 10);

    context.fillStyle = canvasThemeColor("--chart-label");
    context.fillText(trimCanvasText(context, label, columnWidth - 18), rowX + 16, rowY);
  });
}

function trimCanvasText(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 3 && context.measureText(`${clipped}...`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}...`;
}

function drawGrid(context, padding, chartWidth, chartHeight, max, step = 500000, showRightAxis = false, min = 0) {
  const toY = value => padding.top + chartHeight - ((value - min) / (max - min)) * chartHeight;
  context.lineWidth = 1;
  for (let value = min; value <= max; value += step) {
    const y = toY(value);
    context.strokeStyle = value === 0 ? canvasThemeColor("--chart-line") : canvasThemeColor("--chart-grid");
    context.beginPath();
    context.moveTo(padding.left, y);
    context.lineTo(padding.left + chartWidth, y);
    context.stroke();
  }

  context.strokeStyle = canvasThemeColor("--chart-label");
  context.beginPath();
  context.moveTo(padding.left, padding.top);
  context.lineTo(padding.left, padding.top + chartHeight);
  context.lineTo(padding.left + chartWidth, padding.top + chartHeight);
  if (showRightAxis) {
    context.moveTo(padding.left + chartWidth, padding.top);
    context.lineTo(padding.left + chartWidth, padding.top + chartHeight);
  }
  context.stroke();

  context.fillStyle = canvasThemeColor("--muted");
  context.font = "12px sans-serif";
  context.textAlign = "right";
  context.textBaseline = "middle";
  for (let value = min; value <= max; value += step) {
    const y = toY(value);
    const labelY = value === max ? y + 6 : y;
    context.fillText(formatMillionTick(value, step), padding.left - 12, labelY);
  }

  if (showRightAxis) {
    context.textAlign = "left";
    for (let value = min; value <= max; value += step) {
      const y = toY(value);
      const labelY = value === max ? y + 6 : y;
      context.fillText(formatMillionTick(value, step), padding.left + chartWidth + 12, labelY);
    }
  }
}

function formatMillionTick(value, step = 500000) {
  if (!value) return "0";
  return `${formatNumber(value / 1000000, step < 100000 ? 2 : 1)}M`;
}

function calculateCryptoPosition(contract) {
  const marginUsdt = Math.max(0, toNumber(contract.marginUsdt));
  const leverage = Math.max(1, toNumber(contract.leverage));
  const quantity = Math.max(0, toNumber(contract.quantity));
  const entryPrice = Math.max(0, toNumber(contract.entryPrice));
  const currentPrice = Math.max(0, toNumber(contract.currentPrice));
  const fxRate = Math.max(0, toNumber(state.usdTwdRate));
  const notionalUsdt = quantity * entryPrice;
  const direction = contract.side === "short" ? -1 : 1;
  const rawPnlUsdt = quantity * (currentPrice - entryPrice) * direction;
  const equityUsdt = Math.max(0, marginUsdt + rawPnlUsdt);
  const pnlUsdt = equityUsdt - marginUsdt;
  const costTwd = marginUsdt * fxRate;
  const currentValueTwd = equityUsdt * fxRate;
  const pnlTwd = currentValueTwd - costTwd;
  const pnlPct = costTwd ? (pnlTwd / costTwd) * 100 : 0;
  return { marginUsdt, leverage, entryPrice, currentPrice, fxRate, notionalUsdt, quantity, pnlUsdt, equityUsdt, costTwd, currentValueTwd, pnlTwd, pnlPct };
}

function stockDisplaySymbol(holding) {
  return `${holding.symbol || ""}${holding.side === "short" ? "(short)" : holding.side === "mixed" ? "(多/空)" : ""}`;
}

// Simplified capital basis: initial notional plus directional P/L, not broker margin equity.
function stockBookValue(holding) {
  const cost = holding.shares * holding.avgCost;
  const price = holding.currentPrice ?? holding.avgCost;
  return cost + holding.shares * (price - holding.avgCost) * (holding.side === "short" ? -1 : 1);
}

// These are the user's last saved observations, not exchange closing prices.
// Date boundaries are always Taiwan midnight, regardless of device time zone.
function dailyPriceDate(now = new Date()) {
  return new Intl.DateTimeFormat("sv-SE", {timeZone:"Asia/Taipei", year:"numeric", month:"2-digit", day:"2-digit"}).format(now);
}

function previousPriceDate(date) {
  const day = new Date(date + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

function dailyPriceKey(market, item) {
  // A renamed/replaced ticker must not inherit an unrelated price baseline.
  return JSON.stringify([market, String(item.id), market === "fund" ? "" : normalizeSymbol(item.symbol || item.name || "")]);
}

function migrateDailyPriceHistory(history) {
  if (!Array.isArray(history)) return [];
  const days = new Map();
  for (const record of history) {
    if (!record || !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !record.prices || typeof record.prices !== "object") continue;
    const prices = days.get(record.date) || {};
    for (const [key, value] of Object.entries(record.prices)) {
      if (!value || typeof value !== "object") continue;
      try { const parts = JSON.parse(key); if (!Array.isArray(parts) || parts.length !== 3 || !["tw", "us", "crypto", "fund"].includes(parts[0])) continue; } catch (_) { continue; }
      if (typeof value.price !== "number" || !Number.isFinite(value.price) || value.price < 0) continue;
      prices[key] = {price:value.price};
      if (typeof value.cost === "number" && Number.isFinite(value.cost) && value.cost >= 0) prices[key].cost = value.cost;
    }
    days.set(record.date, prices);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, prices]) => ({date, prices}));
}

function captureDailyPrices(now = new Date()) {
  const date = dailyPriceDate(now);
  state.dailyPriceHistory ||= [];
  let day = state.dailyPriceHistory.find(item => item.date === date);
  let changed = false;
  for (const [market, items] of [["tw", state.holdings], ["us", state.usHoldings], ["crypto", state.cryptoContracts], ["fund", state.funds]]) {
    for (const item of items) {
      const price = market === "fund" ? item.currentValue : item.currentPrice;
      // Missing prices must not silently turn into zero or the purchase cost.
      if (typeof price !== "number" || !Number.isFinite(price) || (market === "fund" ? price < 0 : price <= 0)) continue;
      if (!day) { day = {date, prices:{}}; state.dailyPriceHistory.push(day); }
      const key = dailyPriceKey(market, item);
      const value = market === "fund" ? {price, cost:toNumber(item.cost)} : {price};
      if (day.prices[key]?.price === value.price && day.prices[key]?.cost === value.cost) continue;
      day.prices[key] = value;
      changed = true;
    }
  }
  if (changed) state.dailyPriceHistory.sort((a, b) => a.date.localeCompare(b.date));
  return changed;
}

function getDailyPriceBaseline(market, item, date) {
  const day = state.dailyPriceHistory?.find(day => day.date === date);
  const recorded = day?.prices[dailyPriceKey(market, item)];
  if (recorded) return recorded;
  if (day && Object.keys(day.prices).some(key => {
    const [type, id] = JSON.parse(key);
    return type === market && id === String(item.id);
  })) return null;
  // Old settlement data contains exact per-position stock prices and fund
  // amounts. Crypto equity alone cannot be used to reconstruct a trade price.
  const old = state.history?.find(day => day.date === date);
  const price = market === "tw" ? old?.prices?.[item.id]
    : market === "us" ? old?.usPrices?.[item.id]?.price
    : market === "fund" ? old?.fundValues?.[item.id] : undefined;
  return typeof price === "number" && Number.isFinite(price) && price >= 0 ? {price, legacy:true} : null;
}

function getFundDailyFlow(fund, date) {
  return fund.dailyFlow?.date === date && Number.isFinite(fund.dailyFlow.amount) ? fund.dailyFlow.amount : null;
}

function getDailyChange(market, item, now = new Date()) {
  const today = dailyPriceDate(now);
  const date = previousPriceDate(today);
  const previous = getDailyPriceBaseline(market, item, date);
  const missing = reason => ({available:false, date, reason});
  if (!previous || previous.price <= 0) return missing("無前一日最後紀錄" + (market === "fund" ? "總額" : "價"));
  const current = market === "fund" ? item.currentValue : item.currentPrice;
  if (typeof current !== "number" || !Number.isFinite(current) || (market === "fund" ? current < 0 : current <= 0)) return missing("目前價格尚未設定");
  if (market === "fund") {
    const netFlow = getFundDailyFlow(item, today);
    const costComparable = Number.isFinite(previous.cost) && Math.abs(previous.cost - toNumber(item.cost)) <= 1e-8;
    const valueChange = current - previous.price;
    if (netFlow === null && (item.dailyFlow?.date === today || !costComparable)) {
      // A historical cost edit cannot tell us what cash actually moved.
      // Show the valuation difference separately; it is not trading P&L.
      return {...missing("尚未確認今日申贖淨額（無申贖填 0）"), valuation:{amount:valueChange, basis:previous.price}};
    }
    const amount = valueChange - (netFlow ?? 0);
    return {available:true, date, amount, basis:previous.price, pct:amount / previous.price * 100, netFlow:netFlow ?? 0};
  }
  const quantity = market === "crypto" ? item.quantity : item.shares;
  const fxRate = market === "tw" ? 1 : state.usdTwdRate;
  if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(fxRate) || fxRate <= 0) return missing("缺少有效持倉數量或台幣匯率");
  const direction = item.side === "short" ? -1 : 1;
  const move = (current - previous.price) * direction;
  return {available:true, date, amount:move * quantity * fxRate, basis:previous.price * quantity * fxRate, pct:move / previous.price * 100};
}

function getCategoryDailyChange(market, now = new Date()) {
  if (market === "all") {
    // Sum the same unrounded price P&L shown by the four categories; cash
    // transfers and margin deposits must not become daily trading gains.
    const categories = ["tw", "us", "fund", "crypto"].map(key => getCategoryDailyChange(key, now));
    const amount = categories.reduce((sum, item) => sum + item.amount, 0);
    const basis = categories.reduce((sum, item) => sum + item.basis, 0);
    const missing = categories.flatMap(item => item.missing);
    return {available:categories.some(item => item.available), amount, basis, pct:basis > 0 ? amount / basis * 100 : 0,
      count:categories.reduce((sum, item) => sum + item.count, 0),
      compared:categories.reduce((sum, item) => sum + item.compared, 0), missing, partial:missing.length > 0};
  }
  const holdings = {tw:state.holdings, us:state.usHoldings, fund:state.funds, crypto:state.cryptoContracts}[market] || [];
  const items = holdings.filter(item => market === "fund" || (market === "crypto" ? item.quantity : item.shares) > 0);
  const valid = [], missing = [], valuations = [];
  for (const item of items) {
    const change = getDailyChange(market, item, now);
    if (change.available && Number.isFinite(change.amount) && Number.isFinite(change.basis) && change.basis > 0) valid.push(change);
    else {
      missing.push({name:item.name || item.symbol || "未命名", reason:change.reason || "缺少可比較資料"});
      if (change.valuation) valuations.push(change.valuation);
    }
  }
  const amount = valid.reduce((sum, item) => sum + item.amount, 0);
  const basis = valid.reduce((sum, item) => sum + item.basis, 0);
  const netFlow = valid.reduce((sum, item) => sum + (item.netFlow ?? 0), 0);
  const valuation = valuations.length > 0 && valuations.length === items.length ? {
    amount:valuations.reduce((sum, item) => sum + item.amount, 0),
    basis:valuations.reduce((sum, item) => sum + item.basis, 0),
  } : null;
  return {available:valid.length > 0, amount, basis, netFlow, pct:basis > 0 ? amount / basis * 100 : 0,
    count:items.length, compared:valid.length, missing, partial:missing.length > 0, valuation};
}

function getCashDailyChange(now = new Date()) {
  const date = previousPriceDate(dailyPriceDate(now));
  const previous = (state.history || []).find(item => item.date === date);
  const missing = reason => ({available:false, date, reason});
  if (!previous || !hasRecordedCash(previous) || !Number.isFinite(previous.cash) || previous.cash < 0) return missing("無前一日最後紀錄現金");
  if (!Number.isFinite(state.cash) || state.cash < 0) return missing("目前現金金額無效");
  const amount = state.cash - previous.cash;
  // A recorded zero is valid cash, but growth from zero has no finite %.
  const pct = previous.cash > 0 ? amount / previous.cash * 100 : amount === 0 ? 0 : null;
  return {available:true, date, amount, basis:previous.cash, pct};
}

function getCurrencyCashDailyChange(currency, now = new Date()) {
  const date = previousPriceDate(dailyPriceDate(now));
  const previous = (state.history || []).find(item => item.date === date);
  const field = currency === "USDT" ? "cryptoCashUsdt" : "usCashUsd";
  const missing = reason => ({available:false, date, reason});
  const validBalance = value => Number.isFinite(value) && (currency === "USD" || value >= 0);
  if (!previous || !validBalance(previous[field])) return missing(`缺少前一日 ${currency} 現金紀錄`);
  if (state[field] === 0 && previous[field] === 0) return {available:true, date, amount:0, basis:0};
  if (!validBalance(state[field]) || !Number.isFinite(state.usdTwdRate) || state.usdTwdRate <= 0) return missing(`${currency} 現金或台幣匯率無效`);
  // Use the same current FX as the position DPnL, not a different settlement FX.
  return {available:true, date, amount:(state[field] - previous[field]) * state.usdTwdRate,
    basis:previous[field] * state.usdTwdRate};
}

function getCashStockSettlementChange(date, current, reason) {
  if (!Number.isFinite(current) || !Number.isFinite(state.cash) || state.cash < 0) {
    return {available:false, date, reason:"目前現金＋台股總額或台幣現金無效"};
  }
  let previous;
  for (const item of state.history || []) {
    if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || item.date > date ||
        (previous && item.date <= previous.date) || !hasRecordedCash(item) ||
        !Number.isFinite(item.cash) || item.cash < 0 || !Number.isFinite(item.stockTotal) ||
        !Number.isFinite(item.cash + item.stockTotal)) continue;
    previous = item;
  }
  if (!previous) return {available:false, date, reason:reason + "。也沒有可比較的現金＋台股總額紀錄。"};
  const basis = getAssetChartValue(previous, "cashStock");
  const amount = current - basis;
  if (!Number.isFinite(amount)) return {available:false, date, reason:"現金＋台股總額差異無效"};
  const pct = basis > 0 ? amount / basis * 100 : amount === 0 ? 0 : null;
  return {available:true, date, comparisonDate:previous.date, current, amount, basis, pct, reason, settlement:true};
}

function canValueCryptoTotal() {
  return (!(state.cryptoContracts.length || state.cryptoCashUsdt > 0)
    || (Number.isFinite(state.usdTwdRate) && state.usdTwdRate > 0));
}

function hasRecordedCryptoTotal(item) {
  if (!item || item.cryptoTotalRecorded === false) return false;
  const value = typeof item.cryptoTotal === "string" && item.cryptoTotal.trim()
    ? Number(item.cryptoTotal) : item.cryptoTotal;
  return Number.isFinite(value) && value >= 0;
}

function getCryptoTotalDailyChange(now = new Date()) {
  const date = previousPriceDate(dailyPriceDate(now));
  const current = getPortfolioTotals().cryptoTotal;
  if (!canValueCryptoTotal() || !Number.isFinite(current) || current < 0) {
    return {available:false, date, reason:"缺少有效匯率或目前加密總額無效"};
  }
  let previous;
  for (const item of state.history || []) {
    if (!hasRecordedCryptoTotal(item) || !/^\d{4}-\d{2}-\d{2}$/.test(item.date) || item.date > date ||
        (previous && item.date <= previous.date)) continue;
    previous = item;
  }
  if (!previous) return {available:false, date, reason:"沒有可比較的加密結帳總額"};
  // Settlement and live totals already include idle USDT and contract equity.
  // Adding cash changes separately, or excluding closed positions, double counts.
  const basis = Number(previous.cryptoTotal);
  const amount = current - basis;
  const pct = basis > 0 ? amount / basis * 100 : amount === 0 ? 0 : null;
  return {available:true, date, comparisonDate:previous.date, current, amount, basis, pct};
}

function getPieDailyChange(kind, now = new Date()) {
  if (kind === "crypto") return getCryptoTotalDailyChange(now);
  const date = previousPriceDate(dailyPriceDate(now));
  const positionPart = (market, label) => {
    const change = getCategoryDailyChange(market, now);
    return {...change, label, available:change.count === 0 || change.available};
  };
  const cashPart = () => ({...getCashDailyChange(now), label:"台幣現金"});
  const currencyPart = currency => ({...getCurrencyCashDailyChange(currency, now), label:currency + " 現金"});
  let parts;
  if (kind === "stock" || kind === "cashStock") parts = [positionPart("tw", "台股"), cashPart()];
  else if (kind === "usStock") parts = [positionPart("us", "美股")];
  else if (kind === "category") parts = [positionPart("tw", "台股"), positionPart("us", "美股"),
    positionPart("fund", "基金"), positionPart("crypto", "加密合約"), cashPart(), currencyPart("USD"), currencyPart("USDT")];
  else return {available:false, date, reason:"未知圓餅圖範圍"};
  const missing = parts.filter(part => !part.available || part.partial);
  // Empty positions and unchanged zero cash balances must not create a
  // misleading +0.0K subtotal when nothing with exposure was comparable.
  const compared = parts.filter(part => part.available &&
    (part.compared > 0 || (part.count === undefined && (part.basis !== 0 || part.amount !== 0))));
  const reason = missing.length ? "缺少完整分項比較基準：" + missing.map(part =>
    part.label + "（" + (part.reason || part.missing?.map(item => item.name + "：" + item.reason).join("；") || "部分標的缺少昨價") + "）").join("；") : "";
  const partial = missing.length > 0;
  // A newly opened or replaced position can lack an individual prior price.
  // Compare net to net, not the allocation pie's positive-only subtotal
  // against a history entry that only stores the net settlement value.
  if (partial && (kind === "cashStock" || kind === "stock")) {
    return getCashStockSettlementChange(date, getPortfolioTotals().cashStockTotal, reason);
  }
  if (partial && (kind !== "category" || !compared.length)) return {available:false, date, parts, reason};
  // US DPnL remains holdings-only. A change to USD cash is not price P&L
  // and does not affect its denominator.
  const current = kind === "cashStock" ? getPortfolioTotals().cashStockTotal
    : kind === "usStock" ? getUsStockPieHoldingTotal() : getPieChartTotals()[kind];
  if (!Number.isFinite(current) || current < 0) return {available:false, date, parts, reason:"目前圓餅總額無效"};
  // Reconcile before formatting. Fund net flows are not P&L and also must
  // not appear in the inferred previous value used as the denominator.
  const amount = (partial ? compared : parts).reduce((sum, part) => sum + part.amount, 0);
  // The full current pie total is not a valid denominator for a partial sum.
  if (partial) return {available:true, date, current, amount, pct:null, partial:true, parts:compared, reason};
  const basis = current - amount - parts.reduce((sum, part) => sum + (part.netFlow ?? 0), 0);
  const pct = basis > 0 ? amount / basis * 100 : amount === 0 ? 0 : null;
  return {available:true, date, current, amount, basis, pct, parts};
}

function pieDailyChangeContent(kind, now = new Date()) {
  const change = getPieDailyChange(kind, now);
  const tone = change.available && change.amount !== 0 ? (change.amount > 0 ? "gain" : "loss") : "daily-neutral";
  const className = "category-daily-change daily-change " + tone;
  if (change.settlement || (kind === "crypto" && change.available && change.comparisonDate !== change.date)) {
    const previousDay = change.comparisonDate === change.date;
    const pct = change.pct === null ? "—" : signedPercent(change.pct, 2);
    const label = kind === "stock" ? "結帳總額" : "總額";
    const text = previousDay ? `DPnL ${dailyChangeMoney(change.amount)} ${pct}（${label}）`
      : `總額變動 ${dailyChangeMoney(change.amount)} ${pct}（較 ${change.comparisonDate}）`;
    const scope = kind === "crypto" ? "加密結帳總額（合約＋USDT）" : "結帳淨額（含台幣現金）";
    const title = `改比 ${change.comparisonDate} ${scope}：${money(change.current)} − ${money(change.basis)}。`
      + (kind === "stock" && change.current !== getPieChartTotals().stock ? "\n圓餅總額未計負值部位。" : "")
      + (change.pct === null ? "\n基期不為正，無法計算百分比。" : "");
    return {text, title, className};
  }
  const text = change.available
    ? `DPnL ${dailyChangeMoney(change.amount)}${change.partial ? "（部分）" : " " + (change.pct === null ? "—" : signedPercent(change.pct, 2))}`
    : "DPnL —";
  const title = change.partial
    ? "已計入：" + change.parts.map(part => part.label + " " + signedMoney(part.amount)).join("；") + "。\n" + change.reason
    : !change.available ? `${change.date}：${change.reason}`
    : change.pct === null ? "基期不為正，無法計算百分比。" : "";
  return {text, title, className};
}

function categoryDailyChangeContent(market, now = new Date()) {
  if (market.startsWith("pie-")) return pieDailyChangeContent(market.slice(4), now);
  if (market === "cashStock") return pieDailyChangeContent("cashStock", now);
  if (market === "cryptoTotal") return pieDailyChangeContent("crypto", now);
  if (market === "cash") {
    const change = getCashDailyChange(now);
    const text = change.available ? `DPnL ${dailyChangeMoney(change.amount)} ${change.pct === null ? "—" : signedPercent(change.pct, 2)}` : "DPnL —";
    const title = !change.available ? `${change.date}：${change.reason}`
      : change.pct === null ? "昨日現金為零，無法計算百分比。" : "";
    const tone = change.available && change.amount !== 0 ? (change.amount > 0 ? "gain" : "loss") : "daily-neutral";
    return {text, title, className:"category-daily-change daily-change " + tone};
  }
  const change = getCategoryDailyChange(market, now);
  const text = change.available
    ? `DPnL ${dailyChangeMoney(change.amount)} ${signedPercent(change.pct, 2)}${change.partial ? "（部分）" : ""}`
    : change.valuation ? fundValuationChangeText(change.valuation) : "DPnL —";
  const title = change.missing.length
    ? `已比較 ${change.compared}/${change.count} 筆（${previousPriceDate(dailyPriceDate(now))}）。\n未計入：\n`
      + change.missing.map(item => item.name + "：" + item.reason).join("\n")
    : !change.available ? "目前無持倉可比較。" : "";
  const tone = change.available && change.amount !== 0 ? (change.amount > 0 ? "gain" : "loss") : "daily-neutral";
  return {text, title, className:"category-daily-change daily-change " + tone};
}

function renderCategoryDailyChanges(now = new Date()) {
  for (const node of document.querySelectorAll("[data-category-daily]")) {
    const content = categoryDailyChangeContent(node.dataset.categoryDaily, now);
    node.textContent = content.text;
    if (node.dataset.dailyDetail !== content.title) node.dataset.dailyDetail = content.title;
    node.className = content.className;
  }
}

function setupCategoryDailyDetails() {
  const triggers = document.querySelectorAll("[data-category-daily]");
  if (!triggers.length) return;
  const popup = document.createElement("div");
  popup.id = "category-daily-detail";
  popup.className = "category-daily-detail";
  popup.setAttribute("role", "tooltip");
  popup.hidden = true;
  document.body.append(popup); // Outside the carousels, which clip their children.
  let active = null, pinned = false, hideTimer;
  const cancelHide = () => clearTimeout(hideTimer);
  function close() {
    cancelHide();
    if (active) {
      active.setAttribute("aria-expanded", "false");
      active.removeAttribute("aria-describedby");
    }
    active = null;
    pinned = false;
    popup.hidden = true;
  }
  function place() {
    const rect = active.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8));
    const below = rect.bottom + 6;
    const top = below + popup.offsetHeight <= window.innerHeight - 8
      ? below : Math.max(8, rect.top - popup.offsetHeight - 6);
    popup.style.left = left + "px";
    popup.style.top = top + "px";
  }
  function show(node, pin = false) {
    const text = node.dataset.dailyDetail;
    if (!text || (pinned && active !== node && !pin)) return;
    if (active !== node) close();
    cancelHide();
    active = node;
    pinned ||= pin;
    popup.textContent = text;
    popup.hidden = false;
    node.setAttribute("aria-expanded", "true");
    node.setAttribute("aria-describedby", popup.id);
    place();
  }
  function toggle(node) {
    if (active === node && pinned) close();
    else show(node, true);
  }
  function queueHide() {
    cancelHide();
    if (!pinned) hideTimer = setTimeout(close, 180);
  }
  function syncTrigger(node) {
    if (!node.dataset.dailyDetail) {
      if (active === node) close();
      for (const attr of ["tabindex", "role", "aria-expanded", "aria-controls"]) node.removeAttribute(attr);
      return;
    }
    node.tabIndex = 0;
    node.setAttribute("role", "button");
    node.setAttribute("aria-expanded", String(active === node));
    node.setAttribute("aria-controls", popup.id);
    if (active === node) show(node);
  }
  const observer = new MutationObserver(records => {
    for (const record of records) syncTrigger(record.target);
  });
  for (const node of triggers) {
    syncTrigger(node);
    node.addEventListener("pointerenter", event => {
      if (event.pointerType !== "touch") show(node);
    });
    node.addEventListener("pointerleave", () => { if (active === node) queueHide(); });
    node.addEventListener("click", () => toggle(node));
    node.addEventListener("keydown", event => {
      if (!node.dataset.dailyDetail || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      toggle(node);
    });
    observer.observe(node, {attributes:true, attributeFilter:["data-daily-detail"]});
  }
  popup.addEventListener("pointerenter", cancelHide);
  popup.addEventListener("pointerleave", queueHide);
  document.addEventListener("pointerdown", event => {
    if (active && !active.contains(event.target) && !popup.contains(event.target)) close();
  });
  document.addEventListener("keydown", event => { if (event.key === "Escape") close(); });
  document.addEventListener("scroll", event => { if (active && event.target !== popup) close(); }, true);
  window.addEventListener("resize", close);
}

function dailyChangeMoney(value) {
  // Truncate the magnitude to 0.1K; negative amounts also truncate toward zero.
  const truncated = Math.trunc(Math.abs(value) / 100) / 10;
  return `${value < 0 ? "-" : "+"}$${truncated.toFixed(1)}K`;
}

function fundValuationChangeText({amount, basis}) {
  return `總額變動 ${dailyChangeMoney(amount)} ${signedPercent(amount / basis * 100, 2)}`;
}

function dailyChangeContent(market, item, now = new Date()) {
  const change = getDailyChange(market, item, now);
  const title = change.available ? "" : `${change.date}：${change.reason}`;
  const text = change.available ? `DPnL ${dailyChangeMoney(change.amount)} ${signedPercent(change.pct, 2)}`
    : change.valuation ? fundValuationChangeText(change.valuation) : "DPnL —";
  return {title, text, className:"daily-change " + (change.available ? change.amount > 0 ? "gain" : change.amount < 0 ? "loss" : "daily-neutral" : "daily-neutral")};
}

function dailyChangeMarkup(market, item, now = new Date()) {
  const content = dailyChangeContent(market, item, now);
  return `<span class="${content.className}" data-daily-market="${market}" data-daily-id="${escapeHTML(item.id)}" title="${escapeHTML(content.title)}">${escapeHTML(content.text)}</span>`;
}

function refreshDailyChangeLabels() {
  // Update only the labels on date rollover; do not rebuild open edit forms.
  for (const node of document.querySelectorAll("[data-daily-market]")) {
    const market = node.dataset.dailyMarket;
    const items = {tw:state.holdings, us:state.usHoldings, crypto:state.cryptoContracts, fund:state.funds}[market];
    const item = items?.find(item => item.id === node.dataset.dailyId);
    if (!item) continue;
    const content = dailyChangeContent(market, item);
    node.textContent = content.text;
    node.title = content.title;
    node.className = content.className;
  }
  renderCategoryDailyChanges();
}

function getPortfolioTotals() {
  const stockCost = state.holdings.reduce((sum, item) => sum + item.shares * item.avgCost, 0);
  const stockTotal = state.holdings.reduce(
    (sum, item) => sum + stockBookValue(item),
    0,
  );
  const usStockCost = state.usHoldings.reduce(
    (sum, item) => sum + item.shares * item.avgCost * (state.usdTwdRate || 0),
    0,
  );
  const usStockMarketValue = state.usHoldings.reduce(
    (sum, item) => sum + stockBookValue(item) * (state.usdTwdRate || 0),
    0,
  );
  const usCashUsd = toNumber(state.usCashUsd);
  const usCashTwd = usCashUsd * (state.usdTwdRate || 0);
  const usStockTotal = usStockMarketValue + usCashTwd;
  const fundTotal = state.funds.reduce((sum, item) => sum + (item.currentValue || 0), 0);
  const fundCost = state.funds.reduce((sum, item) => sum + (item.cost || 0), 0);
  const cryptoPositions = state.cryptoContracts.map(calculateCryptoPosition);
  const cryptoCashTwd = toNumber(state.cryptoCashUsdt) * (state.usdTwdRate || 0);
  const cryptoTotal = cryptoPositions.reduce((sum, item) => sum + item.currentValueTwd, 0) + cryptoCashTwd;
  const cryptoCost = cryptoPositions.reduce((sum, item) => sum + item.costTwd, 0);
  const cash = toNumber(state.cash);
  const cost = stockCost + usStockCost + fundCost + cryptoCost;
  const value = stockTotal + usStockTotal + fundTotal + cryptoTotal + cash;
  const stockPnl = stockTotal - stockCost;
  const usStockPnl = usStockMarketValue - usStockCost;
  const fundPnl = fundTotal - fundCost;
  const cryptoPnl = cryptoTotal - cryptoCashTwd - cryptoCost;
  const pnl = stockPnl + usStockPnl + fundPnl + cryptoPnl;
  const stockPnlPct = stockCost ? (stockPnl / stockCost) * 100 : 0;
  const usStockPnlPct = usStockCost ? (usStockPnl / usStockCost) * 100 : 0;
  const fundPnlPct = fundCost ? (fundPnl / fundCost) * 100 : 0;
  const cryptoPnlPct = cryptoCost ? (cryptoPnl / cryptoCost) * 100 : 0;
  const pnlPct = cost ? (pnl / cost) * 100 : 0;
  return { cost, value, cash, stockTotal, cashStockTotal:cash + stockTotal, usStockTotal, usStockMarketValue, usCashUsd, usCashTwd, fundTotal, cryptoTotal, stockCost, usStockCost, fundCost, cryptoCost, stockPnl, usStockPnl, fundPnl, cryptoPnl, stockPnlPct, usStockPnlPct, fundPnlPct, cryptoPnlPct, pnl, pnlPct };
}

function backfillHistoryCosts() {
  const totals = getPortfolioTotals();
  let changed = false;

  for (const item of state.history) {
    if (!item.stockCost && item.stockTotal) {
      item.stockCost = totals.stockCost;
      changed = true;
    }
    if (!item.fundCost && item.fundTotal) {
      item.fundCost = totals.fundCost;
      changed = true;
    }
    if (!Number.isFinite(Number(item.usStockTotal))) {
      item.usStockTotal = 0;
      changed = true;
    }
    if (!Number.isFinite(Number(item.usStockCost))) {
      item.usStockCost = 0;
      changed = true;
    }
    if (!Number.isFinite(Number(item.usCashUsd))) {
      item.usCashUsd = 0;
      changed = true;
    }
    if (!Number.isFinite(Number(item.usCashTwd))) {
      item.usCashTwd = 0;
      changed = true;
    }
    if (!Number.isFinite(Number(item.usStockMarketValue))) {
      item.usStockMarketValue = toNumber(item.usStockTotal) - toNumber(item.usCashTwd);
      changed = true;
    }
    if (!Number.isFinite(Number(item.cash))) {
      item.cash = 0;
      changed = true;
    }
    if (!hasRecordedCash(item) && toNumber(item.cash) !== 0) {
      item.cash = 0;
      item.cashRecorded = false;
      changed = true;
    }
    if (hasRecordedCash(item) && item.cashRecorded !== true) {
      item.cashRecorded = true;
      changed = true;
    }
    const nextCost = toNumber(item.stockCost) + toNumber(item.usStockCost) + toNumber(item.fundCost) + toNumber(item.cryptoCost);
    const nextTotal = toNumber(item.stockTotal) + toNumber(item.usStockTotal) + toNumber(item.fundTotal) + toNumber(item.cryptoTotal) + getRecordedCash(item);
    if (nextTotal && item.total !== nextTotal) {
      item.total = nextTotal;
      changed = true;
    }
    if (nextCost && item.cost !== nextCost) {
      item.cost = nextCost;
      changed = true;
    }
    const nextPnl = toNumber(item.stockTotal) + toNumber(item.usStockMarketValue) + toNumber(item.fundTotal) + toNumber(item.cryptoTotal) - toNumber(item.cryptoCashTwd) - nextCost;
    if (nextCost && item.pnl !== nextPnl) {
      item.pnl = nextPnl;
      changed = true;
    }
  }

  if (changed) persistLocalState();
}

function saveAndRender(message = "", syncImmediately = false) {
  persistLocalState();
  render();
  if (syncImmediately && cloudClient) {
    window.clearTimeout(cloudSaveTimer);
    if (message) setStatus(`${message} 正在同步雲端...`);
    void syncStateToCloud();
    return;
  }
  queueCloudSave();
  if (message) setStatus(message);
}

function saveAndRenderUsQuotePrices() {
  const editRow = els.usHoldingsBody.querySelector("[data-edit-us-row]");
  const draft = editRow ? [...editRow.querySelectorAll("[data-edit-us-field]")]
    .map(input => [input.dataset.editUsField, input.value]) : [];
  persistLocalState();
  renderSummary();
  renderUsHoldings();
  if (draft.length) {
    const nextEditRow = els.usHoldingsBody.querySelector("[data-edit-us-row]");
    for (const [field, value] of draft) {
      const input = nextEditRow?.querySelector(`[data-edit-us-field="${field}"]`);
      if (input) input.value = value;
    }
  }
  renderSettlementRows();
  queueCloudSave();
  setStatus("已更新美股現價與損益。");
  window.requestAnimationFrame(drawCharts);
}

function setStatus(message) {
  els.statusText.textContent = message;
}

function loadState() {
  const fallback = { holdings: [], usHoldings: [], funds: [], cryptoContracts: [], history: [], tradeHistory: [], dailyPriceHistory: [], currentFundTotal: 0, cash: 0, cryptoCashUsdt: 0, usdTwdRate: 0, usCashUsd: 0 };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? migrateState(JSON.parse(raw)) : fallback;
  } catch {
    return fallback;
  }
}

function persistLocalState() {
  const dailyPricesChanged = captureDailyPrices();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  return dailyPricesChanged;
}

async function initCloudSync() {
  if (!CLOUD_CONFIG.url || !CLOUD_CONFIG.anonKey) {
    setStatus("目前是本機暫存模式；設定 Supabase 後會自動同步雲端。");
    return;
  }

  try {
    setStatus("正在連接雲端資料...");
    await loadSupabaseClient();
    cloudClient = window.supabase.createClient(CLOUD_CONFIG.url, CLOUD_CONFIG.anonKey);

    const { data, error } = await cloudClient
      .from(CLOUD_TABLE)
      .select("data")
      .eq("id", CLOUD_ROW_ID)
      .maybeSingle();

    if (error) throw error;

    if (data?.data) {
      replaceState(migrateState(data.data));
      if (persistLocalState()) queueCloudSave();
      render();
      setStatus("已載入雲端資料。");
      return;
    }

    await syncStateToCloud();
    setStatus("已建立第一份雲端資料。");
  } catch (error) {
    console.error(error);
    setStatus("雲端連線失敗，目前先保留本機資料。請檢查 Supabase 設定。");
  }
}

function replaceState(nextState) {
  state.dailyPriceHistory = nextState.dailyPriceHistory;
  state.holdings = nextState.holdings;
  state.usHoldings = nextState.usHoldings;
  state.funds = nextState.funds;
  state.cryptoContracts = nextState.cryptoContracts;
  state.history = nextState.history;
  state.tradeHistory = nextState.tradeHistory;
  state.currentFundTotal = nextState.currentFundTotal;
  state.cash = nextState.cash;
  state.cryptoCashUsdt = nextState.cryptoCashUsdt;
  els.cryptoCashUsdt.value = state.cryptoCashUsdt ? String(state.cryptoCashUsdt) : "";
  state.usdTwdRate = nextState.usdTwdRate;
  state.usCashUsd = nextState.usCashUsd;
  els.cash.value = state.cash ? String(state.cash) : "";
  els.usdTwdRate.value = state.usdTwdRate ? String(state.usdTwdRate) : "";
  els.usCashUsd.value = state.usCashUsd ? String(state.usCashUsd) : "";
}

function loadSupabaseClient() {
  if (window.supabase?.createClient) return Promise.resolve();

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Supabase library failed to load"));
    document.head.append(script);
  });
}

function queueCloudSave() {
  if (!cloudClient) return;
  window.clearTimeout(cloudSaveTimer);
  cloudSaveTimer = window.setTimeout(syncStateToCloud, 600);
}

async function syncStateToCloud() {
  if (!cloudClient) return;

  try {
    const payload = JSON.parse(JSON.stringify(state));
    const { error } = await cloudClient.from(CLOUD_TABLE).upsert(
      {
        id: CLOUD_ROW_ID,
        data: payload,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );
    if (error) throw error;
    setStatus("已同步到雲端。");
  } catch (error) {
    console.error(error);
    setStatus("雲端同步失敗，目前先存在本機。");
  }
}

function migrateState(value) {
  if (!value || !Array.isArray(value.holdings) || !Array.isArray(value.history)) {
    throw new Error("Invalid data");
  }

  const legacyUsRate = Array.isArray(value.usHoldings)
    ? value.usHoldings.find((holding) => toNumber(holding.fxRate) > 0)?.fxRate
    : 0;
  const legacyCryptoRate = Array.isArray(value.cryptoContracts)
    ? value.cryptoContracts.find((contract) => toNumber(contract.fxRate) > 0)?.fxRate
    : 0;
  const usdTwdRate = toNumber(value.usdTwdRate) || toNumber(legacyUsRate) || toNumber(legacyCryptoRate);

  const holdings = value.holdings.map((holding) => ({
    id: holding.id || crypto.randomUUID(),
    symbol: normalizeSymbol(holding.symbol || ""),
    side: holding.side === "short" ? "short" : "long",
    name: String(holding.name || ""),
    shares: toNumber(holding.shares),
    avgCost: toNumber(holding.avgCost),
    currentPrice: toOptionalNumber(holding.currentPrice),
    purchaseDate: parseDateInput(holding.purchaseDate) || LEGACY_PURCHASE_DATE,
    lastUpdated: String(holding.lastUpdated || ""),
  }));

  const usHoldings = Array.isArray(value.usHoldings)
    ? value.usHoldings.map((holding) => ({
        id: holding.id || crypto.randomUUID(),
        symbol: normalizeSymbol(holding.symbol || ""),
        side: holding.side === "short" ? "short" : "long",
        shares: toNumber(holding.shares),
        avgCost: toNumber(holding.avgCost),
        currentPrice: toOptionalNumber(holding.currentPrice),
        purchaseDate: parseDateInput(holding.purchaseDate) || LEGACY_PURCHASE_DATE,
        lastUpdated: String(holding.lastUpdated || ""),
      }))
    : [];

  let funds = Array.isArray(value.funds)
    ? value.funds.map((fund) => ({
        id: fund.id || crypto.randomUUID(),
        name: String(fund.name || "未命名基金"),
        cost: Number.isFinite(Number(fund.cost)) ? toNumber(fund.cost) : toNumber(fund.currentValue),
        currentValue: toNumber(fund.currentValue),
        lastUpdated: String(fund.lastUpdated || ""),
        dailyFlow: /^\d{4}-\d{2}-\d{2}$/.test(fund.dailyFlow?.date) && (fund.dailyFlow?.amount === null || Number.isFinite(fund.dailyFlow?.amount))
          ? {date:fund.dailyFlow.date, amount:fund.dailyFlow.amount} : null,
      }))
    : [];

  const cryptoContracts = Array.isArray(value.cryptoContracts)
    ? value.cryptoContracts.map((contract) => {
        const leverage = Math.max(1, toNumber(contract.leverage));
        if (Number.isFinite(Number(contract.marginUsdt))) {
          const entryPrice = toNumber(contract.entryPrice);
          const marginUsdt = toNumber(contract.marginUsdt);
          return {
            id: contract.id || crypto.randomUUID(),
            name: normalizeSymbol(contract.name || "BTCUSDT"),
            side: contract.side === "short" ? "short" : "long",
            leverage,
            marginUsdt,
            quantity: Number.isFinite(Number(contract.quantity))
              ? toNumber(contract.quantity)
              : (entryPrice ? (marginUsdt * leverage) / entryPrice : 0),
            entryPrice,
            currentPrice: toNumber(contract.currentPrice),
            liquidationPrice: toOptionalNumber(contract.liquidationPrice),
            openDate: parseDateInput(contract.openDate) || todayISO(),
          };
        }

        const legacyCost = toNumber(contract.cost);
        const legacyValue = toNumber(contract.currentValue);
        const legacyMove = legacyCost ? (legacyValue - legacyCost) / (legacyCost * leverage) : 0;
        return {
          id: contract.id || crypto.randomUUID(),
          name: normalizeSymbol(contract.name || "BTCUSDT"),
          side: "long",
          leverage,
          marginUsdt: legacyCost,
          quantity: legacyCost * leverage,
          entryPrice: 1,
          currentPrice: Math.max(0, 1 + legacyMove),
          liquidationPrice: toOptionalNumber(contract.liquidationPrice),
          openDate: parseDateInput(contract.openDate) || todayISO(),
        };
      })
    : [];

  const latestHistoryFundTotal = [...value.history]
    .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
    .at(-1)?.fundTotal;
  const legacyFundTotal = toNumber(value.currentFundTotal) || toNumber(latestHistoryFundTotal);
  if (!funds.length && legacyFundTotal > 0) {
    funds = [
      {
        id: "legacy-fund-total",
        name: "基金總額",
        cost: legacyFundTotal,
        currentValue: legacyFundTotal,
        lastUpdated: "舊資料",
      },
    ];
  }

  const history = value.history
    .map((item) => {
      const fundTotal = toNumber(item.fundTotal);
      const cryptoTotal = toNumber(item.cryptoTotal);
      const stockTotal = Number.isFinite(Number(item.stockTotal))
        ? toNumber(item.stockTotal)
        : Math.max(toNumber(item.total) - fundTotal, 0);
      const stockCost = Number.isFinite(Number(item.stockCost)) ? toNumber(item.stockCost) : 0;
      const usStockTotal = Number.isFinite(Number(item.usStockTotal)) ? toNumber(item.usStockTotal) : 0;
      const usCashUsd = Number.isFinite(Number(item.usCashUsd)) ? toNumber(item.usCashUsd) : 0;
      const usCashTwd = Number.isFinite(Number(item.usCashTwd)) ? toNumber(item.usCashTwd) : 0;
      const usStockMarketValue = Number.isFinite(Number(item.usStockMarketValue))
        ? toNumber(item.usStockMarketValue)
        : usStockTotal - usCashTwd;
      const usStockCost = Number.isFinite(Number(item.usStockCost)) ? toNumber(item.usStockCost) : 0;
      const fundCost = Number.isFinite(Number(item.fundCost)) ? toNumber(item.fundCost) : 0;
      const cryptoCost = Number.isFinite(Number(item.cryptoCost)) ? toNumber(item.cryptoCost) : 0;
      const rawCash = Number.isFinite(Number(item.cash)) ? toNumber(item.cash) : 0;
      const cashRecorded = Boolean(item.cashRecorded) || (String(item.date || "") >= "2026-07-15" && rawCash > 0);
      const cash = cashRecorded ? rawCash : 0;
      const cost = stockCost + usStockCost + fundCost + cryptoCost;
      return {
        date: String(item.date || todayISO()),
        total: stockTotal + usStockTotal + fundTotal + cryptoTotal + cash,
        stockTotal,
        usStockTotal,
        usStockMarketValue,
        usCashUsd,
        usCashTwd,
        fundTotal,
        cryptoTotal,
        cryptoTotalRecorded: hasRecordedCryptoTotal(item),
        cash,
        cashRecorded,
        stockCost,
        usStockCost,
        fundCost,
        cryptoCost,
        cost,
        cryptoCashUsdt: toNumber(item.cryptoCashUsdt),
        cryptoCashTwd: toNumber(item.cryptoCashTwd),
        pnl: stockTotal + usStockMarketValue + fundTotal + cryptoTotal - toNumber(item.cryptoCashTwd) - cost,
        prices: item.prices && typeof item.prices === "object" ? item.prices : {},
        usPrices: item.usPrices && typeof item.usPrices === "object" ? item.usPrices : {},
        fundValues: item.fundValues && typeof item.fundValues === "object" ? item.fundValues : {},
        cryptoValues: item.cryptoValues && typeof item.cryptoValues === "object" ? item.cryptoValues : {},
        note: String(item.note || ""),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  const tradeHistory = Array.isArray(value.tradeHistory)
    ? value.tradeHistory.map((trade) => {
        if (trade.market === "crypto") return createCryptoTradeRecord({
          ...trade, id: trade.id || crypto.randomUUID(),
          marginUsdt: Number.isFinite(Number(trade.marginUsdt)) ? trade.marginUsdt : trade.costNative,
          shares: trade.shares, avgCost: trade.avgCost, sellPrice: trade.sellPrice,
        });
        const market = trade.market === "us" ? "us" : "tw";
        const shares = Math.max(0, toNumber(trade.shares));
        const avgCost = Number.isFinite(Number(trade.avgCost))
          ? Math.max(0, toNumber(trade.avgCost))
          : (shares ? Math.max(0, toNumber(trade.costNative)) / shares : 0);
        const sellPrice = Number.isFinite(Number(trade.sellPrice))
          ? Math.max(0, toNumber(trade.sellPrice))
          : (shares ? Math.max(0, toNumber(trade.proceedsNative)) / shares : 0);
        return createTradeRecord({
          id: trade.id || crypto.randomUUID(),
          market,
          symbol: trade.symbol,
          side: trade.side,
          name: trade.name,
          buyDate: trade.buyDate,
          sellDate: trade.sellDate,
          shares,
          avgCost,
          sellPrice,
          fxRate: market === "us" ? toNumber(trade.fxRate) : 1,
          recordedAt: trade.recordedAt,
        });
      })
    : [];

  return {
    holdings,
    usHoldings,
    funds,
    cryptoContracts,
    history,
    tradeHistory,
    dailyPriceHistory: migrateDailyPriceHistory(value.dailyPriceHistory),
    currentFundTotal: funds.reduce((sum, fund) => sum + fund.currentValue, 0),
    cash: toNumber(value.cash),
    cryptoCashUsdt: Math.max(0, toNumber(value.cryptoCashUsdt)),
    usdTwdRate,
    usCashUsd: toNumber(value.usCashUsd),
  };
}

function findHolding(id) {
  return state.holdings.find((item) => item.id === id);
}

function findUsHolding(id) {
  return state.usHoldings.find((item) => item.id === id);
}

function findFund(id) {
  return state.funds.find((item) => item.id === id);
}

function findCryptoContract(id) {
  return state.cryptoContracts.find((item) => item.id === id);
}

function keyIcon() {
  return `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="5" cy="12" r="3"></circle>
      <path d="M8 12h12"></path>
      <path d="M16 12v3"></path>
      <path d="M20 12v4"></path>
    </svg>
  `;
}

function starIcon() {
  return `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2.8l2.7 5.6 6.2.9-4.5 4.4 1.1 6.2-5.5-2.9-5.5 2.9 1.1-6.2-4.5-4.4 6.2-.9L12 2.8z"></path>
    </svg>
  `;
}

function editIcon() {
  return `
    <svg viewBox="0 0 24 24" aria-hidden="true" width="15" height="15">
      <path d="M4 20h4.5L19 9.5 14.5 5 4 15.5V20Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
      <path d="M13 6.5 17.5 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    </svg>
  `;
}

function normalizeSymbol(value) {
  return value.trim().toUpperCase();
}

function getCryptoBaseAsset(value) {
  const symbol = normalizeSymbol(String(value || ""));
  const quoteAssets = ["USDT", "USDC", "BUSD", "USD", "TWD", "BTC", "ETH"];
  const quoteAsset = quoteAssets.find((quote) => symbol.endsWith(quote) && symbol.length > quote.length);
  return quoteAsset ? symbol.slice(0, -quoteAsset.length) : (symbol || "資產");
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function toOptionalNumber(value) {
  if (value === "" || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function money(value) {
  return new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency: "TWD",
    maximumFractionDigits: 0,
    minimumFractionDigits: 0,
  }).format(value || 0);
}

function usdMoney(value) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(value || 0);
}

function unitMoney(value) {
  return new Intl.NumberFormat("zh-TW", {
    style: "currency",
    currency: "TWD",
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  }).format(value || 0);
}

function signedMoney(value) {
  return `${value >= 0 ? "+" : "-"}${money(Math.abs(value))}`;
}

function signedUsdMoney(value) {
  return `${value >= 0 ? "+" : "-"}${usdMoney(Math.abs(value))}`;
}

function signedNumber(value, digits = 2) {
  return `${value >= 0 ? "+" : "-"}${formatNumber(Math.abs(value), digits)}`;
}

function signedPercent(value, digits = 0) {
  return `${value >= 0 ? "+" : "-"}${formatNumber(Math.abs(value), digits)}%`;
}

function shortMoney(value) {
  if (Math.abs(value) >= 100000000) return `${formatNumber(value / 100000000, 0)}億`;
  if (Math.abs(value) >= 10000) return `${formatNumber(value / 10000, 0)}萬`;
  return formatNumber(value, 0);
}

function formatNumber(value, digits = 0) {
  return new Intl.NumberFormat("zh-TW", {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  }).format(value || 0);
}

function todayISO() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateForInput(value) {
  const iso = parseDateInput(value);
  return iso ? iso.replaceAll("-", "/") : "";
}

function parseDateInput(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return "";
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

backfillHistoryCosts();
if (captureDailyPrices()) persistLocalState();
render();
initCloudSync();
window.setInterval(() => { if (!document.hidden) refreshDailyChangeLabels(); }, 60000);
document.addEventListener("visibilitychange", refreshDailyChangeLabels);
window.addEventListener("focus", refreshDailyChangeLabels);
