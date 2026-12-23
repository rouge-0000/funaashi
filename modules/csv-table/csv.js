// CSV / TSV のパース・シリアライズ（ロジックのみ、DOM非依存）
// RFC 4180 準拠を基本とし、引用符・区切り文字・セル内改行・"" エスケープを扱う。

/**
 * 区切りテキストを string[][] にパースする。
 * - 先頭の BOM は除去する
 * - 引用符で囲まれたセル内の区切り文字・改行はそのまま保持する
 * - "" は引用符1文字として読む
 * - 行区切りは \r\n / \r / \n のいずれも受け付ける
 * - 末尾の空行（空セル1つだけの行）は落とす
 */
export function parseDelimited(text, delimiter = ",") {
  let src = String(text ?? "");
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  if (src === "") return [];

  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  // セルの先頭かどうか（引用符が意味を持つのはセル先頭のみ）
  let atCellStart = true;
  // 直前に何か読んだか（末尾が区切り文字や改行で終わる場合の最終行判定用）
  let pending = false;

  const endCell = () => {
    row.push(cell);
    cell = "";
    atCellStart = true;
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
    pending = false;
  };

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];

    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && atCellStart) {
      inQuotes = true;
      atCellStart = false;
      pending = true;
    } else if (ch === delimiter) {
      endCell();
      pending = true;
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      endRow();
    } else {
      cell += ch;
      atCellStart = false;
      pending = true;
    }
  }
  // 閉じ引用符が無いまま終わっても、読めた分はセルとして確定する
  if (pending || cell !== "" || row.length > 0) endRow();

  // 末尾の空行を落とす（",," のような区切りを含む行は空行ではない）
  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last.length === 1 && last[0] === "") rows.pop();
    else break;
  }
  return rows;
}

/**
 * string[][] を区切りテキストにシリアライズする。
 * 区切り文字・引用符・改行を含むセルだけを引用符で囲み、行区切りは \n。
 * parseDelimited(serializeDelimited(rows)) で元の値に戻る。
 */
export function serializeDelimited(rows, delimiter = ",") {
  return (rows ?? [])
    .map((row) =>
      (row ?? [])
        .map((value) => {
          const cell = String(value ?? "");
          const needsQuote =
            cell.includes(delimiter) ||
            cell.includes('"') ||
            cell.includes("\n") ||
            cell.includes("\r");
          return needsQuote ? `"${cell.replaceAll('"', '""')}"` : cell;
        })
        .join(delimiter),
    )
    .join("\n");
}

/**
 * 区切り文字を判定する。
 * 拡張子が .tsv ならタブ、それ以外は先頭行（引用符の外）にある
 * カンマとタブの数の多い方。同数ならカンマ。
 */
export function detectDelimiter(extension, text) {
  const ext = String(extension ?? "").toLowerCase();
  if (ext === ".tsv" || ext === "tsv") return "\t";

  let src = String(text ?? "");
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  const firstLine = src.split(/\r\n|\r|\n/, 1)[0] ?? "";

  let commas = 0;
  let tabs = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') i++;
      else inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === ",") commas++;
      else if (ch === "\t") tabs++;
    }
  }
  return tabs > commas ? "\t" : ",";
}
