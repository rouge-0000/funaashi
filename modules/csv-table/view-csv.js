// CSV表モード（仕様6-4）
// テーブル表示・セル編集・行列の追加削除。編集結果は即座にCSV文字列として
// バッファ本文へ書き戻す（本文が正本、モード切替で失われない）。

import { decodeText, encodeText } from "../text/io-text.js";
import { parseDelimited, serializeDelimited, detectDelimiter } from "./csv.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export const csvModule = {
  id: "csv",
  label: "表 (CSV)",
  shortLabel: "表",
  implemented: true,
  extensions: [".csv", ".tsv"],
  io: { decode: (buf) => decodeText(buf), encode: (body) => encodeText(body) },
  view: {
    mount(ctx) {
      const { buffer, toolbar } = ctx;
      const delimiter = detectDelimiter(buffer.extension, buffer.body);
      let rows = parseDelimited(buffer.body, delimiter);
      if (!rows.length) rows = [[""]];
      let selected = { row: 0, col: 0 };
      let lastSerialized = serializeDelimited(rows, delimiter);

      const btnAddRow = el("button", "panel-btn", "行を追加");
      const btnAddCol = el("button", "panel-btn", "列を追加");
      const btnDelRow = el("button", "panel-btn", "行を削除");
      const btnDelCol = el("button", "panel-btn", "列を削除");
      const note = el("span", "mode-note", delimiter === "\t" ? "TSV" : "CSV");
      toolbar.append(btnAddRow, btnAddCol, btnDelRow, btnDelCol, note);
      ctx.setLayout({ editor: false, view: true });

      function commit() {
        lastSerialized = serializeDelimited(rows, delimiter);
        ctx.updateBody(lastSerialized);
      }

      function renderTable() {
        ctx.view.replaceChildren();
        const wrap = el("div", "csv-wrap");
        const table = el("table", "csv-table");
        const colCount = Math.max(1, ...rows.map((r) => r.length));
        rows.forEach((row, r) => {
          const tr = el("tr");
          for (let c = 0; c < colCount; c++) {
            const cell = el(r === 0 ? "th" : "td");
            const input = el("input", "csv-cell");
            input.value = row[c] ?? "";
            input.setAttribute("aria-label", `${r + 1}行 ${c + 1}列`);
            input.addEventListener("focus", () => { selected = { row: r, col: c }; });
            input.addEventListener("input", () => {
              while (rows[r].length <= c) rows[r].push("");
              rows[r][c] = input.value;
              commit();
            });
            cell.appendChild(input);
            tr.appendChild(cell);
          }
          table.appendChild(tr);
        });
        wrap.appendChild(table);
        ctx.view.appendChild(wrap);
        const hint = el("p", "tree-hint",
          "1行目を見出しとして表示しています。セルを編集すると本文（CSV）に即時反映されます。");
        ctx.view.appendChild(hint);
      }

      btnAddRow.addEventListener("click", () => {
        const colCount = Math.max(1, ...rows.map((r) => r.length));
        rows.splice(selected.row + 1, 0, Array(colCount).fill(""));
        commit();
        renderTable();
      });
      btnAddCol.addEventListener("click", () => {
        for (const row of rows) row.splice(selected.col + 1, 0, "");
        commit();
        renderTable();
      });
      btnDelRow.addEventListener("click", () => {
        if (rows.length <= 1) { ctx.toast("最後の行は削除できません"); return; }
        rows.splice(selected.row, 1);
        selected.row = Math.max(0, selected.row - 1);
        commit();
        renderTable();
      });
      btnDelCol.addEventListener("click", () => {
        const colCount = Math.max(1, ...rows.map((r) => r.length));
        if (colCount <= 1) { ctx.toast("最後の列は削除できません"); return; }
        for (const row of rows) row.splice(selected.col, 1);
        selected.col = Math.max(0, selected.col - 1);
        commit();
        renderTable();
      });

      renderTable();
      return {
        update() {
          // 外部（検索置換など）で本文が変わったときだけ表を作り直す
          if (buffer.body !== lastSerialized) {
            rows = parseDelimited(buffer.body, delimiter);
            if (!rows.length) rows = [[""]];
            lastSerialized = serializeDelimited(rows, delimiter);
            renderTable();
          }
        },
        unmount() {},
      };
    },
  },
};
