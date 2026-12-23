// 簡易コーディングモード（仕様6-2）
// 行番号ガター／折りたたみ／行末全角スペース強調／変数一覧・変数名変更（GUI）／
// Vim風キー（最小限）。検索置換はシェルの検索バー側だが、開くボタンは
// ここにも置いて操作が見えるようにする（Ctrl+Fだけにしない）。

import { decodeText, encodeText } from "../io-text.js";
import {
  computeFoldRanges, extractIdentifiers, renameIdentifier,
  trailingFullwidthSpaceRanges, foldDisplayText,
} from "./coding.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export const codeModule = {
  id: "code",
  label: "コード",
  shortLabel: "</>",
  implemented: true,
  extensions: [
    ".js", ".ts", ".py", ".json", ".html", ".css", ".xml",
    ".yaml", ".yml", ".ini", ".log", ".sh", ".c", ".h", ".cpp",
    ".java", ".rs", ".go", ".rb", ".php",
  ],
  io: { decode: (buf) => decodeText(buf), encode: (body) => encodeText(body) },
  view: {
    mount(ctx) {
      const { buffer, editor, gutter, overlay, toolbar } = ctx;
      buffer.modeState.foldedStarts ??= [];
      let vimNormal = false;
      let vimPendingD = false;
      const vimStatus = el("span", "mode-note", "");

      const btnSearch = el("button", "panel-btn", "検索・置換");
      btnSearch.title = "検索・置換バーを開く (Ctrl+F)";
      const btnVars = el("button", "panel-btn", "変数一覧・名前変更");
      const btnUnfold = el("button", "panel-btn", "折りたたみ解除");
      toolbar.append(btnSearch, btnVars, btnUnfold, vimStatus);
      btnSearch.addEventListener("click", () => ctx.openSearch?.());

      gutter.hidden = false;
      overlay.hidden = false;
      ctx.setLayout({ editor: true, view: false });

      const folded = () => buffer.modeState.foldedStarts.length > 0;

      function syncEditor() {
        if (folded()) {
          const { text } = foldDisplayText(buffer.body, buffer.modeState.foldedStarts);
          if (editor.value !== text) editor.value = text;
          editor.readOnly = true;
        } else {
          editor.readOnly = false;
          if (editor.value !== buffer.body) {
            const pos = editor.selectionStart;
            editor.value = buffer.body;
            try { editor.setSelectionRange(pos, pos); } catch {}
          }
        }
        // オーバーレイを先に描いて表示行の高さを測り、ガターに合わせる
        const lineHeights = renderOverlay();
        renderGutter(lineHeights);
        return true; // シェルの既定同期は不要
      }

      function renderGutter(lineHeights = []) {
        const lines = buffer.body.split("\n");
        const ranges = computeFoldRanges(lines);
        const foldable = new Map(ranges.map((r) => [r.start, r]));
        const { lineMap } = folded()
          ? foldDisplayText(buffer.body, buffer.modeState.foldedStarts)
          : { lineMap: lines.map((_, i) => i) };
        gutter.replaceChildren();
        lineMap.forEach((lineIndex, displayIndex) => {
          const row = el("div", "gutter-line");
          // 折り返しで増えた表示行ぶん、行番号の行の高さも合わせる
          if (lineHeights[displayIndex]) {
            row.style.height = `${lineHeights[displayIndex]}px`;
          }
          if (foldable.has(lineIndex)) {
            const isFolded = buffer.modeState.foldedStarts.includes(lineIndex);
            const btn = el("button", "fold-btn", isFolded ? "+" : "−");
            btn.title = isFolded ? "展開" : "折りたたむ";
            btn.addEventListener("click", () => {
              const starts = buffer.modeState.foldedStarts;
              buffer.modeState.foldedStarts = isFolded
                ? starts.filter((s) => s !== lineIndex)
                : [...starts, lineIndex];
              syncEditor();
              if (!folded()) editor.focus();
            });
            row.appendChild(btn);
          }
          row.appendChild(el("span", null, String(lineIndex + 1)));
          gutter.appendChild(row);
        });
        gutter.scrollTop = editor.scrollTop;
      }

      function renderOverlay() {
        // 行末の全角スペースだけを反転表示する（白黒基調のため赤は使わない）。
        // 位置ずれ対策: オーバーレイの箱をエディタの表示領域
        // （clientWidth/clientHeight = スクロールバーを除いた大きさ）に
        // 正確に合わせ、フォント・padding・折り返し条件をCSSで同一にする。
        // 合わせないと折り返し位置がエディタと食い違い、強調が数行ずれる。
        overlay.style.width = `${editor.clientWidth}px`;
        overlay.style.height = `${editor.clientHeight}px`;
        overlay.style.tabSize = editor.style.tabSize || "";
        const lines = editor.value.split("\n");
        overlay.replaceChildren();
        const lineEls = lines.map((line) => {
          const row = el("div", "ov-line");
          const ranges = trailingFullwidthSpaceRanges(line);
          if (!ranges.length) {
            row.textContent = line === "" ? "\u200b" : line;
          } else {
            const { start, end } = ranges[0];
            if (start > 0) row.appendChild(document.createTextNode(line.slice(0, start)));
            row.appendChild(el("mark", null, line.slice(start, end)));
          }
          overlay.appendChild(row);
          return row;
        });
        overlay.scrollTop = editor.scrollTop;
        overlay.scrollLeft = editor.scrollLeft;
        return lineEls.map((row) => row.offsetHeight);
      }

      function onScroll() {
        gutter.scrollTop = editor.scrollTop;
        overlay.scrollTop = editor.scrollTop;
        overlay.scrollLeft = editor.scrollLeft;
      }
      editor.addEventListener("scroll", onScroll);
      // パネル幅が変わると折り返しが変わるので、オーバーレイとガターを描き直す
      const onResize = () => syncEditor();
      window.addEventListener("resize", onResize);

      btnUnfold.addEventListener("click", () => {
        buffer.modeState.foldedStarts = [];
        syncEditor();
        editor.focus();
      });

      // 変数一覧・変数名変更（GUI）: 一覧から選んで、新しい名前を入れて変更する
      let varPanelOpen = false;
      function renderVarPanel(selectedName = null) {
        varPanelOpen = true;
        const vars = extractIdentifiers(buffer.body);
        ctx.setLayout({ editor: true, view: true });
        ctx.view.replaceChildren();
        const panel = el("div", "var-panel");
        panel.appendChild(el("div", "file-panel-section",
          `変数・識別子（${vars.length}件）— 選んで名前を変更できます`));
        if (!vars.length) {
          panel.appendChild(el("p", "tree-hint", "識別子が見つかりませんでした。"));
        }
        // 選択中の変数の名前変更フォーム（選択後に一覧の下へ出す）
        const renameForm = el("div", "var-rename");
        renameForm.hidden = true;
        const renameOld = el("span", "var-old", "");
        const renameInput = el("input");
        renameInput.placeholder = "新しい名前";
        renameInput.setAttribute("aria-label", "新しい変数名");
        renameInput.autocomplete = "off";
        renameInput.spellcheck = false;
        const btnDoRename = el("button", "panel-btn", "名前を変更");
        const btnJump = el("button", "panel-btn", "最初の出現へ");
        renameForm.append(renameOld, el("span", null, "→"), renameInput, btnDoRename, btnJump);
        let current = null;
        const select = (v, { focusInput = false } = {}) => {
          current = v;
          for (const row of panel.querySelectorAll(".var-row")) {
            row.classList.toggle("is-selected", row.dataset.name === v.name);
          }
          renameOld.textContent = v.name;
          renameInput.value = v.name;
          renameForm.hidden = false;
          if (focusInput) { renameInput.focus(); renameInput.select(); }
        };
        for (const v of vars.slice(0, 200)) {
          const row = el("button", "var-row");
          row.dataset.name = v.name;
          row.append(
            el("span", "var-name", v.name),
            el("span", "var-count", `×${v.count}`),
          );
          row.title = `${v.name}（${v.count}回出現）を選ぶ`;
          row.addEventListener("click", () => select(v, { focusInput: true }));
          panel.appendChild(row);
        }
        if (vars.length > 200) {
          panel.appendChild(el("p", "tree-hint", "多いため先頭200件まで表示しています。"));
        }
        const doRename = () => {
          if (!current) return;
          const newName = renameInput.value.trim();
          if (!newName || newName === current.name) {
            ctx.toast("新しい名前を入力してください");
            renameInput.focus();
            return;
          }
          try {
            const result = renameIdentifier(buffer.body, current.name, newName);
            if (!result.count) { ctx.toast("見つかりませんでした"); return; }
            ctx.updateBody(result.body);
            ctx.toast(`「${current.name}」→「${newName}」を${result.count}件置換しました`);
            renderVarPanel(newName);
          } catch (err) {
            ctx.toast(err.message || "置換できませんでした");
            renameInput.focus();
          }
        };
        btnDoRename.addEventListener("click", doRename);
        renameInput.addEventListener("keydown", (e) => {
          if (e.key === "Enter") doRename();
        });
        btnJump.addEventListener("click", () => {
          if (!current) return;
          const index = buffer.body.indexOf(current.name);
          if (index >= 0) {
            editor.focus();
            editor.setSelectionRange(index, index + current.name.length);
          }
        });
        panel.appendChild(renameForm);
        const close = el("button", "panel-btn", "一覧を閉じる");
        close.addEventListener("click", () => {
          varPanelOpen = false;
          ctx.setLayout({ editor: true, view: false });
          editor.focus();
        });
        panel.appendChild(close);
        ctx.view.appendChild(panel);
        const preselect = vars.find((v) => v.name === selectedName)
          ?? vars.find((v) => v.name === buffer.body.slice(editor.selectionStart, editor.selectionEnd));
        if (preselect) select(preselect);
      }
      btnVars.addEventListener("click", () => {
        if (varPanelOpen) {
          varPanelOpen = false;
          ctx.setLayout({ editor: true, view: false });
        } else {
          renderVarPanel();
        }
      });

      // Vim風キー操作（最小限）: Escでノーマル、iで挿入、hjkl移動、x削除、dd行削除、u元に戻す
      function onKeydown(e) {
        if (!ctx.settings?.vimMode || folded()) return;
        if (!vimNormal) {
          if (e.key === "Escape") {
            vimNormal = true;
            vimStatus.textContent = "Vim: ノーマル（iで挿入）";
            e.preventDefault();
          }
          return;
        }
        const pos = editor.selectionStart;
        const lines = buffer.body.split("\n");
        const lineStart = buffer.body.lastIndexOf("\n", pos - 1) + 1;
        const lineEnd = buffer.body.indexOf("\n", pos);
        const end = lineEnd === -1 ? buffer.body.length : lineEnd;
        const move = (next) => editor.setSelectionRange(
          Math.max(0, Math.min(buffer.body.length, next)),
          Math.max(0, Math.min(buffer.body.length, next)),
        );
        let handled = true;
        if (vimPendingD) {
          vimPendingD = false;
          if (e.key === "d") {
            const deleteEnd = end < buffer.body.length ? end + 1 : end;
            ctx.updateBody(buffer.body.slice(0, lineStart) + buffer.body.slice(deleteEnd));
            requestAnimationFrame(() => move(lineStart));
          }
        } else if (e.key === "i") {
          vimNormal = false;
          vimStatus.textContent = "Vim: 挿入（Escでノーマル）";
        } else if (e.key === "h") move(pos - 1);
        else if (e.key === "l") move(pos + 1);
        else if (e.key === "j" || e.key === "k") {
          const col = pos - lineStart;
          const currentLine = buffer.body.slice(0, pos).split("\n").length - 1;
          const targetLine = currentLine + (e.key === "j" ? 1 : -1);
          if (targetLine >= 0 && targetLine < lines.length) {
            let offset = 0;
            for (let i = 0; i < targetLine; i++) offset += lines[i].length + 1;
            move(offset + Math.min(col, lines[targetLine].length));
          }
        } else if (e.key === "x") {
          if (pos < buffer.body.length) {
            ctx.updateBody(buffer.body.slice(0, pos) + buffer.body.slice(pos + 1));
            requestAnimationFrame(() => move(pos));
          }
        } else if (e.key === "d") vimPendingD = true;
        else if (e.key === "u") {
          const target = buffer.history.undo(buffer.body);
          if (target != null) ctx.updateBody(target);
        } else if (e.key === "Escape") { /* stay normal */ }
        else handled = false;
        if (handled) { e.preventDefault(); e.stopPropagation(); }
      }
      editor.addEventListener("keydown", onKeydown, true);
      if (ctx.settings?.vimMode) vimStatus.textContent = "Vim: 挿入（Escでノーマル）";

      syncEditor();
      return {
        syncEditor,
        update: syncEditor,
        unmount() {
          editor.removeEventListener("scroll", onScroll);
          window.removeEventListener("resize", onResize);
          editor.removeEventListener("keydown", onKeydown, true);
          editor.readOnly = false;
          gutter.hidden = true;
          overlay.hidden = true;
        },
      };
    },
  },
};
