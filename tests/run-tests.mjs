// ロジック単体テスト（Nodeで実行: node tests/run-tests.mjs）
// ブラウザAPIに依存しない純粋ロジックだけを対象にする。

import assert from "node:assert/strict";
import { HistoryManager } from "../core/history-manager.js";
import { BufferManager } from "../core/buffers.js";
import { planRestore, saveSession, loadSession } from "../core/handle-store.js";
import {
  computeFoldRanges, extractIdentifiers, renameIdentifier,
  trailingFullwidthSpaceRanges, foldDisplayText,
} from "../modules/text/coding-mode/coding.js";
import { parseMarkdown, isSafeUrl } from "../modules/markdown/markdown.js";
import { parseDelimited, serializeDelimited, detectDelimiter } from "../modules/csv-table/csv.js";
import { serializeStickyHtml, parseStickyHtml, escapeHtml } from "../modules/sticky-html/sticky.js";
import {
  extractVariables, renderTemplate, makePlaceholder, generateFromTable,
} from "../modules/template/template.js";
import { decodeText, splitFileName } from "../modules/text/io-text.js";
import { canSwitchMode, looksLikeDelimited, normalizeMode } from "../core/mode-rules.js";
import { classifyDropEntries, planDrop, isFileDrag } from "../core/drop-target.js";

let passed = 0;
function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => { passed++; console.log(`ok - ${name}`); })
    .catch((err) => { console.error(`FAIL - ${name}`); throw err; });
}

await test("履歴: Enterリング30回と10回ごとの自動保存", () => {
  let autosaves = 0;
  const h = new HistoryManager({ onAutosave: () => autosaves++ });
  for (let i = 1; i <= 35; i++) h.onEnter(`line${i}`);
  assert.equal(h.ring.length, 30);
  assert.equal(autosaves, 3);
  assert.equal(h.undo("line35 plus"), "line35");
  assert.equal(h.redo(), "line35 plus");
});

await test("バッファ: 切替で本文とdirtyを保持、並び替え", () => {
  const bm = new BufferManager({});
  const a = bm.create({ title: "A", body: "aaa", mode: "text" }, { activate: true });
  const b = bm.create({ title: "B", body: "bbb", mode: "csv" });
  bm.update(a, { body: "aaa edited" });
  bm.switchTo(b.id);
  assert.equal(bm.active.title, "B");
  assert.equal(a.dirty, true);
  bm.goBack();
  assert.equal(bm.active.body, "aaa edited");
  bm.move(b.id, a.id, "before");
  assert.deepEqual(bm.buffers.map((x) => x.title), ["B", "A"]);
});

await test("文字コード: Shift_JISとBOM付きUTF-8", () => {
  const sjis = new Uint8Array([0x82, 0xa0, 0x82, 0xa2]); // あい
  assert.equal(decodeText(sjis.buffer), "あい");
  assert.equal(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x61]).buffer), "a");
  assert.deepEqual(splitFileName("メモ.md"), { title: "メモ", extension: ".md" });
});

await test("コーディング: 折りたたみ範囲と表示", () => {
  const lines = ["function f() {", "  if (x) {", "    go();", "  }", "}", "tail"];
  const ranges = computeFoldRanges(lines);
  // インデントベースのため、閉じ括弧の行は範囲に含めない
  assert.ok(ranges.some((r) => r.start === 0 && r.end === 3));
  assert.ok(ranges.some((r) => r.start === 1 && r.end === 2));
  const { text, lineMap } = foldDisplayText(lines.join("\n"), [0]);
  assert.deepEqual(lineMap, [0, 4, 5]);
  assert.ok(text.includes("…"));
});

await test("コーディング: 識別子抽出と変数名変更", () => {
  const body = "const count = count + 1; function f() { return count; }";
  const vars = extractIdentifiers(body);
  assert.equal(vars[0].name, "count");
  assert.ok(!vars.some((v) => v.name === "const" || v.name === "function"));
  const renamed = renameIdentifier(body, "count", "total");
  assert.equal(renamed.count, 3);
  assert.ok(!renamed.body.includes("count"));
  assert.throws(() => renameIdentifier(body, "count", "1bad"));
});

