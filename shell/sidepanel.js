// シェル（共通外枠UI）：統合バー・極細ファイルレール・ツリー・設定・各モジュールの接続
// レイアウト: [アクションバー | 灰色の線 | 極細レール＋ディレクトリ表示   作業領域]
// 線はアクションバーとディレクトリ表示の間だけ。作業領域との間には線を引かない。

import { BufferManager } from "../core/buffers.js";
import { listEntries, isSupportedFile } from "../core/file-tree.js";
import { planDrop, isFileDrag } from "../core/drop-target.js";
import {
  registerModule, getModule, PLANNED_MODULES,
} from "../core/module-registry.js";
import { canSwitchMode, normalizeMode } from "../core/mode-rules.js";
import { saveHistorySnapshot } from "../core/history-manager.js";
import {
  saveSession, loadSession, queryHandlePermission, planRestore,
} from "../core/handle-store.js";
import { textModule, EXTENSION_CHOICES } from "../modules/text/view-text.js";
import { codeModule } from "../modules/text/coding-mode/view-code.js";
import { markdownModule } from "../modules/markdown/view-markdown.js";
import { csvModule } from "../modules/csv-table/view-csv.js";
import { stickyModule } from "../modules/sticky-html/view-sticky.js";
import { templateModule } from "../modules/template/view-template.js";
import { readFileLike, writeToHandle, downloadText, textStats } from "../modules/text/io-text.js";
import {
  loadSettings, saveSettings, saveDraft, loadDraft, clearDraft,
} from "../settings/settings.js";

for (const mod of [textModule, codeModule, markdownModule, csvModule, stickyModule, templateModule]) {
  registerModule(mod);
}
const MODE_ORDER = ["text", "code", "markdown", "csv", "sticky", "template"];

const $ = (id) => document.getElementById(id);
const els = {
  bar: $("actionBar"), title: $("titleInput"), ext: $("extSelect"),
  editor: $("editor"), expandToggle: $("expandToggle"), expandPanel: $("expandPanel"),
  stats: $("stats"), fileInfo: $("fileInfo"),
  btnNew: $("btnNew"), btnOpen: $("btnOpen"), btnOpenFolder: $("btnOpenFolder"),
  openMenuWrap: $("openMenuWrap"), openMenu: $("openMenu"), btnOpenFile: $("btnOpenFile"),
  dropOverlay: $("dropOverlay"),
  btnBack: $("btnBack"), btnSave: $("btnSave"),
  saveDot: $("saveDot"), saveCheck: $("saveCheck"),
  btnCopy: $("btnCopy"), btnSettings: $("btnSettings"),
  settingsPanel: $("settingsPanel"), toast: $("toast"), fileInput: $("fileInput"),
  searchBar: $("searchBar"), searchInput: $("searchInput"), searchCount: $("searchCount"),
  fileRail: $("fileRail"), railToggle: $("railToggle"), railTicks: $("railTicks"),
  filePanel: $("filePanel"), openList: $("openList"), treeRoot: $("treeRoot"),
  treeSectionTitle: $("treeSectionTitle"),
  btnPinPanel: $("btnPinPanel"), btnClosePanel: $("btnClosePanel"),
  modeMenuWrap: $("modeMenuWrap"), modeToggle: $("modeToggle"),
  modeMenu: $("modeMenu"), modeBar: $("modeBar"),
  editorWrap: $("editorWrap"), gutter: $("gutter"), codeOverlay: $("codeOverlay"),
  moduleView: $("moduleView"),
  restoreBar: $("restoreBar"), restoreText: $("restoreText"),
  btnRestore: $("btnRestore"), btnRestoreDismiss: $("btnRestoreDismiss"),
  replaceRow: $("replaceRow"), replaceInput: $("replaceInput"),
};

let settings = null;
let rootDirHandle = null; // 選択中のフォルダ（ツリーのルート）
let lastEditAt = 0;
let lastInactiveSnapshot = null;
let saveCheckTimer = null;
let toastTimer = null;
let currentView = null; // 現在マウント中のモジュールビュー
let mountedKey = null; // `${bufferId}:${mode}`
let initDone = false;
let pendingSession = null; // 権限待ちの復元セッション

const buffers = new BufferManager({
  onChange: () => render(),
  onHistoryAutosave: async (buffer) => {
    if (!["enter10", "both"].includes(settings?.historyTrigger)) return;
    await saveHistorySnapshot(buffer);
  },
});
const active = () => buffers.active;

// ---------- 表示 ----------
function toast(message) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2400);
}

function bufferLabel(b) {
  return b.fileName ?? `${b.title.trim() || "New"}${b.extension}`;
}

function render() {
  const b = active();
  if (!b) return;
  if (document.activeElement !== els.title && els.title.value !== b.title) {
    els.title.value = b.title;
  }
  if (els.ext.value !== b.extension) {
    ensureExtensionOption(b.extension);
    els.ext.value = b.extension;
  }
  // 付箋（保留中）で保存されていたバッファは本文を変えずに安全なモードで開く
  b.mode = normalizeMode(b.mode, b.extension);
  document.body.dataset.mode = b.mode;
  mountModeIfNeeded(b);
  const handled = currentView?.syncEditor?.();
  if (!handled && els.editor.value !== b.body) {
    const pos = els.editor.selectionStart;
    els.editor.value = b.body;
    try { els.editor.setSelectionRange(pos, pos); } catch {}
  }
  currentView?.update?.();
  els.replaceRow.hidden = b.mode !== "code";
  updateModeMenu(b);
  els.btnSave.disabled = !b.dirty;
  els.saveDot.hidden = !b.dirty;
  els.btnSave.title = b.dirty ? "保存 (Ctrl+S) — 未保存の変更があります" : "保存済み（変更なし）";
  els.btnBack.disabled = !buffers.canGoBack;

  const s = textStats(b.body);
  els.stats.textContent = `${s.chars}文字 / ${s.lines}行 / ${s.bytes} B`;
  els.fileInfo.textContent = b.relativePath
    ? `ファイル: ${b.relativePath}${b.dirty ? "（未保存）" : ""}`
    : b.fileName
      ? `ファイル: ${b.fileName}${b.dirty ? "（未保存）" : ""}`
      : "未保存のメモ";

  renderRail();
  renderOpenList();
  schedulePersistSession();
}

