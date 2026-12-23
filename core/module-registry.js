// 形式モジュールの登録・拡張子判定・切替ディスパッチ
// 新しい形式は、ここにモジュールを登録するだけで追加できる（既存コードに分岐を足さない）。
// 各モジュールは { id, label, extensions, io: {decode, encode}, view: {mount, unmount} } を実装する。

const modules = new Map();

export function registerModule(mod) {
  modules.set(mod.id, mod);
}

export function getModule(id) {
  return modules.get(id) ?? null;
}

export function listModules() {
  return [...modules.values()];
}

/** 拡張子から担当モジュールを引く。未対応形式はテキストモジュールにフォールバック。 */
export function moduleForExtension(ext) {
  const normalized = (ext || "").toLowerCase();
  // 後から登録された具体的な形式（csv/markdown等）を、汎用テキストより優先する
  for (const mod of [...modules.values()].reverse()) {
    // 保留中（held）のモジュールは担当にしない。.html はコードモードが受ける
    if (mod.implemented && !mod.held && mod.extensions.includes(normalized)) return mod;
  }
  return modules.get("text") ?? null;
}

// 将来拡張モジュールの宣言（未実装ボタンとしてUIにグレーアウト表示するため）
// 実装したら registerModule() で実モジュールに差し替える。
export const PLANNED_MODULES = [
  { id: "latex", label: "LaTeX", implemented: false },
];
