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

const H = require("./lib/hours");
const { thanksPage } = require("./lib/thanks");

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
for (const k of ["title", "description", "heading", "lead", "company", "baseUrl"]) if (!site[k]) fail(`site.json の ${k} が空です`);
if (!/^https:\/\/[^/]+$/.test(site.baseUrl)) fail("site.json の baseUrl は https://ホスト名（末尾 / なし）");

const STORE_TYPES = ["Restaurant", "CafeOrCoffeeShop"];
const seen = new Set();
const stores = readJSON("stores.json").map((s, i) => {
  const where = `stores.json[${i}]`;
  if (!/^[a-z0-9-]+$/.test(s.id || "")) fail(`${where} の id が不正です`);
  if (seen.has(s.id)) fail(`${where} の id「${s.id}」が重複しています`);
  seen.add(s.id);
  for (const k of ["name", "address", "phone", "mapUrl"]) if (!s[k]) fail(`${where}（${s.id}）の ${k} が空です`);
  if (!STORE_TYPES.includes(s.type)) fail(`${where}（${s.id}）の type は ${STORE_TYPES.join(" / ")} のどれか`);
  // 営業時間は「文字列の hours＋closed」か「構造化の openingHours」のどちらか一方（openingHours なら日本語表記は lib/hours.js が作る）
  let hours = s.hours, closed = s.closed;
  if (s.openingHours) {
    if (s.hours || s.closed) fail(`${where}（${s.id}）は openingHours と hours/closed を両方持てません（二重管理になる）`);
    const err = H.validate(s.openingHours);
    if (err) fail(`${where}（${s.id}）: ${err}`);
    hours = H.jaLines(s.openingHours);
    closed = H.jaClosed(s.openingHours);
  }
  if (!Array.isArray(hours) || !hours.length || hours.some((h) => !h)) fail(`${where}（${s.id}）の hours は空でない文字列の配列`);
  if (!closed) fail(`${where}（${s.id}）の closed が空です`);
  if (!/^0\d{1,4}-\d{1,4}-\d{4}$/.test(s.phone)) fail(`${where}（${s.id}）の phone は 080-1234-5678 の形`);
  if (!s.mapUrl.startsWith("https://www.google.com/maps/")) fail(`${where}（${s.id}）の mapUrl は https://www.google.com/maps/ で始まる`);
  const out = { ...s, hours, closed, tel: tel81(s.phone) };
  for (const key of ["photo", "logo"]) {
    if (!s[key]) continue;
    const file = path.join(ASSETS, "stores", s.id, s[key].file || "");
    if (!s[key].file || !fs.existsSync(file)) fail(`${where}（${s.id}）の ${key} の画像がありません: assets/stores/${s.id}/${s[key].file}`);
    if (!s[key].alt) fail(`${where}（${s.id}）の ${key}.alt が空です`);
    out[key] = { ...s[key], src: `/assets/stores/${s.id}/${s[key].file}`, ...readImageSize(file) };
  }
  return out;
});