// ---------- モジュール（モード）切替 ----------
function inferMode({ extension, body }) {
  const ext = (extension || "").toLowerCase();
  if (ext === ".md" || ext === ".markdown") return "markdown";
  if (ext === ".csv" || ext === ".tsv") return "csv";
  if (ext === ".template") return "template";
  // 付箋は保留中。付箋形式のHTMLも本文そのままコードモードで開く（壊さない）
  if (ext === ".html") return "code";
  if (codeModule.extensions.includes(ext)) return "code";
  return "text";
}

function setLayout({ editor, view }) {
  els.editorWrap.hidden = !editor;
  els.moduleView.hidden = !view;
}

function mountModeIfNeeded(b) {
  const key = `${b.id}:${b.mode}`;
  if (key === mountedKey) return;
  currentView?.unmount?.();
  currentView = null;
  mountedKey = key;
  els.modeBar.replaceChildren();
  els.moduleView.replaceChildren();
  els.gutter.hidden = true;
  els.codeOverlay.hidden = true;
  els.editor.readOnly = false;
  setLayout({ editor: true, view: false });
  const mod = getModule(b.mode) ?? textModule;
  els.modeBar.hidden = b.mode === "text";
  if (b.mode === "text") return;
  const ctx = {
    buffer: b,
    settings,
    toolbar: els.modeBar,
    view: els.moduleView,
    editor: els.editor,
    gutter: els.gutter,
    overlay: els.codeOverlay,
    setLayout,
    toast,
    openSearch,
    updateBody(body) {
      buffers.update(active(), { body });
      scheduleDraft();
    },
    updateExtension(extension) {
      buffers.update(active(), { extension });
    },
    createBuffer(data) {
      const created = buffers.create(data, { activate: true });
      scheduleDraft(true);
      return created;
    },
  };
  currentView = mod.view.mount(ctx) ?? {};
}

function switchMode(modeId) {
  const b = active();
  if (!b || b.mode === modeId) return;
  const verdict = canSwitchMode({ to: modeId, body: b.body, extension: b.extension });
  if (!verdict.ok) {
    toast(verdict.reason);
    return;
  }
  b.mode = modeId; // 本文はそのまま。形式変換は各モジュールの編集時に行う
  render();
  scheduleDraft(true);
}

// ---------- モード選択（アイコン1つ＋ホバーで一覧） ----------
const MODE_MENU_ITEMS = [
  ...MODE_ORDER.map((id) => ({ id })),
  ...PLANNED_MODULES.map((mod) => ({ id: mod.id, planned: mod })),
];
let modeMenuSignature = null;

function modeMenuLabel(item) {
  if (item.planned) return { short: "TeX", label: item.planned.label };
  const mod = getModule(item.id);
  return { short: mod?.shortLabel ?? item.id, label: mod?.label ?? item.id };
}

function updateModeMenu(b) {
  const current = modeMenuLabel({ id: b.mode });
  // アイコンは「<>」固定。現在のモードは一覧内の✓とツールチップで示す。
  // 何も選ばなければ今のモード（デフォルトはテキスト）のまま
  els.modeToggle.textContent = "<>";
  els.modeToggle.title = `モジュール切替（現在: ${current.label}）`;
  els.modeToggle.setAttribute("aria-label", els.modeToggle.title);
  // 一覧は状態が変わったときだけ作り直す（入力のたびに作り直すと
  // ホバー中にちらつき、カーソル位置も失われるため）
  const verdicts = MODE_MENU_ITEMS.map((item) =>
    canSwitchMode({ to: item.id, body: b.body, extension: b.extension }));
  const signature = `${b.id}:${b.mode}:`
    + verdicts.map((v) => (v.ok ? "1" : "0")).join("");
  if (signature === modeMenuSignature) return;
  modeMenuSignature = signature;
  els.modeMenu.replaceChildren();
  MODE_MENU_ITEMS.forEach((item, i) => {
    const { short, label } = modeMenuLabel(item);
    const verdict = verdicts[i];
    const btn = document.createElement("button");
    btn.className = "mode-menu-item";
    btn.setAttribute("role", "menuitem");
    btn.dataset.mode = item.id;
    const check = document.createElement("span");
    check.className = "mode-check";
    check.textContent = item.id === b.mode ? "✓" : "";
    const shortEl = document.createElement("span");
    shortEl.className = "mode-short";
    shortEl.textContent = short;
    const text = document.createElement("span");
    text.textContent = label;
    if (!verdict.ok) {
      btn.disabled = true;
      btn.title = verdict.reason;
      const reason = document.createElement("span");
      reason.className = "mode-reason";
      reason.textContent = verdict.reason;
      text.appendChild(reason);
    } else {
      btn.title = `${label}モード`;
      btn.addEventListener("click", () => {
        setModeMenuOpen(false);
        switchMode(item.id);
      });
    }
    btn.append(check, shortEl, text);
    els.modeMenu.appendChild(btn);
  });
}

let modeMenuCloseTimer = null;
function setModeMenuOpen(open) {
  els.modeMenu.hidden = !open;
  els.modeToggle.setAttribute("aria-expanded", String(open));
}
// ホバーで開くのはこのアイコンのところだけ（ファイルレールの矢印とは別仕様のまま）
els.modeMenuWrap.addEventListener("mouseenter", () => {
  clearTimeout(modeMenuCloseTimer);
  setModeMenuOpen(true);
});
els.modeMenuWrap.addEventListener("mouseleave", () => {
  clearTimeout(modeMenuCloseTimer);
  modeMenuCloseTimer = setTimeout(() => setModeMenuOpen(false), 180);
});
els.modeToggle.addEventListener("click", () => {
  // ホバーで既に開いているときにクリックで閉じると戸惑うため、開く専用にする。
  // 閉じるのはカーソルが外れたとき・Esc・項目選択のとき。
  setModeMenuOpen(true);
});
els.modeMenuWrap.addEventListener("focusin", () => setModeMenuOpen(true));
els.modeMenuWrap.addEventListener("focusout", (e) => {
  if (!els.modeMenuWrap.contains(e.relatedTarget)) setModeMenuOpen(false);
});
els.modeMenuWrap.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setModeMenuOpen(false);
    els.modeToggle.focus();
  }
});

