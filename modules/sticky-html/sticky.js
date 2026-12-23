// 付箋HTMLのシリアライズ・パース（ロジックのみ、DOM非依存）
// 保存形式はブラウザでそのまま開けるHTML文書。マーカーコメントで自形式を識別し、
// カードのタイトル・本文は必ずエスケープして埋め込む（XSS対策）。

export const STICKY_MARKER = "<!-- sidebar-notepad:sticky v1 -->";

const ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function unescapeHtml(text) {
  // 1パスで置換するので &amp;lt; は &lt; になり、二重に解除されない
  return String(text ?? "").replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g,
    (whole, hex, dec, name) => {
      if (hex !== undefined) return String.fromCodePoint(parseInt(hex, 16));
      if (dec !== undefined) return String.fromCodePoint(parseInt(dec, 10));
      return { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name] ?? whole;
    },
  );
}

const STICKY_CSS = [
  "body{margin:0;padding:16px;background:#fff;color:#111;",
  'font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}',
  ".sn-board-title{font-size:18px;margin:0 0 12px}",
  ".sn-board{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}",
  ".sn-card{border:1px solid #999;background:#fff;padding:10px 12px;min-height:80px}",
  ".sn-card-title{font-size:14px;margin:0 0 6px;padding-bottom:6px;border-bottom:1px solid #ccc}",
  ".sn-card-body{font-size:13px;line-height:1.6;white-space:pre-wrap;word-break:break-word}",
].join("\n");

/**
 * カード配列 [{title, body}] を、ブラウザで開けるHTML文書文字列にする。
 */
export function serializeStickyHtml(cards, title) {
  const docTitle = String(title ?? "");
  const cardHtml = (cards ?? [])
    .map((card) =>
      [
        '<article class="sn-card">',
        `<h2 class="sn-card-title">${escapeHtml(card?.title)}</h2>`,
        `<div class="sn-card-body">${escapeHtml(card?.body)}</div>`,
        "</article>",
      ].join("\n"),
    )
    .join("\n");

  return [
    "<!DOCTYPE html>",
    STICKY_MARKER,
    '<html lang="ja">',
    "<head>",
    '<meta charset="utf-8">',
    `<title>${escapeHtml(docTitle)}</title>`,
    `<style>\n${STICKY_CSS}\n</style>`,
    "</head>",
    "<body>",
    ...(docTitle !== ""
      ? [`<h1 class="sn-board-title">${escapeHtml(docTitle)}</h1>`]
      : []),
    '<main class="sn-board">',
    cardHtml,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * HTML文字列から付箋カードを復元する。
 * マーカーがあれば自形式としてカードを復元し recognized:true。
 * 無ければ recognized:false で、script/style の中身を除きタグを剥がした
 * テキストを1枚のカードとして返す。
 */
export function parseStickyHtml(html) {
  const src = String(html ?? "");
  const title = extractTitle(src);

  if (src.includes(STICKY_MARKER)) {
    const cards = [];
    const cardRe =
      /<article class="sn-card">\s*<h2 class="sn-card-title">([\s\S]*?)<\/h2>\s*<div class="sn-card-body">([\s\S]*?)<\/div>\s*<\/article>/g;
    for (const match of src.matchAll(cardRe)) {
      cards.push({
        title: unescapeHtml(match[1]),
        body: unescapeHtml(match[2]),
      });
    }
    return { title, cards, recognized: true };
  }

  return {
    title,
    cards: [{ title: "", body: htmlToText(src) }],
    recognized: false,
  };
}

function extractTitle(src) {
  const match = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? unescapeHtml(match[1]) : "";
}

function htmlToText(src) {
  const withoutHidden = src
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, "");
  const withBreaks = withoutHidden
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|article|section|main|blockquote)>/gi, "\n");
  const text = unescapeHtml(withBreaks.replace(/<[^>]*>/g, ""));
  return text
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
