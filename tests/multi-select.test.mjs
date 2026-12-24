import test from "node:test";
import assert from "node:assert/strict";
import "../src/renderer/renderers/text-at.js";
import "../src/renderer/renderers/image.js";
import { buildMultiItems, collectSelectedMessageEls, exitMultiSelect, isMessageSelected, syncSelectedRows } from "../src/renderer/multi-select.js";

function rowWithProps(props, checkedElement = null) {
  const msgRecord = {
    msgId: props.msgId || "message-1",
    msgSeq: props.msgSeq || 1,
    elements: [{ textElement: { content: "message" } }],
  };
  const vnode = { props };
  vnode.props.msgRecord = msgRecord;
  return {
    __VUE__: [vnode],
    classList: { contains: () => false },
    querySelector: () => checkedElement,
    querySelectorAll: () => [],
    matches: () => false,
  };
}

test("multi-select exports messages marked selected even when showPicker is false", () => {
  assert.equal(isMessageSelected(rowWithProps({ showPicker: false, pickerData: { selected: true } })), true);
});

test("multi-select excludes unselected messages between selected messages", () => {
  const selected = rowWithProps({ showPicker: true, pickerData: { selected: true } });
  const unselected = rowWithProps({ showPicker: true, pickerData: { selected: false } });
  assert.equal(isMessageSelected(selected), true);
  assert.equal(isMessageSelected(unselected), false);
});

test("multi-select retains a checked row while picker state is temporarily false", () => {
  const checked = { classList: { contains: name => name === "is-checked" } };
  const row = rowWithProps({ showPicker: true, pickerData: { selected: false } }, checked);
  assert.equal(isMessageSelected(row), true);
});

test("multi-select collector keeps selected endpoints and excludes unselected gaps", () => {
  const rows = [
    rowWithProps({ pickerData: { selected: false } }),
    rowWithProps({ pickerData: { selected: true } }),
    rowWithProps({ pickerData: { selected: false } }),
    rowWithProps({ pickerData: { selected: true } }),
    rowWithProps({ pickerData: { selected: false } }),
  ];
  const originalDocument = globalThis.document;
  globalThis.document = { querySelectorAll: () => rows };
  try {
    assert.deepEqual(collectSelectedMessageEls(), [rows[1], rows[3]]);
  } finally {
    globalThis.document = originalDocument;
  }
});

test("multi-select refuses to export an offscreen snapshot without current host selection", () => {
  exitMultiSelect();
  const row = rowWithProps({ pickerData: { selected: true }, msgId: "selected-1" });
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: () => [row] };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try {
    syncSelectedRows([row]);
    globalThis.document.querySelectorAll = () => [];
    assert.throws(() => buildMultiItems(), /无法核对离屏消息/);
  } finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});

test("multi-select removes a deselected sequence-only record and refuses a recalled record", () => {
  exitMultiSelect();
  const row = rowWithProps({ pickerData: { selected: true } });
  const { props } = row.__VUE__[0];
  delete props.msgRecord.msgId;
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: () => [row] };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try {
    assert.equal(buildMultiItems().length, 1);
    props.pickerData.selected = false;
    assert.deepEqual(buildMultiItems(), []);
    props.pickerData.selected = true;
    assert.equal(buildMultiItems().length, 1);
    props.msgRecord.elements = [{ grayTipElement: {} }];
    assert.throws(() => buildMultiItems(), /已撤回/);
  } finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});

test("multi-select keeps a visible selection while QQ's picked list catches up", () => {
  exitMultiSelect();
  const row = rowWithProps({ pickerData: { selected: true } });
  row.__VUE__[0].parent = { ctx: { msgStore: { pickedMsgs: {} } } };
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: () => [row] };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try { assert.equal(buildMultiItems().length, 1); }
  finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});

test("multi-select refuses a picked record from another peer even when its ID matches", () => {
  exitMultiSelect();
  const row = rowWithProps({ pickerData: { selected: true } });
  const { msgRecord } = row.__VUE__[0].props;
  msgRecord.peerUid = "current";
  row.__VUE__[0].parent = { ctx: { msgStore: { pickedMsgs: {
    [msgRecord.msgId]: { selected: true, msg: { ...msgRecord, peerUid: "previous" } },
  } } } };
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: () => [row] };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try { assert.throws(() => buildMultiItems(), /当前会话不一致/); }
  finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});

