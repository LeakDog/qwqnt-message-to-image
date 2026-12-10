// 使用 QQ 原生多选状态，按消息列表顺序导出当前已选中的消息。
import { parseMessage } from "./ir.js";
import { getUserName, getAvatarImg, logMain, findMessageRecord, isDarkTheme } from "./extract.js";
import { createSticker } from "./sticker.js";
import { showNotification } from "./notification.js";

const TOOLBAR_SELECTOR = ".forward-ops, .msg-select-bar, .q-msg-select-bar, .message-select-bar";
let readScale = () => 2;
export function setMultiSelectHooks({ getScale }) { readScale = getScale || (() => 2); }

export function isMessageSelected(row) {
  const props = findMessageRecord(row)?.props;
  return !!props?.pickerData?.selected ||
    !!row.querySelector('.msg-picker.is-checked, input[type="checkbox"]:checked, [role="checkbox"][aria-checked="true"]') ||
    row.classList.contains("selected");
}

export function collectSelectedMessageEls() {
  return [...document.querySelectorAll(".message")].filter(isMessageSelected);
}

const selectedSnapshots = new Map();
let nextSnapshotOrder = 0;

function snapshotMessageRecord(msgRecord, messageEl = null, existing = null) {
  if (!msgRecord || msgRecord.elements?.some(el => el.grayTipElement) ||
      /system|notice|notification/i.test(String(msgRecord.msgType))) return null;
  const nodes = parseMessage(msgRecord, { messageEl });
  if (!nodes.length) return null;
  const avatar = messageEl ? getAvatarImg(messageEl) : { img: null, url: "" };
  const sequence = Number(msgRecord.msgSeq);
  const key = msgRecord.msgId ?? msgRecord.msgSeq ?? msgRecord.msgRandom ?? `row-${nextSnapshotOrder}`;
  return {
    key: String(key),
    sequence,
    record: msgRecord,
    timeText: messageEl?.querySelector(".message__timestamp")?.textContent?.trim() || existing?.timeText || "",
    item: {
      type: "msg",
      userName: messageEl ? getUserName(messageEl, msgRecord) : String(msgRecord.sendMemberName || msgRecord.sendNickName || msgRecord.senderUin || msgRecord.senderUid || ""),
      nodes,
      avatarImg: avatar.img || existing?.item.avatarImg || null,
      avatarUrl: avatar.url || existing?.item.avatarUrl || "",
      fontFamily: messageEl ? getComputedStyle(messageEl).fontFamily || "sans-serif" : existing?.item.fontFamily || "sans-serif",
    },
  };
}

function snapshotMessage(messageEl) {
  const found = findMessageRecord(messageEl);
  if (!found) return null;
  return snapshotMessageRecord(found.msgRecord, messageEl);
}

export function syncSelectedRows(rows = document.querySelectorAll(".message")) {
  for (const messageEl of rows) {
    const found = findMessageRecord(messageEl);
    const key = found?.msgRecord?.msgId;
    if (!isMessageSelected(messageEl)) {
      if (key != null) selectedSnapshots.delete(String(key));
      continue;
    }
    const existing = key == null ? null : selectedSnapshots.get(String(key));
    if (existing && existing.record === found.msgRecord) continue;
    const snapshot = snapshotMessage(messageEl);
    if (snapshot) {
      if (existing) snapshot.order = existing.order;
      else snapshot.order = nextSnapshotOrder++;
      selectedSnapshots.set(snapshot.key, snapshot);
    }
  }
}

function captureSelectedRows(rows) {
  for (const messageEl of rows) {
    if (!isMessageSelected(messageEl)) continue;
    const snapshot = snapshotMessage(messageEl);
    if (!snapshot) continue;
    const existing = selectedSnapshots.get(snapshot.key);
    snapshot.order = existing?.order ?? nextSnapshotOrder++;
    selectedSnapshots.set(snapshot.key, snapshot);
  }
}

function captureRemovedRows(mutations) {
  for (const mutation of mutations) {
    for (const removed of mutation.removedNodes) {
      if (removed.nodeType !== 1) continue;
      const rows = [ ...(removed.matches?.(".message") ? [removed] : []), ...removed.querySelectorAll?.(".message") || [] ];
      captureSelectedRows(rows);
    }
  }
}

function getMessageContext() {
  for (const row of document.querySelectorAll(".message")) {
    const raw = row.__vue__ || row.__VUE__;
    const instances = Array.isArray(raw) ? raw : [raw];
    for (const instance of instances) {
      let current = instance;
      while (current) {
        if (current.ctx?.msgStore?.pickedMsgs) return current.ctx;
        current = current.parent;
      }
    }
  }
  return null;
}