// ---- 英語ページ（data/pages-en.json・2026-11-26 ops id=49）----
// 文言は azuma-terrace の /en/uzu-shokudo（コミット 459f1d1 時点）と同一。住所(英)・営業時間・電話・地図は stores.json から出す（二重に持たない）。
// azuma-terrace 側との違い: 検索に出す（noindex なし）・canonical は自分自身・計測は map_click/phone_click＋store＋position。
const pagesEn = readJSON("pages-en.json").map((p, i) => {
  const where = `pages-en.json[${i}]`;
  if (!/^en\/[a-z0-9-]+$/.test(p.path || "")) fail(`${where} の path は en/xxx の形`);
  const store = stores.find((s) => s.id === p.storeId);
  if (!store) fail(`${where} の storeId が stores.json にありません: ${p.storeId}`);
  if (!store.openingHours) fail(`${where}: 店 ${store.id} に openingHours（構造化の営業時間）がありません`);
  if (!store.addressEn) fail(`${where}: 店 ${store.id} に addressEn がありません`);
  for (const k of ["title", "description", "name", "tagline", "orderNote", "nearStation"]) if (!p[k]) fail(`${where} の ${k} が空です`);
  if (!p.jaLink || !p.jaLink.label || p.jaLink.url !== "/") fail(`${where} の jaLink は label と url "/"（日本語トップ）が必要です`);
  if (!p.storeLink || !p.storeLink.label) fail(`${where} の storeLink.label（トップ側の英語リンク文言）が空です`);
  const placeId = (store.mapUrl.match(/[?&]query_place_id=([^&]+)/) || [])[1];
  if (!placeId) fail(`${where}: stores.json の mapUrl に query_place_id がありません（道順ボタンを組み立てられない）`);
  const img = (file) => {
    const abs = path.join(ASSETS, "stores", store.id, file || "");
    if (!file || !fs.existsSync(abs)) fail(`${where} の画像がありません: assets/stores/${store.id}/${file}`);
    return { src: `/assets/stores/${store.id}/${file}`, ...readImageSize(abs) };
  };
  const dishes = (list, key) => {
    if (!Array.isArray(list) || !list.length) fail(`${where} の ${key} は空でない配列`);
    return list.map((d) => { if (!d.name) fail(`${where} の ${key} に name の無い料理があります`); return { ...d, img: img(d.image) }; });
  };
  return {
    ...p,
    store,
    url: `${site.baseUrl}/${p.path}`,
    file: `${p.path}.html`,
    logoImg: p.logo ? img(p.logo) : null,
    exteriorImg: p.exterior ? img(p.exterior.image) : null,
    mainDishes: dishes(p.mainDishes, "mainDishes"),
    moreDishes: dishes(p.moreDishes, "moreDishes"),
    directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${p.name.split(" ").map(encodeURIComponent).join("+")}&destination_place_id=${placeId}`,
  };
});
const enPageOf = (storeId) => pagesEn.find((p) => p.storeId === storeId);

// ---- 英語ページの値段入りメニュー（data/menu-en.json・オーナー決定 2026-12-09）----
// 値段はこのファイルだけ直せば変わる。税込は税抜×1.1 の切り捨てと一致しなければ build を止める（打ち間違い防止）。
// 写真は assets/stores/<店ID>/menu/sm/（表示用 252px＝表示84pxの3倍・撮影情報なし。作り方は scripts/menu-photos.mjs）。写真の無い品は枠を空けず文字だけ。
const menuEn = (() => {
  const m = readJSON("menu-en.json"), where = "menu-en.json";
  const page = pagesEn.find((p) => p.path === m.path);
  if (!page || page.storeId !== m.storeId) fail(`${where} の path・storeId が pages-en.json のページと合いません`);
  for (const k of ["title", "taxNote", "closingNote", "imageDir", "jumpLabel"]) if (!m[k]) fail(`${where} の ${k} が空です`);
  if (!Array.isArray(m.sections) || !m.sections.length) fail(`${where} の sections は空でない配列`);
  const price = (o, at) => {
    if (!Number.isInteger(o.price) || !Number.isInteger(o.priceExTax) || o.price !== Math.floor((o.priceExTax * 11) / 10)) fail(`${where} ${at}: 税込 ${o.price} が税抜 ${o.priceExTax} の10%込み（切り捨て）と合いません`);
  };
  m.sections.forEach((sec, si) => {
    if (!sec.title || !Array.isArray(sec.items) || !sec.items.length) fail(`${where} sections[${si}] に title と items が必要です`);
    sec.items.forEach((it, ii) => {
      const at = `sections[${si}].items[${ii}]`;
      if (!it.name && !it.note) fail(`${where} ${at} に name（品）か note（注記）が必要です`);
      price(it, at);
      if (it.image) {
        const abs = path.join(ASSETS, "stores", m.storeId, m.imageDir, it.image);
        if (!fs.existsSync(abs)) fail(`${where} ${at} の写真がありません: assets/stores/${m.storeId}/${m.imageDir}/${it.image}`);
        it.img = { src: `/assets/stores/${m.storeId}/${m.imageDir}/${it.image}`, ...readImageSize(abs) };
      }
    });
  });
  return m;
})();
const yen = (n) => `¥${n.toLocaleString("en-US")}`;
function menuHtml(m) {
  // 税抜を大きく、税込を同じ行に小さく添える（店内のタブレット・紙のメニューは税抜。税込は総額表示としてはっきり読める大きさ・濃さにする＝オーナー訂正 2026-12-09）
  const priceHtml = (o) => `<span class="mp">${yen(o.priceExTax)} <small class="inc">(${yen(o.price)} incl. tax)</small></span>`;
  const item = (it) => it.note
    ? `<li class="mnote">${esc(it.note)} +${priceHtml(it)}</li>`
    : `<li class="mi${it.img ? "" : " noimg"}">${it.img ? `<img src="${esc(it.img.src)}" width="${it.img.width}" height="${it.img.height}" alt="${esc(it.name)}" loading="lazy">` : ""}<div><b>${esc(it.name)}</b> <span class="ja" lang="ja" translate="no">${esc(it.ja || "")}</span>${it.desc ? `<span class="md">${esc(it.desc)}</span>` : ""}${priceHtml(it)}</div></li>`;
  return `<section class="menu">
  <h2 id="menu">${esc(m.title)}</h2>
  <p class="tax">${esc(m.taxNote)}</p>
  ${m.sections.map((sec) => `<h3>${esc(sec.title)}${sec.sub ? ` <small>(${esc(sec.sub)})</small>` : ""} <span class="ja" lang="ja" translate="no">${esc(sec.ja || "")}</span></h3>
  <ul>
    ${sec.items.map(item).join("\n    ")}
  </ul>`).join("\n  ")}
  <p class="more">${esc(m.closingNote)}</p>
  </section>`;
}

function pageEn(p) {
  const s = p.store;
  const telText = `+81 ${s.phone.slice(1)}`; // 表示: +81 80-7600-0703
  const figure = (d, cls) => `<figure class="${cls}"><img src="${esc(d.img.src)}" width="${d.img.width}" height="${d.img.height}" alt="${esc(d.name)}${d.note ? ` (${esc(d.note)})` : ""}"${cls === "dish big" ? "" : ' loading="lazy"'}><figcaption><b>${esc(d.name)}</b>${d.note ? `<span>${esc(d.note)}</span>` : ""}</figcaption></figure>`;
  const dirBtn = (pos) => `<a class="dir" href="${esc(p.directionsUrl)}" target="_blank" rel="noopener" data-ev="map_click" data-store="${esc(s.id)}" data-pos="${pos}">Get directions on Google Maps</a>`;
  const ogImage = `${site.baseUrl}${p.mainDishes[0].img.src}`;
  const ld = {
    "@context": "https://schema.org",
    "@type": "Restaurant",
    name: p.name,
    alternateName: s.name,
    url: p.url,
    image: ogImage,
    address: { "@type": "PostalAddress", streetAddress: s.addressEn, addressCountry: "JP" },
    telephone: s.tel,
    openingHoursSpecification: H.schemaSpec(s.openingHours),
    hasMap: s.mapUrl,
  };
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.title)}</title>
<meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${esc(p.url)}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(p.url)}">
<meta property="og:image" content="${esc(ogImage)}">
<meta name="twitter:card" content="summary">
<style>
*{box-sizing:border-box}
body{margin:0;background:#faf7f2;color:#2a2622;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{max-width:540px;margin:0 auto;padding:20px 16px 32px}
h1{font-size:2rem;line-height:1.15;margin:4px 0 6px;letter-spacing:.01em}
h2{font-size:1.15rem;margin:26px 0 10px}
.logo{display:block;width:180px;max-width:100%;height:auto;margin:0 0 10px}
.lang{float:right;display:inline-block;min-width:44px;min-height:44px;padding:10px 12px;margin:-10px -12px 0 8px;font-size:.9rem;line-height:24px;text-align:center;color:#5c544b}
.tag{margin:0 0 14px;color:#5c544b}
.dir{display:block;text-align:center;background:#1f6f43;color:#fff;text-decoration:none;font-weight:700;font-size:1.1rem;padding:15px 12px;border-radius:12px;margin:14px 0}
.dir:active{background:#185a36}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}
figure{margin:0}
figure img{display:block;width:100%;height:auto;border-radius:10px;background:#eee6da}
.dish img{aspect-ratio:1/1;object-fit:cover}
.dish.big{grid-column:1/-1;max-width:500px}
figcaption{font-size:.95rem;margin-top:5px;line-height:1.3}
figcaption span{display:block;font-size:.82rem;color:#5c544b}
.grid3 figcaption{font-size:.85rem}
.hours{border-collapse:collapse;width:100%}
.hours th,.hours td{text-align:left;padding:6px 0;border-bottom:1px solid #e4ddd2;vertical-align:top}
.hours th{font-weight:600;width:42%}
.qr{background:#fff;border:1px solid #e4ddd2;border-radius:10px;padding:10px 12px;margin:16px 0 0;font-weight:600}
.find{display:flex;gap:14px;align-items:flex-start}
.find figure{flex:0 0 42%;max-width:240px}
.find figcaption{font-size:.82rem;color:#5c544b}
.find p{margin:0 0 8px}
.tel{font-weight:700;font-size:1.1rem;color:#1f6f43}
.tomenu{margin:-6px 0 0}.tomenu a{display:inline-block;min-height:44px;padding:10px 0;font-weight:700;color:#1f6f43}
.menu h3{font-size:1.05rem;margin:22px 0 4px;padding-bottom:4px;border-bottom:2px solid #2a2622}
.menu small{font-size:.8rem;font-weight:400;color:#5c544b}
.menu .ja{display:inline-block;font-size:.82rem;font-weight:400;color:#5c544b}
.menu .tax{margin:0;color:#5c544b;font-size:.92rem}
.menu ul{list-style:none;margin:0;padding:0}
.menu .mi{display:flex;gap:12px;align-items:flex-start;padding:10px 0;border-bottom:1px solid #e4ddd2}
.menu .mi img{flex:0 0 84px;width:84px;height:84px;border-radius:8px;object-fit:cover;background:#eee6da}
.menu .mi div{min-width:0;flex:1}
.menu .md{display:block;font-size:.88rem;color:#5c544b;line-height:1.4;margin-top:2px}
.menu .mp{display:block;font-weight:700;margin-top:3px;white-space:nowrap}
.menu .mp .inc{font-size:.8125rem;font-weight:400;color:#2a2622}
.menu .mnote{padding:8px 0 8px 12px;border-bottom:1px solid #e4ddd2;font-size:.92rem;color:#5c544b}
.menu .mnote .mp{display:inline;margin:0;color:#2a2622}
.menu .more{margin:14px 0 0;font-size:.92rem;color:#5c544b}
</style>
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>
<script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};</script>
<script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<main>
  <a class="lang" href="${esc(p.jaLink.url)}" lang="ja" hreflang="ja" data-ev="ja_link_click" data-store="${esc(s.id)}" data-pos="en-top">${esc(p.jaLink.label)}</a>
  ${p.logoImg ? `<img class="logo" src="${esc(p.logoImg.src)}" width="${p.logoImg.width}" height="${p.logoImg.height}" alt="${esc(p.name)} logo">` : ""}
  <h1>${esc(p.name)}</h1>
  <p class="tag">${esc(p.tagline)}</p>
  ${p.path === menuEn.path ? `<p class="tomenu"><a href="#menu">${esc(menuEn.jumpLabel)}</a></p>` : ""}
  ${dirBtn("en-top")}
  <div class="grid">
    ${p.mainDishes.map((d, i) => figure(d, i === 0 ? "dish big" : "dish")).join("\n    ")}
  </div>
  <h2>More on the menu</h2>
  <div class="grid3">
    ${p.moreDishes.map((d) => figure(d, "dish")).join("\n    ")}
  </div>
  ${p.path === menuEn.path ? menuHtml(menuEn) : ""}
  <h2>Hours</h2>
  <table class="hours">
    ${H.enRows(s.openingHours).map((h) => `<tr><th>${esc(h.days)}</th><td>${esc(h.time)}</td></tr>`).join("\n    ")}
  </table>
  <p class="qr">${esc(p.orderNote)}</p>
  <h2>Find us</h2>
  <div class="find">
    ${p.exteriorImg ? `<figure><img src="${esc(p.exteriorImg.src)}" width="${p.exteriorImg.width}" height="${p.exteriorImg.height}" loading="lazy" alt="Entrance of ${esc(p.name)} with white UZU curtains"><figcaption>${esc(p.exterior.caption)}</figcaption></figure>` : ""}
    <div>
      <p>${esc(s.addressEn)}</p>
      <p>${esc(p.nearStation)}${p.trainAccess ? `<br>${esc(p.trainAccess)}` : ""}</p>
      <p><a class="tel" href="tel:${esc(s.tel)}" data-ev="phone_click" data-store="${esc(s.id)}" data-pos="en-find">${esc(telText)}</a></p>
    </div>
  </div>
  ${dirBtn("en-bottom")}
</main>
<script>document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("[data-ev]");if(a)window.va("event",{name:a.getAttribute("data-ev"),data:{store:a.getAttribute("data-store"),position:a.getAttribute("data-pos")}})});</script>
</body>
</html>
`;
}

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
  const en = enPageOf(s.id);
  const enLink = en ? `\n      <a class="lang-en" href="/${esc(en.path)}" lang="en" hreflang="en" data-ev="en_link_click" data-store="${esc(s.id)}">${esc(en.storeLink.label)}</a>` : "";
  return `
  <article class="store" id="${esc(s.id)}">
    <header>${enLink}${logo}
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
.lang-en{float:right;display:inline-block;min-width:44px;min-height:44px;padding:10px 12px;margin:-10px -12px 0 8px;font-size:.9rem;line-height:24px;text-align:center;color:#444}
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
for (const p of pagesEn) {
  fs.mkdirSync(path.dirname(path.join(DIST, p.file)), { recursive: true });
  fs.writeFileSync(path.join(DIST, p.file), pageEn(p));
}
// うず食堂「来店ありがとう」ページ（店内QR用・noindex。sitemap に載せず、どこからもリンクしない）
const thanks = readJSON("thanks-en.json");
const thanksBase = enPageOf(thanks.storeId);
if (!thanksBase) fail(`thanks-en.json の storeId に英語ページがありません: ${thanks.storeId}`);
const thanksFile = path.join(DIST, `${thanks.path}.html`);
fs.mkdirSync(path.dirname(thanksFile), { recursive: true });
fs.writeFileSync(thanksFile, thanksPage(thanks, thanksBase.store, thanksBase.directionsUrl, esc));
// sitemap.xml（トップ＋英語ページ）と robots.txt（全許可＋sitemap の場所）
const urls = [`${site.baseUrl}/`, ...pagesEn.map((p) => p.url)];
fs.writeFileSync(path.join(DIST, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join("\n")}
</urlset>
`);
fs.writeFileSync(path.join(DIST, "robots.txt"), `User-agent: *\nAllow: /\n\nSitemap: ${site.baseUrl}/sitemap.xml\n`);
fs.cpSync(ASSETS, path.join(DIST, "assets"), { recursive: true, filter: (src) => path.basename(src) !== ".DS_Store" });
console.log(`✓ build 完了: dist/index.html（${stores.length}店）・英語 ${pagesEn.map((p) => p.file).join(", ")}・sitemap.xml・robots.txt`);
