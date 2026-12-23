// 簡易コーディングモードのロジック（表示・シェル統合は含まない）
// 外部ライブラリなし。色などの見た目の指定はここでは行わない。
//
// 前提・割り切り:
// - 折りたたみはインデントのみで判定する（括弧や構文は見ない）。
// - 識別子の抽出・リネームは文字列リテラルやコメントの中も区別しない
//   （単純な字句レベルの処理）。簡易モードとしてその範囲で使うこと。

const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const IDENTIFIER_GLOBAL_RE = /[A-Za-z_$][A-Za-z0-9_$]*/g;

/**
 * 抽出から除く予約語（JavaScript / Python を中心に、他言語の
 * 明らかなキーワードも少し含める）。
 * `type` / `range` / `print` のような組み込み名や、文脈依存の
 * `get` / `set` / `of` などは、変数名として普通に使われるため除かない。
 */
export const RESERVED_WORDS = new Set([
  // JavaScript（キーワード・将来予約・リテラル）
  "break", "case", "catch", "class", "const", "continue", "debugger",
  "default", "delete", "do", "else", "export", "extends", "finally",
  "for", "function", "if", "import", "in", "instanceof", "new",
  "return", "super", "switch", "this", "throw", "try", "typeof",
  "var", "void", "while", "with", "yield", "let", "static", "enum",
  "await", "implements", "package", "protected", "interface",
  "private", "public", "abstract", "boolean", "byte", "char",
  "double", "final", "float", "goto", "int", "long", "native",
  "short", "synchronized", "throws", "transient", "volatile",
  "null", "true", "false", "undefined",
  // Python
  "False", "None", "True", "and", "as", "assert", "async", "def",
  "del", "elif", "except", "from", "global", "is", "lambda",
  "nonlocal", "not", "or", "pass", "raise", "match",
  // その他（Rust / Go / C# など）
  "fn", "struct", "trait", "impl", "pub", "mut", "func", "defer",
  "chan", "namespace", "using", "internal", "sealed", "override",
  "virtual",
]);

/** 行頭のインデント幅。タブは次の4の倍数の桁まで進むものとして数える。 */
function indentWidth(line) {
  let width = 0;
  for (const ch of line) {
    if (ch === " ") width += 1;
    else if (ch === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

function isBlank(line) {
  return line.trim() === "";
}

/**
 * インデントベースで折りたたみ可能な範囲を求める。
 *
 * @param {string[] | string} lines 行の配列（文字列なら "\n" で分割する）
 * @returns {{start: number, end: number}[]}
 *   0始まりの行番号。start はブロック開始行、end はブロックに含まれる
 *   最終行（start の次の行以降で、start より深くインデントされた行）。
 *   空行はブロックを切らないが、ブロック末尾の空行は end に含めない
 *   （折りたたんだときに区切りの空行まで隠れないようにするため）。
 *   ネストした範囲もすべて含み、start の昇順で返す。
 */
export function computeFoldRanges(lines) {
  const arr = typeof lines === "string" ? lines.split("\n") : lines;
  const ranges = [];
  for (let i = 0; i < arr.length; i++) {
    if (isBlank(arr[i])) continue;
    const base = indentWidth(arr[i]);
    let end = -1;
    for (let j = i + 1; j < arr.length; j++) {
      if (isBlank(arr[j])) continue; // 空行はブロックを切らない
      if (indentWidth(arr[j]) <= base) break;
      end = j;
    }
    if (end > i) ranges.push({ start: i, end });
  }
  return ranges;
}

/**
 * 識別子の出現を数える。予約語は除く。
 * 文字列・コメントの中の語も数える（字句レベルの簡易処理）。
 *
 * @param {string} body
 * @returns {{name: string, count: number}[]} count 降順、同数は名前順
 */
export function extractIdentifiers(body) {
  const counts = new Map();
  for (const match of body.matchAll(IDENTIFIER_GLOBAL_RE)) {
    const name = match[0];
    if (RESERVED_WORDS.has(name)) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) =>
      b.count - a.count || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );
}

/**
 * 識別子を単語境界で置換する。
 * 境界は識別子構成文字 [A-Za-z0-9_$] の有無で判定するので、
 * `foo` を置換しても `foobar` や `$foo` や `foo1` には触れない。
 * 文字列・コメントの中も置換される（字句レベルの簡易処理）。
 *
 * @param {string} body
 * @param {string} oldName
 * @param {string} newName
 * @returns {{body: string, count: number}} 置換後の本文と置換件数
 * @throws {Error} newName（または oldName）が識別子として不正な場合
 */
export function renameIdentifier(body, oldName, newName) {
  if (!IDENTIFIER_RE.test(newName)) {
    throw new Error(`新しい名前が識別子として不正です: ${JSON.stringify(newName)}`);
  }
  if (!IDENTIFIER_RE.test(oldName)) {
    throw new Error(`元の名前が識別子として不正です: ${JSON.stringify(oldName)}`);
  }
  const escaped = oldName.replace(/\$/g, "\\$");
  const re = new RegExp(`(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`, "g");
  let count = 0;
  const replaced = body.replace(re, () => {
    count++;
    return newName;
  });
  return { body: replaced, count };
}

/**
 * 行末に連続する全角スペース（U+3000）の範囲を返す。
 * 行末でない全角スペースは対象外。範囲は高々1つ。
 *
 * @param {string} line
 * @returns {{start: number, end: number}[]}
 *   start / end は文字列インデックス（end は排他的）。
 *   行末に全角スペースがなければ空配列。
 */
export function trailingFullwidthSpaceRanges(line) {
  let start = line.length;
  while (start > 0 && line[start - 1] === "\u3000") start--;
  if (start === line.length) return [];
  return [{ start, end: line.length }];
}

/**
 * 折りたたみを適用した表示用テキストを作る。
 *
 * @param {string} body
 * @param {Set<number> | number[]} foldedStarts 折りたたむブロックの開始行
 *   （computeFoldRanges の start）。折りたたみ範囲でない行番号や、
 *   他の折りたたみに隠れる行番号は無視される。
 * @returns {{text: string, lineMap: number[]}}
 *   text は表示用テキスト（折りたたみ開始行の末尾に " …" を付ける）、
 *   lineMap は表示行番号 → 元の行番号（どちらも0始まり）の対応配列。
 */
export function foldDisplayText(body, foldedStarts) {
  const lines = body.split("\n");
  const folded = new Set(foldedStarts ?? []);
  const endByStart = new Map(
    computeFoldRanges(lines).map(({ start, end }) => [start, end]),
  );

  const displayLines = [];
  const lineMap = [];
  for (let i = 0; i < lines.length; i++) {
    const end = folded.has(i) ? endByStart.get(i) : undefined;
    if (end !== undefined) {
      displayLines.push(`${lines[i]} …`);
      lineMap.push(i);
      i = end; // 後続行（i+1 〜 end）を隠す
    } else {
      displayLines.push(lines[i]);
      lineMap.push(i);
    }
  }
  return { text: displayLines.join("\n"), lineMap };
}