test("multi-select removes a cached message after its mounted row is deselected", () => {
  exitMultiSelect();
  const row = rowWithProps({ pickerData: { selected: true }, msgId: "selected-2" });
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: () => [row] };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try {
    syncSelectedRows([row]);
    row.__VUE__[0].props.pickerData.selected = false;
    syncSelectedRows([row]);
    globalThis.document.querySelectorAll = () => [];
    assert.deepEqual(buildMultiItems(), []);
  } finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});

test("multi-select exports every QQ picked message when only one selected row is mounted", () => {
  exitMultiSelect();
  const records = [1, 2, 3].map(index => ({
    msgId: `picked-${index}`,
    msgSeq: index,
    senderUid: `sender-uid-${index}`,
    sendMemberName: `sender-${index}`,
    elements: [{ textElement: { content: `message-${index}` } }],
  }));
  const msgStore = {
    pickedMsgs: Object.fromEntries(records.map(record => [record.msgId, {
      msgId: record.msgId,
      msg: record,
      selected: true,
    }])),
  };
  msgStore.pickedMsgs["picked-2"].selected = false;
  const memberAvatars = new Map([
    ["sender-uid-1", "E:/avatars/1"],
    ["sender-uid-2", "E:/avatars/2"],
    ["sender-uid-3", "E:/avatars/3"],
  ]);
  const mountedRow = rowWithProps({
    pickerData: { selected: true },
    msgId: records[2].msgId,
    msgSeq: records[2].msgSeq,
  });
  mountedRow.__VUE__[0].props.msgRecord = records[2];
  mountedRow.__VUE__[0].parent = {
    ctx: {
      msgStore,
      getMemberInfoByUid: uid => ({ avatarPath: memberAvatars.get(uid) }),
    },
  };
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = {
    querySelectorAll: selector => selector === ".message" ? [mountedRow] : [],
  };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try {
    const items = buildMultiItems();
    assert.deepEqual(items.filter(item => item.type === "msg").map(item => item.userName), [
      "sender-1",
      "sender-3",
    ]);
    assert.deepEqual(items.filter(item => item.type === "msg").map(item => item.avatarUrl), [
      "E:/avatars/1",
      "E:/avatars/3",
    ]);
  } finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});

test("offscreen exports reuse observed image details only for the current image identity", () => {
  exitMultiSelect();
  const row = rowWithProps({ pickerData: { selected: true }, msgId: "photo-row" });
  const visible = rowWithProps({ msgId: "visible-row" });
  const record = row.__VUE__[0].props.msgRecord;
  record.peerUid = visible.__VUE__[0].props.msgRecord.peerUid = "test-peer";
  record.msgTime = 1735084800;
  record.elements = [{ elementId: "photo", picElement: { fileUuid: "first" } }];
  const oldUrl = "https://example.test/observed.png";
  row.querySelectorAll = selector => selector.startsWith(".pic-element") ? [{ src: oldUrl,
    getBoundingClientRect: () => ({ width: 120, height: 90 }) }] : [];
  const picked = { selected: true, msg: record };
  visible.__VUE__[0].parent = { ctx: { msgStore: { pickedMsgs: { [record.msgId]: picked } } } };
  const originalDocument = globalThis.document;
  const originalComputedStyle = globalThis.getComputedStyle;
  globalThis.document = { querySelectorAll: () => [visible] };
  globalThis.getComputedStyle = () => ({ fontFamily: "sans-serif" });
  try {
    syncSelectedRows([row]);
    const items = buildMultiItems();
    assert.equal(items[0].type, "time");
    assert.deepEqual(items[1].nodes[0].data.urls, [oldUrl]);
    assert.equal(items[1].nodes[0].data.dw, 120);
    picked.msg = { ...record, elements: [{ elementId: "photo", picElement: { fileUuid: "replaced" } }] };
    assert.deepEqual(buildMultiItems()[1].nodes[0].data.urls, []);
  } finally {
    exitMultiSelect();
    globalThis.document = originalDocument;
    globalThis.getComputedStyle = originalComputedStyle;
  }
});