await test("コーディング: 行末全角スペース", () => {
  assert.deepEqual(trailingFullwidthSpaceRanges("abc　　"), [{ start: 3, end: 5 }]);
  assert.deepEqual(trailingFullwidthSpaceRanges("a　b"), []);
});

await test("Markdown: 基本記法とXSS無効化", () => {
  const blocks = parseMarkdown("# 見出し\n\n**太字**と`code`\n\n- a\n- b\n\n```\n<script>alert(1)</script>\n```");
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[2].type, "list");
  assert.equal(blocks[3].type, "code");
  assert.ok(blocks[3].text.includes("<script>")); // コードとしてテキスト保持
  const evil = parseMarkdown("[x](javascript:alert(1)) と <script>alert(2)</script>");
  const flat = JSON.stringify(evil);
  assert.ok(!flat.includes('"type":"link"'));
  assert.equal(isSafeUrl("https://example.com"), true);
  assert.equal(isSafeUrl("javascript:alert(1)"), false);
  assert.equal(isSafeUrl("data:text/html,hi"), false);
  assert.equal(isSafeUrl("//evil.example"), false);
});

await test("CSV: 引用符・カンマ・改行セルの往復", () => {
  const rows = [["名前", "メモ"], ["鈴木", "a,b"], ["佐藤", '彼は"はい"と言った\n次の行']];
  const text = serializeDelimited(rows);
  assert.deepEqual(parseDelimited(text), rows);
  assert.deepEqual(parseDelimited("a\tb\n1\t2", "\t"), [["a", "b"], ["1", "2"]]);
  assert.equal(detectDelimiter(".tsv", "a\tb"), "\t");
  assert.equal(detectDelimiter(".csv", "a,b,c"), ",");
});

await test("付箋: HTML往復とエスケープ", () => {
  const cards = [
    { title: "買い物", body: "牛乳\n卵 <特売>" },
    { title: "<script>alert(1)</script>", body: "本文" },
  ];
  const html = serializeStickyHtml(cards, "メモ集");
  assert.ok(html.includes("sidebar-notepad:sticky"));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  const parsed = parseStickyHtml(html);
  assert.equal(parsed.recognized, true);
  assert.deepEqual(parsed.cards, cards);
  const foreign = parseStickyHtml("<html><head><title>T</title><script>x()</script></head><body><p>hi</p></body></html>");
  assert.equal(foreign.recognized, false);
  assert.ok(!foreign.cards[0].body.includes("x()"));
  assert.equal(escapeHtml("<a>"), "&lt;a&gt;");
});

await test("テンプレート: 変数化・置換・表差し込み", () => {
  assert.deepEqual(extractVariables("{{名前}}様 {{件名}} {{名前}}"), ["名前", "件名"]);
  assert.equal(renderTemplate("{{名前}}様", { 名前: "鈴木" }), "鈴木様");
  assert.equal(renderTemplate("{{名前}}様", {}), "{{名前}}様");
  assert.equal(makePlaceholder("鈴木様", 0, 2, "名前"), "{{名前}}様");
  const results = generateFromTable("{{名前}}様: {{金額}}円", "名前,金額\n鈴木,100\n佐藤,200");
  assert.deepEqual(results, ["鈴木様: 100円", "佐藤様: 200円"]);
});

await test("復元計画: セッションと下書きの対応付け", () => {
  const entries = [
    { fileName: "a.txt", relativePath: "root/a.txt" },
    { fileName: "b.md", relativePath: null },
  ];
  const drafts = [
    { fileName: "a.txt", relativePath: "root/a.txt", body: "draft-a" },
    { fileName: null, relativePath: null, body: "orphan" },
  ];
  const plan = planRestore(entries, drafts);
  assert.equal(plan[0].draft.body, "draft-a");
  assert.equal(plan[1].draft, null);
  assert.equal(plan[2].entry, null);
  assert.equal(plan[2].draft.body, "orphan");
});

