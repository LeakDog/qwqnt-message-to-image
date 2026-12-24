// 所有图片先转为可安全导出的 Image；失败返回 null，不把污染的源图交给画布。
const TIMEOUT = 8000;
const MAX_RESOURCE_BYTES = 32 * 1024 * 1024;

export function imageFromSrc(src, crossOrigin = false, signal) {
  signal?.throwIfAborted();
  return new Promise((resolve) => {
    const image = new Image();
    const finish = (value) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      image.onload = image.onerror = null;
      resolve(value);
    };
    const abort = () => { finish(null); image.src = ""; };
    const timer = setTimeout(abort, TIMEOUT);
    signal?.addEventListener("abort", abort, { once: true });
    if (crossOrigin) image.crossOrigin = "anonymous";
    image.onload = () => finish(image);
    image.onerror = () => finish(null);
    image.src = src;
  });
}

async function readImageResponse(response, budget) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const parts = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      budget?.addBytes(value.byteLength);
      if (size > MAX_RESOURCE_BYTES) throw new RangeError("单张图片超过 32 MB");
      parts.push(value);
    }
    return new Blob(parts, { type: response.headers.get("content-type") || "" });
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function toLocalFilePath(url) {
  if (!url) return null;
  let p = String(url);
  const protocol = p.match(/^(appimg|appvideo|appshare|file):\/\//i);
  if (protocol) {
    p = p.slice(protocol[0].length).split(/[?#]/)[0];
    if (protocol[1].toLowerCase() === "file" && !p.startsWith("/") && !/^[a-z]:/i.test(p)) {
      p = "//" + p;
    }
  } else if (!/^[a-z]:[\\/]/i.test(p) && !p.startsWith("\\\\") && !p.startsWith("/")) {
    return null;
  }
  try { p = decodeURIComponent(p); } catch { /* 保留原路径 */ }
  p = p.replace(/^\/(?=[a-z]:[\\/])/i, "");
  return p;
}

export function isExportableImage(image) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 1, 1);
    ctx.getImageData(0, 0, 1, 1);
    return true;
  } catch { return false; }
}

export async function loadImageSrc(url, { onBytes, budget } = {}) {
  if (!url) return null;
  const signal = budget?.signal;
  budget?.startRequest();
  const filePath = toLocalFilePath(url);
  // 旧 preload 的广播回包不支持并发；renderer 单独更新时改走协议加载。
  if (filePath && window.messageToImage?.apiVersion >= 2 && window.messageToImage?.readLocalImage) {
    try {
      const result = await window.messageToImage.readLocalImage(filePath);
      signal?.throwIfAborted();
      if (result?.dataUrl) {
        url = result.dataUrl;
      }
    } catch { signal?.throwIfAborted(); }
  }

  if (filePath && /^[a-z]:[\\/]/i.test(url)) {
    url = "appimg://" + encodeURI(filePath.replace(/\\/g, "/")).replace(/#/g, "%23").replace(/\?/g, "%3F");
  }
  const fallbackUrl = filePath && /^data:/i.test(url) ? null : url;

  if (/^(https?:|appimg:|app:|file:|data:|blob:)/i.test(url)) {
    const timeout = AbortSignal.timeout(TIMEOUT);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let objectUrl;
    try {
      const response = await fetch(url, { signal: requestSignal });
      if (response.ok) {
        const blob = await readImageResponse(response, budget);
        if (!blob?.size) return null;
        objectUrl = URL.createObjectURL(blob);
        const image = await imageFromSrc(objectUrl, false, requestSignal);
        if (image) {
          budget?.addImage(image);
          if (onBytes) onBytes(new Uint8Array(await blob.arrayBuffer()));
          return image;
        }
      }
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof RangeError) throw error;
    }
    finally {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    }
  }

  if (!fallbackUrl) return null;
  const image = await imageFromSrc(fallbackUrl, /^https?:/i.test(fallbackUrl), signal);
  signal?.throwIfAborted();
  if (image) budget?.addImage(image);
  return image && isExportableImage(image) ? image : null;
}