function ensureExtensionOption(ext) {
  if (![...els.ext.options].some((o) => o.value === ext)) {
    els.ext.add(new Option(ext, ext));
  }
}


// ドラッグ＆ドロップでファイルの順番を変える（開いた一覧の中だけ）
function makeDraggable(el, bufferId) {
  el.draggable = true;
  el.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("text/plain", String(bufferId));
    e.dataTransfer.effectAllowed = "move";
    el.classList.add("is-dragging");
  });
  el.addEventListener("dragend", () => el.classList.remove("is-dragging"));
  el.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    const rect = el.getBoundingClientRect();
    const horizontal = ["top", "bottom"].includes(document.body.dataset.bar);
    const after = horizontal
      ? e.clientX > rect.left + rect.width / 2
      : e.clientY > rect.top + rect.height / 2;
    el.classList.toggle("drop-after", after);
    el.classList.toggle("drop-before", !after);
    el.dataset.dropPosition = after ? "after" : "before";
  });
  el.addEventListener("dragleave", () => {
    el.classList.remove("drop-before", "drop-after");
  });
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    const draggedId = Number(e.dataTransfer.getData("text/plain"));
    const position = el.dataset.dropPosition || "before";
    el.classList.remove("drop-before", "drop-after");
    if (draggedId) buffers.move(draggedId, bufferId, position);
  });
}

// 極細レールの目盛り（開いているファイル1つにつき1つ）
function renderRail() {
  els.railTicks.replaceChildren();
  for (const b of buffers.buffers) {
    const tick = document.createElement("button");
    tick.className = "rail-tick"
      + (b.id === buffers.activeId ? " is-active" : "")
      + (b.dirty ? " is-dirty" : "");
    tick.title = bufferLabel(b) + (b.dirty ? "（未保存）" : "");
    tick.setAttribute("aria-label", tick.title);
    // レール上でできるのはクリックによるファイル選択だけ
    tick.addEventListener("click", () => buffers.switchTo(b.id));
    els.railTicks.appendChild(tick);
  }
}

// 開いているファイルの並列一覧
function renderOpenList() {
  els.openList.replaceChildren();
  for (const b of buffers.buffers) {
    const li = document.createElement("li");
    const item = document.createElement("button");
    item.className = "open-item" + (b.id === buffers.activeId ? " is-active" : "");
    item.title = b.relativePath ?? bufferLabel(b);
    if (b.dirty) {
      const dot = document.createElement("span");
      dot.className = "dirty-dot";
      item.appendChild(dot);
    }
    const name = document.createElement("span");
    name.textContent = bufferLabel(b);
    item.appendChild(name);
    item.addEventListener("click", () => buffers.switchTo(b.id));
    makeDraggable(li, b.id);
    const close = document.createElement("button");
    close.className = "open-close";
    close.textContent = "×";
    close.title = "閉じる";
    close.setAttribute("aria-label", `${bufferLabel(b)} を閉じる`);
    close.addEventListener("click", () => closeBuffer(b));
    li.append(item, close);
    els.openList.appendChild(li);
  }
}

function closeBuffer(b) {
  if (b.dirty && !confirm(`「${bufferLabel(b)}」に未保存の変更があります。閉じますか？`)) return;
  buffers.close(b.id);
  scheduleDraft(true);
}

// ---------- ファイルパネル（ツリー・一覧）の開閉 ----------
function setPanelOpen(open) {
  els.filePanel.hidden = !open;
  els.railToggle.setAttribute("aria-expanded", String(open));
}
let panelCloseTimer = null;
function openPanelOnHover() {
  clearTimeout(panelCloseTimer);
  setPanelOpen(true);
}
function schedulePanelClose() {
  if (settings?.filePanelPinned) return;
  clearTimeout(panelCloseTimer);
  panelCloseTimer = setTimeout(() => setPanelOpen(false), 180);
}
// ホバーで開くのは矢印ボタンのところだけ。レールの目盛りに合わせても開かない
els.railToggle.addEventListener("mouseenter", openPanelOnHover);
els.railToggle.addEventListener("mouseleave", (e) => {
  if (!els.filePanel.contains(e.relatedTarget)) schedulePanelClose();
});
// 矢印からパネルへ移動したら開いたまま、外れたら閉じる
els.filePanel.addEventListener("mouseenter", openPanelOnHover);
els.filePanel.addEventListener("mouseleave", (e) => {
  if (e.relatedTarget !== els.railToggle) schedulePanelClose();
});
els.railToggle.addEventListener("focus", openPanelOnHover);
els.btnClosePanel.addEventListener("click", async () => {
  setPanelOpen(false);
  if (settings?.filePanelPinned) await updateSettings({ filePanelPinned: false });
});
els.btnPinPanel.addEventListener("click", async () => {
  const pinned = !settings.filePanelPinned;
  await updateSettings({ filePanelPinned: pinned });
  if (pinned) setPanelOpen(true);
});

// ---------- 下書きの自動退避（未保存バッファ分） ----------
let draftTimer = null;
function scheduleDraft(immediate = false) {
  if (!settings?.autosaveDraft) return;
  clearTimeout(draftTimer);
  const run = () => {
    const drafts = buffers.buffers
      .filter((b) => b.dirty)
      .map((b) => ({
        title: b.title, body: b.body, extension: b.extension, mode: b.mode,
        fileName: b.fileName, relativePath: b.relativePath,
      }));
    if (drafts.length) saveDraft({ buffers: drafts, at: Date.now() });
    else clearDraft();
  };
  if (immediate) run();
  else draftTimer = setTimeout(run, 500);
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) scheduleDraft(true);
});

