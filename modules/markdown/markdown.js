// Markdownモード用・安全な最小パーサ
//
// 方針:
// - 外部ライブラリなし。生HTMLは一切解釈せず、すべてテキストとして扱う（XSS対策）。
//   例: <script>alert(1)</script> は {type:"text", text:"<script>..."} になる。
//   描画側はこのASTを textContent / createElement で描くこと（innerHTML禁止）。
// - 安全でないURL（javascript: 等）のリンク・画像は、リンク化せず
//   ラベル／代替テキストだけのテキスト要素に落とす。
//
// 対応記法（最小限）:
//   ブロック: #〜###### 見出し / 段落 / -・*・+ 箇条書き / 1. 番号付き（単一階層、
//             インデントされた項目は同じリストに平坦化）/ > 引用 /
//             ``` フェンス（~~~ も可）/ --- 水平線 / GitHub形式の表
//   インライン: **太字** / *斜体* / ***太字斜体*** / `コード`（複数バッククォート可）/
//             [text](url) / ![alt](url) / \* 等のバックスラッシュエスケープ
// 未対応（テキストとしてそのまま残る）: 生HTML、Setext見出し（===）、
//   ~~打ち消し~~、_斜体_、参照リンク、脚注、入れ子リスト・引用内のブロック要素、
//   自動リンク（<https://...> や裸のURL）。

const SAFE_SCHEMES = new Set(["http", "https", "mailto"]);

/**
 * URLがリンク先として安全か判定する。
 * - http / https / mailto のみ許可
 * - javascript: / data: / vbscript: 等のその他スキームは不可
 * - プロトコル相対（//host、/\host、\\host 等）は不可
 * - 相対パス（./ ../ / # ? で始まる、またはスキームなし）は可
 */
export function isSafeUrl(url) {
  if (typeof url !== "string") return false;
  const trimmed = url.trim();
  if (trimmed === "") return false;

  // 制御文字は不可（"java\tscript:" のようなブラウザの空白除去を悪用した偽装対策）。
  // 先頭・末尾の空白は trim 済みなので、ここに残る制御文字は内部のもの。
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return false;

  // プロトコル相対URL（//, /\, \/, \\ で始まるもの。ブラウザは \ を / と同等に扱う）
  if (/^[/\\]{2}/.test(trimmed)) return false;

  // スキーム判定用に空白を除いた形でも見る（"java script:" 等の偽装対策）。
  // 相対パス中の空白（"my file.md"）は、コロンが現れなければ影響しない。
  const compact = trimmed.replace(/\s+/g, "");

  // HTMLエンティティで偽装されたスキーム（&#106;avascript: 等）は不可。
  // パス・クエリ部分（/ ? より後）のエンティティは対象外。
  const entity = /&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.exec(compact);
  if (entity) {
    const boundary = compact.search(/[/?]/);
    if (boundary === -1 || entity.index < boundary) return false;
  }

  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(compact);
  if (scheme) return SAFE_SCHEMES.has(scheme[1].toLowerCase());

  // スキームなし = 相対パス（./ ../ / # ? 始まり、素のファイル名など）
  return true;
}

// ---------------------------------------------------------------------------
// インライン解析
// ---------------------------------------------------------------------------

function textNode(text) {
  return { type: "text", text };
}

/** 隣り合う text ノードを1つにまとめ、空の text を除く。 */
function mergeText(nodes) {
  const out = [];
  for (const node of nodes) {
    if (node.type === "text") {
      if (node.text === "") continue;
      const last = out[out.length - 1];
      if (last && last.type === "text") {
        last.text += node.text;
        continue;
      }
    }
    out.push(node);
  }
  return out;
}

/**
 * s[start] が "[" のとき、対応する "]" の位置を返す（入れ子・コードスパン考慮）。
 * 見つからなければ -1。
 */
