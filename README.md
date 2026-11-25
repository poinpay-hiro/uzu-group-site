# uzu-group-site

UZUグループ（UZU株式会社）公式サイト（uzu-group.com）。日本語・1ページの静的サイト。

- 店舗データ: `data/stores.json`（掲載順＝配列の順）／サイト共通: `data/site.json`
- 写真・ロゴ: `assets/stores/<店ID>/`
- ビルド: `node build.js` → `dist/`（Vercel も同じコマンドで生成）
- 検品: `npm run verify`
- 作業ルールは `CLAUDE.md`
