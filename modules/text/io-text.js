// テキスト系ファイルの入出力
// 読込: BOM / UTF-8 / Shift_JIS を吸収する。書出: UTF-8 統一。

export function splitFileName(name) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return { title: name, extension: ".txt" };
  return { title: name.slice(0, dot), extension: name.slice(dot).toLowerCase() };
}

export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  // UTF-8 BOM
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  // UTF-16 LE / BE BOM
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder("utf-16le").decode(bytes);
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder("utf-16be").decode(bytes);
  }
  try {
    // 厳密なUTF-8として読めるか試す
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    // ダメなら Shift_JIS として読む（日本語テキストファイル対策）
    return new TextDecoder("shift-jis").decode(bytes);
  }
}

export function encodeText(body) {
  return new TextEncoder().encode(body); // UTF-8
}

export function textStats(body) {
  return {
    chars: [...body].length,
    lines: body === "" ? 0 : body.split("\n").length,
    bytes: encodeText(body).length,
  };
}

/** File / FileSystemFileHandle のどちらからでも読み込む。 */
export async function readFileLike(file) {
  const buffer = await file.arrayBuffer();
  const { title, extension } = splitFileName(file.name);
  return { title, extension, body: decodeText(buffer), fileName: file.name };
}

export async function writeToHandle(handle, body) {
  const writable = await handle.createWritable();
  await writable.write(encodeText(body));
  await writable.close();
}

/** File System Access API が使えない環境向けのダウンロード保存。 */
export function downloadText(fileName, body) {
  const blob = new Blob([encodeText(body)], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
