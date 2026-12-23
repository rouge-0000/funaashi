// Enterトリガーの2段階履歴
// 段階1: メモリ内リングバッファ（直近30回、Ctrl+Z用）
// 段階2: Enter 10回ごとに隔離領域（OPFS、無ければ chrome.storage.local）へ
//        別ファイルとして自動履歴保存。本体ファイルは書き換えない。

const RING_LIMIT = 30;
const AUTOSAVE_EVERY_ENTERS = 10;

export class HistoryManager {
  constructor({ onAutosave } = {}) {
    this.ring = [];
    this.redoStack = [];
    this.enterCount = 0;
    this.onAutosave = onAutosave ?? (() => {});
  }

  /** Enter押下時（改行が入る前）に呼ぶ。 */
  onEnter(currentBody) {
    this.push(currentBody);
    this.enterCount += 1;
    if (this.enterCount % AUTOSAVE_EVERY_ENTERS === 0) {
      // 自動履歴保存は非同期・失敗しても編集を止めない
      Promise.resolve(this.onAutosave()).catch(() => {});
    }
  }

  push(body) {
    if (this.ring[this.ring.length - 1] === body) return;
    this.ring.push(body);
    if (this.ring.length > RING_LIMIT) this.ring.shift();
    this.redoStack.length = 0;
  }

  /** Ctrl+Z: 直近のEnter時点の本文を返す。無ければ null。 */
  undo(currentBody) {
    // 現在の内容がリング末尾と違う場合、まず現在を退避してから戻る
    if (this.ring.length === 0) return null;
    const target = this.ring.pop();
    if (target === currentBody) return this.undo(currentBody);
    this.redoStack.push(currentBody);
    return target;
  }

  redo() {
    if (this.redoStack.length === 0) return null;
    const target = this.redoStack.pop();
    this.ring.push(target);
    return target;
  }

  clear() {
    this.ring.length = 0;
    this.redoStack.length = 0;
    this.enterCount = 0;
  }
}

/**
 * 隔離領域への自動履歴保存。
 * OPFS（Origin Private File System）を優先し、使えなければ chrome.storage.local。
 * どちらも拡張機能専用領域で、ユーザーの本体ファイルには触れない。
 */
export async function saveHistorySnapshot({ title, body, extension }) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `history-${stamp}${extension || ".txt"}`;
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("history", { create: true });
    const fileHandle = await dir.getFileHandle(name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(body);
    await writable.close();
    return { where: "opfs", name };
  } catch {
    // フォールバック: chrome.storage.local に直近1件だけ保持（容量圧迫を避ける）
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.set({
        lastHistorySnapshot: { title, body, extension, at: Date.now() },
      });
      return { where: "storage", name };
    }
    throw new Error("履歴保存先が利用できません");
  }
}
