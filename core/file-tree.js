// フォルダツリーの列挙と対応形式の判定
// 列挙するのは名前とハンドルだけ。本文の読み込みはファイルを開くときまで行わない（遅延ロード）。
// 開けないファイルも一覧に出してグレーアウトする。対応形式はモジュール登録に追従する。

import { listModules } from "./module-registry.js";

export function extensionOf(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot).toLowerCase() : "";
}

/** 登録済みモジュールのどれかが扱える形式か。拡張子なしファイルはテキストとして開ける。 */
export function isSupportedFile(name) {
  const ext = extensionOf(name);
  if (ext === "") return true;
  return listModules().some(
    (mod) => mod.implemented && mod.extensions.includes(ext),
  );
}

/**
 * ディレクトリ直下のエントリを列挙する（再帰しない）。
 * フォルダを先に、名前順（日本語ロケール）で返す。
 */
export async function listEntries(dirHandle) {
  const entries = [];
  for await (const handle of dirHandle.values()) {
    entries.push({
      handle,
      name: handle.name,
      kind: handle.kind, // "file" | "directory"
      supported: handle.kind === "directory" || isSupportedFile(handle.name),
    });
  }
  entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.name.localeCompare(b.name, "ja", { numeric: true });
  });
  return entries;
}
