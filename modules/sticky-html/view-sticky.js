// 付箋メモモード（仕様6-5）— v0.3.1で保留中
// ユーザーの想定は txt＋画像（png/jpeg/gif）で、テキストモードを並列に
// たくさん動かす／ファイルを作って管理する形。現行の「本文をHTML化して
// バッファに書き戻す」作りは想定と違い、文・コードに戻すとHTMLタグが
// 見えてしまうため、モード選択ではグレーアウトして選べなくしている。
// コードは再検討の材料として残す（held フラグで無効化）。

import { decodeText, encodeText } from "../text/io-text.js";
import { serializeStickyHtml, parseStickyHtml } from "./sticky.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export const stickyModule = {
  id: "sticky",
  label: "付箋",
  shortLabel: "付箋",
  implemented: true,
  held: true, // 保留中：モード選択でグレーアウトし、選べない
  extensions: [".html"],
  io: { decode: (buf) => decodeText(buf), encode: (body) => encodeText(body) },
  view: {
    mount(ctx) {
      const { buffer, toolbar } = ctx;
      const parsed = parseStickyHtml(buffer.body);
      let cards = parsed.cards.length ? parsed.cards : [{ title: "", body: "" }];
      let docTitle = parsed.title || buffer.title;
      let lastSerialized = buffer.body;

      const btnAdd = el("button", "panel-btn", "カードを追加");
      const btnImage = el("button", "panel-btn", "画像を追加");
      btnImage.disabled = true;
      btnImage.title = "画像付きメモ（未実装）";
      const note = el("span", "mode-note",
        parsed.recognized || !buffer.body.trim()
          ? "HTML形式で保存されます"
          : "付箋形式ではないHTMLを1枚のカードとして表示しています");
      toolbar.append(btnAdd, btnImage, note);
      ctx.setLayout({ editor: false, view: true });

      function commit() {
        lastSerialized = serializeStickyHtml(cards, docTitle);
        ctx.updateBody(lastSerialized);
        if (buffer.extension !== ".html") ctx.updateExtension(".html");
      }

      function renderCards() {
        ctx.view.replaceChildren();
        const grid = el("div", "sticky-grid");
        cards.forEach((card, index) => {
          const cardEl = el("div", "sticky-card");
          const titleInput = el("input");
          titleInput.value = card.title;
          titleInput.placeholder = "タイトル";
          titleInput.setAttribute("aria-label", `カード${index + 1}のタイトル`);
          titleInput.addEventListener("input", () => {
            cards[index].title = titleInput.value;
            commit();
          });
          const bodyInput = el("textarea");
          bodyInput.value = card.body;
          bodyInput.placeholder = "メモ";
          bodyInput.setAttribute("aria-label", `カード${index + 1}の本文`);
          bodyInput.addEventListener("input", () => {
            cards[index].body = bodyInput.value;
            commit();
          });
          const actions = el("div", "card-actions");
          const btnDelete = el("button", "panel-btn", "削除");
          btnDelete.addEventListener("click", () => {
            if (cards.length <= 1) { ctx.toast("最後のカードは削除できません"); return; }
            cards.splice(index, 1);
            commit();
            renderCards();
          });
          actions.appendChild(btnDelete);
          cardEl.append(titleInput, bodyInput, actions);
          grid.appendChild(cardEl);
        });
        ctx.view.appendChild(grid);
      }

      btnAdd.addEventListener("click", () => {
        cards.push({ title: "", body: "" });
        commit();
        renderCards();
      });

      renderCards();
      return {
        update() {
          if (buffer.body !== lastSerialized) {
            const next = parseStickyHtml(buffer.body);
            cards = next.cards.length ? next.cards : [{ title: "", body: "" }];
            docTitle = next.title || buffer.title;
            lastSerialized = buffer.body;
            renderCards();
          }
        },
        unmount() {},
      };
    },
  },
};
