import { loadImageSrc, isExportableImage } from "./image-loader.js";

export async function loadAvatar(config, budget) {
  const el = config.avatarImg;
  if (el?.complete && el.naturalWidth > 0 && config.avatarUrl === el.src && isExportableImage(el)) {
    budget?.addImage(el);
    // QQ recycles message rows while the remaining export resources load.
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(el.naturalWidth, 256);
    canvas.height = Math.min(el.naturalHeight, 256);
    canvas.getContext("2d").drawImage(el, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  return loadImageSrc(config.avatarUrl, { budget });
}
