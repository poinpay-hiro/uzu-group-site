// build.js — UZUグループ公式サイト（1ページ）を data/*.json から dist/ に生成する。
// Node 標準ライブラリのみ。店舗データは data/stores.json に集約し、店・写真を足すときはデータだけ直す（CLAUDE.md §0）。
// データに不備があれば build を止める（推測で埋めない）。
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const DATA = path.join(ROOT, "data");
const ASSETS = path.join(ROOT, "assets");
const DIST = path.join(ROOT, "dist");

const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fail = (msg) => { console.error(`✗ build 中止: ${msg}`); process.exit(1); };

// 表示用の電話（例 080-7600-0703）→ tel: 用の +81 形式（例 +818076000703）
function tel81(phone) {
  const digits = phone.replace(/-/g, "");
  return "+81" + digits.slice(1);
}

// 画像の実寸（PNG/JPEG）。width/height 属性に使い、実寸より大きく表示しない。
function readImageSize(file) {
  const b = fs.readFileSync(file);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker === 0xff) { i++; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  }
  fail(`画像の寸法を読めません: ${path.relative(ROOT, file)}`);
}

// 「東京都墨田区文花2-10-2」→ 都道府県／市区町村／それ以降（JSON-LD の PostalAddress 用）
function splitAddress(a) {
  const m = a.match(/^(東京都|北海道|(?:京都|大阪)府|.{2,3}県)(.+?[区市町村])(.+)$/);
  return m ? { addressRegion: m[1], addressLocality: m[2], streetAddress: m[3] } : { streetAddress: a };
}

const site = readJSON("site.json");
for (const k of ["title", "description", "heading", "lead", "company"]) if (!site[k]) fail(`site.json の ${k} が空です`);

const STORE_TYPES = ["Restaurant", "CafeOrCoffeeShop"];
const seen = new Set();
const stores = readJSON("stores.json").map((s, i) => {
  const where = `stores.json[${i}]`;
  if (!/^[a-z0-9-]+$/.test(s.id || "")) fail(`${where} の id が不正です`);
  if (seen.has(s.id)) fail(`${where} の id「${s.id}」が重複しています`);
  seen.add(s.id);
  for (const k of ["name", "address", "closed", "phone", "mapUrl"]) if (!s[k]) fail(`${where}（${s.id}）の ${k} が空です`);
  if (!STORE_TYPES.includes(s.type)) fail(`${where}（${s.id}）の type は ${STORE_TYPES.join(" / ")} のどれか`);
  if (!Array.isArray(s.hours) || !s.hours.length || s.hours.some((h) => !h)) fail(`${where}（${s.id}）の hours は空でない文字列の配列`);
  if (!/^0\d{1,4}-\d{1,4}-\d{4}$/.test(s.phone)) fail(`${where}（${s.id}）の phone は 080-1234-5678 の形`);
  if (!s.mapUrl.startsWith("https://www.google.com/maps/")) fail(`${where}（${s.id}）の mapUrl は https://www.google.com/maps/ で始まる`);
  const out = { ...s, tel: tel81(s.phone) };
  for (const key of ["photo", "logo"]) {
    if (!s[key]) continue;
    const file = path.join(ASSETS, "stores", s.id, s[key].file || "");
    if (!s[key].file || !fs.existsSync(file)) fail(`${where}（${s.id}）の ${key} の画像がありません: assets/stores/${s.id}/${s[key].file}`);
    if (!s[key].alt) fail(`${where}（${s.id}）の ${key}.alt が空です`);
    out[key] = { ...s[key], src: `/assets/stores/${s.id}/${s[key].file}`, ...readImageSize(file) };
  }
  return out;
});

// ---- JSON-LD（事実のみ：店名・住所・電話・地図） ----
const jsonLd = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: site.company,
  alternateName: site.heading,
  description: site.description,
  subOrganization: stores.map((s) => ({
    "@type": s.type,
    name: s.name,
    address: { "@type": "PostalAddress", addressCountry: "JP", ...splitAddress(s.address) },
    telephone: s.tel,
    hasMap: s.mapUrl,
  })),
};