function capturePickedMessages() {
  const messageContext = getMessageContext();
  const pickedMsgs = messageContext?.msgStore?.pickedMsgs;
  if (!pickedMsgs || typeof pickedMsgs !== "object") return;
  const selectedIds = new Set();
  for (const [id, picked] of Object.entries(pickedMsgs)) {
    if (picked?.selected) selectedIds.add(String(picked.msgId ?? id));
  }
  for (const key of selectedSnapshots.keys()) {
    if (!selectedIds.has(key)) selectedSnapshots.delete(key);
  }

  const visibleRows = new Map([...document.querySelectorAll(".message")].map(messageEl => {
    const record = findMessageRecord(messageEl)?.msgRecord;
    return record?.msgId == null ? null : [String(record.msgId), messageEl];
  }).filter(Boolean));

  for (const [id, picked] of Object.entries(pickedMsgs)) {
    if (!picked?.selected || !picked.msg) continue;
    const key = String(picked.msgId ?? id);
    const existing = selectedSnapshots.get(key);
    const snapshot = snapshotMessageRecord(picked.msg, visibleRows.get(key) || null, existing);
    if (!snapshot) continue;
    if (!snapshot.item.avatarUrl) {
      const senderUid = picked.msg.senderUid || picked.msg.senderUin;
      try {
        const member = senderUid && messageContext.getMemberInfoByUid?.(senderUid);
        snapshot.item.avatarUrl = member?.avatarPath || member?.avatarUrl || member?.headUrl || "";
      } catch { /* QQ member cache may not contain this sender. */ }
    }
    snapshot.order = existing?.order ?? nextSnapshotOrder++;
    selectedSnapshots.set(snapshot.key, snapshot);
  }
}

export function buildMultiItems() {
  syncSelectedRows();
  capturePickedMessages();
  const snapshots = [...selectedSnapshots.values()].sort((a, b) => {
    if (Number.isFinite(a.sequence) && Number.isFinite(b.sequence) && a.sequence !== b.sequence) {
      return a.sequence - b.sequence;
    }
    return a.order - b.order;
  });
  const items = [];
  for (const snapshot of snapshots) {
    if (snapshot.timeText) items.push({ type: "time", text: snapshot.timeText });
    items.push(snapshot.item);
  }
  return items;
}

export function exitMultiSelect(toolbar) {
  selectedSnapshots.clear();
  toolbar?.querySelector(".op-close-icon, .q-msg-select-bar__close, .msg-select-close, .select-bar__close")?.click();
}

function injectToolbarButton(toolbar) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "转图片";
  btn.className = "m2i-toolbar-btn";
  btn.title = "导出当前选中的消息";
  btn.style.cssText = "padding:8px 12px;margin:0 8px;border-radius:8px;border:none;cursor:pointer;font-size:13px;color:#fff;background:#1B6EFF;";
  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "生成中…";
    try {
      const items = buildMultiItems();
      if (!items.length) throw new Error("没有可转图片的选中消息");
      const result = await createSticker({ items, isDark: isDarkTheme(), scale: readScale(), fontFamily: items.find(it => it.fontFamily)?.fontFamily || "sans-serif" });
      if (!result.cancelled) exitMultiSelect(toolbar);
    } catch (err) {
      logMain("多选导出失败:", err?.message || String(err));
      btn.title = err?.message || String(err);
      showNotification(`生成失败：${err?.message || String(err)}`, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "转图片";
    }
  });
  const list = toolbar.matches("ul") ? toolbar : toolbar.querySelector("ul");
  if (list) {
    const li = document.createElement("li");
    li.appendChild(btn);
    list.insertBefore(li, list.lastElementChild);
  } else {
    toolbar.appendChild(btn);
  }
}

export function setupMultiSelect() {
  let selectionActive = false;
  let selectionExitTimer = null;
  const onClick = event => {
    if (event.target?.closest?.(`${TOOLBAR_SELECTOR} .op-close-icon, ${TOOLBAR_SELECTOR} .q-msg-select-bar__close, ${TOOLBAR_SELECTOR} .msg-select-close, ${TOOLBAR_SELECTOR} .select-bar__close`)) {
      selectedSnapshots.clear();
      selectionActive = false;
      clearTimeout(selectionExitTimer);
      return;
    }
    const clickedRow = event.target?.closest?.(".message");
    queueMicrotask(() => {
      if (clickedRow) syncSelectedRows([clickedRow]);
      syncSelectedRows();
    });
  };
  const onKeyDown = event => {
    if (event.key === "Escape") selectedSnapshots.clear();
  };
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  function inject() {
    const toolbars = [...document.querySelectorAll(TOOLBAR_SELECTOR)].filter(toolbar => toolbar.getClientRects().length);
    if (toolbars.length) {
      selectionActive = true;
      clearTimeout(selectionExitTimer);
    } else if (selectionActive && selectionExitTimer === null) {
      selectionExitTimer = setTimeout(() => {
        selectionExitTimer = null;
        const toolbarStillVisible = [...document.querySelectorAll(TOOLBAR_SELECTOR)]
          .some(toolbar => toolbar.getClientRects().length);
        if (!toolbarStillVisible) {
          selectedSnapshots.clear();
          selectionActive = false;
        }
      }, 500);
    }
    syncSelectedRows();
    for (const toolbar of toolbars) {
      if (toolbar.querySelector(".m2i-toolbar-btn") || !toolbar.getClientRects().length) continue;
      injectToolbarButton(toolbar);
    }
  }
  const observer = new MutationObserver(inject);
  const rowObserver = new MutationObserver(captureRemovedRows);
  rowObserver.observe(document.body, { childList: true, subtree: true });
  observer.observe(document.body, { childList: true, subtree: true });
  inject();
  return () => {
    observer.disconnect();
    rowObserver.disconnect();
    clearTimeout(selectionExitTimer);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeyDown, true);
    selectedSnapshots.clear();
  };
}
