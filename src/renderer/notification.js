let host;
let dismissTimer;

export function showNotification(message, type = "success") {
  if (!document.documentElement?.appendChild) return;
  if (!host?.isConnected) {
    host = document.createElement("div");
    if (!host.style || !host.attachShadow) return;
    host.style.cssText = "position:fixed;z-index:2147483647;top:24px;left:50%;transform:translateX(-50%);pointer-events:none";
    host.attachShadow({ mode: "open" });
    document.documentElement.appendChild(host);
  }
  const root = host.shadowRoot;
  root.innerHTML = `
    <style>
      .toast { display:flex;align-items:center;gap:10px;max-width:min(420px,calc(100vw - 32px));padding:12px 18px;
        border:1px solid rgba(255,255,255,.08);border-radius:8px;background:rgba(36,36,36,.96);color:#f5f5f5;
        box-shadow:0 6px 24px rgba(0,0,0,.28);font:14px/1.45 system-ui,sans-serif;animation:enter .18s ease-out; }
      .icon { display:grid;place-items:center;width:20px;height:20px;flex:none;border-radius:50%;font-weight:700; }
      .success .icon { background:#35a853;color:#fff; }
      .error .icon { background:#e34d59;color:#fff; }
      .message { overflow-wrap:anywhere; }
      @keyframes enter { from { opacity:0;transform:translateY(-8px); } to { opacity:1;transform:translateY(0); } }
    </style>
    <div class="toast ${type}" role="status"><span class="icon">${type === "error" ? "!" : "✓"}</span><span class="message"></span></div>
  `;
  root.querySelector(".message").textContent = message;
  clearTimeout(dismissTimer);
  dismissTimer = setTimeout(() => { host?.remove(); host = null; }, 2600);
}
