// Markdownモード（仕様6-3）
// 編集と軽量プレビューの切替。プレビューはDOM生成のみで描画し、
// innerHTMLに本文を入れない（XSS対策）。リンクは安全なURLだけ有効化する。

import { decodeText, encodeText } from "../text/io-text.js";
import { parseMarkdown, isSafeUrl } from "./markdown.js";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function renderInline(parent, children) {
  for (const node of children ?? []) {
    if (node.type === "text") {
      parent.appendChild(document.createTextNode(node.text));
    } else if (node.type === "code") {
      parent.appendChild(el("code", null, node.text));
    } else if (node.type === "strong" || node.type === "em") {
      const wrap = el(node.type === "strong" ? "strong" : "em");
      renderInline(wrap, node.children);
      parent.appendChild(wrap);
    } else if (node.type === "link" && isSafeUrl(node.href)) {
      const a = el("a");
      a.href = node.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      renderInline(a, node.children);
      parent.appendChild(a);
    } else if (node.type === "image" && isSafeUrl(node.src)) {
      const img = el("img");
      img.src = node.src;
      img.alt = node.alt ?? "";
      img.loading = "lazy";
      parent.appendChild(img);
    } else if (node.children) {
      renderInline(parent, node.children);
    } else if (node.text) {
      parent.appendChild(document.createTextNode(node.text));
    }
  }
}

export function renderMarkdownPreview(container, source) {
  container.replaceChildren();
  const root = el("div", "md-preview");
  for (const block of parseMarkdown(source)) {
    if (block.type === "heading") {
      const h = el(`h${Math.min(6, Math.max(1, block.level))}`);
      renderInline(h, block.children);
      root.appendChild(h);
    } else if (block.type === "paragraph") {
      const p = el("p");
      renderInline(p, block.children);
      root.appendChild(p);
    } else if (block.type === "list") {
      const list = el(block.ordered ? "ol" : "ul");
      for (const item of block.items) {
        const li = el("li");
        renderInline(li, item);
        list.appendChild(li);
      }
      root.appendChild(list);
    } else if (block.type === "blockquote") {
      const q = el("blockquote");
      renderInline(q, block.children);
      root.appendChild(q);
    } else if (block.type === "code") {
      const pre = el("pre");
      pre.appendChild(el("code", null, block.text));
      root.appendChild(pre);
    } else if (block.type === "hr") {
      root.appendChild(el("hr"));
    } else if (block.type === "table") {
      const table = el("table");
      const thead = el("thead");
      const headRow = el("tr");
      for (const cell of block.header) {
        const th = el("th");
        renderInline(th, cell);
        headRow.appendChild(th);
      }
      thead.appendChild(headRow);
      table.appendChild(thead);
      const tbody = el("tbody");
      for (const row of block.rows) {
        const tr = el("tr");
        for (const cell of row) {
          const td = el("td");
          renderInline(td, cell);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      root.appendChild(table);
    }
  }
  if (!root.childNodes.length) {
    root.appendChild(el("p", "tree-hint", "プレビューする内容がありません。"));
  }
  container.appendChild(root);
}

export const markdownModule = {
  id: "markdown",
  label: "Markdown",
  shortLabel: "Md",
  implemented: true,
  extensions: [".md", ".markdown"],
  io: { decode: (buf) => decodeText(buf), encode: (body) => encodeText(body) },
  view: {
    mount(ctx) {
      const { buffer, toolbar } = ctx;
      let preview = buffer.modeState.markdownPreview ?? false;
      const btnEdit = el("button", "panel-btn", "編集");
      const btnPreview = el("button", "panel-btn", "プレビュー");
      const btnCopyMd = el("button", "panel-btn", "Markdownをコピー");
      toolbar.append(btnEdit, btnPreview, btnCopyMd);

      function apply() {
        btnEdit.setAttribute("aria-pressed", String(!preview));
        btnPreview.setAttribute("aria-pressed", String(preview));
        buffer.modeState.markdownPreview = preview;
        if (preview) {
          ctx.setLayout({ editor: false, view: true });
          renderMarkdownPreview(ctx.view, buffer.body);
        } else {
          ctx.setLayout({ editor: true, view: false });
        }
      }
      btnEdit.addEventListener("click", () => { preview = false; apply(); ctx.editor.focus(); });
      btnPreview.addEventListener("click", () => { preview = true; apply(); });
      btnCopyMd.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(buffer.body);
          ctx.toast("Markdownをコピーしました（Notion等へ貼り付け可）");
        } catch {
          ctx.toast("コピーできませんでした");
        }
      });
      apply();
      return {
        update() { if (preview) renderMarkdownPreview(ctx.view, buffer.body); },
        unmount() {},
      };
    },
  },
};
