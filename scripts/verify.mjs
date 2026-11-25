// verify.mjs — uzu-group-site の検品（CLAUDE.md §1）。`npm run verify`（= build → verify）で実行。
// 判定は PASS / FAIL / WARN。1つでも FAIL なら終了コード1。WARN は終了コード0（report に載せる）。
// 出典: azuma-terrace の scripts/verify.mjs の考え方（項目2・3・6・7・8・9・15・16 相当）を、1ページ構成に合わせて移植（2026-11-25・ops id=44）。
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const results = [];
const check = (name, pass, detail = "", level = "FAIL") => results.push({ name, status: pass ? "PASS" : level, detail });
const readJSON = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, "data", f), "utf8"));
const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tel81 = (p) => "+81" + p.replace(/-/g, "").slice(1);

const site = readJSON("site.json");
const stores = readJSON("stores.json");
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
  const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1])
    .filter((r) => !/^(https?:|tel:|mailto:|#|data:)/.test(r) && r !== VERCEL_INSIGHTS);
  const broken = refs.filter((r) => !fs.existsSync(path.join(DIST, r.replace(/^\//, "").split(/[?#]/)[0])));
  check("11. 内部リンク・画像の実在", broken.length === 0, broken.length ? `無し: ${broken.join(", ")}` : `${refs.length}件すべて実在`);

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
