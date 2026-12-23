// テキストテンプレート編集モード（仕様6-6）
// {{変数名}} の穴埋め、選択範囲の変数化、表データ（CSV/TSV）差し込みの一括生成。
// テンプレート本文そのものがバッファ本文（正本）。生成結果は別バッファへ出す。

import { decodeText, encodeText } from "../text/io-text.js";
import {
  extractVariables, renderTemplate, makePlaceholder, generateFromTable,
} from "./template.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export const templateModule = {
  id: "template",
  label: "テンプレート",
  shortLabel: "雛形",
  implemented: true,
  extensions: [".template"],
  io: { decode: (buf) => decodeText(buf), encode: (body) => encodeText(body) },
  view: {
    mount(ctx) {
      const { buffer, toolbar, editor } = ctx;
      buffer.modeState.templateValues ??= {};
      buffer.modeState.templateTable ??= "";

      const btnPlaceholder = el("button", "panel-btn", "選択を変数化");
      btnPlaceholder.title = "本文で選択した範囲を {{変数名}} に置き換えます";
      const note = el("span", "mode-note", "{{変数名}} が穴埋め箇所です");
      toolbar.append(btnPlaceholder, note);
      ctx.setLayout({ editor: true, view: true });

      btnPlaceholder.addEventListener("click", () => {
        const start = editor.selectionStart;
        const end = editor.selectionEnd;
        if (start === end) { ctx.toast("本文で変数化する範囲を選択してください"); return; }
        const name = prompt("変数名", buffer.body.slice(start, end).trim().slice(0, 20));
        if (!name) return;
        try {
          ctx.updateBody(makePlaceholder(buffer.body, start, end, name));
          renderPanel();
        } catch (err) {
          ctx.toast(err.message || "変数化できませんでした");
        }
      });

      function renderPanel() {
        const vars = extractVariables(buffer.body);
        ctx.view.replaceChildren();

        const varsHead = el("div", "file-panel-section", `変数（${vars.length}件）`);
        ctx.view.appendChild(varsHead);
        const varsWrap = el("div", "template-vars");
        if (!vars.length) {
          varsWrap.appendChild(el("p", "tree-hint",
            "まだ変数がありません。本文に {{名前}} と書くか、範囲を選択して「選択を変数化」を押してください。"));
        }
        for (const name of vars) {
          const label = el("label", null, name);
          const input = el("input");
          input.value = buffer.modeState.templateValues[name] ?? "";
          input.addEventListener("input", () => {
            buffer.modeState.templateValues[name] = input.value;
            renderOutput();
          });
          label.appendChild(input);
          varsWrap.appendChild(label);
        }
        ctx.view.appendChild(varsWrap);

        const outputHead = el("div", "file-panel-section", "生成結果（単体）");
        const output = el("div", "template-output");
        output.id = "templateOutput";
        const btnToMemo = el("button", "panel-btn", "生成結果を新規メモへ");
        btnToMemo.addEventListener("click", () => {
          ctx.createBuffer({
            title: `${buffer.title || "New"}-生成`,
            body: renderTemplate(buffer.body, buffer.modeState.templateValues),
            extension: ".txt",
            mode: "text",
          });
          ctx.toast("生成結果を新規メモに開きました");
        });
        ctx.view.append(outputHead, output, btnToMemo);

        const tableHead = el("div", "file-panel-section", "表データ差し込み（一括生成）");
        const tableInput = el("textarea", "template-table-input");
        tableInput.placeholder = "1行目に変数名、2行目以降に値をCSV/TSVで貼り付け";
        tableInput.value = buffer.modeState.templateTable;
        const btnBatch = el("button", "panel-btn", "一括生成して新規メモへ");
        btnBatch.addEventListener("click", () => {
          const text = tableInput.value.trim();
          if (!text) { ctx.toast("表データを貼り付けてください"); return; }
          const delimiter = text.split("\n")[0].includes("\t") ? "\t" : ",";
          const results = generateFromTable(buffer.body, text, delimiter);
          if (!results.length) { ctx.toast("生成できる行がありませんでした"); return; }
          ctx.createBuffer({
            title: `${buffer.title || "New"}-一括生成`,
            body: results.join("\n\n---\n\n"),
            extension: ".txt",
            mode: "text",
          });
          ctx.toast(`${results.length}件を生成しました`);
        });
        tableInput.addEventListener("input", () => {
          buffer.modeState.templateTable = tableInput.value;
        });
        ctx.view.append(tableHead, tableInput, btnBatch);
        renderOutput();
      }

      function renderOutput() {
        const output = ctx.view.querySelector("#templateOutput");
        if (output) {
          output.textContent = renderTemplate(buffer.body, buffer.modeState.templateValues);
        }
      }

      renderPanel();
      return {
        update() {
          // 本文編集で変数構成が変わったらパネルを作り直す（入力中の値は保持）
          const vars = extractVariables(buffer.body);
          const current = [...ctx.view.querySelectorAll(".template-vars label")]
            .map((label) => label.firstChild?.textContent);
          if (JSON.stringify(vars) !== JSON.stringify(current)) renderPanel();
          else renderOutput();
        },
        unmount() {},
      };
    },
  },
};
