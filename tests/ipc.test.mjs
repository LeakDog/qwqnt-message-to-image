import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

test("concurrent local image requests receive their own out-of-order replies", async () => {
  const handlers = new Map();
  const pending = new Map();
  let bridge;
  const electron = {
    ipcMain: { on() {}, handle: (channel, fn) => handlers.set(channel, fn) },
    ipcRenderer: { send() {}, invoke: (channel, ...args) => handlers.get(channel)({}, ...args) },
    contextBridge: { exposeInMainWorld: (_name, value) => { bridge = value; } },
  };
  const common = { console: { log() {}, error() {} }, setTimeout, clearTimeout, Buffer };
  vm.runInNewContext(await readFile(new URL("../src/main/index.js", import.meta.url), "utf8"), {
    ...common, require: name => {
      if (name === "electron") return electron;
      if (name === "fs") return {};
      if (name === "fs/promises") return { readFile: path => new Promise((resolve, reject) => pending.set(path, { resolve, reject })) };
      if (name === "path") return { resolve: p => p, extname: p => p.slice(p.lastIndexOf(".")) };
      throw new Error(name);
    },
  });
  vm.runInNewContext(await readFile(new URL("../src/preload/index.js", import.meta.url), "utf8"), {
    ...common, require: () => electron,
  });
  const a = bridge.readLocalImage("a.png");
  const b = bridge.readLocalImage("b.jpg");
  const missing = bridge.readLocalImage("missing.png");
  pending.get("b.jpg").resolve(Buffer.from("second"));
  pending.get("missing.png").reject(new Error("ENOENT"));
  pending.get("a.png").resolve(Buffer.from("first"));
  assert.equal((await a).dataUrl, "data:image/png;base64,Zmlyc3Q=");
  assert.equal((await b).dataUrl, "data:image/jpeg;base64,c2Vjb25k");
  assert.equal((await missing).error, "ENOENT");
});

test("save dialogs use the exported image format and preserve its bytes", async () => {
  const handlers = new Map();
  const dialogs = [];
  const writes = [];
  vm.runInNewContext(await readFile(new URL("../src/main/index.js", import.meta.url), "utf8"), {
    console: { log() {}, error(error) { throw error; } }, Buffer,
    require: name => {
      if (name === "electron") return {
        ipcMain: { on() {}, handle: (channel, fn) => handlers.set(channel, fn) },
        BrowserWindow: { fromWebContents: () => null },
        dialog: { showSaveDialog: async options => {
          dialogs.push(options);
          return { canceled: false, filePath: options.defaultPath };
        } },
      };
      if (name === "fs") return { existsSync: () => false, writeFileSync: (path, bytes) => writes.push({ path, bytes }) };
      if (name === "fs/promises") return {};
      if (name === "path") return {};
      throw new Error(name);
    },
  });
  const save = handlers.get("qwqnt.message-to-image.saveBase64ToFile");
  for (const format of ["gif", "png"]) {
    await save({ sender: {} }, `test.${format}`, `data:image/${format};base64,dGVzdA==`);
  }
  assert.deepEqual(dialogs.map(options => options.filters[0].extensions[0]), ["gif", "png"]);
  assert.deepEqual(writes.map(write => write.path), ["test.gif", "test.png"]);
  assert.ok(writes.every(write => write.bytes.toString() === "test"));
  const saved = await handlers.get("qwqnt.message-to-image.saveBase64ToFile")({ sender: {} }, "test.png", "data:image/png;base64,dGVzdA==");
  assert.equal(saved.filePath, "test.png");
});
