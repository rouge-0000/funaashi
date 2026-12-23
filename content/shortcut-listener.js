//
// Webページ上での Ctrl 2連打検知。
//
// これを有効化するには content_scripts で <all_urls> 相当のマッチが必要になり、
// 「最小権限・軽量」という基本原則と衝突する（全ページにスクリプトが注入され、
// インストール時の権限警告も大きくなる）。
// そのため初期実装では登録せず、Chrome標準コマンド（Alt+M）で起動する。
// 需要が確認できたら、optional_host_permissions でユーザーが明示的に許可した
// サイトだけに動的登録する方式を検討する。
//
// 参考実装（未使用）:
// let lastCtrlAt = 0;
// window.addEventListener("keydown", (e) => {
// if (e.key!== "Control" || e.repeat) return;
// const now = Date.now();
// if (now - lastCtrlAt < 350) {
// chrome.runtime.sendMessage({ type: "ctrl-double-tap"});
// lastCtrlAt = 0;
//} else {
// lastCtrlAt = now;
//}
//}, { passive: true});