// 非アクティブ5分トリガーの自動履歴保存（アクティブなバッファのみ）
setInterval(async () => {
  if (!settings || !["inactive5m", "both"].includes(settings.historyTrigger)) return;
  const b = active();
  if (!b?.dirty || !lastEditAt) return;
  if (Date.now() - lastEditAt < 5 * 60 * 1000) return;
  const key = `${b.id}:${b.body}`;
  if (lastInactiveSnapshot === key) return;
  lastInactiveSnapshot = key;
  try { await saveHistorySnapshot(b); } catch {}
}, 30 * 1000);


// ---------- セッション永続化（ファイル／フォルダハンドル） ----------
let persistTimer = null;
function schedulePersistSession() {
  if (!initDone || !settings?.restoreSession) return;
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const entries = buffers.buffers
      .filter((b) => b.fileHandle)
      .map((b) => ({
        handle: b.fileHandle, fileName: b.fileName, relativePath: b.relativePath,
        extension: b.extension, mode: b.mode, title: b.title,
        active: b.id === buffers.activeId,
      }));
    saveSession({ rootDirHandle, entries }).catch(() => {});
  }, 800);
}

async function restoreFolderTree(handle) {
  rootDirHandle = handle;
  els.treeSectionTitle.textContent = `フォルダ: ${handle.name}`;
  els.treeRoot.replaceChildren();
  els.treeRoot.appendChild(await buildTreeLevel(handle, handle.name));
}

// ---------- ファイル操作 ----------
function currentFileName(b) {
  const base = (b.title.trim() || "New").replace(/[\\/:*?"<>|]/g, "_");
  return base + b.extension;
}

async function ensureWritePermission(handle) {
  if (!handle.queryPermission) return true;
  const opts = { mode: "readwrite" };
  if ((await handle.queryPermission(opts)) === "granted") return true;
  return (await handle.requestPermission(opts)) === "granted";
}

/** ハンドルからファイルを開く。同じ実体が開いていれば既存バッファへ切り替える。 */
async function openHandle(handle, { relativePath = null } = {}) {
  const existing = await buffers.findByHandle(handle);
  if (existing) {
    buffers.switchTo(existing.id);
    return { buffer: existing, alreadyOpen: true };
  }
  const file = await handle.getFile();
  const data = await readFileLike(file); // ここで初めて本文をロードする
  const buffer = buffers.create(
    { ...data, fileHandle: handle, relativePath, mode: inferMode(data) },
    { activate: true },
  );
  return { buffer, alreadyOpen: false };
}

async function openFiles() {
  try {
    if (window.showOpenFilePicker) {
      const handles = await window.showOpenFilePicker({
        multiple: true,
        types: [{
          description: "テキストファイル",
          accept: { "text/plain": [".txt", ".md", ".csv", ".tsv", ".json", ".js", ".ts", ".py", ".log", ".yaml", ".yml", ".html", ".css", ".xml", ".template"] },
        }],
        excludeAcceptAllOption: false,
      });
      let first = null;
      let dupCount = 0;
      for (const handle of handles) {
        const existing = await buffers.findByHandle(handle);
        if (existing) { dupCount++; first ??= existing; continue; }
        const data = await readFileLike(await handle.getFile());
        const buffer = buffers.create({ ...data, fileHandle: handle, mode: inferMode(data) });
        first ??= buffer;
      }
      if (first) buffers.switchTo(first.id);
      setPanelOpen(true);
      toast(dupCount
        ? `${handles.length}件中${dupCount}件は既に開いています`
        : `${handles.length}件のファイルを開きました`);
    } else {
      els.fileInput.click();
    }
  } catch (err) {
    if (err?.name !== "AbortError") toast("ファイルを開けませんでした");
  }
}

els.fileInput.addEventListener("change", async () => {
  const files = [...(els.fileInput.files ?? [])];
  els.fileInput.value = "";
  let first = null;
  for (const file of files) {
    const data = await readFileLike(file);
    const buffer = buffers.create({ ...data, fileHandle: null, mode: inferMode(data) });
    first ??= buffer;
  }
  if (first) {
    buffers.switchTo(first.id);
    setPanelOpen(true);
    toast(`${files.length}件のファイルを開きました`);
  }
});

// ---------- フォルダツリー（遅延列挙・遅延ロード） ----------
async function openFolderHandle(handle) {
  rootDirHandle = handle;
  els.treeSectionTitle.textContent = `フォルダ: ${handle.name}`;
  els.treeRoot.replaceChildren();
  els.treeRoot.appendChild(await buildTreeLevel(handle, handle.name));
  setPanelOpen(true);
  schedulePersistSession();
}

async function openFolder() {
  if (!window.showDirectoryPicker) {
    toast("この環境ではフォルダ選択に対応していません");
    return;
  }
  try {
    await openFolderHandle(await window.showDirectoryPicker());
  } catch (err) {
    if (err?.name !== "AbortError") toast("フォルダを開けませんでした");
  }
}

async function buildTreeLevel(dirHandle, parentPath) {
  const container = document.createElement("div");
  let entries;
  try {
    entries = await listEntries(dirHandle); // 名前とハンドルだけ。本文は読まない
  } catch {
    const p = document.createElement("p");
    p.className = "tree-hint";
    p.textContent = "このフォルダを読み取れませんでした。";
    container.appendChild(p);
    return container;
  }
  for (const entry of entries) {
    const path = `${parentPath}/${entry.name}`;
    if (entry.kind === "directory") {
      container.appendChild(buildDirectoryNode(entry, path));
    } else {
      container.appendChild(buildFileNode(entry, path));
    }
  }
  return container;
}

function buildDirectoryNode(entry, path) {
  const wrap = document.createElement("div");
  const btn = document.createElement("button");
  btn.className = "tree-node";
  const caret = document.createElement("span");
  caret.className = "tree-caret";
  caret.textContent = "›";
  const name = document.createElement("span");
  name.className = "tree-name";
  name.textContent = entry.name;
  btn.append(caret, name);
  btn.title = path;

  const children = document.createElement("div");
  children.className = "tree-children";
  children.hidden = true;
  let loaded = false;

  btn.addEventListener("click", async () => {
    const opening = children.hidden;
    children.hidden = !opening;
    caret.textContent = opening ? "⌄" : "›";
    if (opening && !loaded) {
      loaded = true; // 展開したときに初めて中身を列挙する
      children.appendChild(await buildTreeLevel(entry.handle, path));
    }
  });
  wrap.append(btn, children);
  return wrap;
}

function buildFileNode(entry, path) {
  const btn = document.createElement("button");
  btn.className = "tree-node";
  const spacer = document.createElement("span");
  spacer.className = "tree-caret";
  const name = document.createElement("span");
  name.className = "tree-name";
  name.textContent = entry.name;
  btn.append(spacer, name);
  if (!entry.supported) {
    btn.disabled = true; // 開けないファイルはグレーアウト
    btn.title = `${path}（未対応形式）`;
    return btn;
  }
  btn.title = path;
  btn.addEventListener("click", async () => {
    try {
      const { alreadyOpen } = await openHandle(entry.handle, { relativePath: path });
      if (alreadyOpen) toast("既に開いているファイルです");
    } catch {
      toast("ファイルを開けませんでした");
    }
  });
  return btn;
}

// ---------- 保存・新規・戻る ----------
async function saveFile() {
  const b = active();
  if (!b || (!b.dirty && b.fileHandle)) return;
  try {
    if (b.fileHandle) {
      if (!(await ensureWritePermission(b.fileHandle))) {
        toast("ファイルへの書き込みが許可されませんでした");
        return;
      }
      await writeToHandle(b.fileHandle, b.body);
    } else if (window.showSaveFilePicker) {
      const handle = await window.showSaveFilePicker({ suggestedName: currentFileName(b) });
      const existing = await buffers.findByHandle(handle);
      if (existing && existing.id !== b.id) {
        toast("そのファイルは既に開いています。上書きを中止しました");
        return;
      }
      await writeToHandle(handle, b.body);
      b.fileHandle = handle;
      b.fileName = handle.name;
    } else {
      downloadText(currentFileName(b), b.body);
      b.fileName = currentFileName(b);
    }
    buffers.markSaved(b);
    scheduleDraft(true);
    els.saveCheck.hidden = false;
    clearTimeout(saveCheckTimer);
    saveCheckTimer = setTimeout(() => { els.saveCheck.hidden = true; }, 1800);
    toast("保存しました");
  } catch (err) {
    if (err?.name !== "AbortError") toast("保存できませんでした");
  }
}

function newMemo() {
  buffers.create({}, { activate: true });
  els.title.focus();
  els.title.select();
}

// ---------- 検索 ----------
function findMatch(direction = 1, { focusEditor = true } = {}) {
  const b = active();
  const query = els.searchInput.value;
  if (!query || !b) { els.searchCount.textContent = ""; return; }
  const haystack = b.body.toLowerCase();
  const needle = query.toLowerCase();
  const positions = [];
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + 1)) {
    positions.push(i);
  }
  els.searchCount.textContent = positions.length ? `${positions.length}件` : "0件";
  if (!positions.length) return;
  const from = direction > 0 ? els.editor.selectionEnd : els.editor.selectionStart - 1;
  let target;
  if (direction > 0) {
    target = positions.find((p) => p >= from) ?? positions[0];
  } else {
    target = [...positions].reverse().find((p) => p < from) ?? positions[positions.length - 1];
  }
  // 入力中（検索バーにフォーカスがあるとき）はエディタへフォーカスを
  // 移さない。移すと1文字ごとにカーソルが消えてしまう。
  // 選択範囲だけ更新し、Enter／前後ボタンで初めてエディタへ移る。
  if (focusEditor) els.editor.focus();
  els.editor.setSelectionRange(target, target + query.length);
  els.editor.scrollTop = els.editor.scrollHeight * (target / Math.max(1, b.body.length));
}

