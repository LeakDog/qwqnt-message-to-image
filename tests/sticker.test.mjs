import test from "node:test";
import assert from "node:assert/strict";
import { registerElementRenderer } from "../src/renderer/ir.js";
import { createSticker, setStickerHooks } from "../src/renderer/sticker.js";
import { loadAvatar } from "../src/renderer/avatar.js";

test("avatar export snapshots a DOM image before QQ can reuse it", async () => {
  const original = globalThis.document;
  globalThis.document = { createElement() {
    const canvas = { getContext: () => ({ drawImage: image => { canvas.source = image.src; }, getImageData() {} }) };
    return canvas;
  } };
  const image = { src: "original", complete: true, naturalWidth: 100, naturalHeight: 100 };
  try {
    const exported = await loadAvatar({ avatarImg: image, avatarUrl: image.src });
    image.src = "reused";
    assert.notEqual(exported, image);
    assert.equal(exported.source, "original");
  } finally { globalThis.document = original; }
});

test("block image fits inside bubble and following text starts after its bottom", async () => {
  const rectangles = [];
  const texts = [];
  let block;
  const ctx = {
    save() {}, restore() {}, scale() {}, beginPath() {}, fill() {},
    measureText: text => ({ width: String(text).length * 7 }),
    roundRect: (...args) => rectangles.push(args),
    fillText: (...args) => texts.push(args),
  };
  const canvas = { getContext: () => ctx, toDataURL: () => "data:image/png;base64,dGVzdA==" };
  const original = globalThis.document;
  globalThis.document = {
    createElement: () => canvas,
    documentElement: { appendChild() {} },
  };
  registerElementRenderer("test-block", {
    measure: () => ({ w: 100, h: 80 }),
    draw: (_node, x, y) => { block = { x, y, h: 80 }; },
  });
  let saved = false;
  setStickerHooks({ save: () => { saved = true; return { filePath: "synthetic.png" }; } });
  try {
    await createSticker({ scale: 2, items: [{ type: "msg", userName: "Sender", nodes: [
      { type: "test-block", inline: false, data: {} },
      { type: "text", inline: true, data: { text: "尾" } },
    ] }] });
    const [, top, , height] = rectangles[0];
    assert.equal(block.y, top + 6);
    assert.ok(block.y + block.h < top + height);
    assert.equal(texts.find(([text]) => text === "尾")[2], block.y + block.h + 14);
    assert.equal(saved, true);
  } finally { globalThis.document = original; }
});

test("an oversized export stops before loading resources or saving", async () => {
  const canvas = { getContext: () => ({ save() {}, restore() {}, measureText: () => ({ width: 50 }) }) };
  registerElementRenderer("oversized-test-block", { measure: () => ({ w: 100, h: 40000 }) });
  const original = globalThis.document;
  const originalImage = globalThis.Image;
  let imageRequests = 0;
  let saves = 0;
  globalThis.document = { createElement: () => canvas };
  globalThis.Image = class { constructor() { imageRequests++; } };
  setStickerHooks({ save: () => { saves++; } });
  try {
    await assert.rejects(createSticker({ items: [{ type: "msg", userName: "Sender", avatarUrl: "data:image/png;base64,AA==",
      nodes: [{ type: "oversized-test-block", inline: false, data: {} }] }] }), /图片过大/);
    assert.equal(imageRequests, 0);
    assert.equal(saves, 0);
  } finally {
    globalThis.document = original;
    globalThis.Image = originalImage;
  }
});

test("Escape aborts an outstanding image request without saving", async () => {
  const originalDocument = globalThis.document;
  const originalFetch = globalThis.fetch;
  const canvas = { getContext: () => ({ save() {}, restore() {}, measureText: () => ({ width: 50 }) }) };
  let keydown;
  let saves = 0;
  const { promise: started, resolve: requestStarted } = Promise.withResolvers();
  globalThis.document = {
    createElement: () => canvas,
    addEventListener: (_name, listener) => { keydown = listener; },
    removeEventListener: (_name, listener) => { if (keydown === listener) keydown = undefined; },
  };
  globalThis.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    requestStarted(signal);
  });
  setStickerHooks({ save: () => { saves++; } });
  try {
    const task = createSticker({ items: [{ type: "msg", userName: "Sender", avatarUrl: "https://example.test/avatar.png", nodes: [] }] });
    const signal = await started;
    keydown({ key: "Escape" });
    assert.deepEqual(await task, { cancelled: true });
    assert.equal(signal.aborted, true);
    assert.equal(saves, 0);
    assert.equal(keydown, undefined);
  } finally {
    globalThis.document = originalDocument;
    globalThis.fetch = originalFetch;
  }
});
