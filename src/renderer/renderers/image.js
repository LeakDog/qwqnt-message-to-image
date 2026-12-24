import { makeNode, registerElementRenderer } from "../ir.js";
import { loadImageSrc } from "../image-loader.js";
import { MSG_BOX_MAX_WIDTH } from "../constants.js";
import { animationMime, isAnimatedImage } from "../animation.js";

let logMain = () => {};
export function setImageLogger(fn) { logMain = fn || (() => {}); }

function pathValues(value) {
  if (typeof value === "string") return [value];
  if (value instanceof Map) return [...value.values()].flatMap(pathValues);
  if (value && typeof value === "object") return Object.values(value).flatMap(pathValues);
  return [];
}

registerElementRenderer("image", {
  parse(el, ctxInfo) {
    const pic = el?.picElement || el?.imageElement;
    if (!pic) return null;
    const row = ctxInfo?.messageEl;
    const host = row && [...row.querySelectorAll("[data-element-id]")]
      .find(node => node.getAttribute("data-element-id") === String(el.elementId));
    const picIndex = ctxInfo?.msgRecord?.elements?.filter(e => e.picElement || e.imageElement).indexOf(el) ?? 0;
    const image = (host?.matches("img") ? host : host?.querySelector("img")) ||
      row?.querySelectorAll('.pic-element img, img[data-role="pic"]')[Math.max(0, picIndex)];
    // 动图优先尝试原图，避免首个成功加载的静态缩略图遮住 GIF 原图。
    // fileUuid 是标识而非 URL。
    const originUrl = /^https?:\/\//i.test(pic.originImageUrl || "") ? pic.originImageUrl : "";
    const domUrls = [image?.currentSrc, image?.src];
    const isAnimated = Number(pic.picType) === 2000 || !!image?.closest?.(".pic-element--gif");
    const tryOriginalFirst = isAnimated || /\.gif(?:[?#]|$)/i.test(originUrl || pic.sourcePath || "");
    const urls = [...new Set([
      ...(tryOriginalFirst ? [originUrl, pic.sourcePath, ...domUrls] : [pic.sourcePath, ...domUrls, originUrl]),
      pic.url, pic.picUrl, pic.imageUrl,
      ...pathValues(pic.thumbPath), pic.thumbImageUrl, pic.thumbnailUrl,
      pic.path, pic.filePath, pic.localPath, pic.localUrl,
    ].filter(value => typeof value === "string" && value))];
    const rect = image?.getBoundingClientRect();
    let dw = rect?.width || Number(pic.picWidth || pic.width) || 240;
    let dh = rect?.height || Number(pic.picHeight || pic.height) || 160;
    const scale = Math.min(1, MSG_BOX_MAX_WIDTH / dw, 480 / dh);
    dw = Math.max(1, Math.round(dw * scale));
    dh = Math.max(1, Math.round(dh * scale));
    const animatedHint = isAnimated;
    const mediaId = pic.fileUuid || pic.md5HexStr;
    const key = el.elementId == null ? null : JSON.stringify([String(el.elementId), mediaId || ""]);
    return makeNode("image", false, { urls, dw, dh, animatedHint, key, image: null, loaded: false, failed: false });
  },
  measure(_ctx, node) { return { w: node.data.dw, h: node.data.dh }; },
  draw(node, x, y, { ctx, colors, fontFamily }) {
    const { dw, dh } = node.data;
    const image = node.data.frameImage || node.data.image;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, dw, dh, 4);
    ctx.clip();
    if (image) {
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      const ratio = Math.min(dw / width, dh / height);
      const w = width * ratio;
      const h = height * ratio;
      ctx.drawImage(image, x + (dw - w) / 2, y + (dh - h) / 2, w, h);
    } else {
      ctx.fillStyle = colors.contextColor;
      ctx.font = "12px " + fontFamily;
      ctx.textAlign = "center";
      ctx.fillText("图片加载失败", x + dw / 2, y + dh / 2);
    }
    ctx.restore();
  },
});

export async function preloadImageNodes(nodes, budget) {
  let retainedBytes = 0;
  for (const node of (nodes || []).filter(node => node.type === "image")) {
    if (node.data.loaded || node.data.failed) continue;
    let staticFallback;
    for (const url of node.data.urls) {
      let candidateBytes = null;
      const image = await loadImageSrc(url, { budget, onBytes: bytes => {
        // 静态 JPEG/PNG 不必保留一份原始文件数据。
        candidateBytes = animationMime(bytes) ? bytes : null;
      } });
      if (image) {
        if (node.data.animatedHint && !isAnimatedImage(candidateBytes)) {
          if (!staticFallback) staticFallback = { image, sourceBytes: candidateBytes };
          continue;
        }
        node.data.sourceBytes = candidateBytes;
        node.data.image = image;
        node.data.loaded = true;
        break;
      }
    }
    if (!node.data.loaded && staticFallback) {
      node.data.sourceBytes = staticFallback.sourceBytes;
      node.data.image = staticFallback.image;
      node.data.loaded = true;
    }
    if (node.data.sourceBytes) {
      retainedBytes += node.data.sourceBytes.byteLength;
      if (retainedBytes > 64 * 1024 * 1024) throw new Error("动图源数据累计超过 64 MB，请减少图片数量");
    }
    if (!node.data.loaded) {
      node.data.failed = true;
      logMain("图片加载失败，已使用占位文字");
    }
  }
}
