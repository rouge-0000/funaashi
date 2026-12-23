// ドラッグ＆ドロップで受け取ったものの判定（ブラウザAPIに依存しない純粋ロジック）
// ファイルは開く、フォルダはツリー表示する。どちらも混ざって届いたら両方行う。

/**
 * ドロップされたエントリ一覧を、ファイルとフォルダに振り分ける。
 * @param {Array<{kind: string, name?: string}>} entries
 *   kind は FileSystemHandle の "file" | "directory"。
 *   ハンドルが取れず File オブジェクトだけの場合は "file" として渡す。
 * @returns {{files: Array, directories: Array, unknown: Array}}
 */
export function classifyDropEntries(entries) {
  const files = [];
  const directories = [];
  const unknown = [];
  for (const entry of entries ?? []) {
    if (entry?.kind === "file") files.push(entry);
    else if (entry?.kind === "directory") directories.push(entry);
    else unknown.push(entry);
  }
  return { files, directories, unknown };
}

/**
 * ドロップ全体の実行計画を立てる。
 * フォルダはツリーのルートが1つだけなので、複数届いたら先頭だけを
 * ツリー表示し、残りは件数を伝えて開かない（勝手に上書きしない）。
 */
export function planDrop(entries) {
  const { files, directories, unknown } = classifyDropEntries(entries);
  return {
    filesToOpen: files,
    folderToShow: directories[0] ?? null,
    extraFolderCount: Math.max(0, directories.length - 1),
    unknownCount: unknown.length,
  };
}

/** dataTransfer の types にファイルが含まれるか（内部の並び替えドラッグと区別する） */
export function isFileDrag(types) {
  return Array.from(types ?? []).includes("Files");
}
