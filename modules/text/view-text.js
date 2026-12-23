// プレーンテキストモジュール（初期実装）
// 共通インターフェース: io.decode / io.encode / view.mount / view.unmount
// 本文は常に textarea の value として扱う（innerHTML に入れない＝XSS対策）。

import { decodeText, encodeText } from "./io-text.js";

export const textModule = {
  id: "text",
  label: "テキスト",
  shortLabel: "文",
  implemented: true,
  extensions: [
    ".txt", ".md", ".csv", ".tsv", ".json", ".js", ".ts", ".py",
    ".html", ".css", ".xml", ".yaml", ".yml", ".log", ".ini",
  ],
  io: {
    decode: (buffer) => decodeText(buffer),
    encode: (body) => encodeText(body),
  },
  view: {
    // シェル側が用意した textarea をそのまま使う（フラットな編集領域）
    mount(el, { body, onInput, onKeydown }) {
      el.value = body;
      el.addEventListener("input", onInput);
      el.addEventListener("keydown", onKeydown);
      this._cleanup = () => {
        el.removeEventListener("input", onInput);
        el.removeEventListener("keydown", onKeydown);
      };
    },
    unmount() {
      this._cleanup?.();
    },
  },
};

export const EXTENSION_CHOICES = [
  ".txt", ".md", ".csv", ".tsv", ".json", ".js", ".ts", ".py",
  ".html", ".css", ".xml", ".yaml", ".log", ".template",
];
