// ファイル／フォルダハンドルの永続化（IndexedDB）
// FileSystemHandle は chrome.storage には入らないが、IndexedDB には
// 構造化複製でそのまま保存できる。再起動後の復元は、保存したハンドルに
// 対して権限を再確認（必要ならユーザー操作で再許可）してから行う。
// 権限の再要求（requestPermission）はユーザー操作が必要なためシェル側の責務で、
// ここでは確認（queryPermission）だけを提供する。
//
// 保存に失敗してもメモ帳本体は動き続けるべきなので、このモジュールの
// 関数は例外を投げず、失敗を false / null / "denied" で表す。
// IndexedDB が無い環境（Node 等）でも import でき、その場合は常に失敗扱いになる。

const DB_NAME = "sidebar-notepad";
const DB_VERSION = 1;
const STORE_NAME = "handles";
const SESSION_KEY = "session";

/**
 * セッションに保存するファイル1件分。
 * @typedef {object} SessionEntry
 * @property {FileSystemFileHandle|null} handle
 * @property {string|null} fileName
 * @property {string|null} relativePath フォルダ経由の場合のルート相対パス
 * @property {string|null} extension
 * @property {string|null} mode 開いていたモード（モジュールID等）
 * @property {string|null} title
 * @property {boolean} active アクティブだったか
 */

// ---------- IndexedDB の最小ラッパー ----------

function indexedDBOrNull() {
  try {
    return globalThis.indexedDB ?? null;
  } catch {
    return null;
  }
}

/**
 * DBを開く。ストアが無ければ作る。
 * 既存DBにストアが無い場合（旧版や破損）はバージョンを上げて作り直す。
 */
function openDatabase() {
  const idb = indexedDBOrNull();
  if (!idb) return Promise.reject(new Error("IndexedDB is not available"));

  const open = (version) =>
    new Promise((resolve, reject) => {
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(err ?? new Error("Failed to open IndexedDB"));
      };
      let request;
      try {
        request = version == null ? idb.open(DB_NAME) : idb.open(DB_NAME, version);
      } catch (err) {
        fail(err);
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          // blocked で諦めた後に開けた場合は接続を残さない
          db.close();
          return;
        }
        settled = true;
        // 将来のバージョンアップを妨げない
        db.onversionchange = () => db.close();
        resolve(db);
      };
      request.onerror = () => fail(request.error);
      // 他の接続が閉じないと開けない場合は、ぶら下がらず失敗として扱う
      request.onblocked = () => fail(new Error("IndexedDB open blocked"));
    });

  return open(DB_VERSION).then((db) => {
    if (db.objectStoreNames.contains(STORE_NAME)) return db;
    const nextVersion = db.version + 1;
    db.close();
    return open(nextVersion);
  });
}

/**
 * ストアに対して1操作を実行し、トランザクション完了まで待つ。
 * run(store) は IDBRequest を返すこと。その result を解決値にする。
 */
async function withStore(mode, run) {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      let request;
      let tx;
      try {
        tx = db.transaction(STORE_NAME, mode);
        request = run(tx.objectStore(STORE_NAME));
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error ?? request?.error);
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    });
  } finally {
    db.close();
  }
}

// ---------- セッションの保存・読込・削除 ----------

function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  return {
    handle: entry.handle ?? null,
    fileName: entry.fileName ?? null,
    relativePath: entry.relativePath ?? null,
    extension: entry.extension ?? null,
    mode: entry.mode ?? null,
    title: entry.title ?? null,
    active: Boolean(entry.active),
  };
}

function normalizeSession(session) {
  if (!session || typeof session !== "object") return null;
  return {
    rootDirHandle: session.rootDirHandle ?? null,
    entries: (Array.isArray(session.entries) ? session.entries : [])
      .map(normalizeEntry)
      .filter((entry) => entry !== null),
  };
}

/**
 * 開いていたファイル一覧とルートフォルダのハンドルを保存する。
 * @param {{ rootDirHandle?: FileSystemDirectoryHandle|null,
 *           entries?: SessionEntry[] }} session
 * @returns {Promise<boolean>} 保存できたら true。失敗しても例外は投げない。
 */
export async function saveSession(session) {
  const normalized = normalizeSession(session);
  if (!normalized) return false;
  try {
    await withStore("readwrite", (store) => store.put(normalized, SESSION_KEY));
    return true;
  } catch {
    return false;
  }
}

