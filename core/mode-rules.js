// モード移行ルール（v0.3.1）
// - 文・コード・Markdown・雛形: 本文が同じプレーンテキストなので自由に移行できる
// - 表 (CSV/TSV): CSV/TSVとして解釈できる本文のときだけ移行できる。
//   区切りのない複数行の文章を表にすると1列の表になってしまい、
//   セル編集で本文が意図せず書き換わる事故につながるため、選べなくする。
//   ただし空のメモと1行だけのメモは「これから表を作る」入口として許可する。
// - 付箋: 保留中（txt＋画像の形を再検討中）。コードは残すが選べない。
// - LaTeX: 未実装。選べない。

export const HELD_MODES = {
  sticky: "保留中：txt＋画像（png/jpeg/gif）の形を再検討しています",
  latex: "未実装：需要に応じて追加します",
};

/** 引用符の外にある区切り文字（カンマ／タブ）を含む行かどうか */
function lineHasDelimiter(line) {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes && (ch === "," || ch === "\t")) {
      return true;
    }
  }
  return false;
}

/**
 * 本文がCSV/TSVとして解釈できるか。
 * 拡張子が .csv/.tsv、本文が空、1行だけ、の場合は true。
 * 複数行の場合は、最初の非空行か2行以上に区切りがある場合に true。
 */
export function looksLikeDelimited(body, extension) {
  const ext = (extension || "").toLowerCase();
  if (ext === ".csv" || ext === ".tsv") return true;
  const lines = String(body ?? "").split(/\r\n|\r|\n/)
    .filter((line) => line.trim() !== "");
  if (lines.length <= 1) return true;
  if (lineHasDelimiter(lines[0])) return true;
  return lines.filter(lineHasDelimiter).length >= 2;
}

/**
 * モード移行の可否を返す。
 * @returns {{ok: boolean, reason: string|null}}
 */
export function canSwitchMode({ to, body, extension }) {
  if (HELD_MODES[to]) return { ok: false, reason: HELD_MODES[to] };
  if (to === "csv" && !looksLikeDelimited(body, extension)) {
    return {
      ok: false,
      reason: "区切り（, またはタブ）がない文章のため、表にすると1列になります",
    };
  }
  return { ok: true, reason: null };
}

/**
 * 保留中モードで保存されていたバッファを、安全なモードへ寄せる。
 * 付箋HTMLの本文はそのまま保持し、コード（.html）またはテキストとして開く。
 * 本文には一切触れない。
 */
export function normalizeMode(mode, extension) {
  if (mode === "sticky") {
    return (extension || "").toLowerCase() === ".html" ? "code" : "text";
  }
  if (mode === "latex") return "text";
  return mode || "text";
}