await test("ハンドル保存: IndexedDBが無い環境でも落ちない", async () => {
  assert.equal(await saveSession({ rootDirHandle: null, entries: [] }), false);
  assert.equal(await loadSession(), null);
});

await test("モード移行: 自由・表の制限・付箋保留", () => {
  const essay = "今日は買い物に行った。\n牛乳と卵を買った。\n明日も行く。";
  // 文・コード・Markdown・雛形は自由
  for (const to of ["text", "code", "markdown", "template"]) {
    assert.equal(canSwitchMode({ to, body: essay, extension: ".txt" }).ok, true);
  }
  // 区切りのない複数行の文章は表にできない（1列になるため）
  const verdict = canSwitchMode({ to: "csv", body: essay, extension: ".txt" });
  assert.equal(verdict.ok, false);
  assert.ok(verdict.reason.includes("1列"));
  // CSV/TSVとして解釈できる本文、空、1行、拡張子が表形式なら可
  assert.equal(canSwitchMode({ to: "csv", body: "名前,金額\n鈴木,100", extension: ".txt" }).ok, true);
  assert.equal(canSwitchMode({ to: "csv", body: "名前\t金額\n鈴木\t100", extension: ".txt" }).ok, true);
  assert.equal(canSwitchMode({ to: "csv", body: "", extension: ".txt" }).ok, true);
  assert.equal(canSwitchMode({ to: "csv", body: "1行だけのメモ", extension: ".txt" }).ok, true);
  assert.equal(canSwitchMode({ to: "csv", body: essay, extension: ".csv" }).ok, true);
  // 引用符の中のカンマは区切りとして数えない
  assert.equal(looksLikeDelimited('"a,b"\n"c,d"\n"e,f"', ".txt"), false);
  // 付箋は保留中、LaTeXは未実装で選べない
  assert.equal(canSwitchMode({ to: "sticky", body: "", extension: ".txt" }).ok, false);
  assert.ok(canSwitchMode({ to: "sticky", body: "", extension: ".txt" }).reason.includes("保留中"));
  assert.equal(canSwitchMode({ to: "latex", body: "", extension: ".txt" }).ok, false);
  // 付箋で保存されていたバッファは本文を変えずに安全なモードへ
  assert.equal(normalizeMode("sticky", ".html"), "code");
  assert.equal(normalizeMode("sticky", ".txt"), "text");
  assert.equal(normalizeMode("markdown", ".md"), "markdown");
});

await test("ドロップ判定: ファイルは開く・フォルダはツリー", () => {
  const mixed = [
    { kind: "file", name: "a.txt" },
    { kind: "directory", name: "docs" },
    { kind: "file", name: "b.md" },
    { kind: "directory", name: "other" },
    { kind: "string", name: "text" },
  ];
  const classified = classifyDropEntries(mixed);
  assert.deepEqual(classified.files.map((f) => f.name), ["a.txt", "b.md"]);
  assert.deepEqual(classified.directories.map((d) => d.name), ["docs", "other"]);
  assert.equal(classified.unknown.length, 1);
  const plan = planDrop(mixed);
  assert.equal(plan.filesToOpen.length, 2);
  assert.equal(plan.folderToShow.name, "docs"); // ツリーは先頭のフォルダだけ
  assert.equal(plan.extraFolderCount, 1);
  assert.equal(plan.unknownCount, 1);
  // ファイルだけ／フォルダだけ／空でも壊れない
  assert.equal(planDrop([{ kind: "file", name: "a.txt" }]).folderToShow, null);
  assert.equal(planDrop([{ kind: "directory", name: "docs" }]).filesToOpen.length, 0);
  assert.equal(planDrop([]).extraFolderCount, 0);
  assert.equal(planDrop(null).filesToOpen.length, 0);
  // 内部の並び替えドラッグ（text/plain）と区別する
  assert.equal(isFileDrag(["Files"]), true);
  assert.equal(isFileDrag(["text/plain"]), false);
  assert.equal(isFileDrag(undefined), false);
});

console.log(`\n全${passed}件パス`);