function openSearch() {
  const b = active();
  if (els.editorWrap.hidden) {
    toast("このモードでは検索できません。テキスト／コードモードで使えます");
    return;
  }
  els.searchBar.hidden = false;
  const selected = b.body.slice(els.editor.selectionStart, els.editor.selectionEnd);
  if (selected && !selected.includes("\n")) els.searchInput.value = selected;
  els.searchInput.focus();
  els.searchInput.select();
  findMatch(1, { focusEditor: false });
}

// ---------- 編集イベント ----------
els.title.addEventListener("input", () => {
  buffers.update(active(), { title: els.title.value });
  scheduleDraft();
});
function commitTitle() {
  if (els.title.value.trim() === "") {
    els.title.value = "New";
    buffers.update(active(), { title: "New" });
  }
}
els.title.addEventListener("blur", commitTitle);
els.title.addEventListener("keydown", (e) => {
  if (e.key === "Enter") { commitTitle(); els.editor.focus(); }
});

els.ext.addEventListener("change", () => {
  const b = active();
  const extension = els.ext.value;
  buffers.update(b, { extension });
  b.mode = inferMode({ extension, body: b.body });
  render();
  scheduleDraft();
});

els.editor.addEventListener("input", () => {
  lastEditAt = Date.now();
  buffers.update(active(), { body: els.editor.value });
  scheduleDraft();
});

