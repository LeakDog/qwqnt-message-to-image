// 使用 QQ 原生多选状态，按消息列表顺序导出当前已选中的消息。
import { parseMessage } from "./ir.js";
import { getUserName, getAvatarImg, logMain, findMessageRecord, isDarkTheme, messageKey, messagePeer, isUnavailableMessage } from "./extract.js";
import { createSticker } from "./sticker.js";
import { showNotification } from "./notification.js";
import { formatTime, messageTimeMs } from "./renderers/time.js";

const TOOLBAR_SELECTOR = ".forward-ops, .msg-select-bar, .q-msg-select-bar, .message-select-bar";
const CLOSE_SELECTOR = ".op-close-icon, .q-msg-select-bar__close, .msg-select-close, .select-bar__close";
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
let selectionGeneration = 0;
let selectionPeer;
let selectionStore;

function clearSelection() {
  selectedSnapshots.clear();
  nextSnapshotOrder = 0;
  selectionGeneration++;
  selectionPeer = undefined;
  selectionStore = undefined;
}

function snapshotMessageRecord(msgRecord, messageEl = null, existing = null) {
  const key = messageKey(msgRecord);
  if (!key || isUnavailableMessage(msgRecord)) return null;
  const nodes = parseMessage(msgRecord, { messageEl });
  if (!nodes.length) return null;
  const peer = messagePeer(msgRecord);
  const sender = msgRecord.senderUid || msgRecord.senderUin;
  if (existing && (existing.peer !== peer || existing.sender !== sender || (!peer && existing.record !== msgRecord))) existing = null;
  if (!messageEl && existing) {
    const images = new Map(existing.item.nodes.filter(node => node.type === "image" && node.data.key).map(node => [node.data.key, node.data]));
    for (const node of nodes) {
      if (node.type !== "image") continue;
      const observed = images.get(node.data.key);
      if (!observed) continue;
      node.data.urls = [...new Set([...node.data.urls, ...observed.urls])];
      node.data.dw = observed.dw;
      node.data.dh = observed.dh;
      node.data.animatedHint ||= observed.animatedHint;
    }
  }
  const avatar = messageEl ? getAvatarImg(messageEl) : { img: null, url: "" };
  return {
    key,
    sequence: Number(msgRecord.msgSeq || NaN),
    timestamp: messageTimeMs(msgRecord.msgTime),
    peer,
    sender,
    record: msgRecord,
    timeText: messageEl?.querySelector(".message__timestamp")?.textContent?.trim() || existing?.timeText || "",
    item: {
      type: "msg",
      userName: messageEl ? getUserName(messageEl, msgRecord) : existing?.item.userName || String(msgRecord.sendMemberName || msgRecord.sendNickName || msgRecord.senderUin || msgRecord.senderUid || ""),
      nodes,
      avatarImg: avatar.img,
      avatarUrl: avatar.url || existing?.item.avatarUrl || "",
      fontFamily: messageEl ? getComputedStyle(messageEl).fontFamily || "sans-serif" : existing?.item.fontFamily || "sans-serif",
    },
  };
}

export function syncSelectedRows(rows = document.querySelectorAll(".message")) {
  const peers = new Set([...rows].map(row => messagePeer(findMessageRecord(row)?.msgRecord)).filter(Boolean));
  if (peers.size > 1) { clearSelection(); return; }
  const peer = peers.values().next().value;
  if (peer && selectionPeer && peer !== selectionPeer) clearSelection();
  selectionPeer ||= peer;
  for (const messageEl of rows) {
    const record = findMessageRecord(messageEl)?.msgRecord;
    const key = messageKey(record);
    if (!key) continue;
    if (!isMessageSelected(messageEl) || isUnavailableMessage(record)) {
      selectedSnapshots.delete(key);
      continue;
    }
    const existing = selectedSnapshots.get(key);
    const snapshot = snapshotMessageRecord(record, messageEl, existing);
    if (snapshot) {
      snapshot.order = existing?.order ?? nextSnapshotOrder++;
      selectedSnapshots.set(key, snapshot);
    } else selectedSnapshots.delete(key);
  }
}

