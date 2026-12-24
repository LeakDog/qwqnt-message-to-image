import * as gifenc from "gifenc";

const { GIFEncoder, quantize, applyPalette } = gifenc.GIFEncoder ? gifenc : gifenc.default;
const MAX_FRAMES = 300;
const MAX_DURATION = 15000;
const MAX_MEMORY = 64 * 1024 * 1024;
const MAX_OUTPUT_PIXELS = 120 * 1024 * 1024;

// QQ 会把 GIF 缓存为 .jpg；解码类型必须来自文件头。
export function animationMime(bytes) {
  if (!bytes) return null;
  const text = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
  if (/^GIF8[79]a$/.test(text(0, 6))) return "image/gif";
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  return null;
}

function hasAnimatedWebP(bytes) {
  if (bytes.byteLength < 16 || animationMime(bytes) !== "image/webp") return false;
  for (let offset = 12; offset + 8 <= bytes.byteLength;) {
    const chunk = String.fromCharCode(...bytes.subarray(offset, offset + 4));
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset + 4, true);
    if (chunk === "VP8X" && offset + 9 < bytes.byteLength) return !!(bytes[offset + 8] & 0x02);
    if (chunk === "ANIM" || chunk === "ANMF") return true;
    if (!size) break;
    offset += 8 + size + (size & 1);
  }
  return false;
}

function hasAnimatedGif(bytes) {
  if (animationMime(bytes) !== "image/gif" || bytes.byteLength < 13) return false;
  const packed = bytes[10];
  let offset = 13 + ((packed & 0x80) ? 3 * (1 << ((packed & 7) + 1)) : 0);
  let imageCount = 0;
  while (offset < bytes.byteLength) {
    const marker = bytes[offset++];
    if (marker === 0x3b) return imageCount > 1;
    if (marker === 0x2c) {
      if (offset + 9 > bytes.byteLength) return false;
      const localPacked = bytes[offset + 8];
      offset += 9 + ((localPacked & 0x80) ? 3 * (1 << ((localPacked & 7) + 1)) : 0);
      if (offset >= bytes.byteLength) return false;
      offset++;
      while (offset < bytes.byteLength) {
        const size = bytes[offset++];
        if (size === 0) break;
        offset += size;
      }
      imageCount++;
    } else if (marker === 0x21) {
      if (offset >= bytes.byteLength) return false;
      offset++;
      while (offset < bytes.byteLength) {
        const size = bytes[offset++];
        if (size === 0) break;
        offset += size;
      }
    } else {
      return false;
    }
  }
  return false;
}

export function isAnimatedImage(bytes) {
  const type = animationMime(bytes);
  return type === "image/gif" ? hasAnimatedGif(bytes) : type === "image/webp" && hasAnimatedWebP(bytes);
}

export function frameDelay(microseconds) {
  return Math.max(20, Math.round((microseconds > 0 ? microseconds / 1000 : 100) / 10) * 10);
}

// 以最长动画的一轮为导出周期，较短的动画从头循环。
export function animationTimeline(animations) {
  const duration = Math.max(...animations.map(a => a.duration));
  if (duration > MAX_DURATION) throw new Error("动图超过 15 秒，请选择更短的动图");
  const boundaries = new Set([0, duration]);
  for (const animation of animations) {
    for (let start = 0; start < duration; start += animation.duration) {
      for (const frame of animation.frames) {
        if (start + frame.start < duration) boundaries.add(start + frame.start);
        if (boundaries.size > MAX_FRAMES + 1) throw new Error("合成动图超过 300 帧，请减少动图数量");
      }
    }
  }
  const times = [...boundaries].sort((a, b) => a - b);
  const timeline = [];
  for (let index = 0; index < times.length - 1; index++) {
    const delay = times[index + 1] - times[index];
    // 浏览器常把 10ms GIF 帧延长到 100ms；合并短暂状态避免整段明显变慢。
    if (delay < 20 && timeline.length) timeline.at(-1).delay += delay;
    else timeline.push({ time: times[index], delay });
  }
  return timeline;
}

export function frameAt(animation, time) {
  const position = time % animation.duration;
  return animation.frames.find(frame => position < frame.start + frame.delay) || animation.frames.at(-1);
}