els.editor.addEventListener("keydown", (e) => {
  const b = active();
  const mod = e.ctrlKey || e.metaKey;
  if (e.key === "Enter" && !e.isComposing) {
    b.history.onEnter(b.body); // 改行が入る前のスナップショット
  }
  if (mod && e.key.toLowerCase() === "z") {
    e.preventDefault();
    const target = e.shiftKey ? b.history.redo() : b.history.undo(b.body);
    if (target == null) { toast("これ以上戻れません"); return; }
    buffers.update(b, { body: target });
    scheduleDraft();
  } else if (mod && e.key.toLowerCase() === "y") {
    e.preventDefault();
    const target = b.history.redo();
    if (target != null) { buffers.update(b, { body: target }); scheduleDraft(); }
  } else if (e.key === "Tab" && (b.mode === "code" || settings?.tabBehavior === "indent")) {
    e.preventDefault();
    const spaces = " ".repeat(settings.tabWidth || 4);
    const { selectionStart: start, selectionEnd: end } = els.editor;
    els.editor.setRangeText(spaces, start, end, "end");
    lastEditAt = Date.now();
    buffers.update(b, { body: els.editor.value });
    scheduleDraft();
  }
});

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (!mod) return;
  const key = e.key.toLowerCase();
  if (key === "s") { e.preventDefault(); saveFile(); }
  if (key === "f") { e.preventDefault(); openSearch(); }
});

els.searchInput.addEventListener("input", () => findMatch(1, { focusEditor: false }));
els.searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") findMatch(e.shiftKey ? -1 : 1);
  if (e.key === "Escape") { els.searchBar.hidden = true; els.editor.focus(); }
});
$("searchNext").addEventListener("click", () => findMatch(1));
$("searchPrev").addEventListener("click", () => findMatch(-1));
$("searchClose").addEventListener("click", () => {
  els.searchBar.hidden = true;
  els.editor.focus();
});
$("replaceOne").addEventListener("click", () => {
  const b = active();
  const query = els.searchInput.value;
  if (!query) return;
  const selected = b.body.slice(els.editor.selectionStart, els.editor.selectionEnd);
  if (selected.toLowerCase() === query.toLowerCase()) {
    const start = els.editor.selectionStart;
    const next = b.body.slice(0, start) + els.replaceInput.value
      + b.body.slice(els.editor.selectionEnd);
    buffers.update(b, { body: next });
    scheduleDraft();
    requestAnimationFrame(() => {
      els.editor.focus();
      els.editor.setSelectionRange(start, start + els.replaceInput.value.length);
      findMatch(1);
    });
  } else {
    findMatch(1);
  }
});
$("replaceAll").addEventListener("click", () => {
  const b = active();
  const query = els.searchInput.value;
  if (!query) return;
  const parts = b.body.split(query);
  const count = parts.length - 1;
  if (!count) { toast("置換対象がありません"); return; }
  buffers.update(b, { body: parts.join(els.replaceInput.value) });
  scheduleDraft();
  toast(`${count}件を置換しました`);
  els.searchCount.textContent = "0件";
  els.replaceInput.focus();
});

// ---------- 開くボタン（ファイル／フォルダを1つに集約） ----------
// File System Access APIでは1つのダイアログでファイルとフォルダの
// 両方は選べないため、クリックで小さなメニューを出して選んでもらう。
// ドラッグ＆ドロップの場合は、受け取ったものがファイルかフォルダかで
// 自動的に挙動を変える（下のドロップ処理）。
function setOpenMenuOpen(open) {
  els.openMenu.hidden = !open;
  els.btnOpen.setAttribute("aria-expanded", String(open));
}
els.btnOpen.addEventListener("click", () => setOpenMenuOpen(els.openMenu.hidden));
els.btnOpenFile.addEventListener("click", () => { setOpenMenuOpen(false); openFiles(); });
els.btnOpenFolder.addEventListener("click", () => { setOpenMenuOpen(false); openFolder(); });
document.addEventListener("click", (e) => {
  if (!els.openMenuWrap.contains(e.target)) setOpenMenuOpen(false);
});
els.openMenuWrap.addEventListener("focusout", (e) => {
  if (!els.openMenuWrap.contains(e.relatedTarget)) setOpenMenuOpen(false);
});
els.openMenuWrap.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    setOpenMenuOpen(false);
    els.btnOpen.focus();
  }
});

// ---------- ドラッグ＆ドロップ（ファイルは開く／フォルダはツリー） ----------
// 開くボタンでもパネル全体でも受けられる。内部の並び替えドラッグ
// （text/plain）とは types で区別し、そちらには干渉しない。
let dragDepth = 0;
function setDropActive(active) {
  document.body.classList.toggle("drop-active", active);
  els.dropOverlay.hidden = !active;
}
document.addEventListener("dragenter", (e) => {
  if (!isFileDrag(e.dataTransfer?.types)) return;
  e.preventDefault();
  dragDepth++;
  setDropActive(true);
});
document.addEventListener("dragover", (e) => {
  if (!isFileDrag(e.dataTransfer?.types)) return;
  e.preventDefault(); // ドロップを許可する
  e.dataTransfer.dropEffect = "copy";
});
document.addEventListener("dragleave", (e) => {
  if (!isFileDrag(e.dataTransfer?.types)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) setDropActive(false);
});
document.addEventListener("drop", async (e) => {
  if (!isFileDrag(e.dataTransfer?.types)) return;
  e.preventDefault();
  dragDepth = 0;
  setDropActive(false);
  // ハンドルが取れれば同一ファイル判定・上書き保存・ツリー表示ができる。
  // 取れない環境では File オブジェクトだけ開く（フォルダは開けない）。
  const entries = [];
  for (const item of e.dataTransfer.items ?? []) {
    if (item.kind !== "file") continue;
    let handle = null;
    try { handle = await item.getAsFileSystemHandle?.(); } catch { handle = null; }
    if (handle) {
      entries.push({ kind: handle.kind, name: handle.name, handle });
    } else {
      const file = item.getAsFile();
      const entry = item.webkitGetAsEntry?.();
      if (entry?.isDirectory) entries.push({ kind: "directory", name: entry.name, handle: null });
      else if (file) entries.push({ kind: "file", name: file.name, file });
    }
  }
  if (!entries.length) {
    for (const file of e.dataTransfer.files ?? []) {
      entries.push({ kind: "file", name: file.name, file });
    }
  }
  await handleDroppedEntries(entries);
});

