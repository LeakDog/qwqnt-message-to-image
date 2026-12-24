import test from "node:test";
import assert from "node:assert/strict";
import gifenc from "gifenc";
import { animationMime, isAnimatedImage, frameDelay, animationTimeline, frameAt, encodeGifFrame, exportAnimation } from "../src/renderer/animation.js";

test("animation type comes from bytes, including GIFs cached with a jpg name", () => {
  assert.equal(animationMime(new TextEncoder().encode("GIF89a")), "image/gif");
  assert.equal(animationMime(new TextEncoder().encode("GIF87a")), "image/gif");
  assert.equal(animationMime(new TextEncoder().encode("RIFFxxxxWEBP")), "image/webp");
  assert.equal(animationMime(new Uint8Array([255, 216, 255])), null);
  assert.equal(animationMime(), null);
});

test("static GIFs remain exportable without a frame decoder", async () => {
  const staticImage = gifenc.GIFEncoder();
  encodeGifFrame(staticImage, new Uint8Array([255, 0, 0, 255]), 1, 1, 100);
  staticImage.finish();
  const animatedImage = gifenc.GIFEncoder();
  encodeGifFrame(animatedImage, new Uint8Array([255, 0, 0, 255]), 1, 1, 100);
  encodeGifFrame(animatedImage, new Uint8Array([0, 255, 0, 255]), 1, 1, 100);
  animatedImage.finish();
  const originalDecoder = globalThis.ImageDecoder;
  globalThis.ImageDecoder = undefined;
  try {
    const node = bytes => ({ type: "image", data: {
      sourceBytes: bytes, dw: 1, dh: 1, image: { naturalWidth: 1, naturalHeight: 1 },
    } });
    assert.equal(await exportAnimation({}, [node(staticImage.bytes())], 1, () => {}), null);
    const knownAnimated = node(staticImage.bytes());
    knownAnimated.data.animatedHint = true;
    await assert.rejects(exportAnimation({}, [knownAnimated], 1, () => {}), /静态缩略图/);
    await assert.rejects(exportAnimation({}, [node(animatedImage.bytes())], 1, () => {}), /逐帧解码/);
  } finally {
    globalThis.ImageDecoder = originalDecoder;
  }
});

test("WebP animation is detected from VP8X feature flags and animation chunks", () => {
  const makeWebP = flags => {
    const bytes = new Uint8Array(30);
    const view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode("RIFF"), 0);
    view.setUint32(4, 22, true);
    bytes.set(new TextEncoder().encode("WEBPVP8X"), 8);
    view.setUint32(16, 10, true);
    bytes[20] = flags;
    return bytes;
  };
  assert.equal(isAnimatedImage(makeWebP(0)), false);
  assert.equal(isAnimatedImage(makeWebP(0x02)), true);
});

test("different animation timings are merged without stretching either source", () => {
  const a = { duration: 200, frames: [{ start: 0, delay: 70 }, { start: 70, delay: 130 }] };
  const b = { duration: 300, frames: [{ start: 0, delay: 100 }, { start: 100, delay: 200 }] };
  assert.deepEqual(animationTimeline([a, b]), [
    { time: 0, delay: 70 }, { time: 70, delay: 30 }, { time: 100, delay: 100 },
    { time: 200, delay: 70 }, { time: 270, delay: 30 },
  ]);
  assert.equal(frameAt(a, 200), a.frames[0]);
  assert.equal(frameAt(a, 70), a.frames[1]);
  assert.equal(frameAt(b, 270), b.frames[1]);
  assert.equal(frameDelay(70000), 70);
  assert.equal(frameDelay(0), 100);
  assert.equal(frameDelay(1000), 20);
  assert.throws(() => animationTimeline([{ ...a, duration: 15001 }]), /15 秒/);
  assert.throws(() => animationTimeline([
    { duration: 40, frames: [{ start: 0, delay: 20 }, { start: 20, delay: 20 }] },
    { duration: 15000, frames: [{ start: 0, delay: 15000 }] },
  ]), /300 帧/);
});

test("GIF frames retain delay and clear transparent pixels instead of leaving trails", () => {
  const encoder = gifenc.GIFEncoder();
  encodeGifFrame(encoder, new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]), 2, 1, 70);
  encodeGifFrame(encoder, new Uint8Array([0, 0, 0, 0, 0, 255, 0, 255]), 2, 1, 130);
  encoder.finish();
  const bytes = encoder.bytes();
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 6)), "GIF89a");
  const controls = [];
  // The tiny fixture has no matching marker in its palettes or compressed pixels.
  for (let i = 0; i < bytes.length - 7; i++) {
    if (bytes[i] === 0x21 && bytes[i + 1] === 0xf9 && bytes[i + 2] === 4) {
      controls.push({ dispose: (bytes[i + 3] >> 2) & 7, transparent: bytes[i + 3] & 1, delay: bytes[i + 4] + bytes[i + 5] * 256, index: bytes[i + 6] });
    }
  }
  assert.deepEqual(controls, [
    { dispose: 2, transparent: 1, delay: 7, index: 0 },
    { dispose: 2, transparent: 1, delay: 13, index: 0 },
  ]);
  assert.equal(bytes.at(-1), 0x3b);
});