async function decodeAnimation(node, zoom, budget, task) {
  const bytes = node.data.sourceBytes;
  const type = animationMime(bytes);
  if (!type) {
    if (node.data.animatedHint) throw new Error("无法读取动图原始数据，请等待原图下载完成后重试");
    return null;
  }
  if (!isAnimatedImage(bytes)) {
    if (node.data.animatedHint) throw new Error("当前只取得了静态缩略图，请在 QQ 中打开原图后重试");
    return null;
  }
  if (bytes.byteLength > 32 * 1024 * 1024) throw new Error("动图源文件超过 32 MB");
  if (typeof ImageDecoder === "undefined" || typeof ImageDecoder.isTypeSupported !== "function" || !await ImageDecoder.isTypeSupported(type)) {
    throw new Error("当前 QQ 不支持此动图的逐帧解码，请更新 QQ 后重试");
  }
  const decoder = new ImageDecoder({ data: bytes, type, preferAnimation: true });
  let closed = false;
  const close = () => {
    if (!closed) { closed = true; decoder.close(); }
  };
  task?.signal.addEventListener("abort", close, { once: true });
  const frames = [];
  try {
    task?.check();
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack?.frameCount || 0;
    if (count <= 1) return null;
    if (count > MAX_FRAMES) throw new Error("动图超过 300 帧，请选择更短的动图");
    const source = node.data.image;
    if (source.naturalWidth * source.naturalHeight > 16 * 1024 * 1024) throw new Error("动图原始尺寸过大");
    const ratio = Math.min(1, node.data.dw * zoom / source.naturalWidth, node.data.dh * zoom / source.naturalHeight);
    const width = Math.max(1, Math.round(source.naturalWidth * ratio));
    const height = Math.max(1, Math.round(source.naturalHeight * ratio));
    budget.bytes += width * height * 4 * count;
    if (budget.bytes > MAX_MEMORY) throw new Error("动图解码内存超过 64 MB，请降低倍率或减少动图数量");
    let duration = 0;
    for (let index = 0; index < count; index++) {
      task?.check();
      const { image } = await decoder.decode({ frameIndex: index, completeFramesOnly: true });
      try {
        const delay = frameDelay(image.duration);
        if (duration + delay > MAX_DURATION) throw new Error("动图超过 15 秒，请选择更短的动图");
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(image, 0, 0, width, height);
        frames.push({ image: canvas, start: duration, delay });
        duration += delay;
      } finally { image.close(); }
    }
    return { node, frames, duration };
  } catch (error) {
    for (const frame of frames) frame.image.width = frame.image.height = 0;
    task?.check();
    throw error;
  } finally {
    task?.signal.removeEventListener("abort", close);
    close();
  }
}

export function encodeGifFrame(encoder, rgba, width, height, delay) {
  // GIF 只有一位透明度：保留透明背景，完整帧 + disposal=2 防止残影。
  const colors = quantize(rgba, 255);
  const indexed = applyPalette(rgba, colors);
  const alphaThreshold = [
     0, 32,  8, 40,  2, 34, 10, 42,
    48, 16, 56, 24, 50, 18, 58, 26,
    12, 44,  4, 36, 14, 46,  6, 38,
    60, 28, 52, 20, 62, 30, 54, 22,
     3, 35, 11, 43,  1, 33,  9, 41,
    51, 19, 59, 27, 49, 17, 57, 25,
    15, 47,  7, 39, 13, 45,  5, 37,
    63, 31, 55, 23, 61, 29, 53, 21,
  ];
  for (let pixel = 0; pixel < indexed.length; pixel++) {
    const x = pixel % width;
    const y = Math.floor(pixel / width);
    const threshold = (alphaThreshold[(y & 7) * 8 + (x & 7)] + 0.5) * 4;
    indexed[pixel] = rgba[pixel * 4 + 3] < threshold ? 0 : indexed[pixel] + 1;
  }
  encoder.writeFrame(indexed, width, height, {
    palette: [[0, 0, 0], ...colors], transparent: true, transparentIndex: 0,
    delay, repeat: 0, dispose: 2,
  });
}

export async function exportAnimation(canvas, nodes, zoom, draw, task) {
  const animations = [];
  const budget = { bytes: 0 };
  try {
    for (const node of nodes.filter(node => node.type === "image")) {
      task?.check();
      const animation = await decodeAnimation(node, zoom, budget, task);
      if (animation) animations.push(animation);
    }
    if (!animations.length) return null;
    const timeline = animationTimeline(animations);
    if (canvas.width * canvas.height * timeline.length > MAX_OUTPUT_PIXELS) {
      throw new Error("动图合成总像素过多，请降低倍率或减少消息数量");
    }
    const encoder = GIFEncoder();
    const ctx = canvas.getContext("2d");
    for (const { time, delay } of timeline) {
      task?.check();
      for (const animation of animations) animation.node.data.frameImage = frameAt(animation, time).image;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      draw();
      encodeGifFrame(encoder, ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, delay);
      if (encoder.bytesView().length > 32 * 1024 * 1024) throw new Error("导出的 GIF 超过 32 MB，请降低倍率或减少消息数量");
      // 将控制权交回 QQ，避免连续编码阻塞交互。
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    encoder.finish();
    const bytes = encoder.bytesView();
    const chunks = [];
    for (let offset = 0; offset < bytes.length; offset += 8192) chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
    return { base64: "data:image/gif;base64," + btoa(chunks.join("")), frames: timeline.length, duration: Math.max(...animations.map(a => a.duration)) };
  } finally {
    for (const animation of animations) {
      delete animation.node.data.frameImage;
      for (const frame of animation.frames) frame.image.width = frame.image.height = 0;
    }
  }
}