// ---- HTML ----
function storeHtml(s) {
  const logo = s.logo ? `\n      <img class="logo" src="${esc(s.logo.src)}" width="${s.logo.width}" height="${s.logo.height}" alt="${esc(s.logo.alt)}">` : "";
  const photo = s.photo ? `\n    <img class="photo" src="${esc(s.photo.src)}" width="${s.photo.width}" height="${s.photo.height}" alt="${esc(s.photo.alt)}" loading="lazy">` : "";
  const lead = s.lead ? `\n    <p class="lead">${esc(s.lead)}</p>` : "";
  const note = s.hoursNote ? `<br><span class="note">※${esc(s.hoursNote)}</span>` : "";
  return `
  <article class="store" id="${esc(s.id)}">
    <header>${logo}
      <h2>${esc(s.name)}</h2>
    </header>${photo}${lead}
    <dl>
      <dt>住所</dt><dd>${esc(s.address)}</dd>
      <dt>営業時間</dt><dd>${s.hours.map(esc).join("<br>")}${note}</dd>
      <dt>定休日</dt><dd>${esc(s.closed)}</dd>
      <dt>電話</dt><dd><a href="tel:${esc(s.tel)}" data-ev="phone_click" data-store="${esc(s.id)}">${esc(s.phone)}</a></dd>
    </dl>
    <a class="map-btn" href="${esc(s.mapUrl)}" target="_blank" rel="noopener" data-ev="map_click" data-store="${esc(s.id)}">Googleマップで見る</a>
  </article>`;
}

const CSS = `
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:#111;font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","Hiragino Kaku Gothic ProN","Noto Sans JP",Meiryo,sans-serif;line-height:1.7}
.wrap{max-width:640px;margin:0 auto;padding:0 16px}
.site-head{padding:40px 0 24px;border-bottom:1px solid #e5e5e5}
h1{margin:0;font-size:2rem;letter-spacing:.12em;font-weight:800}
.site-lead{margin:8px 0 0;font-size:1rem}
.store{padding:28px 0;border-bottom:1px solid #e5e5e5}
.store header{margin-bottom:12px}
.logo{display:block;width:180px;max-width:100%;height:auto;margin:0 0 8px}
h2{margin:0;font-size:1.35rem;line-height:1.4}
.photo{display:block;width:100%;max-width:280px;height:auto;margin:0 0 12px;border-radius:6px}
.lead{margin:0 0 12px}
dl{display:grid;grid-template-columns:5.5em 1fr;gap:6px 8px;margin:0 0 16px}
dt{font-weight:700;color:#444}
dd{margin:0;overflow-wrap:anywhere}
.note{font-size:.9em;color:#444}
a{color:#111}
.map-btn{display:block;text-align:center;padding:12px 16px;background:#111;color:#fff;text-decoration:none;border-radius:6px;font-weight:700}
.map-btn:focus-visible,a:focus-visible{outline:3px solid #888;outline-offset:2px}
.site-foot{padding:24px 0 40px;font-size:.9rem;color:#444}
@media (min-width:600px){.map-btn{display:inline-block}}
`.trim();

const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(site.title)}</title>
<meta name="description" content="${esc(site.description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(site.title)}">
<meta property="og:description" content="${esc(site.description)}">
<meta property="og:locale" content="ja_JP">
<style>${CSS}</style>
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>
<script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};</script>
<script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<div class="wrap">
<header class="site-head">
  <h1>${esc(site.heading)}</h1>
  <p class="site-lead">${esc(site.lead)}</p>
</header>
<main>${stores.map(storeHtml).join("")}
</main>
<footer class="site-foot">${esc(site.company)}</footer>
</div>
<script>document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("[data-ev]");if(a)window.va("event",{name:a.getAttribute("data-ev"),data:{store:a.getAttribute("data-store")}})});</script>
</body>
</html>
`;

// ---- 出力 ----
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
fs.writeFileSync(path.join(DIST, "index.html"), html);
fs.cpSync(ASSETS, path.join(DIST, "assets"), { recursive: true, filter: (src) => path.basename(src) !== ".DS_Store" });
console.log(`✓ build 完了: dist/index.html（${stores.length}店）`);
