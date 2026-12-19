# DRIVE LOG

iPhone 向けのドライブ記録アプリ（PWA）です。ビルド不要の静的ファイルのみで動きます。

## 公開（GitHub Pages）
1. このフォルダの中身をリポジトリ直下に置いて push
2. Settings → Pages → Branch: `main` / `/ (root)` → Save
3. 表示された `https://<ユーザー名>.github.io/<リポジトリ名>/` を iPhone の Safari で開き、共有 → 「ホーム画面に追加」

※ 位置情報・モーションセンサーは HTTPS でのみ動作します（GitHub Pages は HTTPS）。

## 構成
- `index.html` / `css/` / `js/` / `img/` / `fonts/` … アプリ本体
- `sw.js` … オフライン用キャッシュ（更新時は `CACHE` の版数を上げる）
- `src/*.dc.html` … デザイン原本、`build/build.py` … 原本から `js/templates.js` と `css/screens.css` を生成