function findClosingBracket(s, start) {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") {
      i++;
    } else if (c === "`") {
      // コードスパン内は数えない
      const run = /^`+/.exec(s.slice(i))[0];
      const close = s.indexOf(run, i + run.length);
      if (close !== -1) i = close + run.length - 1;
    } else if (c === "[") {
      depth++;
    } else if (c === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * s[start] が "(" のとき、リンク先部分を読み取る。
 * 戻り値: { href, end }（end は ")" の次の位置）。形式が違えば null。
 * [text](url "title") のタイトルは読み捨てる。url 内の括弧の釣り合いも見る。
 */
function parseLinkDestination(s, start) {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") {
      i++;
    } else if (c === "(") {
      depth++;
    } else if (c === ")") {
      depth--;
      if (depth === 0) {
        const inner = s.slice(start + 1, i).trim();
        return { href: extractHref(inner), end: i + 1 };
      }
    }
  }
  return null;
}

function extractHref(inner) {
  if (inner.startsWith("<")) {
    const gt = inner.indexOf(">");
    if (gt !== -1) return inner.slice(1, gt).trim();
  }
  // url の後に引用符付きタイトルがあれば落とす。それ以外は全体をURLとみなす
  // （"my file.md" のような空白入り相対パスを許すため）。
  const titled = /^(\S+)\s+(?:"[^"]*"|'[^']*'|\([^)]*\))$/.exec(inner);
  if (titled) return titled[1];
  return inner;
}

/** バックスラッシュエスケープを解く（記号の前でのみ有効）。 */
function unescape(s) {
  return s.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g, "$1");
}

/**
 * 単独の "*" に対する閉じ "*" を探す。途中の **...** は読み飛ばす
 * （*斜体 **太字** 続き* を正しく閉じるため）。見つからなければ -1。
 */
function findEmClose(s, start) {
  for (let i = start; i < s.length; i++) {
    if (s[i] === "\\") {
      i++;
    } else if (s.startsWith("**", i)) {
      const close = s.indexOf("**", i + 2);
      if (close !== -1 && close > i + 2) {
        i = close + 1; // ループの i++ で閉じ ** の次へ
      } else {
        i++; // 対応しない ** は読み飛ばす
      }
    } else if (s[i] === "*") {
      return i;
    }
  }
  return -1;
}

function parseInline(s) {
  const nodes = [];
  let buf = "";
  const flush = () => {
    if (buf !== "") {
      nodes.push(textNode(buf));
      buf = "";
    }
  };

  let i = 0;
  while (i < s.length) {
    const c = s[i];

    // バックスラッシュエスケープ
    if (c === "\\" && i + 1 < s.length && /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/.test(s[i + 1])) {
      buf += s[i + 1];
      i += 2;
      continue;
    }

    // コードスパン（`...` / ``...``）
    if (c === "`") {
      const run = /^`+/.exec(s.slice(i))[0];
      const close = s.indexOf(run, i + run.length);
      // 閉じ側は同じ長さのランでなければならない（前後が ` でないこと）
      if (
        close !== -1 &&
        s[close - 1] !== "`" &&
        s[close + run.length] !== "`"
      ) {
        let code = s.slice(i + run.length, close).replace(/\n/g, " ");
        if (
          code.length >= 2 &&
          code.startsWith(" ") &&
          code.endsWith(" ") &&
          code.trim() !== ""
        ) {
          code = code.slice(1, -1);
        }
        flush();
        nodes.push({ type: "code", text: code });
        i = close + run.length;
        continue;
      }
      buf += run;
      i += run.length;
      continue;
    }

    // 画像 ![alt](url) / リンク [text](url)
    const isImage = c === "!" && s[i + 1] === "[";
    if (isImage || c === "[") {
      const bracketStart = isImage ? i + 1 : i;
      const bracketEnd = findClosingBracket(s, bracketStart);
      if (bracketEnd !== -1 && s[bracketEnd + 1] === "(") {
        const dest = parseLinkDestination(s, bracketEnd + 1);
        if (dest) {
          const label = s.slice(bracketStart + 1, bracketEnd);
          flush();
          if (!isSafeUrl(dest.href)) {
            // 安全でないURLはリンク化せず、ラベル／代替テキストだけ残す
            nodes.push(textNode(unescape(label)));
          } else if (isImage) {
            nodes.push({ type: "image", src: dest.href, alt: unescape(label) });
          } else {
            nodes.push({
              type: "link",
              href: dest.href,
              children: parseInline(label),
            });
          }
          i = dest.end;
          continue;
        }
      }
      buf += c;
      i++;
      continue;
    }

    // 太字斜体 ***...***
    if (s.startsWith("***", i)) {
      const close = s.indexOf("***", i + 3);
      if (close > i + 3) {
        flush();
        nodes.push({
          type: "strong",
          children: [{ type: "em", children: parseInline(s.slice(i + 3, close)) }],
        });
        i = close + 3;
        continue;
      }
    }

    // 太字 **...**
    if (s.startsWith("**", i)) {
      const close = s.indexOf("**", i + 2);
      if (close > i + 2) {
        flush();
        nodes.push({ type: "strong", children: parseInline(s.slice(i + 2, close)) });
        i = close + 2;
        continue;
      }
      buf += "**";
      i += 2;
      continue;
    }

    // 斜体 *...*
    if (c === "*") {
      const close = findEmClose(s, i + 1);
      if (close > i + 1) {
        flush();
        nodes.push({ type: "em", children: parseInline(s.slice(i + 1, close)) });
        i = close + 1;
        continue;
      }
      buf += c;
      i++;
      continue;
    }

    // それ以外（<script> 等の生HTMLも含む）はすべてテキスト
    buf += c;
    i++;
  }
  flush();
  return mergeText(nodes);
}

