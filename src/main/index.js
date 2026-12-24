// 主进程：接收渲染进程发来的 base64 图片并保存到磁盘。
// 配置读写全面迁移到 qwqnt-hako 的 PluginSettings（三端通用的 readConfig/writeConfig）。
const { ipcMain, dialog, BrowserWindow } = require("electron");
const { mkdtemp, open, realpath, rename, rm, unlink, writeFile } = require("fs/promises");
const path = require("path");

const NS = "qwqnt.message-to-image";
const CH_SAVE = `${NS}.saveBase64ToFile`;
const CH_READ_FILE = `${NS}.readFile`;

// hako 用插件 id 区分各插件配置；与 package.json 的 name 保持一致
const CONFIG_ID = "qwqnt-message-to-image";

// 渲染倍率上限，与 renderer 保持一致，防止超大 canvas 导致进程 OOM
const MAX_SCALE = 8;
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

function imageKind(bytes) {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) && bytes.toString("ascii", 12, 16) === "IHDR") return "png";
  if (bytes.length >= 13 && /^GIF8[79]a$/.test(bytes.toString("ascii", 0, 6))) return "gif";
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "jpeg";
  if (bytes.length >= 16 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (bytes.length >= 26 && bytes.toString("ascii", 0, 2) === "BM") return "bmp";
  return null;
}

function requirePluginWindow(event) {
  const parent = BrowserWindow.fromWebContents(event.sender);
  const frame = event.senderFrame;
  if (!parent || !frame || frame !== event.sender.mainFrame || !/^(?:file|app|qq|qrc):/i.test(frame.url)) {
    throw new Error("当前窗口不能执行图片导出操作");
  }
  return parent;
}

function isQQImageCache(file) {
  return typeof file === "string" && path.isAbsolute(file) &&
    /[\\/]nt_qq[\\/]nt_data[\\/](?:pic|image|avatar|emoji|stickermarket)[\\/]/i.test(path.normalize(file)) &&
    !path.basename(file).includes(":");
}

// 默认配置：hako 在配置文件不存在时会把它作为默认值写入
const defaultConfig = {
  scale: 2,
  savePath: "",
};

// 只保留已知字段并补齐缺失项，倍率做合法性校验与上限钳制
function normalizeConfig(raw) {
  const src = raw || {};
  const n = Number(src.scale);
  return {
    scale: Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_SCALE) : defaultConfig.scale,
    savePath: typeof src.savePath === "string" ? src.savePath : "",
  };
}

// 通过 hako 读取配置。hako 未就绪时回退到默认值。
function loadConfig() {
  try {
    if (typeof PluginSettings !== "undefined" && PluginSettings?.main?.readConfig) {
      return normalizeConfig(PluginSettings.main.readConfig(CONFIG_ID, defaultConfig));
    }
  } catch (err) {
    console.error("[消息转图片] 读取配置失败", err);
  }
  return { ...defaultConfig };
}

// ---------------------------------------------------------------------------
// 保存图片
// ---------------------------------------------------------------------------
ipcMain.on(`${NS}.log`, (_event, ...args) => {
  console.log("[消息转图片][渲染]", ...args);
});

// 读取本地图片文件，返回 dataURL（用于 QQ 图片本地缓存路径取图）
ipcMain.handle(CH_READ_FILE, async (event, filePath) => {
  try {
    requirePluginWindow(event);
    if (!isQQImageCache(filePath)) throw new Error("不在 QQ 图片缓存范围内");
    const resolved = await realpath(filePath);
    if (!isQQImageCache(resolved)) throw new Error("不在 QQ 图片缓存范围内");
    const handle = await open(resolved, "r");
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !stat.size || stat.size > MAX_IMAGE_BYTES) throw new Error("图片文件大小超限或无效");
      const bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) throw new Error("图片缓存尚未写入完成");
        offset += bytesRead;
      }
      const kind = imageKind(bytes);
      if (!kind) throw new Error("不支持此图片文件");
      return { dataUrl: `data:image/${kind};base64,${bytes.toString("base64")}` };
    } finally {
      await handle.close();
    }
  } catch (err) {
    return { error: String(err?.message || err) };
  }
});

ipcMain.handle(CH_SAVE, async (event, fileName, base64) => {
  try {
    const parent = requirePluginWindow(event);
    const config = loadConfig();

    // 解析 base64 数据段：支持完整 data URL 或裸 base64 串
    const payload = typeof base64 === "string" ? base64 : "";
    if (payload.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 32) throw new Error("导出的图片超过大小限制");
    const data = payload.replace(/^data:image\/(?:png|gif);base64,/i, "");
    if (!data || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      throw new Error("base64 数据格式非法");
    }
    const buffer = Buffer.from(data, "base64");
    const kind = imageKind(buffer);
    if (buffer.length > MAX_IMAGE_BYTES || !["gif", "png"].includes(kind) ||
        typeof fileName !== "string" || !/^[\p{L}\p{N}_ -]{1,120}\.(?:png|gif)$/iu.test(fileName) ||
        path.extname(fileName).toLowerCase() !== `.${kind}`) throw new Error("图片格式或文件名无效");

    // 已配置固定目录且存在 → 直接写入；写失败则回落到保存对话框
    if (config.savePath && path.isAbsolute(config.savePath)) {
      try {
        const folder = await realpath(config.savePath);
        const stem = fileName.slice(0, -(kind.length + 1));
        for (let i = 0; i < 20; i++) {
          const filePath = path.join(folder, i ? `${stem}-${i}.${kind}` : fileName);
          let handle;
          try { handle = await open(filePath, "wx"); }
          catch (error) { if (error.code === "EEXIST") continue; throw error; }
          try {
            try { await handle.writeFile(buffer); }
            finally { await handle.close(); }
          } catch (error) {
            await unlink(filePath).catch(() => {});
            throw error;
          }
          return { filePath };
        }
      } catch (err) {
        console.error("[消息转图片] 固定目录写入失败，改用保存对话框:", err);
      }
    }

    // 否则弹出保存对话框（绑定到发起窗口，避免弹到错误窗口）
    const dialogOpts = {
      title: "选择图片保存位置",
      message: "选择图片保存位置",
      defaultPath: fileName,
      properties: ["dontAddToRecent"],
      filters: kind === "gif"
        ? [{ name: "GIF 动图", extensions: ["gif"] }]
        : [{ name: "PNG 图片", extensions: ["png"] }],
    };
    const result = await dialog.showSaveDialog(parent, dialogOpts);
    if (!result.canceled && result.filePath) {
      if (path.extname(result.filePath).toLowerCase() !== `.${kind}`) throw new Error(`请选择 .${kind} 文件名`);
      const dir = await mkdtemp(path.join(path.dirname(result.filePath), ".qwqnt-image-"));
      const temp = path.join(dir, `image.${kind}`);
      try {
        await writeFile(temp, buffer, { flag: "wx" });
        await rename(temp, result.filePath);
      } finally {
        await rm(dir, { recursive: true, force: true }).catch(err => {
          console.error("[消息转图片] 无法清理保存临时目录", err.code);
        });
      }
      return { filePath: result.filePath };
    }
    return { cancelled: true };
  } catch (err) {
    console.error("[消息转图片] 保存失败", err);
    return { error: String(err?.message || err) };
  }
});

console.log("[消息转图片] main 已加载 (配置由 qwqnt-hako 管理)");