/**
 * 保存済みセッションを読み込む。
 * @returns {Promise<{ rootDirHandle: FileSystemDirectoryHandle|null,
 *                     entries: SessionEntry[] }|null>}
 *          未保存・失敗時は null。例外は投げない。
 */
export async function loadSession() {
  try {
    const stored = await withStore("readonly", (store) => store.get(SESSION_KEY));
    return normalizeSession(stored);
  } catch {
    return null;
  }
}

/**
 * 保存済みセッションを消す。
 * @returns {Promise<boolean>} 消せたら true。失敗しても例外は投げない。
 */
export async function clearSession() {
  try {
    await withStore("readwrite", (store) => store.delete(SESSION_KEY));
    return true;
  } catch {
    return false;
  }
}

// ---------- 権限確認 ----------

/**
 * ハンドルの現在の権限状態を確認する（再要求はしない）。
 * queryPermission が無い環境・ハンドルでは許可済みとして扱う
 * （開く／保存する操作自体がそのまま通るため）。
 * @param {FileSystemHandle|null} handle
 * @param {"read"|"readwrite"} [mode]
 * @returns {Promise<"granted"|"prompt"|"denied">}
 */
export async function queryHandlePermission(handle, mode = "readwrite") {
  if (!handle) return "denied";
  if (typeof handle.queryPermission !== "function") return "granted";
  try {
    const result = await handle.queryPermission({
      mode: mode === "read" ? "read" : "readwrite",
    });
    return result === "granted" || result === "prompt" ? result : "denied";
  } catch {
    return "denied";
  }
}

// ---------- 下書きとの対応付け（純粋関数） ----------

function normalizePath(path) {
  if (typeof path !== "string" || path === "") return null;
  const normalized = path.replace(/\\/g, "/").replace(/^(\.\/)+/, "");
  return normalized === "" ? null : normalized;
}

function normalizeFileName(fileName) {
  return typeof fileName === "string" && fileName !== "" ? fileName : null;
}

/**
 * セッションのファイル一覧と下書き（未保存バッファの退避）を対応付け、
 * 復元計画を作る。
 *
 * - relativePath が一致する下書きを最優先で対応付ける（同名ファイルの取り違え防止）。
 * - 次に fileName が一致する下書きを対応付ける。ただし両方に relativePath が
 *   あって食い違う場合は別ファイルとみなし、対応付けない。
 * - 同じ下書きは2回使わない。null 同士は一致とみなさない。
 * - 対応しなかった下書きは { entry: null, draft } として末尾に含める
 *   （新規メモの下書きなど、ファイルに紐付かないものを落とさないため）。
 *
 * @param {SessionEntry[]} entries
 * @param {{ title: string, body: string, extension: string,
 *           fileName: string|null, relativePath: string|null }[]} drafts
 * @returns {{ entry: SessionEntry|null, draft: object|null }[]}
 */
export function planRestore(entries, drafts) {
  const entryList = Array.isArray(entries) ? entries : [];
  const draftList = Array.isArray(drafts) ? drafts : [];
  const usedDrafts = new Set();
  const matched = new Array(entryList.length).fill(null);

  const findDraft = (predicate) => {
    for (let i = 0; i < draftList.length; i++) {
      if (!usedDrafts.has(i) && draftList[i] && predicate(draftList[i])) {
        usedDrafts.add(i);
        return draftList[i];
      }
    }
    return null;
  };

  // 第1パス: relativePath の一致（最も特定できる）
  entryList.forEach((entry, i) => {
    const path = normalizePath(entry?.relativePath);
    if (!path) return;
    matched[i] = findDraft((draft) => normalizePath(draft.relativePath) === path);
  });

  // 第2パス: fileName の一致（relativePath が食い違う組は除く）
  entryList.forEach((entry, i) => {
    if (matched[i]) return;
    const fileName = normalizeFileName(entry?.fileName);
    if (!fileName) return;
    const path = normalizePath(entry?.relativePath);
    matched[i] = findDraft((draft) => {
      if (normalizeFileName(draft.fileName) !== fileName) return false;
      const draftPath = normalizePath(draft.relativePath);
      return !path || !draftPath || draftPath === path;
    });
  });

  const plan = entryList.map((entry, i) => ({ entry, draft: matched[i] }));
  draftList.forEach((draft, i) => {
    if (!usedDrafts.has(i)) plan.push({ entry: null, draft });
  });
  return plan;
}
