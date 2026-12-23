// テンプレート（{{変数}} 差し込み）のロジック（DOM非依存）
// 変数名は空白と波括弧を含まない文字列（日本語名も可）。{{ name }} の空白も許容する。

import { parseDelimited } from "../csv-table/csv.js";

// 変数プレースホルダ。名前部分をキャプチャする
const PLACEHOLDER_RE = /\{\{\s*([^\s{}]+)\s*\}\}/g;
const VALID_NAME_RE = /^[^\s{}]+$/;

/** {{name}} 形式の変数名を出現順・重複なしで返す。 */
export function extractVariables(body) {
  const seen = new Set();
  const names = [];
  for (const match of String(body ?? "").matchAll(PLACEHOLDER_RE)) {
    if (!seen.has(match[1])) {
      seen.add(match[1]);
      names.push(match[1]);
    }
  }
  return names;
}

/**
 * {{name}} を values[name] で置換する。
 * 値が無い（未定義・null・undefined）変数はプレースホルダのまま残す。
 */
export function renderTemplate(body, values) {
  const vals = values ?? {};
  return String(body ?? "").replace(PLACEHOLDER_RE, (whole, name) => {
    if (!Object.prototype.hasOwnProperty.call(vals, name)) return whole;
    const value = vals[name];
    return value === null || value === undefined ? whole : String(value);
  });
}

/**
 * 本文の選択範囲 [start, end) を {{name}} に置き換えた新しい本文を返す。
 * name が不正、または範囲が不正な場合は例外を投げる。
 * start === end（空選択）ならその位置への挿入になる。
 */
export function makePlaceholder(body, start, end, name) {
  const src = String(body ?? "");
  if (typeof name !== "string" || !VALID_NAME_RE.test(name)) {
    throw new Error(`変数名が不正です: ${JSON.stringify(name)}`);
  }
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end < start ||
    end > src.length
  ) {
    throw new Error(
      `選択範囲が不正です: start=${start}, end=${end}, length=${src.length}`,
    );
  }
  return `${src.slice(0, start)}{{${name}}}${src.slice(end)}`;
}

/**
 * CSV/TSV の1行目を変数名として、各データ行でテンプレートを差し込んだ
 * 結果の配列を返す。セルが足りない行は空文字、余ったセルは無視する。
 * 全セル空の行は飛ばす。
 */
export function generateFromTable(templateBody, tableText, delimiter = ",") {
  const rows = parseDelimited(tableText, delimiter);
  if (rows.length === 0) return [];
  const headers = rows[0].map((header) => header.trim());

  const results = [];
  for (const row of rows.slice(1)) {
    if (row.every((cell) => cell === "")) continue;
    const values = {};
    headers.forEach((header, i) => {
      if (header !== "") values[header] = row[i] ?? "";
    });
    results.push(renderTemplate(templateBody, values));
  }
  return results;
}