function captureSelectedRows(rows) {
  for (const messageEl of rows) {
    if (!isMessageSelected(messageEl)) continue;
    const record = findMessageRecord(messageEl)?.msgRecord;
    const peer = messagePeer(record);
    if (peer && selectionPeer && peer !== selectionPeer) continue;
    const snapshot = snapshotMessageRecord(record, messageEl);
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

function collectPickedMessages(messageContext, rows) {
  const pickedMsgs = messageContext?.msgStore?.pickedMsgs;
  const visibleRows = new Map();
  for (const messageEl of rows) {
    const record = findMessageRecord(messageEl)?.msgRecord;
    const key = messageKey(record);
    if (isMessageSelected(messageEl) && !key) throw new Error("无法确认部分选中消息，请重新选择");
    if (!key) continue;
    const previous = visibleRows.get(key);
    if (previous && (isMessageSelected(previous) || isMessageSelected(messageEl))) {
      throw new Error("QQ 出现重复的消息行，请稍后重试");
    }
    visibleRows.set(key, messageEl);
  }
  const pickedByKey = new Map();
  for (const [id, picked] of Object.entries(pickedMsgs || {})) {
    pickedByKey.set(messageKey(picked?.msg) ?? String(picked?.msgId ?? id), picked);
  }
  const snapshots = [];
  for (const [key, row] of visibleRows) {
    const picked = pickedByKey.get(key);
    const pickedPeer = messagePeer(picked?.msg);
    if (pickedPeer && selectionPeer && pickedPeer !== selectionPeer) {
      throw new Error("QQ 的多选状态与当前会话不一致，请重新选择");
    }
    if (picked && Boolean(picked.selected) !== isMessageSelected(row)) {
      throw new Error("QQ 的多选状态尚未同步，请稍后重试");
    }
    if (isMessageSelected(row)) {
      const snapshot = selectedSnapshots.get(key);
      if (!snapshot || isUnavailableMessage(picked?.msg)) throw new Error("部分选中消息已撤回或无法导出，请重新选择");
      snapshots.push(snapshot);
    }
  }

  for (const [key, picked] of pickedByKey) {
    if (!picked?.selected || visibleRows.has(key)) continue;
    const peer = messagePeer(picked.msg);
    if ((peer && selectionPeer && peer !== selectionPeer) || !picked.msg) {
      throw new Error("无法确认部分离屏消息，请滚动到对应消息后重试");
    }
    const existing = selectedSnapshots.get(key);
    const snapshot = snapshotMessageRecord(picked.msg, null, existing);
    if (!snapshot) throw new Error("部分选中消息已撤回或无法导出，请重新选择");
    snapshot.order = existing?.order ?? nextSnapshotOrder++;
    snapshots.push(snapshot);
  }
  for (const snapshot of snapshots) {
    if (!snapshot.item.avatarUrl && messageContext?.getMemberInfoByUid) {
      const record = findMessageRecord(visibleRows.get(snapshot.key))?.msgRecord || pickedByKey.get(snapshot.key)?.msg;
      const senderUid = record?.senderUid || record?.senderUin;
      try {
        const member = senderUid && messageContext.getMemberInfoByUid?.(senderUid);
        snapshot.item.avatarUrl = member?.avatarPath || member?.avatarUrl || member?.headUrl || "";
      } catch { /* QQ member cache may not contain this sender. */ }
    }
  }
  return snapshots;
}

function identifySelection(messageContext) {
  const store = messageContext?.msgStore;
  if (store && selectionStore && store !== selectionStore) clearSelection();
  selectionStore ||= store;
}

export function buildMultiItems() {
  const rows = [...document.querySelectorAll(".message")];
  const messageContext = getMessageContext();
  if (new Set(rows.map(row => messagePeer(findMessageRecord(row)?.msgRecord)).filter(Boolean)).size > 1) {
    throw new Error("无法确认当前会话，请重新选择消息");
  }
  identifySelection(messageContext);
  syncSelectedRows(rows);
  identifySelection(messageContext);
  const snapshots = collectPickedMessages(messageContext, rows);
  if (!messageContext && selectedSnapshots.size > snapshots.length) {
    throw new Error("无法核对离屏消息的选中状态，请滚动到对应消息后重试");
  }
  const visibleOrder = new Map(rows.map((row, index) => [messageKey(findMessageRecord(row)?.msgRecord), index]));
  const sortField = ["sequence", "timestamp"].find(field => snapshots.every(item => Number.isFinite(item[field])));
  if (!sortField && snapshots.some(item => !visibleOrder.has(item.key))) {
    throw new Error("无法确认部分离屏消息的顺序，请滚动到对应消息后重试");
  }
  snapshots.sort((a, b) => (sortField ? a[sortField] - b[sortField] : visibleOrder.get(a.key) - visibleOrder.get(b.key)) || a.order - b.order);
  const items = [];
  let previousDate;
  for (const snapshot of snapshots) {
    const date = Number.isFinite(snapshot.timestamp) ? new Date(snapshot.timestamp).toDateString() : undefined;
    const timeText = snapshot.timeText || (date && date !== previousDate ? formatTime(new Date(snapshot.timestamp)) : "");
    if (timeText && !snapshot.item.nodes.some(node => node.type === "time")) items.push({ type: "time", text: timeText });
    items.push(snapshot.item);
    previousDate = date || previousDate;
  }
  return items;
}

export function exitMultiSelect(toolbar) {
  clearSelection();
  toolbar?.querySelector(CLOSE_SELECTOR)?.click();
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
      const generation = selectionGeneration;
      const result = await createSticker({ items, isDark: isDarkTheme(), scale: readScale(), fontFamily: items.find(it => it.fontFamily)?.fontFamily || "sans-serif" });
      if (!result.cancelled && generation === selectionGeneration && toolbar.isConnected &&
          (!selectionStore || getMessageContext()?.msgStore === selectionStore)) exitMultiSelect(toolbar);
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
    if (event.target?.closest?.(CLOSE_SELECTOR)?.closest?.(TOOLBAR_SELECTOR)) {
      clearSelection();
      selectionActive = false;
      clearTimeout(selectionExitTimer);
      selectionExitTimer = null;
      return;
    }
    const clickedRow = event.target?.closest?.(".message");
    queueMicrotask(() => {
      if (clickedRow && selectionActive) syncSelectedRows();
    });
  };
  const onKeyDown = event => {
    if (event.key === "Escape") clearSelection();
  };
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeyDown, true);
  function inject() {
    const toolbars = [...document.querySelectorAll(TOOLBAR_SELECTOR)].filter(toolbar => toolbar.getClientRects().length);
    if (toolbars.length) {
      selectionActive = true;
      clearTimeout(selectionExitTimer);
      selectionExitTimer = null;
    } else if (selectionActive && selectionExitTimer === null) {
      selectionExitTimer = setTimeout(() => {
        selectionExitTimer = null;
        const toolbarStillVisible = [...document.querySelectorAll(TOOLBAR_SELECTOR)]
          .some(toolbar => toolbar.getClientRects().length);
        if (!toolbarStillVisible) {
          clearSelection();
          selectionActive = false;
        }
      }, 500);
    }
    if (toolbars.length) {
      const context = getMessageContext();
      identifySelection(context);
      syncSelectedRows();
      identifySelection(context);
    }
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
    clearSelection();
  };
}