test("GIF transparency preserves partial alpha coverage at antialiased edges", () => {
  let frame;
  const encoder = { writeFrame: (indexed, width, height, options) => { frame = { indexed, width, height, options }; } };
  const rgba = new Uint8Array(10 * 8 * 4);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 10; x++) {
      const pixel = (y * 10 + x) * 4;
      rgba[pixel] = 255;
      rgba[pixel + 3] = x < 2 ? 0 : x >= 8 ? 255 : 128;
    }
  }
  encodeGifFrame(encoder, rgba, 10, 8, 100);
  const transparent = frame.indexed.reduce((count, color) => count + (color === 0 ? 1 : 0), 0);
  const opaque = frame.indexed.reduce((count, color) => count + (color > 0 ? 1 : 0), 0);
  const edgePixels = frame.indexed.slice(0, 8 * 10).filter((color, pixel) => pixel % 10 >= 2 && pixel % 10 < 8);
  assert.equal(frame.options.transparentIndex, 0);
  assert.ok(transparent > 16);
  assert.ok(opaque > 16);
  assert.ok(edgePixels.some(color => color === 0));
  assert.ok(edgePixels.some(color => color > 0));
  const firstFrame = [...frame.indexed];
  encodeGifFrame(encoder, rgba, 10, 8, 100);
  assert.deepEqual([...frame.indexed], firstFrame);
});

test("exported GIF logical screen matches the sticker canvas pixel dimensions", async () => {
  const originalDecoder = globalThis.ImageDecoder;
  const originalDocument = globalThis.document;
  const width = 640;
  const height = 360;
  const source = gifenc.GIFEncoder();
  encodeGifFrame(source, new Uint8Array([255, 0, 0, 255]), 1, 1, 100);
  encodeGifFrame(source, new Uint8Array([0, 255, 0, 255]), 1, 1, 100);
  source.finish();
  globalThis.document = { createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {} }),
  }) };
  globalThis.ImageDecoder = class {
    static async isTypeSupported() { return true; }
    tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } };
    async decode() {
      return { image: { duration: 100000, close() {} } };
    }
    close() {}
  };
  try {
    const canvas = {
      width,
      height,
      getContext: () => ({
        clearRect() {},
        getImageData: () => ({ data: new Uint8Array(width * height * 4) }),
      }),
    };
    const result = await exportAnimation(canvas, [{ type: "image", data: {
      sourceBytes: source.bytes(),
      dw: width,
      dh: height,
      image: { naturalWidth: width, naturalHeight: height },
    } }], 1, () => {});
    const bytes = Uint8Array.from(atob(result.base64.split(",")[1]), char => char.charCodeAt(0));
    const gifWidth = bytes[6] | (bytes[7] << 8);
    const gifHeight = bytes[8] | (bytes[9] << 8);
    assert.deepEqual([gifWidth, gifHeight], [canvas.width, canvas.height]);
  } finally {
    globalThis.ImageDecoder = originalDecoder;
    globalThis.document = originalDocument;
  }
});

test("nearby frame boundaries do not emit 10ms GIF frames that browsers slow down", () => {
  const timeline = animationTimeline([
    { duration: 200, frames: [{ start: 0, delay: 70 }, { start: 70, delay: 130 }] },
    { duration: 200, frames: [{ start: 0, delay: 80 }, { start: 80, delay: 120 }] },
  ]);
  assert.deepEqual(timeline, [{ time: 0, delay: 80 }, { time: 80, delay: 120 }]);
});

test("decoder failure closes decoded frames and releases partial canvases", async () => {
  const originalDecoder = globalThis.ImageDecoder;
  const originalDocument = globalThis.document;
  let closedFrames = 0;
  let closedDecoders = 0;
  const canvases = [];
  const fixture = gifenc.GIFEncoder();
  encodeGifFrame(fixture, new Uint8Array([255, 0, 0, 255]), 1, 1, 50);
  encodeGifFrame(fixture, new Uint8Array([0, 255, 0, 255]), 1, 1, 50);
  fixture.finish();
  globalThis.document = { createElement: () => {
    const canvas = { getContext: () => ({ drawImage() {} }) };
    canvases.push(canvas);
    return canvas;
  } };
  globalThis.ImageDecoder = class {
    static async isTypeSupported() { return true; }
    tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: 2 } };
    async decode({ frameIndex }) {
      if (frameIndex === 1) throw new Error("corrupt frame");
      return { image: { duration: 100000, close: () => { closedFrames++; } } };
    }
    close() { closedDecoders++; }
  };
  try {
    const node = { type: "image", data: { sourceBytes: fixture.bytes(), dw: 10, dh: 10, image: { naturalWidth: 10, naturalHeight: 10 } } };
    await assert.rejects(exportAnimation({}, [node], 2, () => {}), /corrupt frame/);
    assert.equal(closedFrames, 1);
    assert.equal(closedDecoders, 1);
    assert.equal(canvases[0].width, 0);
    assert.equal(canvases[0].height, 0);
    assert.equal(node.data.frameImage, undefined);
  } finally {
    globalThis.ImageDecoder = originalDecoder;
    globalThis.document = originalDocument;
  }
});

test("an animated message with no original bytes fails explicitly, ordinary messages stay static", async () => {
  await assert.rejects(exportAnimation({}, [{ type: "image", data: { animatedHint: true } }], 2, () => {}), /原始数据/);
  assert.equal(await exportAnimation({}, [{ type: "image", data: {} }], 2, () => {}), null);
});