async function handleDroppedEntries(entries) {
  const plan = planDrop(entries);
  const messages = [];
  let firstBuffer = null;
  let openedCount = 0;
  let dupCount = 0;
  let unsupportedCount = 0;
  for (const entry of plan.filesToOpen) {
    if (!isSupportedFile(entry.name)) { unsupportedCount++; continue; }
    try {
      if (entry.handle) {
        const { buffer, alreadyOpen } = await openHandle(entry.handle);
        if (alreadyOpen) dupCount++;
        else openedCount++;
        firstBuffer ??= buffer;
      } else if (entry.file) {
        const data = await readFileLike(entry.file);
        const buffer = buffers.create({ ...data, fileHandle: null, mode: inferMode(data) });
        openedCount++;
        firstBuffer ??= buffer;
      }
    } catch { unsupportedCount++; }
  }
  if (firstBuffer) buffers.switchTo(firstBuffer.id);
  if (openedCount) messages.push(`${openedCount}件のファイルを開きました`);
  if (dupCount) messages.push(`${dupCount}件は既に開いています`);
  if (unsupportedCount) messages.push(`${unsupportedCount}件は未対応形式のため開けませんでした`);

  if (plan.folderToShow) {
    if (plan.folderToShow.handle) {
      try {
        await openFolderHandle(plan.folderToShow.handle);
        messages.push(`フォルダ「${plan.folderToShow.name}」をツリー表示しました`);
      } catch {
        messages.push("フォルダを開けませんでした");
      }
    } else {
      messages.push("この環境ではフォルダのドロップに対応していません");
    }
  }
  if (plan.extraFolderCount) {
    messages.push(`フォルダは1つだけ表示するため、残り${plan.extraFolderCount}件は開いていません`);
  }
  if (openedCount || dupCount) setPanelOpen(true);
  if (messages.length) toast(messages.join("／"));
}

// ---------- バー・パネル ----------
els.btnNew.addEventListener("click", newMemo);
els.btnBack.addEventListener("click", () => buffers.goBack());
els.btnSave.addEventListener("click", saveFile);
$("bubbleToggle").addEventListener("click", () => {
  els.bar.classList.toggle("expanded");
});
// バー自体の開閉。状態は設定として保持する
$("barToggle").addEventListener("click", () => {
  updateSettings({ barCollapsed: !settings.barCollapsed });
});

els.expandToggle.addEventListener("click", async () => {
  const open = els.expandPanel.hidden;
  els.expandPanel.hidden = !open;
  els.expandToggle.setAttribute("aria-expanded", String(open));
  if (settings?.retainExpandPanel) {
    settings.expandPanelOpen = open;
    await saveSettings(settings);
  }
});

els.btnCopy.addEventListener("click", async () => {
  const b = active();
  const selected = b.body.slice(els.editor.selectionStart, els.editor.selectionEnd);
  try {
    await navigator.clipboard.writeText(selected || b.body);
    toast(selected ? "選択範囲をコピーしました" : "本文をコピーしました");
  } catch {
    toast("コピーできませんでした");
  }
});

// ---------- 設定 ----------
function applySettings() {
  document.body.dataset.bar = settings.barPosition;
  document.body.classList.toggle("bubble", settings.bubbleMode);
  if (!settings.bubbleMode) els.bar.classList.remove("expanded");
  els.bar.classList.toggle("collapsed", !!settings.barCollapsed);
  const barToggle = $("barToggle");
  barToggle.setAttribute("aria-expanded", String(!settings.barCollapsed));
  barToggle.title = settings.barCollapsed ? "バーを開く" : "バーを閉じる";
  barToggle.setAttribute("aria-label", barToggle.title);
  els.editor.style.tabSize = String(settings.tabWidth || 4);
  els.btnPinPanel.setAttribute("aria-pressed", String(settings.filePanelPinned));
  document.body.dataset.accent = settings.accentMode || "mono";
  document.body.style.setProperty("--accent-custom", settings.accentColor || "#444444");
  $("setAccentMode").value = settings.accentMode || "mono";
  $("setAccentColor").value = settings.accentColor || "#444444";
  $("accentColorRow").hidden = settings.accentMode !== "custom";
  $("setBarPosition").value = settings.barPosition;
  $("setBubble").checked = settings.bubbleMode;
  $("setRetainPanel").checked = settings.retainExpandPanel;
  $("setAutosaveDraft").checked = settings.autosaveDraft;
  $("setHistoryTrigger").value = settings.historyTrigger;
  $("setTabBehavior").value = settings.tabBehavior;
  $("setTabWidth").value = String(settings.tabWidth || 4);
  $("setVimMode").checked = !!settings.vimMode;
  $("setRestoreSession").checked = settings.restoreSession !== false;
}

async function updateSettings(patch) {
  Object.assign(settings, patch);
  applySettings();
  await saveSettings(settings);
}

els.btnSettings.addEventListener("click", () => { els.settingsPanel.hidden = false; });
$("settingsClose").addEventListener("click", () => { els.settingsPanel.hidden = true; });
$("setBarPosition").addEventListener("change", (e) => updateSettings({ barPosition: e.target.value }));
$("setBubble").addEventListener("change", (e) => updateSettings({ bubbleMode: e.target.checked }));
$("setRetainPanel").addEventListener("change", (e) => updateSettings({ retainExpandPanel: e.target.checked }));
$("setAutosaveDraft").addEventListener("change", (e) => updateSettings({ autosaveDraft: e.target.checked }));
$("setHistoryTrigger").addEventListener("change", (e) => updateSettings({ historyTrigger: e.target.value }));
$("setTabBehavior").addEventListener("change", (e) => updateSettings({ tabBehavior: e.target.value }));
$("setAccentMode").addEventListener("change", (e) => updateSettings({ accentMode: e.target.value }));
$("setAccentColor").addEventListener("input", (e) => updateSettings({ accentColor: e.target.value }));
$("setTabWidth").addEventListener("change", (e) => updateSettings({ tabWidth: Number(e.target.value) }));
$("setVimMode").addEventListener("change", (e) => { updateSettings({ vimMode: e.target.checked }); mountedKey = null; render(); });
$("setRestoreSession").addEventListener("change", (e) => updateSettings({ restoreSession: e.target.checked }));

