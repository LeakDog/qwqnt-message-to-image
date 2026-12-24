import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
const source = await readFile(new URL("../src/main/index.js", import.meta.url), "utf8");
const preload = await readFile(new URL("../src/preload/index.js", import.meta.url), "utf8");

function setup({ files, savePath = "", failWrite = false }) {
  const handlers = new Map();
  const dialogs = [];
  const writes = new Map();
  const mainFrame = { url: "app://./renderer/index.html" };
  const event = { sender: { mainFrame }, senderFrame: mainFrame };
  let bridge;
  const electron = {
    ipcMain: { on() {}, handle: (channel, fn) => handlers.set(channel, fn) },
    ipcRenderer: { send() {}, invoke: (channel, ...args) => handlers.get(channel)(event, ...args) },
    contextBridge: { exposeInMainWorld: (_name, value) => { bridge = value; } },
    BrowserWindow: { fromWebContents: () => ({}) },
    dialog: { showSaveDialog: async (_parent, options) => {
      dialogs.push(options);
      return { canceled: false, filePath: path.win32.join("C:\\chosen", options.defaultPath) };
    } },
  };
  const common = { console: { log() {}, error() {} }, setTimeout, clearTimeout, Buffer };
  const fs = {
    realpath: async file => file,
    mkdtemp: async prefix => `${prefix}fixture`,
    writeFile: async (file, bytes) => {
      if (failWrite) throw new Error("ENOSPC");
      writes.set(file, bytes);
    },
    rename: async (from, to) => { writes.set(to, writes.get(from)); writes.delete(from); },
    rm: async dir => {
      for (const file of writes.keys()) if (path.win32.dirname(file) === dir) writes.delete(file);
    },
    open: async (file, flags) => {
      if (flags === "wx") {
        if (writes.has(file)) throw Object.assign(new Error("exists"), { code: "EEXIST" });
        return { writeFile: async bytes => { writes.set(file, bytes); }, close: async () => {} };
      }
      const bytes = await files.get(file);
      return { stat: async () => ({ isFile: () => true, size: bytes.length }), close: async () => {},
        read: async (target, offset, count, position) => ({ bytesRead: bytes.copy(target, offset, position, position + count) }) };
    },
  };
  vm.runInNewContext(source, { ...common, PluginSettings: { main: { readConfig: () => ({ savePath }) } },
    require: name => ({ electron, "fs/promises": fs, path: path.win32 })[name] });
  vm.runInNewContext(preload, { ...common, require: () => electron });
  return { bridge, dialogs, writes, event };
}

test("concurrent approved cache requests receive their own out-of-order replies", async () => {
  const files = new Map();
  const folder = "C:\\synthetic\\nt_qq\\nt_data\\Pic";
  const a = path.win32.join(folder, "a");
  const b = path.win32.join(folder, "b");
  const missing = path.win32.join(folder, "missing");
  const deferred = [a, b, missing].map(file => Promise.withResolvers());
  [a, b, missing].forEach((file, i) => files.set(file, deferred[i].promise));
  const { bridge } = setup({ files });
  const inputs = [a, b, missing].map(file => bridge.readLocalImage(file));
  await new Promise(setImmediate);
  deferred[1].resolve(gif);
  deferred[2].reject(new Error("ENOENT"));
  deferred[0].resolve(png);
  assert.equal((await inputs[0]).dataUrl, `data:image/png;base64,${png.toString("base64")}`);
  assert.equal((await inputs[1]).dataUrl, `data:image/gif;base64,${gif.toString("base64")}`);
  assert.equal((await inputs[2]).error, "ENOENT");
  assert.match((await bridge.readLocalImage("C:\\synthetic\\other.png")).error, /缓存范围/);
});

test("failed manual save leaves the existing image intact", async () => {
  const { bridge, writes } = setup({ failWrite: true });
  const target = "C:\\chosen\\test.png";
  const existing = Buffer.from("existing image");
  writes.set(target, existing);
  assert.equal((await bridge.saveBase64ToFile("test.png", png.toString("base64"))).error, "ENOSPC");
  assert.deepEqual([...writes], [[target, existing]]);
});

test("save verifies image type and returns the actual path without overwriting fixed-directory files", async () => {
  const { bridge, dialogs, writes, event } = setup({});
  for (const [kind, bytes] of [["gif", gif], ["png", png]]) {
    const result = await bridge.saveBase64ToFile(`test.${kind}`, `data:image/${kind};base64,${bytes.toString("base64")}`);
    assert.deepEqual(writes.get(result.filePath), bytes);
  }
  assert.deepEqual(dialogs.map(options => options.filters[0].extensions[0]), ["gif", "png"]);
  assert.match((await bridge.saveBase64ToFile("test.gif", png.toString("base64"))).error, /格式或文件名无效/);
  const fixed = setup({ savePath: "C:\\exports" });
  const first = await fixed.bridge.saveBase64ToFile("test.png", png.toString("base64"));
  const second = await fixed.bridge.saveBase64ToFile("test.png", png.toString("base64"));
  assert.equal(first.filePath, "C:\\exports\\test.png");
  assert.equal(second.filePath, "C:\\exports\\test-1.png");
  assert.equal(fixed.writes.size, 2);
  event.senderFrame = { url: event.sender.mainFrame.url };
  assert.match((await bridge.saveBase64ToFile("test.png", png.toString("base64"))).error, /当前窗口/);
});
