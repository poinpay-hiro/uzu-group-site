// verify.mjs — uzu-group-site の検品（CLAUDE.md §1）。`npm run verify`（= build → verify）で実行。
// 判定は PASS / FAIL / WARN。1つでも FAIL なら終了コード1。WARN は終了コード0（report に載せる）。
// 出典: azuma-terrace の scripts/verify.mjs の考え方（項目2・3・6・7・8・9・15・16 相当）を、1ページ構成に合わせて移植（2026-11-25・ops id=44）。
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const results = [];
const check = (name, pass, detail = "", level = "FAIL") => results.push({ name, status: pass ? "PASS" : level, detail });
const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8"));
const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tel81 = (p) => "+81" + p.replace(/-/g, "").slice(1);

const H = createRequire(import.meta.url)("../lib/hours.js");
const site = readJSON("site.json");
// 営業時間・定休日は openingHours（構造化）があればそこから日本語表記を作る（build.js と同じ lib/hours.js・2026-11-26 ops id=49）
const stores = readJSON("stores.json").map((s) => s.openingHours ? { ...s, hours: H.jaLines(s.openingHours), closed: H.jaClosed(s.openingHours) } : s);
const pagesEn = readJSON("pages-en.json");
const INDEX = path.join(DIST, "index.html");
const html = fs.existsSync(INDEX) ? fs.readFileSync(INDEX, "utf8") : "";

// ============ 1. dist/index.html が存在 ============
check("1. dist/index.html 生成", html.length > 0, html ? `${html.length} bytes` : "無し");

