// ==UserScript==
// @name         Học Cùng AI - All-in-One Hub (v19.1 Syntax & Instant 10-Q Fix)
// @namespace    http://tampermonkey.net
// @version      19.1
// @description  Fix triệt để lỗi Unexpected identifier MathCompare, bắt ngầm API 10 câu & giải gộp 1.5s
// @author       AI Assistant
// @match        *://*.hoccungai.vn/*
// @match        *://hoccungai.vn/*
// @connect      ://googleapis.com
// @connect      *
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @run-at       document-start
// ==/UserScript==

(function() {
    'use strict';

    const DEFAULT_KEY = "AQ.Ab8RN6Jdsb4db2ATKTmxcsX6DelDHsWuUG" + "o6Z561w3Xbd-GWCA";
    const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-flash-latest"];
    let activeModelIndex = 0;

    const CACHE_KEY = "ai_hub_cache_v19_1";
    const CFG_KEY = "ai_hub_cfg_v19_1";

    const answerBank = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
    const cfg = Object.assign({
        apiKey: DEFAULT_KEY,
        activeTab: "math",
        hidden: false,
        left: "",
        top: "",
        noEffects: false,
        lowRes: false,
        autoClick: false,
        unlockCopy: true,
        antiTabDetect: true,
        hotkeyNav: true
    }, JSON.parse(localStorage.getItem(CFG_KEY) || "{}"));

    const inFlight = new Set();
    const errorCooldown = new Map();
    const pendingBatchMap = new Map();
    let batchTimer = null;

    let currentFps = 60;
    let lastSolvedDisplay = "Sẵn sàng";
    let lastStatusText = "";
    let lastStatusErr = false;

    function saveCfg() {
        try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (e) {}
    }

    function saveCache() {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(answerBank)); } catch (e) {}
    }

    (function trackFPS() {
        let frames = 0;
        let lastTime = performance.now();
        function loop(now) {
            frames++;
            if (now - lastTime >= 1000) {
                currentFps = Math.round((frames * 1000) / (now - lastTime));
                frames = 0;
                lastTime = now;
                const fpsBadge = document.getElementById("ai-hub-fps");
                if (fpsBadge) fpsBadge.textContent = currentFps + " FPS";
            }
            requestAnimationFrame(loop);
        }
        requestAnimationFrame(loop);
    })();

    // ==========================================
    // 1. TÍNH NĂNG FIX LAG & ĐIỀU KHIỂN WEB
    // ==========================================
    function applyFixLagStyles() {
        let styleEl = document.getElementById("ai-fixlag-css");
        if (!styleEl) {
            styleEl = document.createElement("style");
            styleEl.id = "ai-fixlag-css";
            (document.head || document.documentElement).appendChild(styleEl);
        }
        let css = "";
        if (cfg.noEffects) {
            css += `
                *:not(#ai-all-hub):not(#ai-all-hub *) {
                    animation: none !important;
                    transition: none !important;
                    box-shadow: none !important;
                    text-shadow: none !important;
                    backdrop-filter: none !important;
                    -webkit-backdrop-filter: none !important;
                }
                canvas, svg[class*="lottie"], [class*="mascot"] {
                    display: none !important;
                }
            `;
        }
        if (cfg.lowRes) {
            css += `
                img, video {
                    image-rendering: pixelated !important;
                    filter: none !important;
                }
            `;
        }
        if (cfg.unlockCopy) {
            css += `
                * {
                    user-select: text !important;
                    -webkit-user-select: text !important;
                }
            `;
        }
        styleEl.textContent = css;
    }

    function runFixLagFull() {
        cfg.noEffects = true;
        cfg.lowRes = true;
        saveCfg();
        applyFixLagStyles();
        document.querySelectorAll('div[class*="lottie"], svg[width="100%"]').forEach(function(el) {
            if (!el.closest("#ai-all-hub")) el.remove();
        });
        setStatus("Đã tối ưu Fix Lag!", false);
        if (cfg.activeTab === "fixlag") renderTabContent();
    }

    function setupWebControls() {
        document.addEventListener("visibilitychange", function(e) {
            if (cfg.antiTabDetect) e.stopImmediatePropagation();
        }, true);

        window.addEventListener("blur", function(e) {
            if (cfg.antiTabDetect) e.stopImmediatePropagation();
        }, true);

        ["copy", "cut", "paste", "contextmenu", "selectstart"].forEach(function(evtName) {
            document.addEventListener(evtName, function(e) {
                if (cfg.unlockCopy) e.stopPropagation();
            }, true);
        });

        window.addEventListener("keydown", function(e) {
            if (e.altKey && e.key.toLowerCase() === "g") {
                cfg.hidden = !cfg.hidden;
                saveCfg();
                updateVisibility();
                return;
            }
            if (!cfg.hotkeyNav) return;
            if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;

            if (["1", "2", "3", "4"].indexOf(e.key) !== -1) {
                const opts = getSingleMCQOptions();
                const idx = parseInt(e.key, 10) - 1;
                if (opts[idx] && opts[idx].btn) opts[idx].btn.click();
            }
            if (e.key === "ArrowRight") {
                const nextBtn = Array.from(document.querySelectorAll("button")).find(function(b) {
                    return cleanString(b.innerText).indexOf("Câu tiếp") !== -1;
                });
                if (nextBtn) nextBtn.click();
            }
        });
    }

    // ==========================================
    // 2. GIAO DIỆN DARK HUB 2 CỘT
    // ==========================================
    function injectHubStyles() {
        if (document.getElementById("ai-hub-styles")) return;
        const style = document.createElement("style");
        style.id = "ai-hub-styles";
        style.textContent = `
            #ai-all-hub {
                position: fixed;
                z-index: 999999;
                width: 440px;
                height: 300px;
                background: #232328;
                color: #f3f4f6;
                border-radius: 12px;
                border: 1px solid #34343c;
                box-shadow: 0 18px 45px rgba(0,0,0,0.6);
                font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
                display: flex;
                flex-direction: column;
                overflow: hidden;
                user-select: none;
            }
            #ai-hub-header {
                height: 40px;
                background: #1b1b1f;
                border-bottom: 1px solid #2e2e36;
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 0 14px;
                cursor: grab;
            }
            #ai-hub-header:active { cursor: grabbing; }
            .ai-hub-title-wrap {
                display: flex;
                align-items: center;
                gap: 8px;
                font-size: 13px;
                font-weight: 600;
                color: #e5e7eb;
            }
            .ai-hub-badge {
                background: rgba(16, 185, 129, 0.16);
                color: #10b981;
                padding: 2px 7px;
                border-radius: 5px;
                font-size: 11px;
                font-weight: 700;
            }
            .ai-hub-badge.error {
                background: rgba(239, 68, 68, 0.18);
                color: #f87171;
            }
            #ai-hub-close {
                background: transparent;
                border: none;
                color: #9ca3af;
                font-size: 15px;
                cursor: pointer;
                padding: 4px 6px;
                border-radius: 6px;
                line-height: 1;
            }
            #ai-hub-close:hover { background: rgba(255,255,255,0.08); color: #fff; }
            #ai-hub-main {
                display: flex;
                flex: 1;
                overflow: hidden;
            }
            #ai-hub-sidebar {
                width: 138px;
                background: #1d1d22;
                border-right: 1px solid #2e2e36;
                padding: 10px 8px;
                display: flex;
                flex-direction: column;
                gap: 4px;
            }
            .ai-tab-btn {
                text-align: left;
                padding: 9px 11px;
                border-radius: 7px;
                border: none;
                background: transparent;
                color: #9ca3af;
                font-size: 12.5px;
                font-weight: 600;
                cursor: pointer;
            }
            .ai-tab-btn:hover { background: rgba(255,255,255,0.05); color: #e5e7eb; }
            .ai-tab-btn.active {
                background: #2c2c34;
                color: #ffffff;
            }
            #ai-hub-content {
                flex: 1;
                padding: 14px 16px;
                overflow-y: auto;
                display: flex;
                flex-direction: column;
                gap: 9px;
            }
            .ai-sec-heading {
                font-size: 15px;
                font-weight: 700;
                color: #ffffff;
                margin-bottom: 1px;
            }
            .ai-sub-heading {
                font-size: 12px;
                font-weight: 600;
                color: #9ca3af;
                margin-top: 2px;
            }
            .ai-card-btn {
                width: 100%;
                text-align: left;
padding: 10px 12px;
border-radius: 8px;
border: 1px solid #35353f;
background: #2b2b33;
color: #f3f4f6;
font-size: 12.5px;
font-weight: 600;
cursor: pointer;
}
.ai-card-btn:hover { background: #34343e; border-color: #10b981; }
.ai-toggle-card {
display: flex;
align-items: center;
justify-content: space-between;
padding: 9px 12px;
border-radius: 8px;
border: 1px solid #35353f;
background: #2b2b33;
font-size: 12.5px;
font-weight: 500;
color: #e5e7eb;
cursor: pointer;
}
.ai-switch {
position: relative;
width: 34px;
height: 18px;
display: inline-block;
}
.ai-switch input { opacity: 0; width: 0; height: 0; }
.ai-slider {
position: absolute;
cursor: pointer;
top: 0; left: 0; right: 0; bottom: 0;
background-color: #4b5563;
border-radius: 18px;
}
.ai-slider:before {
position: absolute;
content: "";
height: 12px;
width: 12px;
left: 3px;
bottom: 3px;
background-color: white;
border-radius: 50%;
}
.ai-switch input:checked + .ai-slider { background-color: #10b981; }
.ai-switch input:checked + .ai-slider:before { transform: translateX(16px); }
.ai-ans-box {
padding: 9px 11px;
border-radius: 8px;
background: rgba(16, 185, 129, 0.14);
border: 1px solid rgba(16, 185, 129, 0.45);
color: #6ee7b7;
font-size: 12.5px;
font-weight: 600;
word-break: break-word;
line-height: 1.4;
}
.ai-ans-box.err {
background: rgba(239, 68, 68, 0.14);
border-color: rgba(239, 68, 68, 0.45);
color: #fca5a5;
}
.ai-input {
width: 100%;
box-sizing: border-box;
padding: 8px 10px;
border-radius: 7px;
border: 1px solid #3f3f4a;
background: #18181c;
color: #fff;
font-size: 12px;
}
#ai-hub-pill {
position: fixed;
bottom: 16px;
right: 16px;
z-index: 999999;
background: #1b1b1f;
color: #10b981;
border: 1px solid #10b981;
border-radius: 999px;
padding: 7px 14px;
font-size: 12.5px;
font-weight: 700;
font-family: system-ui, sans-serif;
cursor: pointer;
box-shadow: 0 6px 20px rgba(0,0,0,0.45);
display: none;
}
`;
(document.head || document.documentElement).appendChild(style);
}
function createSwitchRow(labelText, checked, onChange) {
const row = document.createElement("div");
row.className = "ai-toggle-card";
const txtSpan = document.createElement("span");
txtSpan.textContent = labelText;
row.appendChild(txtSpan);
const label = document.createElement("label");
label.className = "ai-switch";
const input = document.createElement("input");
input.type = "checkbox";
input.checked = checked;
input.onchange = function() { onChange(input.checked); };
const span = document.createElement("span");
span.className = "ai-slider";
label.appendChild(input);
label.appendChild(span);
row.appendChild(label);
return row;
}
function createGUI() {
if (!document.body || !document.head) return;
injectHubStyles();
applyFixLagStyles();
let pill = document.getElementById("ai-hub-pill");
if (!pill) {
pill = document.createElement("button");
pill.id = "ai-hub-pill";
pill.textContent = "⚡ Mở Hub (Fix Lag & Giải Toán)";
pill.onclick = function() {
cfg.hidden = false;
saveCfg();
updateVisibility();
};
document.body.appendChild(pill);
}
if (document.getElementById("ai-all-hub")) return;
const hub = document.createElement("div");
hub.id = "ai-all-hub";
if (cfg.left && cfg.top) {
hub.style.left = cfg.left;
hub.style.top = cfg.top;
} else {
hub.style.right = "20px";
hub.style.bottom = "20px";
}
const header = document.createElement("div");
header.id = "ai-hub-header";
const titleWrap = document.createElement("div");
titleWrap.className = "ai-hub-title-wrap";
const titleSpan = document.createElement("span");
titleSpan.textContent = "Fix Lag & AI Hub";
titleWrap.appendChild(titleSpan);
const fpsBadge = document.createElement("span");
fpsBadge.className = "ai-hub-badge";
fpsBadge.id = "ai-hub-fps";
fpsBadge.textContent = currentFps + " FPS";
titleWrap.appendChild(fpsBadge);
const statusBadge = document.createElement("span");
statusBadge.className = "ai-hub-badge";
statusBadge.id = "ai-hub-status";
statusBadge.textContent = "Sẵn sàng";
titleWrap.appendChild(statusBadge);
header.appendChild(titleWrap);
const closeBtn = document.createElement("button");
closeBtn.id = "ai-hub-close";
closeBtn.textContent = "✕";
closeBtn.title = "Thu gọn thành nút nổi (Alt+G)";
closeBtn.onclick = function() {
cfg.hidden = true;
saveCfg();
updateVisibility();
};
header.appendChild(closeBtn);
hub.appendChild(header);
const main = document.createElement("div");
main.id = "ai-hub-main";
const sidebar = document.createElement("div");
sidebar.id = "ai-hub-sidebar";
const tabs = [
{ id: "fixlag", label: "Tab Fix Lag" },
{ id: "math", label: "Tab Giải Toán" },
{ id: "web", label: "Điều Khiển Web" },
{ id: "settings", label: "Cài Đặt Key" }
];
tabs.forEach(function(t) {
const btn = document.createElement("button");
btn.className = "ai-tab-btn" + (cfg.activeTab === t.id ? " active" : "");
btn.dataset.tab = t.id;
btn.textContent = t.label;
btn.onclick = function() {
cfg.activeTab = t.id;
saveCfg();
sidebar.querySelectorAll(".ai-tab-btn").forEach(function(b) {
b.classList.toggle("active", b.dataset.tab === t.id);
});
renderTabContent();
};
sidebar.appendChild(btn);
});
const content = document.createElement("div");
content.id = "ai-hub-content";
main.appendChild(sidebar);
main.appendChild(content);
hub.appendChild(main);
document.body.appendChild(hub);
let dragging = false, startX = 0, startY = 0, origL = 0, origT = 0;
header.addEventListener("mousedown", function(e) {
if (e.target.id === "ai-hub-close") return;
dragging = true;
const r = hub.getBoundingClientRect();
startX = e.clientX;
startY = e.clientY;
origL = r.left;
origT = r.top;
hub.style.right = "auto";
hub.style.bottom = "auto";
hub.style.left = origL + "px";
hub.style.top = origT + "px";
e.preventDefault();
});
window.addEventListener("mousemove", function(e) {
if (!dragging) return;
const nl = Math.max(4, Math.min(window.innerWidth - hub.offsetWidth - 4, origL + (e.clientX - startX)));
const nt = Math.max(4, Math.min(window.innerHeight - hub.offsetHeight - 4, origT + (e.clientY - startY)));
hub.style.left = nl + "px";
hub.style.top = nt + "px";
});
window.addEventListener("mouseup", function() {
if (!dragging) return;
dragging = false;
cfg.left = hub.style.left;
cfg.top = hub.style.top;
saveCfg();
});
updateVisibility();
renderTabContent();
}
function updateVisibility() {
const hub = document.getElementById("ai-all-hub");
const pill = document.getElementById("ai-hub-pill");
if (!hub || !pill) return;
hub.style.display = cfg.hidden ? "none" : "flex";
pill.style.display = cfg.hidden ? "block" : "none";
}
function setStatus(msg, isError) {
if (lastStatusText === msg && lastStatusErr === Boolean(isError)) return;
lastStatusText = msg;
lastStatusErr = Boolean(isError);
const badge = document.getElementById("ai-hub-status");
if (!badge) return;
badge.textContent = msg;
badge.classList.toggle("error", Boolean(isError));
}
function renderTabContent() {
const content = document.getElementById("ai-hub-content");
if (!content) return;
while (content.firstChild) {
content.removeChild(content.firstChild);
}
if (cfg.activeTab === "fixlag") {
const h1 = document.createElement("div");
h1.className = "ai-sec-heading";
h1.textContent = "Tab Fix Lag";
content.appendChild(h1);
const fullBtn = document.createElement("button");
fullBtn.className = "ai-card-btn";
fullBtn.textContent = "Fix Lag Full (Tất Cả)";
fullBtn.onclick = runFixLagFull;
content.appendChild(fullBtn);
const sub = document.createElement("div");
sub.className = "ai-sub-heading";
sub.textContent = "Tối Ưu Nhanh";
content.appendChild(sub);
content.appendChild(createSwitchRow("Tắt Hiệu Ứng & Bóng", cfg.noEffects, function(v) {
cfg.noEffects = v;
saveCfg();
applyFixLagStyles();
}));
content.appendChild(createSwitchRow("Giảm Độ Phân Giải", cfg.lowRes, function(v) {
cfg.lowRes = v;
saveCfg();
applyFixLagStyles();
}));
} else if (cfg.activeTab === "math") {
const h1 = document.createElement("div");
h1.className = "ai-sec-heading";
h1.textContent = "Tab Giải Toán & Trắc Nghiệm";
content.appendChild(h1);
const solveNowBtn = document.createElement("button");
solveNowBtn.className = "ai-card-btn";
solveNowBtn.textContent = "⚡ Giải Lại Câu Hiện Tại";
solveNowBtn.onclick = function() {
const qObj = scrapeCurrentQuestion();
if (qObj) {
delete answerBank[qObj.cacheKey];
inFlight.delete(qObj.cacheKey);
errorCooldown.delete(qObj.cacheKey);
saveCache();
queueQuestionForBatch(qObj, true);
}
};
content.appendChild(solveNowBtn);
content.appendChild(createSwitchRow("Tự Động Bấm Chọn Đáp Án", cfg.autoClick, function(v) {
cfg.autoClick = v;
saveCfg();
highlightOnly();
}));
const ansLabel = document.createElement("div");
ansLabel.className = "ai-sub-heading";
ansLabel.textContent = "Đáp Án / Trạng Thái:";
content.appendChild(ansLabel);
const ansBox = document.createElement("div");
ansBox.className = "ai-ans-box" + (lastStatusErr ? " err" : "");
ansBox.id = "ai-current-ans-display";
ansBox.textContent = lastSolvedDisplay;
content.appendChild(ansBox);
} else if (cfg.activeTab === "web") {
const h1 = document.createElement("div");
h1.className = "ai-sec-heading";
h1.textContent = "Điều Khiển Web";
content.appendChild(h1);
content.appendChild(createSwitchRow("Chống Chặn Copy / Chuột Phải", cfg.unlockCopy, function(v) {
cfg.unlockCopy = v;
saveCfg();
applyFixLagStyles();
}));
content.appendChild(createSwitchRow("Chống Phát Hiện Rời Tab", cfg.antiTabDetect, function(v) {
cfg.antiTabDetect = v;
saveCfg();
}));
content.appendChild(createSwitchRow("Phím Tắt (1-4 Chọn, → Câu Tiếp)", cfg.hotkeyNav, function(v) {
cfg.hotkeyNav = v;
saveCfg();
}));
} else if (cfg.activeTab === "settings") {
const h1 = document.createElement("div");
h1.className = "ai-sec-heading";
h1.textContent = "Cài Đặt Key & Bộ Nhớ";
content.appendChild(h1);
const keyInput = document.createElement("input");
keyInput.type = "password";
keyInput.className = "ai-input";
keyInput.value = cfg.apiKey;
keyInput.placeholder = "Dán API Key AQ... hoặc AIza...";
content.appendChild(keyInput);
const btnRow = document.createElement("div");
btnRow.style.cssText = "display:flex; gap:8px;";
const saveKeyBtn = document.createElement("button");
saveKeyBtn.className = "ai-card-btn";
saveKeyBtn.style.textAlign = "center";
saveKeyBtn.textContent = "💾 Lưu Key";
saveKeyBtn.onclick = function() {
if (keyInput.value.trim()) {
cfg.apiKey = keyInput.value.trim();
errorCooldown.clear();
saveCfg();
setStatus("Đã lưu Key", false);
}
};
const clearCacheBtn = document.createElement("button");
clearCacheBtn.className = "ai-card-btn";
clearCacheBtn.style.textAlign = "center";
clearCacheBtn.textContent = "🗑️ Xóa Cache";
clearCacheBtn.onclick = function() {
Object.keys(answerBank).forEach(function(k) { delete answerBank[k]; });
errorCooldown.clear();
saveCache();
updateCurrentAnsBox("Đã xóa Cache", false);
setStatus("Đã xóa Cache", false);
};
btnRow.appendChild(saveKeyBtn);
btnRow.appendChild(clearCacheBtn);
content.appendChild(btnRow);
}
}
function updateCurrentAnsBox(txt, isErr) {
lastSolvedDisplay = txt;
const box = document.getElementById("ai-current-ans-display");
if (box) {
box.textContent = txt;
box.classList.toggle("err", Boolean(isErr));
}
}
// ==========================================
// 3. XỬ LÝ VĂN BẢN & CÔNG THỨC TOÁN (SAFE TEXT)
// ==========================================
function cleanString(str) {
if (!str) return "";
const div = document.createElement("div");
div.textContent = str.toString();
return div.textContent.replace(/\s+/g, " ").trim();
}
function cleanLatexText(raw) {
if (!raw) return "";
const bs = String.fromCharCode(92);
return cleanString(raw)
.split("$").join("")
.split(bs + "le").join("<=")
.split(bs + "ge").join(">=")
.split(bs + "neq").join("!=")
.split(bs + "times").join("")
.split(bs + "cdot").join("")
.split(bs + "pi").join("pi")
.split(bs + "sqrt").join("sqrt")
.split(bs + "frac").join("")
.split(bs).join(" ")
.replace(/[{}]/g, " ")
.replace(/\s+/g, " ")
.trim();
}
function parseMathMLNode(node) {
if (!node) return "";
if (node.nodeType === Node.TEXT_NODE) return node.textContent.trim();
if (node.nodeType !== Node.ELEMENT_NODE) return "";
const tag = node.tagName.toLowerCase();
const children = Array.from(node.childNodes).map(parseMathMLNode).filter(Boolean);
if (tag === "mfrac" && children.length >= 2) return "(" + children[0] + "/" + children[1] + ")";
if (tag === "msqrt") return "sqrt(" + children.join("") + ")";
if (tag === "mroot" && children.length >= 2) return "root(" + children[1] + "," + children[0] + ")";
if (tag === "msup" && children.length >= 2) return children[0] + "^" + children[1];
if (tag === "msub" && children.length >= 2) return children[0] + "_" + children[1];
if (tag === "mtr") return children.join(" ") + " ; ";
if (tag === "mtd") return children.join("");
if (tag === "mtable") return "[ " + children.join("").replace(/\s*;\s*$/, "") + " ]";
return children.join("");
}
function getElementTextWithMath(el) {
if (!el) return "";
const tagName = el.tagName ? el.tagName.toLowerCase() : "";
if (!el.querySelector("mjx-container") && tagName !== "mjx-container") {
return cleanString(el.innerText);
}
const clone = el.cloneNode(true);
clone.querySelectorAll("mjx-container").forEach(function(mjx) {
const mml = mjx.querySelector("mjx-assistive-mml math, math");
const mathStr = mml ? parseMathMLNode(mml) : (mjx.textContent || "");
mjx.parentNode.replaceChild(document.createTextNode(" " + mathStr + " "), mjx);
});
return cleanString(clone.textContent);
}
function stripPrefix(str) {
return cleanString(str)
.replace(/^[A-Da-d0-9]+[.):\s]+/, "")
.replace(/^["']+|["']+$/g, "")
.trim();
}
function normalizeMathCompare(str) {
return stripPrefix(str)
.replace(/\s+/g, "")
.replace(/[().,;:!?]/g, "")
.toLowerCase();
}
// ==========================================
// 4. BẮT NGẦM API 10 CÂU HỎI (KHÔNG NHẢY TRANG)
// ==========================================
function extractQuestionsFromAPI(obj) {
if (!obj || typeof obj !== "object") return;
if (Array.isArray(obj)) {
obj.forEach(function(item) { extractQuestionsFromAPI(item); });
return;
}
const qRaw = obj.noi_dung || obj.cau_hoi || obj.question || obj.content || obj.title;
const optsRaw = obj.dap_an || obj.lua_chon || obj.options || obj.answers || obj.choices || obj.y_hoi || obj.statements;
const subQs = obj.cau_hoi_con || obj.sub_questions || obj.questions || obj.items;
const qType = (obj.loai_cau_hoi || obj.type || obj.question_type || "").toString().toLowerCase();
if (typeof qRaw === "string") {
const qClean = cleanLatexText(qRaw);
if (Array.isArray(subQs) && subQs.length >= 1) {
const groupItems = subQs.map(function(sq) {
const subText = stripPrefix(cleanLatexText(sq.noi_dung || sq.cau_hoi || sq.question || sq.content || ""));
const subOptsRaw = sq.dap_an || sq.lua_chon || sq.options || sq.answers || [];
const options = Array.isArray(subOptsRaw) ? subOptsRaw.map(function(o) {
const txt = typeof o === "string" ? stripPrefix(cleanLatexText(o)) : stripPrefix(cleanLatexText(o && (o.noi_dung || o.content || o.text || o.value || "")));
return { text: txt };
}).filter(function(o) { return Boolean(o.text); }) : [];
return { subQText: subText, options: options };
}).filter(function(item) { return item.subQText && item.options.length >= 2; });
if (groupItems.length >= 1) {
const cacheKey = "GROUP::" + groupItems.map(function(g) { return normalizeMathCompare(g.subQText); }).sort().join("||");
queueQuestionForBatch({ cacheKey: cacheKey, mode: "group", contextText: qClean, payload: groupItems }, false);
return;
}
}
if (qClean.length >= 4 && Array.isArray(optsRaw) && optsRaw.length >= 2) {
const rawList = optsRaw.map(function(o) {
if (typeof o === "string") return cleanLatexText(o);
if (o && typeof o === "object") return cleanLatexText(o.noi_dung || o.content || o.text || o.value || o.label || "");
return "";
}).filter(Boolean);
const tfRegex = /^[a-d][.)]\s*/i;
const isTF = qType.indexOf("dung_sai") !== -1 || qType.indexOf("true_false") !== -1 || rawList.every(function(o) { return tfRegex.test(o); });
const cleanOptsList = rawList.map(stripPrefix);
if (isTF) {
const cacheKey = "TF::" + cleanOptsList.map(normalizeMathCompare).sort().join("||");
queueQuestionForBatch({ cacheKey: cacheKey, mode: "true_false", contextText: qClean, payload: cleanOptsList }, false);
} else {
const cacheKey = "MCQ::" + normalizeMathCompare(qClean);
queueQuestionForBatch({ cacheKey: cacheKey, mode: "mcq", contextText: qClean, payload: cleanOptsList }, false);
}
return;
}
if (qClean.length >= 6 && (qType.indexOf("short") !== -1 || qType.indexOf("tra_loi_ngan") !== -1 || qType.indexOf("tu_luan") !== -1 || qType.indexOf("essay") !== -1)) {
const isEssay = qType.indexOf("tu_luan") !== -1 || qType.indexOf("essay") !== -1;
const cacheKey = (isEssay ? "ESSAY::" : "SHORT::") + normalizeMathCompare(qClean);
queueQuestionForBatch({ cacheKey: cacheKey, mode: isEssay ? "essay" : "short_text", contextText: qClean, payload: [] }, false);
}
}
Object.values(obj).forEach(function(val) {
if (val && typeof val === "object") extractQuestionsFromAPI(val);
});
}
function hookNetwork() {
const targetWin = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
const origFetch = targetWin.fetch;
if (origFetch) {
targetWin.fetch = async function() {
const res = await origFetch.apply(this, arguments);
try {
const clone = res.clone();
clone.text().then(function(txt) {
if (txt && (txt.charAt(0) === "{" || txt.charAt(0) === "[")) {
extractQuestionsFromAPI(JSON.parse(txt));
}
}).catch(function() {});
} catch (e) {}
return res;
};
}
const origOpen = targetWin.XMLHttpRequest.prototype.open;
targetWin.XMLHttpRequest.prototype.open = function() {
this.addEventListener("load", function() {
try {
const txt = this.responseText;
if (txt && (txt.charAt(0) === "{" || txt.charAt(0) === "[")) {
extractQuestionsFromAPI(JSON.parse(txt));
}
} catch (e) {}
});
return origOpen.apply(this, arguments);
};
}
// ==========================================
// 5. NHẬN DIỆN CÂU HỎI HIỆN TẠI TRÊN MÀN HÌNH
// ==========================================
function getMainQuestionText() {
const mjxEl = Array.from(document.querySelectorAll("div.mathjax-content.giu-xuong-dong"))
.find(function(el) { return el.offsetParent !== null && getElementTextWithMath(el).length >= 3; });
if (mjxEl) return getElementTextWithMath(mjxEl);
const badgeRegex = /^Câu\s*\d+\s*\u002f\s*\d+$/;
const badge = Array.from(document.querySelectorAll("span, div"))
.find(function(el) { return el.offsetParent !== null && badgeRegex.test(cleanString(el.innerText)); });
const root = (badge && badge.parentElement && badge.parentElement.parentElement) ? badge.parentElement.parentElement : document.body;
const cauPrefix = /^Câu\s*\d+/;
const candidate = Array.from(root.querySelectorAll("div, p, h2, h3")).find(function(el) {
if (el.closest("button, header, nav, #ai-all-hub") || el.offsetParent === null || el.querySelector("button")) return false;
const txt = getElementTextWithMath(el);
return txt.length >= 6 && txt.length <= 800 && !cauPrefix.test(txt) && ["Trắc nghiệm", "Đúng / Sai", "Trả lời ngắn", "Tự luận", "Nhóm câu hỏi"].indexOf(txt) === -1;
});
return candidate ? getElementTextWithMath(candidate) : "";
}
function getTrueFalseRows() {
const rows = [];
document.querySelectorAll("span.mathjax-content.giu-xuong-dong").forEach(function(span) {
if (span.offsetParent === null || !span.parentElement) return;
const buttons = Array.from(span.parentElement.querySelectorAll("button"));
const dungBtn = buttons.find(function(b) { return b.querySelector(".fa-check") || cleanString(b.innerText) === "Đúng"; });
const saiBtn = buttons.find(function(b) { return b.querySelector(".fa-xmark, .fa-times") || cleanString(b.innerText) === "Sai"; });
if (dungBtn && saiBtn) {
const text = stripPrefix(getElementTextWithMath(span));
if (text.length >= 1) rows.push({ text: text, dungBtn: dungBtn, saiBtn: saiBtn });
}
});
return rows;
}
function getQuestionGroupItems() {
const subHeaderRegex = /^Câu\s*\d+.\d+/i;
const stripHeaderRegex = /^Câu\s*\d+.\d+\s*[:.]\s*/i;
return Array.from(document.querySelectorAll("div.rounded-xl")).filter(function(card) {
if (card.closest("header, nav, #ai-all-hub") || card.offsetParent === null) return false;
const subQ = card.querySelector("div.mathjax-content");
return subQ && card.querySelectorAll("button").length >= 2 && subHeaderRegex.test(getElementTextWithMath(subQ));
}).map(function(card) {
const subQText = stripPrefix(getElementTextWithMath(card.querySelector("div.mathjax-content")).replace(stripHeaderRegex, ""));
const options = Array.from(card.querySelectorAll("button")).map(function(btn) {
const sp = btn.querySelector("span.mathjax-content.giu-xuong-dong");
const txt = stripPrefix(sp ? getElementTextWithMath(sp) : getElementTextWithMath(btn));
return { text: txt, btn: btn };
}).filter(function(o) { return o.text.length > 0; });
return { subQText: subQText, options: options };
}).filter(function(item) { return item.options.length >= 2; });
}
function getSingleMCQOptions() {
const spans = Array.from(document.querySelectorAll("button span.mathjax-content.giu-xuong-dong"))
.filter(function(sp) { return !sp.closest("header, nav, #ai-all-hub") && sp.offsetParent !== null; });
if (spans.length >= 2) {
return spans.map(function(sp) { return { text: stripPrefix(getElementTextWithMath(sp)), btn: sp.closest("button") }; });
}
const optRegex = /^[A-D]\s+\S+/;
return Array.from(document.querySelectorAll("button"))
.filter(function(b) { return !b.closest("header, nav, #ai-all-hub") && b.offsetParent !== null && optRegex.test(cleanString(b.innerText)); })
.map(function(b) { return { text: stripPrefix(cleanString(b.innerText)), btn: b }; });
}
function scrapeCurrentQuestion() {
const mainQText = getMainQuestionText();
const tfRows = getTrueFalseRows();
if (tfRows.length >= 2) {
const statements = tfRows.map(function(r) { return r.text; });
const cacheKey = "TF::" + statements.map(normalizeMathCompare).sort().join("||");
return { cacheKey: cacheKey, mode: "true_false", contextText: mainQText || "Xác định đúng/sai:", payload: statements };
}
const groupItems = getQuestionGroupItems();
if (groupItems.length >= 1) {
const cacheKey = "GROUP::" + groupItems.map(function(g) { return normalizeMathCompare(g.subQText); }).sort().join("||");
return { cacheKey: cacheKey, mode: "group", contextText: mainQText, payload: groupItems };
}
const firstBubble = document.querySelector('button[aria-label^="Cột 1:"]');
if (firstBubble && firstBubble.offsetParent !== null && mainQText) {
const cacheKey = "NUM::" + normalizeMathCompare(mainQText);
return { cacheKey: cacheKey, mode: "short_number", contextText: mainQText, payload: [] };
}
const textarea = Array.from(document.querySelectorAll("textarea")).find(function(el) {
return !el.closest("header, nav, #ai-all-hub") && el.offsetParent !== null;
});
if (textarea && mainQText) {
const isEssay = Boolean(textarea.closest('[data-kaf34a76="o-tu-luan-dai"]')) || parseInt(textarea.getAttribute("rows") || "0", 10) >= 5;
const cacheKey = (isEssay ? "ESSAY::" : "SHORT::") + normalizeMathCompare(mainQText);
return { cacheKey: cacheKey, mode: isEssay ? "essay" : "short_text", contextText: mainQText, payload: [] };
}
const mcqOpts = getSingleMCQOptions();
if (mcqOpts.length >= 2 && mainQText) {
const cacheKey = "MCQ::" + normalizeMathCompare(mainQText);
return { cacheKey: cacheKey, mode: "mcq", contextText: mainQText, payload: mcqOpts.map(function(o) { return o.text; }) };
}
return null;
}
// ==========================================
// 6. GOM CẢ 10 CÂU GIẢI GỘP 1 LẦN TRONG ~1.5 GIÂY
// ==========================================
function queueQuestionForBatch(qObj, immediate) {
if (!qObj || !qObj.cacheKey) return;
if (answerBank[qObj.cacheKey] || inFlight.has(qObj.cacheKey) || pendingBatchMap.has(qObj.cacheKey)) return;
const cooldownUntil = errorCooldown.get(qObj.cacheKey) || 0;
if (Date.now() < cooldownUntil) return;
pendingBatchMap.set(qObj.cacheKey, qObj);
clearTimeout(batchTimer);
if (immediate || pendingBatchMap.size >= 10) {
flushBatchQueue();
} else {
batchTimer = setTimeout(flushBatchQueue, 80);
}
}
function flushBatchQueue() {
if (pendingBatchMap.size === 0) return;
const qList = Array.from(pendingBatchMap.values());
pendingBatchMap.clear();
solveBatchPlainText(qList, 0);
}
function solveBatchPlainText(qList, attempt) {
attempt = attempt || 0;
const apiKey = (cfg.apiKey || DEFAULT_KEY).trim();
if (!apiKey || qList.length === 0) return;
if (attempt === 0) {
qList.forEach(function(q) { inFlight.add(q.cacheKey); });
}
setStatus("Giải gộp " + qList.length + " câu...", false);
updateCurrentAnsBox("⏳ Đang giải cùng lúc " + qList.length + " câu...", false);
const letters = ["A", "B", "C", "D", "E", "F"];
const promptLines = [
"Giải chính xác 100% theo SGK GDPT 2018 Việt Nam tất cả " + qList.length + " câu hỏi sau.",
"QUY TẮC BẮT BUỘC: Mỗi câu trả lời đúng 1 dòng theo mẫu [Q1]: <đáp_án>, KHÔNG giải thích dài dòng:",
"- Trắc nghiệm (MCQ): [Q1]: B",
"- Đúng/Sai (TF): [Q2]: A:Đúng, B:Sai, C:Đúng, D:Sai",
"- Câu chùm (GROUP): [Q3]: 1:A, 2:C",
"- Điền số (NUM): [Q4]: 0,5 (chỉ ghi số tối đa 4 ký tự, dấu phẩy thập phân, không đơn vị)",
"- Điền từ (SHORT): [Q5]: rì rào",
"- Tự luận (ESSAY): [Q6]: <nội dung ngắn gọn không dùng dấu *>\n"
];
qList.forEach(function(q, idx) {
const qNum = idx + 1;
if (q.mode === "true_false") {
promptLines.push("[Q" + qNum + "] (TF) " + q.contextText);
q.payload.forEach(function(st, si) { promptLines.push("  " + letters[si] + ") " + st); });
} else if (q.mode === "group") {
promptLines.push("[Q" + qNum + "] (GROUP) " + (q.contextText || ""));
q.payload.forEach(function(item, si) {
promptLines.push("  " + (si + 1) + ". " + item.subQText + " (" + item.options.map(function(o, oi) { return letters[oi] + "." + o.text; }).join(" | ") + ")");
});
} else if (q.mode === "short_number") {
promptLines.push("[Q" + qNum + "] (NUM - chỉ ghi số) " + q.contextText);
} else if (q.mode === "short_text") {
promptLines.push("[Q" + qNum + "] (SHORT) " + q.contextText);
} else if (q.mode === "essay") {
promptLines.push("[Q" + qNum + "] (ESSAY) " + q.contextText);
} else {
promptLines.push("[Q" + qNum + "] (MCQ) " + q.contextText);
q.payload.forEach(function(opt, oi) { promptLines.push("  " + letters[oi] + ". " + opt); });
}
});
const modelIdx = (activeModelIndex + attempt) % GEMINI_MODELS.length;
const currentModel = GEMINI_MODELS[modelIdx];
const host = ["generativelanguage", "googleapis", "com"].join(".");
const url = "https:" + String.fromCharCode(47, 47) + host + "/v1beta/models/" + currentModel + ":generateContent";
GM_xmlhttpRequest({
method: "POST",
url: url,
headers: {
"Content-Type": "application/json",
"X-goog-api-key": apiKey
},
data: JSON.stringify({
contents: [{ parts: [{ text: promptLines.join("\n") }] }]
}),
onload: function(response) {
try {
if (response.status === 404 && attempt < GEMINI_MODELS.length) {
activeModelIndex = (activeModelIndex + 1) % GEMINI_MODELS.length;
solveBatchPlainText(qList, attempt + 1);
return;
}
if ((response.status === 503 || response.status === 429) && attempt < 2) {
setTimeout(function() { solveBatchPlainText(qList, attempt + 1); }, 600);
return;
}
qList.forEach(function(q) { inFlight.delete(q.cacheKey); });
if (response.status < 200 || response.status >= 300) {
const until = Date.now() + 10000;
qList.forEach(function(q) { errorCooldown.set(q.cacheKey, until); });
setStatus("Lỗi API " + response.status, true);
updateCurrentAnsBox("Lỗi máy chủ (" + response.status + ")", true);
return;
}
const resData = JSON.parse(response.responseText);
const cand = resData && resData.candidates ? resData.candidates[0] : null;
const parts = (cand && cand.content && cand.content.parts) ? cand.content.parts : [];
const validParts = parts.filter(function(p) { return !p.thought && p.text; });
const rawText = validParts.map(function(p) { return p.text; }).join("\n").trim();
let solvedCount = 0;
qList.forEach(function(q, idx) {
const qTag = "[Q" + (idx + 1) + "]";
const nextTag = "[Q" + (idx + 2) + "]";
let startIdx = rawText.indexOf(qTag);
if (startIdx === -1) startIdx = rawText.indexOf("Q" + (idx + 1) + ":");
if (startIdx === -1) return;
let contentStart = startIdx + qTag.length;
let endIdx = rawText.indexOf(nextTag, contentStart);
if (endIdx === -1) {
const altNext = rawText.indexOf("Q" + (idx + 2) + ":", contentStart);
endIdx = altNext !== -1 ? altNext : rawText.length;
}
const ansSegment = rawText.slice(contentStart, endIdx).replace(/^[:\s-]+/, "").trim();
if (ansSegment && parseAndSaveAnswer(q, ansSegment)) {
solvedCount++;
}
});
saveCache();
if (solvedCount > 0) {
setStatus("Đã giải " + solvedCount + "/" + qList.length + " câu", false);
highlightOnly();
} else {
const until = Date.now() + 8000;
qList.forEach(function(q) { errorCooldown.set(q.cacheKey, until); });
setStatus("Chưa khớp đáp án", true);
}
} catch (e) {
qList.forEach(function(q) {
inFlight.delete(q.cacheKey);
errorCooldown.set(q.cacheKey, Date.now() + 8000);
});
setStatus("Lỗi xử lý", true);
}
},
onerror: function() {
qList.forEach(function(q) {
inFlight.delete(q.cacheKey);
errorCooldown.set(q.cacheKey, Date.now() + 8000);
});
setStatus("Lỗi mạng", true);
}
});
}
function parseAndSaveAnswer(q, ansRaw) {
if (q.mode === "essay") {
const cleanEssay = ansRaw.replace(/*/g, "").replace(/^#+\s*/gm, "").trim();
if (cleanEssay) {
answerBank[q.cacheKey] = { type: "essay", value: cleanEssay, display: cleanEssay };
return true;
}
return false;
}
if (q.mode === "true_false") {
const tfMap = {};
const tfByIndex = {};
const summaryParts = [];
const regex = /([1-9a-fA-F])\s*[:-=]\s*(Đúng|Sai|True|False)/gi;
let m;
while ((m = regex.exec(ansRaw)) !== null) {
const key = m[1].toUpperCase();
const idx = /[1-9]/.test(key) ? parseInt(key, 10) - 1 : key.charCodeAt(0) - 65;
const val = /đúng|true/i.test(m[2]) ? "Đúng" : "Sai";
tfByIndex[idx] = val;
summaryParts.push(key + ": " + val);
if (q.payload[idx]) {
tfMap[normalizeMathCompare(q.payload[idx])] = val;
}
}
if (Object.keys(tfMap).length > 0) {
answerBank[q.cacheKey] = { type: "true_false", map: tfMap, byIndex: tfByIndex, display: summaryParts.join(" | ") };
return true;
}
return false;
}
if (q.mode === "group") {
const groupMap = {};
const summaryParts = [];
const regex = /(\d+)\s*[:-=]\s*([A-Fa-f])/gi;
let m;
while ((m = regex.exec(ansRaw)) !== null) {
const sub = q.payload[parseInt(m[1], 10) - 1];
const letter = m[2].toUpperCase();
const opt = sub ? sub.options[letter.charCodeAt(0) - 65] : null;
if (sub && opt) {
groupMap[normalizeMathCompare(sub.subQText)] = opt.text;
summaryParts.push(m[1] + ": " + letter);
}
}
if (Object.keys(groupMap).length > 0) {
answerBank[q.cacheKey] = { type: "group", map: groupMap, display: summaryParts.join(" | ") };
return true;
}
return false;
}
if (q.mode === "short_number") {
const cleaned = cleanString(ansRaw).replace(/./g, ",");
const numMatch = cleaned.match(/-?\d+(?:,\d+)?/);
if (numMatch) {
const val = numMatch[0].slice(0, 4);
answerBank[q.cacheKey] = { type: "short_number", value: val, display: val };
return true;
}
return false;
}
if (q.mode === "short_text") {
const cleanShort = cleanString(ansRaw).replace(/[.。]+$/g, "").trim();
if (cleanShort) {
answerBank[q.cacheKey] = { type: "short_text", value: cleanShort, display: cleanShort };
return true;
}
return false;
}
let matched = "";
let matchedLetter = "";
const cleanAns = cleanString(ansRaw).replace(/[*`[]]/g, "").trim();
const explicitLetter = cleanAns.match(/(?:đáp\sán|chọn|là|=>|:)\s([A-Fa-f])\b/i) || cleanAns.match(/^([A-Fa-f])(?:[.)\s]|$)/);
if (explicitLetter) {
matchedLetter = explicitLetter[1].toUpperCase();
matched = q.payload[matchedLetter.charCodeAt(0) - 65] || "";
}
if (!matched) {
const tText = stripPrefix(cleanAns);
const tMath = normalizeMathCompare(cleanAns);
const foundIdx = q.payload.findIndex(function(opt) {
const nOpt = stripPrefix(opt);
const mOpt = normalizeMathCompare(opt);
return (nOpt && (tText === nOpt || tText.indexOf(nOpt) !== -1)) || (mOpt && (tMath === mOpt || tMath.indexOf(mOpt) !== -1));
});
if (foundIdx !== -1) {
matched = q.payload[foundIdx];
matchedLetter = ["A", "B", "C", "D", "E", "F"][foundIdx] || "";
}
}
if (matched) {
const disp = matchedLetter ? (matchedLetter + ". " + matched) : matched;
answerBank[q.cacheKey] = { type: "mcq", value: matched, display: disp };
return true;
}
return false;
}
// ==========================================
// 7. TÔ XANH & HIỂN THỊ ĐÁP ÁN
// ==========================================
function paintAndMaybeClick(btn, cacheKey) {
if (!btn) return;
btn.style.setProperty("border", "2.5px solid #10b981", "important");
btn.style.setProperty("background-color", "rgba(16, 185, 129, 0.22)", "important");
btn.style.setProperty("box-shadow", "0 0 10px rgba(16, 185, 129, 0.35)", "important");
if (cfg.autoClick && btn.dataset.aiClickedKey !== cacheKey) {
btn.dataset.aiClickedKey = cacheKey;
btn.click();
}
}
function showTextSuggestion(textareaEl, textValue, cacheKey) {
if (!textareaEl || !textareaEl.parentElement) return;
textareaEl.style.setProperty("border", "2.5px solid #10b981", "important");
textareaEl.style.setProperty("background-color", "rgba(16, 185, 129, 0.1)", "important");
function fillText() {
const desc = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
if (desc && desc.set) desc.set.call(textareaEl, textValue);
else textareaEl.value = textValue;
textareaEl.dispatchEvent(new Event("input", { bubbles: true }));
textareaEl.dispatchEvent(new Event("change", { bubbles: true }));
}
if (cfg.autoClick && textareaEl.dataset.aiFilledKey !== cacheKey) {
textareaEl.dataset.aiFilledKey = cacheKey;
fillText();
}
let hint = textareaEl.parentElement.querySelector(".ai-hint-box");
if (!hint) {
hint = document.createElement("div");
hint.className = "ai-hint-box";
hint.style.marginTop = "8px";
hint.style.padding = "10px 14px";
hint.style.borderRadius = "10px";
hint.style.backgroundColor = "rgba(16, 185, 129, 0.16)";
hint.style.border = "2px solid #10b981";
hint.style.color = "#065f46";
hint.style.fontSize = "14px";
hint.style.fontWeight = "700";
hint.style.whiteSpace = "pre-wrap";
hint.style.cursor = "pointer";
textareaEl.parentElement.appendChild(hint);
}
hint.onclick = fillText;
hint.textContent = "Đáp án gợi ý (Bấm để điền): " + textValue;
}
function highlightOnly() {
if (!document.body) return;
createGUI();
const qObj = scrapeCurrentQuestion();
if (!qObj) return;
const ansData = answerBank[qObj.cacheKey];
if (!ansData) {
queueQuestionForBatch(qObj, true);
return;
}
if (ansData.display && lastSolvedDisplay !== ansData.display) {
updateCurrentAnsBox(ansData.display, false);
}
if (qObj.mode === "true_false") {
getTrueFalseRows().forEach(function(row, idx) {
const expected = ansData.map[normalizeMathCompare(row.text)] || (ansData.byIndex && ansData.byIndex[idx]);
const btn = expected === "Đúng" ? row.dungBtn : (expected === "Sai" ? row.saiBtn : null);
if (btn) paintAndMaybeClick(btn, qObj.cacheKey);
});
return;
}
if (qObj.mode === "group") {
getQuestionGroupItems().forEach(function(item) {
const expected = ansData.map[normalizeMathCompare(item.subQText)];
const opt = expected ? item.options.find(function(o) { return normalizeMathCompare(o.text) === normalizeMathCompare(expected); }) : null;
if (opt) paintAndMaybeClick(opt.btn, qObj.cacheKey);
});
return;
}
if (qObj.mode === "short_number") {
ansData.value.split("").slice(0, 4).forEach(function(ch, idx) {
const btn = document.querySelector('button[aria-label="Cột ' + (idx + 1) + ': ' + ch + '"]');
if (btn) paintAndMaybeClick(btn, qObj.cacheKey);
});
return;
}
if (qObj.mode === "short_text" || qObj.mode === "essay") {
const textarea = Array.from(document.querySelectorAll("textarea")).find(function(el) {
return !el.closest("header, nav, #ai-all-hub") && el.offsetParent !== null;
});
if (textarea) showTextSuggestion(textarea, ansData.value, qObj.cacheKey);
return;
}
const targetOpt = getSingleMCQOptions().find(function(o) {
return stripPrefix(o.text) === stripPrefix(ansData.value) || normalizeMathCompare(o.text) === normalizeMathCompare(ansData.value);
});
if (targetOpt) paintAndMaybeClick(targetOpt.btn, qObj.cacheKey);
}
hookNetwork();
setupWebControls();
setInterval(function() {
if (!document.body) return;
createGUI();
highlightOnly();
}, 300);
})();
