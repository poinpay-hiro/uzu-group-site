# uzu-group-site

UZUグループ（UZU株式会社）公式サイト（uzu-group.com）。日本語トップ1ページ＋うず食堂の英語ページ（`/en/uzu-shokudo`）の静的サイト。

- 店舗データ: `data/stores.json`（掲載順＝配列の順）／サイト共通: `data/site.json`
- 英語ページ: `data/pages-en.json`（営業時間は `stores.json` の `openingHours` を `lib/hours.js` で表記）
- 写真・ロゴ: `assets/stores/<店ID>/`
- ビルド: `node build.js` → `dist/`（Vercel も同じコマンドで生成）
- 検品: `npm run verify`
- 作業ルールは `CLAUDE.md`
