// 設定の永続化（chrome.storage.local）。ブラウザ単体プレビュー時は localStorage にフォールバック。

export const DEFAULT_SETTINGS = {
  barPosition: "left", // left | right | top | bottom（デフォルトは左端レール）
  bubbleMode: false, // バブルUI
  barCollapsed: false, // アクションバーを閉じて丸ボタン1つだけにするか
  retainExpandPanel: false, // 「∨」パネルの開閉状態を次回も保持するか
  expandPanelOpen: false,
  autosaveDraft: true, // 下書きの自動退避（本体ファイルは書き換えない）
  historyTrigger: "enter10", // enter10 | inactive5m | both | off
  tabBehavior: "focus", // focus（UI移動）| indent（インデント挿入）
  tabWidth: 4,
  filePanelPinned: false, // ファイル一覧・ツリーのパネルを開いたままにする
  accentMode: "mono", // mono（白黒）| browser（ブラウザの色に合わせる）| custom
  accentColor: "#444444", // custom のときの色
  vimMode: false, // 簡易コーディングモードでVim風キー操作を使う
  restoreSession: true, // 前回開いていたファイル／フォルダを復元する
};

const KEY = "settings";

export async function loadSettings() {
  try {
    if (globalThis.chrome?.storage?.local) {
      const data = await chrome.storage.local.get(KEY);
      return { ...DEFAULT_SETTINGS, ...(data[KEY] ?? {}) };
    }
    return { ...DEFAULT_SETTINGS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings) {
  try {
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.set({ [KEY]: settings });
    } else {
      localStorage.setItem(KEY, JSON.stringify(settings));
    }
  } catch {
    // 設定保存の失敗で編集を止めない
  }
}

// --- 下書き（自動退避） ---
const DRAFT_KEY = "draft";

export async function saveDraft(draft) {
  try {
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.set({ [DRAFT_KEY]: draft });
    } else {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    }
  } catch {}
}

export async function loadDraft() {
  try {
    if (globalThis.chrome?.storage?.local) {
      const data = await chrome.storage.local.get(DRAFT_KEY);
      return data[DRAFT_KEY] ?? null;
    }
    return JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null");
  } catch {
    return null;
  }
}

export async function clearDraft() {
  try {
    if (globalThis.chrome?.storage?.local) {
      await chrome.storage.local.remove(DRAFT_KEY);
    } else {
      localStorage.removeItem(DRAFT_KEY);
    }
  } catch {}
}