// ---------------------------------------------------------------------------
// ブロック解析
// ---------------------------------------------------------------------------

const RE_BLANK = /^\s*$/;
const RE_FENCE = /^(\s{0,3})(```+|~~~+)[ \t]*(.*?)[ \t]*$/;
const RE_HEADING = /^\s{0,3}(#{1,6})(?!#)[ \t]*(.*?)[ \t]*$/;
const RE_HR = /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const RE_QUOTE = /^\s{0,3}>[ \t]?(.*)$/;
const RE_UL_ITEM = /^[ \t]*[-*+][ \t]+(.*)$/;
const RE_OL_ITEM = /^[ \t]*\d{1,9}[.)][ \t]+(.*)$/;
const RE_TABLE_SEP_CELL = /^:?-{1,}:?$/;

/** 表の1行をセル文字列の配列に割る（\| とコードスパン内の | は区切りにしない）。 */
function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "`") {
      inCode = !inCode;
      cur += c;
    } else if (c === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/** lines[i] が表のヘッダ行で lines[i+1] が区切り行なら true。 */
function isTableStart(lines, i) {
  if (i + 1 >= lines.length) return false;
  if (!lines[i].includes("|")) return false;
  const sep = lines[i + 1];
  if (!sep.includes("-")) return false;
  const headerCells = splitTableRow(lines[i]);
  const sepCells = splitTableRow(sep);
  return (
    sepCells.length === headerCells.length &&
    sepCells.every((cell) => RE_TABLE_SEP_CELL.test(cell))
  );
}

/** 段落を打ち切るブロックの開始行か。 */
function isBlockStart(lines, i) {
  const line = lines[i];
  return (
    RE_FENCE.test(line) ||
    RE_HEADING.test(line) ||
    RE_HR.test(line) ||
    RE_QUOTE.test(line) ||
    RE_UL_ITEM.test(line) ||
    RE_OL_ITEM.test(line) ||
    isTableStart(lines, i)
  );
}

/**
 * Markdown文字列をブロック配列に解析する。
 * 各ブロック・インライン要素の形式はファイル冒頭のコメント参照。
 * code ブロックの language は指定なしの場合 ""。
 */
export function parseMarkdown(source) {
  if (source == null) return [];
  const lines = String(source).replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (RE_BLANK.test(line)) {
      i++;
      continue;
    }

    // フェンス付きコードブロック（中身は一切解釈しない）
    const fence = RE_FENCE.exec(line);
    if (fence) {
      const marker = fence[2];
      const language = fence[3].split(/\s+/)[0] || "";
      const body = [];
      i++;
      while (i < lines.length) {
        const close = RE_FENCE.exec(lines[i]);
        if (
          close &&
          close[2][0] === marker[0] &&
          close[2].length >= marker.length &&
          close[3] === ""
        ) {
          i++;
          break;
        }
        body.push(lines[i]);
        i++;
      }
      blocks.push({ type: "code", text: body.join("\n"), language });
      continue;
    }

    // 見出し（# の後の空白は任意。末尾の # の並びは落とす）
    const heading = RE_HEADING.exec(line);
    if (heading) {
      const text = heading[2].replace(/[ \t]+#+$/, "");
      blocks.push({
        type: "heading",
        level: heading[1].length,
        children: parseInline(text),
      });
      i++;
      continue;
    }

    // 水平線
    if (RE_HR.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 表（GitHub形式）
    if (isTableStart(lines, i)) {
      const header = splitTableRow(line).map((cell) => parseInline(cell));
      const width = header.length;
      i += 2; // ヘッダ行と区切り行
      const rows = [];
      while (
        i < lines.length &&
        !RE_BLANK.test(lines[i]) &&
        lines[i].includes("|")
      ) {
        const cells = splitTableRow(lines[i]);
        while (cells.length < width) cells.push("");
        rows.push(cells.slice(0, width).map((cell) => parseInline(cell)));
        i++;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }

    // 引用（連続する > 行を1つに。children はインライン要素の配列）
    if (RE_QUOTE.test(line)) {
      const quoted = [];
      while (i < lines.length) {
        const m = RE_QUOTE.exec(lines[i]);
        if (!m) break;
        quoted.push(m[1]);
        i++;
      }
      blocks.push({
        type: "blockquote",
        children: parseInline(quoted.join("\n").trim()),
      });
      continue;
    }

    // リスト（単一階層。インデントされた項目は同じリストに平坦化する）
    const ulFirst = RE_UL_ITEM.exec(line);
    const olFirst = ulFirst ? null : RE_OL_ITEM.exec(line);
    if (ulFirst || olFirst) {
      const ordered = Boolean(olFirst);
      const itemRe = ordered ? RE_OL_ITEM : RE_UL_ITEM;
      const items = [];
      while (i < lines.length) {
        const item = itemRe.exec(lines[i]);
        if (item) {
          items.push(item[1].trim());
          i++;
          continue;
        }
        // 空行を挟んで同じ種類の項目が続く場合は同じリスト（loose list）
        if (RE_BLANK.test(lines[i])) {
          let j = i;
          while (j < lines.length && RE_BLANK.test(lines[j])) j++;
          if (j < lines.length && itemRe.test(lines[j])) {
            i = j;
            continue;
          }
          break;
        }
        // インデントされた継続行は直前の項目に足す
        if (/^[ \t]{2,}\S/.test(lines[i]) && items.length > 0) {
          items[items.length - 1] += "\n" + lines[i].trim();
          i++;
          continue;
        }
        break;
      }
      blocks.push({
        type: "list",
        ordered,
        items: items.map((item) => parseInline(item)),
      });
      continue;
    }

    // 段落（空行か次のブロックの開始まで）
    const para = [line.trim()];
    i++;
    while (
      i < lines.length &&
      !RE_BLANK.test(lines[i]) &&
      !isBlockStart(lines, i)
    ) {
      para.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: "paragraph", children: parseInline(para.join("\n")) });
  }

  return blocks;
}

export default { parseMarkdown, isSafeUrl };