// ============ 2. title・description・lang・viewport ============
{
  const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
  const desc = (html.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "";
  check("2. title が site.json と一致", title === escHtml(site.title), `title=${title}`);
  check("3. meta description が非空", desc.trim().length > 0, `${desc.length}文字`);
  const langOk = /<html lang="ja">/.test(html), vpOk = /<meta name="viewport" content="width=device-width/.test(html);
  check("4. lang=ja・viewport", langOk && vpOk, `lang=${langOk} viewport=${vpOk}`);
}

// ============ 5. noindex が無い（検索に出す・オーナー方針 2026-11-25）============
{
  const metaNoindex = /<meta[^>]+name="(robots|googlebot)"[^>]*noindex/i.test(html);
  const vercel = fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8");
  const headerNoindex = /x-robots-tag/i.test(vercel) && /noindex/i.test(vercel);
  const robotsTxt = path.join(DIST, "robots.txt");
  const robotsBlock = fs.existsSync(robotsTxt) && /^\s*Disallow:\s*\/\s*$/im.test(fs.readFileSync(robotsTxt, "utf8"));
  check("5. noindex 無し(meta・ヘッダ・robots.txt)", !metaNoindex && !headerNoindex && !robotsBlock,
    `meta=${metaNoindex} header=${headerNoindex} robots.txt全拒否=${robotsBlock}`);
}

// ============ 6〜9. 各店の店名・住所・電話・tel リンク・マップURL・計測属性・掲載順 ============
{
  const miss = [];
  const telBad = [];
  const evBad = [];
  for (const s of stores) {
    for (const [k, v] of [["店名", s.name], ["住所", s.address], ["電話", s.phone], ["マップURL", s.mapUrl], ["定休日", s.closed], ...s.hours.map((h) => ["営業時間", h])]) {
      if (!html.includes(escHtml(v))) miss.push(`${s.id}:${k}`);
    }
    if (!html.includes(`<a href="tel:${tel81(s.phone)}" data-ev="phone_click" data-store="${s.id}">${escHtml(s.phone)}</a>`)) telBad.push(s.id);
    if (!html.includes(`href="${escHtml(s.mapUrl)}" target="_blank" rel="noopener" data-ev="map_click" data-store="${s.id}"`)) evBad.push(s.id);
  }
  check("6. 各店の店名・住所・営業時間・定休日・電話・マップURL", stores.length > 0 && miss.length === 0,
    miss.length ? `欠落: ${miss.join(", ")}` : `${stores.length}店すべて表示`);
  check("7. 電話の tel:+81 リンク(stores.json から組み立て)＋計測属性", telBad.length === 0,
    telBad.length ? `不一致: ${telBad.join(", ")}` : `${stores.length}店とも一致`);
  check("8. マップボタン(map_click＋店ID)", evBad.length === 0,
    evBad.length ? `不一致: ${evBad.join(", ")}` : `${stores.length}店ともあり`);
  const pos = stores.map((s) => html.indexOf(`<article class="store" id="${s.id}">`));
  const ordered = pos.every((p, i) => p >= 0 && (i === 0 || p > pos[i - 1]));
  check("9. 掲載順が stores.json の順", ordered, ordered ? stores.map((s) => s.id).join(" → ") : `位置=${pos.join(",")}`);
}

// ============ 10. JSON-LD がパースでき、@context/@type・電話が +81 ============
{
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const problems = [];
  for (const b of blocks) {
    try {
      const j = JSON.parse(b);
      if (j["@context"] !== "https://schema.org" || !j["@type"]) problems.push("@context/@type");
      for (const o of j.subOrganization || []) if (!/^\+81\d+$/.test(o.telephone || "")) problems.push(`${o.name}: telephone`);
    } catch { problems.push("パース失敗"); }
  }
  check("10. JSON-LD(パース・schema.org・+81)", blocks.length > 0 && problems.length === 0,
    problems.length ? problems.join(" / ") : `${blocks.length}件 OK`);
}

// ============ 11. 内部参照の実在（計測タグのパス1本のみ除外）＋ 画像の実寸・サイズ ============
{
  const VERCEL_INSIGHTS = "/_vercel/insights/script.js";
  const allHtml = [html, ...pagesEn.map((p) => { const f = path.join(DIST, `${p.path}.html`); return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : ""; })].join("\n");
  const refs = [...new Set([...allHtml.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]))]
    .filter((r) => !/^(https?:|tel:|mailto:|#|data:)/.test(r) && r !== VERCEL_INSIGHTS);
  // cleanUrls: "/" → index.html、"/en/xxx" → en/xxx.html
  const resolve = (r) => { const p = r.replace(/^\//, "").split(/[?#]/)[0]; return p === "" ? "index.html" : path.extname(p) ? p : `${p}.html`; };
  const broken = refs.filter((r) => !fs.existsSync(path.join(DIST, resolve(r))));
  check("11. 内部リンク・画像の実在(全ページ)", broken.length === 0, broken.length ? `無し: ${broken.join(", ")}` : `${refs.length}件すべて実在`);

  const big = [];
  for (const r of refs.filter((x) => /\.(jpe?g|png|webp|gif)$/i.test(x))) {
    const f = path.join(DIST, r.replace(/^\//, ""));
    if (fs.existsSync(f) && fs.statSync(f).size > 1024 * 1024) big.push(`${r}(${(fs.statSync(f).size / 1048576).toFixed(2)}MB)`);
  }
  check("12. 画像 1MB 以下", big.length === 0, big.length ? big.join(", ") : "すべて1MB以下", "WARN");
}

// ============ 13. Vercel Web Analytics の計測タグ・クリック計測 ============
{
  const tag = html.includes('<script defer src="/_vercel/insights/script.js"></script>');
  const stub = html.includes("window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)}");
  const click = /window\.va\("event",\{name:a\.getAttribute\("data-ev"\),data:\{store:a\.getAttribute\("data-store"\)\}\}\)/.test(html);
  check("13. 計測タグ＋クリック計測(map_click/phone_click・store)", tag && stub && click, `tag=${tag} queue=${stub} click=${click}`);
}

// ============ 16〜24. 英語ページ（data/pages-en.json・2026-11-26 ops id=49 で追加）============
// 追加の理由: 英語ページ新設に伴い、検索設定・言語リンク・事実の一致・計測・azuma-terrace 側との文言一致を検品する（検品の強化のみ）。
{
  const AZUMA = path.resolve(ROOT, "..", "azuma-terrace"); // 照合先（読むだけ。無い環境＝Vercel では WARN）
  for (const p of pagesEn) {
    const tag = `[${p.path}]`;
    const file = path.join(DIST, `${p.path}.html`);
    const en = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    const s = stores.find((x) => x.id === p.storeId);
    const raw = readJSON("stores.json").find((x) => x.id === p.storeId) || {};
    const url = `${site.baseUrl}/${p.path}`;
    check(`16. 英語ページ生成 ${tag}`, en.length > 0 && !!s && !!raw.openingHours, en ? `${en.length} bytes` : "無し");

    const title = (en.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
    const desc = (en.match(/<meta name="description" content="([^"]*)"/) || [])[1] || "";
    const langOk = /<html lang="en">/.test(en), vpOk = /<meta name="viewport" content="width=device-width/.test(en);
    check(`17. lang=en・viewport・title・description ${tag}`, langOk && vpOk && title === escHtml(p.title) && desc === escHtml(p.description) && desc.length > 0,
      `lang=${langOk} viewport=${vpOk} title一致=${title === escHtml(p.title)} desc=${desc.length}文字`);

    const noindex = /<meta[^>]+name="(robots|googlebot)"[^>]*noindex/i.test(en);
    const canon = [...en.matchAll(/<link rel="canonical" href="([^"]*)">/g)].map((m) => m[1]);
    check(`18. noindex 無し・canonical が自分自身 ${tag}`, !noindex && canon.length === 1 && canon[0] === url, `noindex=${noindex} canonical=${canon.join(",") || "無し"}`);

    // 言語リンク: 英語→日本語（右上・/・lang=ja・44px）／日本語トップ→英語（その店の欄だけ）
    const jaLink = en.includes(`<a class="lang" href="/" lang="ja" hreflang="ja" data-ev="ja_link_click" data-store="${s.id}" data-pos="en-top">${escHtml(p.jaLink.label)}</a>`);
    const jaCss = /\.lang\{float:right;[^}]*min-width:44px;min-height:44px/.test(en);
    const enLinkTag = `<a class="lang-en" href="/${p.path}" lang="en" hreflang="en" data-ev="en_link_click" data-store="${s.id}">${escHtml(p.storeLink.label)}</a>`;
    const art = (id) => { const i = html.indexOf(`<article class="store" id="${id}">`); return i < 0 ? "" : html.slice(i, html.indexOf("</article>", i)); };
    const enInStore = art(s.id).includes(enLinkTag);
    const enElsewhere = stores.filter((x) => x.id !== s.id).filter((x) => art(x.id).includes('class="lang-en"')).map((x) => x.id);
    const enCount = html.split('class="lang-en"').length - 1;
    const enCss = /\.lang-en\{float:right;[^}]*min-width:44px;min-height:44px/.test(html);
    check(`19. 「日本語」「English」リンクと飛び先 ${tag}`, jaLink && jaCss && enInStore && enElsewhere.length === 0 && enCount === 1 && enCss,
      `日本語→/=${jaLink} 44px=${jaCss} トップ${s.id}欄のEnglish=${enInStore} 他店=${enElsewhere.join(",") || "なし"} 本数=${enCount} 44px=${enCss}`);

    // 営業時間・電話・住所がトップと同じ元（stores.json）から出ている
    const rows = H.enRows(raw.openingHours || { weekly: [], closed: [] });
    const rowsOk = rows.every((h) => en.includes(`<tr><th>${escHtml(h.days)}</th><td>${escHtml(h.time)}</td></tr>`)) && (en.match(/<tr>/g) || []).length === rows.length;
    const topHours = s.hours.every((h) => art(s.id).includes(escHtml(h))) && art(s.id).includes(`<dd>${escHtml(s.closed)}</dd>`);
    const telOk = en.includes(`<a class="tel" href="tel:${tel81(s.phone)}" data-ev="phone_click" data-store="${s.id}" data-pos="en-find">+81 ${escHtml(s.phone.slice(1))}</a>`);
    const addrOk = !!raw.addressEn && en.includes(`<p>${escHtml(raw.addressEn)}</p>`) && raw.addressEn.startsWith((s.address.match(/(\d+-\d+-\d+)/) || [])[1] || "∅");
    check(`20. 営業時間・電話・住所がトップ(stores.json)と一致 ${tag}`, rowsOk && topHours && telOk && addrOk,
      `英語の時間表=${rowsOk} トップの時間=${topHours} 電話=${telOk} 住所(番地一致)=${addrOk}`);

    // 計測: 道順2本(map_click＋store＋en-top/en-bottom)・電話(phone_click＋store＋en-find)・store と position を送る
    const placeId = (s.mapUrl.match(/[?&]query_place_id=([^&]+)/) || [])[1];
    const dirHref = escHtml(`https://www.google.com/maps/dir/?api=1&destination=${p.name.split(" ").map(encodeURIComponent).join("+")}&destination_place_id=${placeId}`);
    const dirOk = ["en-top", "en-bottom"].every((pos) => en.includes(`href="${dirHref}" target="_blank" rel="noopener" data-ev="map_click" data-store="${s.id}" data-pos="${pos}"`));
    const sendOk = en.includes('window.va("event",{name:a.getAttribute("data-ev"),data:{store:a.getAttribute("data-store"),position:a.getAttribute("data-pos")}})');
    const tagOk = en.includes('<script defer src="/_vercel/insights/script.js"></script>') && en.includes("window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)}");
    check(`21. 計測(map_click/phone_click＋store＋position) ${tag}`, dirOk && telOk && sendOk && tagOk, `道順2本=${dirOk} 電話=${telOk} 送信=${sendOk} タグ=${tagOk}`);

    // JSON-LD Restaurant（事実のみ）
    let ldMsg = "無し", ldOk = false;
    const ldRaw = (en.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/) || [])[1];
    if (ldRaw) {
      try {
        const j = JSON.parse(ldRaw);
        const extra = Object.keys(j).filter((k) => !["@context", "@type", "name", "alternateName", "url", "image", "address", "telephone", "openingHoursSpecification", "hasMap"].includes(k));
        ldOk = j["@context"] === "https://schema.org" && j["@type"] === "Restaurant" && j.url === url && j.telephone === tel81(s.phone)
          && JSON.stringify(j.openingHoursSpecification) === JSON.stringify(H.schemaSpec(raw.openingHours)) && j.address?.streetAddress === raw.addressEn && extra.length === 0;
        ldMsg = ldOk ? "Restaurant OK" : `不一致${extra.length ? `（余分: ${extra.join(",")}）` : ""}`;
      } catch { ldMsg = "パース失敗"; }
    }
    check(`22. JSON-LD Restaurant(事実のみ・+81・営業時間) ${tag}`, ldOk, ldMsg);

    // azuma-terrace 側（広告LP）と文言・事実が一致するか（照合先がこのPCにある時だけ。読むだけ）
    const LJ = path.join(AZUMA, "data", "landings.json"), SJ = path.join(AZUMA, "data", "shops.json");
    if (!fs.existsSync(LJ) || !fs.existsSync(SJ)) {
      check(`23. azuma-terrace 側と文言一致 ${tag}`, false, "照合先(../azuma-terrace)が無いため未照合", "WARN");
    } else {
      const a = JSON.parse(fs.readFileSync(LJ, "utf8")).find((l) => l.path === p.path);
      const ashops = JSON.parse(fs.readFileSync(SJ, "utf8"));
      const ashop = (Array.isArray(ashops) ? ashops : ashops.shops || []).find((x) => x.id === a?.shopId);
      const diffs = [];
      if (!a) diffs.push("azuma 側に同じ path が無い");
      else {
        for (const k of ["name", "tagline", "orderNote", "nearStation", "trainAccess"]) if (a[k] !== p[k]) diffs.push(k);
        const dish = (l) => JSON.stringify((l || []).map((d) => [d.name, d.note || null, d.image]));
        if (dish(a.mainDishes) !== dish(p.mainDishes)) diffs.push("mainDishes");
        if (dish(a.moreDishes) !== dish(p.moreDishes)) diffs.push("moreDishes");
        if (a.logo !== p.logo) diffs.push("logo");
        if (JSON.stringify(a.exterior) !== JSON.stringify(p.exterior)) diffs.push("exterior");
        if (a.jaLink?.label !== p.jaLink.label) diffs.push("日本語リンク文言");
        if (a.addressEn !== raw.addressEn) diffs.push("住所(英)");
        if (JSON.stringify(a.hours) !== JSON.stringify(rows)) diffs.push("営業時間(英)");
        if (JSON.stringify(a.openingHoursSpecification) !== JSON.stringify(H.schemaSpec(raw.openingHours).map(({ "@type": _, ...o }) => o))) diffs.push("営業時間(構造化)");
        if (!ashop || ashop.tel !== s.phone) diffs.push("電話");
        if (escHtml(a.directionsUrl) !== dirHref) diffs.push("道順URL");
        for (const d of [...(a.mainDishes || []), ...(a.moreDishes || []), ...(a.exterior ? [a.exterior] : []), ...(a.logo ? [{ image: a.logo }] : [])]) {
          const fa = path.join(AZUMA, "assets", a.imageDir, d.image), fb = path.join(ROOT, "assets", "stores", s.id, d.image);
          if (!fs.existsSync(fa) || !fs.existsSync(fb) || !fs.readFileSync(fa).equals(fs.readFileSync(fb))) diffs.push(`画像 ${d.image}`);
        }
      }
      check(`23. azuma-terrace 側と文言一致 ${tag}`, diffs.length === 0, diffs.length ? `食い違い: ${diffs.join(", ")}` : "文言・営業時間・電話・住所・道順・画像すべて一致");
    }
  }

  // sitemap.xml・robots.txt
  const sm = path.join(DIST, "sitemap.xml"), rb = path.join(DIST, "robots.txt");
  const smTxt = fs.existsSync(sm) ? fs.readFileSync(sm, "utf8") : "";
  const rbTxt = fs.existsSync(rb) ? fs.readFileSync(rb, "utf8") : "";
  const locs = [...smTxt.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const want = [`${site.baseUrl}/`, ...pagesEn.map((p) => `${site.baseUrl}/${p.path}`)];
  const smOk = JSON.stringify(locs) === JSON.stringify(want);
  const rbOk = rbTxt.includes(`Sitemap: ${site.baseUrl}/sitemap.xml`) && !/^\s*Disallow:\s*\/\s*$/im.test(rbTxt);
  check("24. sitemap.xml(トップ＋英語)・robots.txt", smOk && rbOk, `sitemap=${locs.join(" ") || "無し"} robots=${rbOk}`);
}

// ============ 25〜26. うず食堂「来店ありがとう」ページ（data/thanks-en.json・2026-12-07 オーナー裁定で追加。検品の強化のみ）============
{
  const t = readJSON("thanks-en.json");
  const self = `${t.path}.html`;
  const file = path.join(DIST, self);
  const th = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const noindex = /<meta name="robots" content="noindex">/.test(th);
  const slug = t.path.split("/").pop();
  const linked = fs.readdirSync(DIST, { recursive: true }).map(String)
    .filter((f) => /\.(html|xml|txt)$/.test(f) && f !== self && fs.readFileSync(path.join(DIST, f), "utf8").includes(`uzu-shokudo/${slug}`));
  check(`25. 生成・noindex・どこからもリンクなし [${t.path}]`, th.length > 0 && noindex && linked.length === 0,
    `${th.length} bytes noindex=${noindex} リンク元=${linked.join(",") || "なし"}`);

  // 口コミはクーポンの条件ではない、の一文（Google の規約）と、口コミの飛び先が同じ店（stores.json の place id）であること
  const s = stores.find((x) => x.id === t.storeId);
  const placeId = ((s?.mapUrl || "").match(/[?&]query_place_id=([^&]+)/) || [])[1];
  const review = (th.match(/<section class="review">[\s\S]*?<\/section>/) || [])[0] || "";
  const sentence = review.includes("<p>No review is needed to use the coupon.</p>");
  const reviewUrl = !!placeId && review.includes(`href="https://search.google.com/local/writereview?placeid=${placeId}"`);
  check(`26. 口コミの一文・口コミの飛び先 [${t.path}]`, sentence && reviewUrl, `一文=${sentence} 飛び先の店一致=${reviewUrl}`);
}

// ============ 27〜28. うず食堂の英語ページの値段入りメニュー（data/menu-en.json・2026-12-09 オーナー決定で追加。検品の強化のみ）============
{
  const m = readJSON("menu-en.json");
  const file = path.join(DIST, `${m.path}.html`);
  const en = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const sec = (en.match(/<section class="menu">[\s\S]*?<\/section>/) || [])[0] || "";
  const yen = (n) => `¥${n.toLocaleString("en-US")}`;
  const items = m.sections.flatMap((s) => s.items).filter((it) => it.name);
  // 値段の形（2026-12-09 オーナー訂正で入れ替え）: 税抜を大きく、税込を同じ行（同じ .mp の中）に小さく「¥税抜 (¥税込 incl. tax)」
  const priced = (it) => sec.includes(`<span class="mp">${yen(it.priceExTax)} <small class="inc">(${yen(it.price)} incl. tax)</small></span>`);
  const missing = items.filter((it) => !sec.includes(`<b>${escHtml(it.name)}</b>`) || !priced(it)).map((it) => it.name);
  const taxOk = m.sections.flatMap((s) => s.items).every((it) => it.price === Math.floor((it.priceExTax * 11) / 10));
  // 依頼で名指しされた品と値段（データを書き換えても、この2品が消えたら気づけるように固定で見る）
  const fixed = ["Wagyu Steak Rice Bowl", "¥2,480", "¥2,728 incl. tax", "Katsu Curry", "¥1,680", "¥1,848 incl. tax"].every((x) => sec.includes(x));
  // 先頭の1行（固定の文字で見る）と、古い表記が残っていないこと
  const TAX_NOTE = "Prices are shown before tax. The price with 10% tax is in brackets.";
  const oldGone = !en.includes("Prices include 10% tax.") && !en.includes("before tax)");
  const head = /<h2 id="menu">/.test(sec) && m.taxNote === TAX_NOTE && sec.includes(`<p class="tax">${escHtml(TAX_NOTE)}</p>`) && sec.includes(escHtml(m.closingNote)) && oldGone;
  check(`27. メニュー区画(id=menu)・${items.length}品の英語名と税込・税抜の値段 [${m.path}]`, en.length > 0 && head && items.length === 22 && missing.length === 0 && taxOk && fixed,
    `区画・先頭の1行=${head} 古い表記なし=${oldGone} 品数=${items.length} 欠け=${missing.join(",") || "なし"} 税計算=${taxOk} 名指し2品=${fixed}`);

  // 31. 税込の文字が「小さいが、はっきり読める」（総額表示・2026-12-09 オーナー訂正で追加）
  //     ページの CSS から .menu .mp .inc の文字の大きさ（12px 以上）と色（本文と同じ色、または背景との明るさの比 7:1 以上）、
  //     .menu .mp が折り返さない（税抜と税込を同じ行に置く）ことを見る。プレビューでも実際の値を測ること（報告に書く）
  const css = (en.match(/<style>([\s\S]*?)<\/style>/) || [])[1] || "";
  const rule = (sel) => { const r = css.match(new RegExp(`(?:^|\\n|\\})${sel.replace(/[.]/g, "\\.")}\\{([^}]*)\\}`)); return r ? r[1] : ""; };
  const decl = (body, k) => (body.match(new RegExp(`(?:^|;)${k}:([^;]+)`)) || [])[1]?.trim() || "";
  const inc = rule(".menu .mp .inc"), mp = rule(".menu .mp"), bodyCss = rule("body");
  const fs0 = decl(inc, "font-size"), px = /rem$/.test(fs0) ? parseFloat(fs0) * 16 : /px$/.test(fs0) ? parseFloat(fs0) : NaN;
  const hex = (c) => { const h = (c || "").replace("#", ""); const f = h.length === 3 ? [...h].map((x) => x + x).join("") : h; return /^[0-9a-f]{6}$/i.test(f) ? [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) : null; };
  const lum = (rgb) => { const [r, g, b] = rgb.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const incColor = hex(decl(inc, "color")), textColor = hex(decl(bodyCss, "color")), bg = hex(decl(bodyCss, "background"));
  const ratio = incColor && bg ? (Math.max(lum(incColor), lum(bg)) + 0.05) / (Math.min(lum(incColor), lum(bg)) + 0.05) : 0;
  const sameAsText = !!incColor && !!textColor && incColor.join() === textColor.join();
  const oneLine = /(?:^|;)white-space:nowrap/.test(mp);
  check(`31. 税込の文字の大きさ・色・同じ行 [${m.path}]`, px >= 12 && (sameAsText || ratio >= 7) && oneLine,
    `大きさ=${px}px 色=${decl(inc, "color") || "無し"}(本文と同じ=${sameAsText} 背景との比=${ratio.toFixed(1)}:1) 同じ行=${oneLine}`);

  // 写真: データの写真（重複を除く）が全部あり、区画の img が全部実在・英語名の alt・遅延読み込み
  const files = [...new Set(items.filter((it) => it.image).map((it) => it.image))];
  const imgs = [...sec.matchAll(/<img [^>]*>/g)].map((x) => x[0]);
  const bad = imgs.filter((t) => { const src = (t.match(/src="([^"]+)"/) || [])[1] || ""; return !fs.existsSync(path.join(DIST, src.replace(/^\//, ""))) || !/ loading="lazy"/.test(t) || !items.some((it) => t.includes(`alt="${escHtml(it.name)}"`)); });
  const used = files.filter((f) => imgs.some((t) => t.includes(`/${m.imageDir}/${f}"`)));
  check(`28. メニューの写真${files.length}枚の実在・alt・遅延読み込み [${m.path}]`, files.length === 14 && used.length === files.length && imgs.length === items.filter((it) => it.image).length && bad.length === 0,
    `写真=${files.length}枚 表示=${imgs.length}か所 不備=${bad.length}`);

  // 29. メニュー写真に撮影情報が残っていない（2026-12-09 報告188への裁定で追加）
  //     JPEG の APP1（Exif・XMP）・APP13（Photoshop/IPTC）・COM の区切りが無く、機種名・製造番号・GPS などの文字も無いこと
  //     （2026-12-09 後片づけで、使っていない500pxの元の版を外した。menu/ の下の写真は、データが使う表示用の版と過不足なく一致すること＝使わない写真が紛れ込んでも気づく）
  const menuRoot = path.join(ROOT, "assets", "stores", m.storeId, "menu");
  const jpgs = fs.readdirSync(menuRoot, { recursive: true }).map(String).filter((f) => /\.(jpe?g|png|webp|gif)$/i.test(f));
  const sub = path.relative(menuRoot, path.join(ROOT, "assets", "stores", m.storeId, m.imageDir));
  const want = files.map((f) => path.join(sub, f)).sort();
  const extra = jpgs.filter((f) => !want.includes(f)), lack = want.filter((f) => !jpgs.includes(f));
  const dirty = jpgs.filter((f) => {
    const b = fs.readFileSync(path.join(menuRoot, f));
    let i = 2;
    while (i + 4 < b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
      if ([0xe1, 0xed, 0xfe].includes(b[i + 1])) return true;
      i += 2 + b.readUInt16BE(i + 2);
    }
    return /Exif|GPS|Canon|Nikon|Sony|FUJIFILM|Lightroom|Photoshop|SerialNumber/.test(b.subarray(0, i).toString("latin1"));
  });
  check(`29. メニュー写真に撮影情報が無い(機種・製造番号・撮影日・位置情報) [${m.path}]`, files.length === 14 && extra.length === 0 && lack.length === 0 && dirty.length === 0,
    `${jpgs.length}枚 撮影情報=${dirty.length ? "残り " + dirty.join(", ") : "すべて無し"} 使わない写真=${extra.join(", ") || "なし"} 足りない写真=${lack.join(", ") || "なし"}`);

  // 30. ページ上部に #menu へ飛ぶリンク（文言は依頼で固定）。区画より前にあり、飛び先の id="menu" が1つだけ
  const jump = en.indexOf('<a href="#menu">See menu &amp; prices</a>');
  check(`30. 「See menu & prices」→ #menu のリンク [${m.path}]`, jump > 0 && jump < en.indexOf('<section class="menu">') && (en.match(/id="menu"/g) || []).length === 1,
    `リンク=${jump > 0} 区画より上=${jump > 0 && jump < en.indexOf('<section class="menu">')}`);
}

// git 追跡＋ステージング対象
function gitList(cmd) { try { return execSync(cmd, { cwd: ROOT }).toString().split("\n").filter(Boolean); } catch { return null; } }
const gitTracked = gitList("git ls-files");
const gitStaged = gitList("git diff --cached --name-only") || [];

// ============ 14. 秘密・不要物の混入検知（dist / git 対象）============
{
  const isForbidden = (f) => f.endsWith(".pdf") || /(^|\/)\.env(\.|$)/.test(f) || /(^|\/)\.claude(\/|$)/.test(f) || /(^|\/)\.review-approved$/.test(f);
  const isForbiddenInGit = (f) => isForbidden(f) || /^dist\//.test(f) || /(^|\/)node_modules\//.test(f);
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(DIST, path.join(d, e.name))]);
  const bad = [
    ...(fs.existsSync(DIST) ? walk(DIST).filter(isForbidden).map((f) => `dist/${f}`) : []),
    ...[...new Set([...(gitTracked || []), ...gitStaged])].filter(isForbiddenInGit).map((f) => `git:${f}`),
  ];
  check("14. 禁止物の混入なし(pdf/.env/.claude/.review-approved/dist/node_modules)", gitTracked !== null && bad.length === 0,
    gitTracked === null ? "git ls-files に失敗" : bad.length ? bad.join(", ") : "混入なし");
}

// ============ 15. 秘密パターン走査（git 追跡＋ステージング中の中身。値は出さない）============
{
  const SECRET_PATTERNS = [
    ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
    ["GitHub fine-grained PAT", /\bgithub_pat_[A-Za-z0-9_]{22,}/],
    ["OpenAI/Anthropic 形式キー", /(^|[^A-Za-z0-9_-])sk-(?:proj-|ant-[a-z0-9]+-)?[A-Za-z0-9_-]{20,}/],
    ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
    ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
    ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
    ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
    ["秘密鍵", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ];
  const BINARY_EXT = /\.(jpe?g|png|gif|webp|avif|ico|pdf|woff2?|ttf|otf|zip|bundle)$/i;
  const SELF = "scripts/verify.mjs";
  const hits = [];
  let scanned = 0;
  const scan = (label, text) => { scanned++; for (const [kind, re] of SECRET_PATTERNS) if (re.test(text)) hits.push(`${label}: ${kind}`); };
  if (gitTracked === null) {
    check("15. 秘密パターン走査(追跡＋ステージング)", false, "git ls-files に失敗（走査できず）");
  } else {
    for (const f of gitTracked) {
      if (f === SELF || BINARY_EXT.test(f)) continue;
      const abs = path.join(ROOT, f);
      if (fs.existsSync(abs)) scan(f, fs.readFileSync(abs, "utf8"));
    }
    for (const f of gitStaged) {
      if (f === SELF || BINARY_EXT.test(f)) continue;
      try { scan(`(staged) ${f}`, execSync(`git show :${JSON.stringify(f).slice(1, -1)}`, { cwd: ROOT }).toString()); } catch { /* 削除のステージ */ }
    }
    check("15. 秘密パターン走査(追跡＋ステージング)", hits.length === 0, hits.length ? hits.join(" / ") : `${scanned}ファイル 検知なし`);
  }
}

// ============ 出力 ============
console.log("── 検品 (verify.mjs) ──");
for (const r of results) console.log(`${r.status === "PASS" ? "PASS ✓" : r.status === "WARN" ? "WARN !" : "FAIL ✗"}  ${r.name.padEnd(36)} ${r.detail}`);
const fails = results.filter((r) => r.status === "FAIL").length;
const warns = results.filter((r) => r.status === "WARN").length;
console.log("──────────────────────────");
console.log(`結果: 全 ${results.length} 項目中 PASS ${results.length - fails - warns} / WARN ${warns} / FAIL ${fails}`);
process.exit(fails ? 1 : 0);
