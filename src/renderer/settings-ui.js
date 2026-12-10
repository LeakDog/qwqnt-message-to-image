// Shadow DOM 隔离 QQ / 第三方主题的 input 重置规则，主题颜色仍由 CSS 变量继承。
import { normalizeConfig, readConfig, writeConfig } from "./config.js";

const PLUGIN_VERSION = __PLUGIN_VERSION__;
const BUILD_DATE = __BUILD_DATE__;

let setPluginConfig = () => {};
export function bindSettingsState({ setConfig }) {
  setPluginConfig = setConfig || (() => {});
}

const titleBindings = new WeakMap();
function bindPageTitle(view) {
  titleBindings.get(view)?.();
  const tabs = document.querySelector(".setting-tab");
  const title = document.querySelector(".setting-title");
  if (!tabs || !title) return;
  let original = null;
  const textNodes = () => [...title.childNodes].filter(node => node.nodeType === Node.TEXT_NODE);
  function restore() {
    if (!original) return;
    for (const [node, text] of original) if (node.parentNode === title) node.textContent = text;
    original = null;
  }
  function update(event) {
    const nav = event?.target.closest?.(".nav-item") || tabs.querySelector(".nav-item-active");
    if (nav?.dataset.name !== "qwqnt-message-to-image") { restore(); return; }
    const nodes = textNodes();
    if (!original) original = nodes.map(node => [node, node.textContent]);
    nodes.forEach((node, index) => { node.textContent = index === 0 ? " 消息转图片" : ""; });
  }
  // 捕获阶段先恢复原生标题，让 QQ / hako 后续的页面切换处理正常更新。
  tabs.addEventListener("click", update, true);
  update();
  titleBindings.set(view, () => { tabs.removeEventListener("click", update, true); restore(); });
}

export function buildSettingsUI(view) {
  const cfg = readConfig();
  setPluginConfig(cfg);
  view.replaceChildren();
  const host = document.createElement("div");
  host.className = "m2i-settings-host";
  view.appendChild(host);
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `
    <style>
      :host { display:block !important; min-width:0 !important; color:var(--text_primary, #333) !important; font:14px/1.6 system-ui, sans-serif !important; }
      *, *::before, *::after { box-sizing:border-box; }
      .settings { display:block !important; width:100% !important; max-width:none !important; padding:24px 20px !important; margin:0 !important; }
      h2 { display:block !important; margin:0 0 8px !important; font-size:18px !important; font-weight:600 !important; }
      .description, .hint { color:var(--text_secondary, #888); font-size:12px; }
      .description { margin:0 0 24px !important; }
      .build-info { display:flex !important; justify-content:space-between !important; gap:12px !important; flex-wrap:wrap !important; margin:0 0 22px !important; padding:12px 16px !important;
        border:0 !important; border-radius:8px !important; background:var(--fill_standard_secondary, #8882) !important; }
      .field { display:block !important; margin:0 0 16px !important; padding:14px 16px !important; border:0 !important; border-radius:8px !important;
        background:var(--fill_standard_secondary, #8882) !important; }
      label { display:block !important; font-weight:500 !important; margin-bottom:10px !important; }
      .control { display:flex !important; align-items:center !important; gap:10px !important; flex-wrap:wrap !important; }
      input { display:block !important; min-width:0 !important; height:36px !important; padding:7px 10px !important; border:1px solid rgba(128,128,128,.55) !important;
        border-radius:6px !important; background:var(--bg_bottom_standard, #8882) !important; color:var(--text_primary, #eee) !important; font:inherit !important; box-shadow:none !important; }
      input:focus { outline:2px solid var(--brand_standard, #3987ff) !important; outline-offset:1px !important; }
      input::placeholder { color:var(--text_secondary, #888) !important; }
      input[type=number] { width:110px !important; }
      input[type=text] { width:100% !important; }
      .hint { margin:10px 0 0 !important; overflow-wrap:anywhere !important; }
      .status { min-height:20px; margin-top:6px; font-size:12px; color:var(--text_secondary, #888); }
      .status.error { color:var(--text_error, #e55); }
      @media(max-width:480px) { .settings { padding:16px 4px; } .field { padding:12px; } }
    </style>
    <section class="settings" aria-label="消息转图片设置">
      <h2>消息转图片</h2>
      <p class="description">右键消息或在多选工具栏点击「转图片」导出 PNG，含动图时导出 GIF。修改后自动保存，下次转图片生效。</p>
      <div class="build-info"><span>插件版本：v${PLUGIN_VERSION}</span><span>构建时间：${BUILD_DATE}</span></div>
      <div class="field">
        <label for="m2i-scale">渲染倍率</label>
        <div class="control"><input id="m2i-scale" type="number" min="1" max="8" step="1" aria-describedby="scale-hint" /><span>倍</span></div>
        <p class="hint" id="scale-hint">1 倍为原始尺寸，2 倍为高清，最高支持 8 倍。</p>
        <div class="status" id="scale-status" role="status" aria-live="polite"></div>
      </div>
      <div class="field">
        <label for="m2i-path">保存目录</label>
        <input id="m2i-path" type="text" placeholder="留空则每次弹出保存对话框" aria-describedby="path-hint" spellcheck="false" />
        <p class="hint" id="path-hint">填写已存在的绝对路径，例如 G:\\images。留空时每次选择保存位置。</p>
        <div class="status" id="path-status" role="status" aria-live="polite"></div>
      </div>
    </section>
  `;
  const scale = root.querySelector("#m2i-scale");
  const path = root.querySelector("#m2i-path");
  scale.value = cfg.scale;
  path.value = cfg.savePath;

  function persist(status) {
    const next = normalizeConfig({ scale: scale.value, savePath: path.value });
    const saved = writeConfig(next) === true;
    if (saved) setPluginConfig(next);
    scale.value = next.scale;
    status.textContent = saved ? "已保存" : "保存失败，请检查 hako 是否正常运行后重试";
    status.classList.toggle("error", !saved);
  }
  scale.addEventListener("change", () => persist(root.querySelector("#scale-status")));
  path.addEventListener("change", () => persist(root.querySelector("#path-status")));
  bindPageTitle(view);
}
