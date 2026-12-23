// 複数ファイルのバッファ管理
// 開いたファイルごとに本文・dirty状態・履歴を保持する（拡張機能のクローンのように）。
// ただし、開いていないファイルの本文はここには入らない（遅延ロードはシェル側の責務）。
// ファイル切替で上書き保存はしない。保存は明示操作のみ。

import { HistoryManager } from "./history-manager.js";

let nextId = 1;

function snapshotOf(b) {
  return JSON.stringify({ t: b.title, b: b.body, e: b.extension });
}

export class BufferManager {
  /**
   * @param {{ onChange?: () => void,
   *           onHistoryAutosave?: (buffer) => Promise<void> }} opts
   */
  constructor({ onChange, onHistoryAutosave } = {}) {
    this.buffers = [];
    this.activeId = null;
    this.backStack = []; // 直前に表示していたバッファIDの履歴（戻るボタン用）
    this.onChange = onChange ?? (() => {});
    this.onHistoryAutosave = onHistoryAutosave ?? (async () => {});
  }

  get active() {
    return this.buffers.find((b) => b.id === this.activeId) ?? null;
  }

  get(id) {
    return this.buffers.find((b) => b.id === id) ?? null;
  }

  /**
   * バッファを作る。baseline: "clean" なら現在の内容を保存済みとして扱い、
   * "dirty" なら未保存として扱う（下書き復元時など）。
   */
  create(data = {}, { baseline = "clean", activate = false } = {}) {
    const buffer = {
      id: nextId++,
      title: data.title ?? "New",
      body: data.body ?? "",
      extension: data.extension ?? ".txt",
      fileHandle: data.fileHandle ?? null,
      fileName: data.fileName ?? null,
      relativePath: data.relativePath ?? null, // フォルダツリー経由の場合のルート相対パス
      mode: data.mode ?? "text", // 表示モード（text/code/markdown/csv/sticky/template）
      modeState: data.modeState ?? {}, // モード固有の一時状態（本文は body が正本）
      dirty: false,
      lastSavedAt: null,
      history: null,
      _savedSnapshot: null,
    };
    buffer.history = new HistoryManager({
      onAutosave: () => this.onHistoryAutosave(buffer),
    });
    buffer._savedSnapshot =
      baseline === "clean"
        ? snapshotOf(buffer)
        : snapshotOf({ title: "New", body: "", extension: ".txt" });
    buffer.dirty = snapshotOf(buffer) !== buffer._savedSnapshot;
    this.buffers.push(buffer);
    if (activate || this.activeId == null) {
      this.switchTo(buffer.id, { record: false });
    } else {
      this.onChange();
    }
    return buffer;
  }

  switchTo(id, { record = true } = {}) {
    if (!this.get(id) || id === this.activeId) {
      if (id === this.activeId) this.onChange();
      return this.active;
    }
    if (record && this.activeId != null) this.backStack.push(this.activeId);
    this.activeId = id;
    this.onChange();
    return this.active;
  }

  /** 戻るボタン：直前に表示していたバッファへ戻る。 */
  goBack() {
    while (this.backStack.length) {
      const id = this.backStack.pop();
      if (this.get(id) && id !== this.activeId) {
        this.activeId = id;
        this.onChange();
        return this.active;
      }
    }
    return null;
  }

  get canGoBack() {
    return this.backStack.some((id) => this.get(id) && id !== this.activeId);
  }

  update(buffer, patch) {
    Object.assign(buffer, patch);
    buffer.dirty = snapshotOf(buffer) !== buffer._savedSnapshot;
    this.onChange();
  }

  markSaved(buffer) {
    buffer._savedSnapshot = snapshotOf(buffer);
    buffer.dirty = false;
    buffer.lastSavedAt = Date.now();
    this.onChange();
  }

  /** バッファを閉じる。最後の1つを閉じたら空の新規メモを1つ作る。 */
  close(id) {
    const index = this.buffers.findIndex((b) => b.id === id);
    if (index === -1) return null;
    const [removed] = this.buffers.splice(index, 1);
    this.backStack = this.backStack.filter((x) => x !== id);
    if (this.activeId === id) {
      const neighbor = this.buffers[Math.min(index, this.buffers.length - 1)];
      this.activeId = neighbor?.id ?? null;
    }
    if (this.buffers.length === 0) {
      return { removed, created: this.create({}, { activate: true }) };
    }
    this.onChange();
    return { removed, created: null };
  }


  /** ドラッグ＆ドロップによる並び替え。position は "before" | "after"。 */
  move(id, targetId, position = "before") {
    if (id === targetId) return false;
    const from = this.buffers.findIndex((b) => b.id === id);
    if (from === -1 || !this.get(targetId)) return false;
    const [moved] = this.buffers.splice(from, 1);
    let to = this.buffers.findIndex((b) => b.id === targetId);
    if (position === "after") to += 1;
    this.buffers.splice(to, 0, moved);
    this.onChange();
    return true;
  }

  /**
   * 同じ実体のファイルを既に開いているか判定する。
   * 絶対パスは取得できないが、isSameEntry() で同一性は判定できる。
   */
  async findByHandle(handle) {
    if (!handle) return null;
    for (const buffer of this.buffers) {
      if (!buffer.fileHandle) continue;
      try {
        if (await buffer.fileHandle.isSameEntry(handle)) return buffer;
      } catch {
        // 判定できない場合は別ファイルとして扱う
      }
    }
    return null;
  }
}