// ---------- 初期化・セッション復元 ----------
async function buildBuffersFromSession(session, drafts) {
  const plan = planRestore(session.entries ?? [], drafts);
  let activeBuffer = null;
  for (const item of plan) {
    if (item.entry) {
      try {
        const data = await readFileLike(await item.entry.handle.getFile());
        const buffer = buffers.create({
          ...data,
          fileHandle: item.entry.handle,
          relativePath: item.entry.relativePath ?? null,
          mode: item.entry.mode ?? inferMode(data),
        });
        if (item.draft && item.draft.body !== data.body) {
          // 下書き（未保存の編集）をファイル内容の上に重ねる
          buffers.update(buffer, {
            body: item.draft.body,
            title: item.draft.title || buffer.title,
            mode: item.draft.mode || buffer.mode,
          });
        }
        if (item.entry.active) activeBuffer = buffer;
      } catch {
        // 読めないファイルはスキップ（下書きがあればそちらで復元）
        if (item.draft) createDraftBuffer(item.draft);
      }
    } else if (item.draft) {
      createDraftBuffer(item.draft);
    }
  }
  if (activeBuffer) buffers.switchTo(activeBuffer.id, { record: false });
  else if (buffers.buffers.length) buffers.switchTo(buffers.buffers[0].id, { record: false });
}

function createDraftBuffer(d) {
  return buffers.create(
    {
      title: d.title || "New", body: d.body || "",
      extension: d.extension || ".txt", mode: d.mode || inferMode(d),
      fileName: d.fileName ?? null, relativePath: d.relativePath ?? null,
    },
    { baseline: "dirty" },
  );
}

els.btnRestoreDismiss.addEventListener("click", () => {
  els.restoreBar.hidden = true;
  pendingSession = null;
});
els.btnRestore.addEventListener("click", async () => {
  if (!pendingSession) return;
  const session = pendingSession;
  pendingSession = null;
  els.restoreBar.hidden = true;
  try {
    if (session.rootDirHandle?.requestPermission) {
      await session.rootDirHandle.requestPermission({ mode: "read" });
    }
    for (const entry of session.entries ?? []) {
      if (entry.handle?.requestPermission) {
        await entry.handle.requestPermission({ mode: "readwrite" });
      }
    }
    // 下書きとして復元済みのバッファにハンドルを付け直す／無いものは開く
    for (const entry of session.entries ?? []) {
      const existing = buffers.buffers.find((b) => !b.fileHandle
        && (b.relativePath === entry.relativePath || b.fileName === entry.fileName));
      if (existing) {
        existing.fileHandle = entry.handle;
        existing.relativePath = entry.relativePath ?? existing.relativePath;
        if (entry.active) buffers.switchTo(existing.id, { record: false });
      } else {
        try {
          const data = await readFileLike(await entry.handle.getFile());
          const buffer = buffers.create({
            ...data, fileHandle: entry.handle,
            relativePath: entry.relativePath ?? null,
            mode: entry.mode ?? inferMode(data),
          });
          if (entry.active) buffers.switchTo(buffer.id, { record: false });
        } catch { /* 許可されなかったファイルはスキップ */ }
      }
    }
    if (session.rootDirHandle) {
      try { await restoreFolderTree(session.rootDirHandle); } catch {}
    }
    render();
    schedulePersistSession();
    toast("前回のファイルを開き直しました");
  } catch {
    toast("復元できませんでした");
  }
});

async function init() {
  for (const ext of EXTENSION_CHOICES) els.ext.add(new Option(ext, ext));

  settings = await loadSettings();
  applySettings();

  if (settings.retainExpandPanel && settings.expandPanelOpen) {
    els.expandPanel.hidden = false;
    els.expandToggle.setAttribute("aria-expanded", "true");
  }
  if (settings.filePanelPinned) setPanelOpen(true);

  let drafts = [];
  if (settings.autosaveDraft) {
    const draft = await loadDraft();
    drafts = draft?.buffers ?? (draft?.body ? [draft] : []);
  }

  const session = settings.restoreSession !== false ? await loadSession() : null;
  const hasSession = session && ((session.entries?.length) || session.rootDirHandle);
  let restoredFromSession = false;

  if (hasSession) {
    const handles = [
      ...(session.rootDirHandle ? [{ handle: session.rootDirHandle, mode: "read" }] : []),
      ...(session.entries ?? []).map((entry) => ({ handle: entry.handle, mode: "readwrite" })),
    ];
    const permissions = await Promise.all(
      handles.map(({ handle, mode }) => queryHandlePermission(handle, mode)),
    );
    if (permissions.every((perm) => perm === "granted")) {
      await buildBuffersFromSession(session, drafts);
      if (session.rootDirHandle) {
        try { await restoreFolderTree(session.rootDirHandle); } catch {}
      }
      restoredFromSession = buffers.buffers.length > 0;
    } else {
      // 権限が要る場合は下書きだけ復元し、ワンクリック再許可のバーを出す
      pendingSession = session;
      const count = (session.entries?.length ?? 0) + (session.rootDirHandle ? 1 : 0);
      els.restoreText.textContent = `前回のファイル／フォルダ（${count}件）を開き直しますか？`;
      els.restoreBar.hidden = false;
    }
  }

  if (!restoredFromSession && buffers.buffers.length === 0) {
    for (const d of drafts) createDraftBuffer(d);
  }
  if (buffers.buffers.length === 0) buffers.create({}, { activate: true });
  else if (!buffers.active) buffers.switchTo(buffers.buffers[0].id, { record: false });

  initDone = true;
  render();
  if (drafts.length && !hasSession) toast(`下書きを${drafts.length}件復元しました`);
  els.editor.focus();
}

init();
