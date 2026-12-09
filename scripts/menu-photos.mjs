// menu-photos.mjs — 英語ページのメニュー写真（data/menu-en.json）の入れ替え手順（2026-12-09 後片づけで定型化）
//
//   node scripts/menu-photos.mjs <元の写真のフォルダ> [出力先]
//   （npm run menu-photos -- <元の写真のフォルダ> でも同じ）
//
// 元の写真（正方形の JPEG。ファイル名は menu-en.json の image と同じ）から、
//   1. 252×252px に縮小する（表示84pxの3倍。macOS の sips を使う＝新しいパッケージは不要）
//   2. 撮影情報（Exif・XMP・Photoshop/IPTC・コメント）の区切りを外す（画素と色の情報 sRGB は残す）
//   3. 出力先（既定は assets/stores/<店ID>/<imageDir>/＝menu/sm/）に置く
// を行い、最後に「撮影情報が残っていない・252×252px・sRGB」を1枚ずつ確かめる。1枚でも外れたら終了コード1。
// 元の写真のフォルダは読むだけで、変更・削除しない。元の写真（500px など）はリポジトリに入れない。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SIZE = 252;
const die = (msg) => { console.error(`✗ ${msg}`); process.exit(1); };

const [srcArg, outArg] = process.argv.slice(2);
if (!srcArg) die("元の写真のフォルダを指定してください: node scripts/menu-photos.mjs <元の写真のフォルダ> [出力先]");
const SRC = path.resolve(srcArg);
if (!fs.existsSync(SRC) || !fs.statSync(SRC).isDirectory()) die(`フォルダがありません: ${SRC}`);
if (process.platform !== "darwin") die("macOS の sips を使うため、Mac で実行してください");

const menu = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "menu-en.json"), "utf8"));
const OUT = path.resolve(outArg || path.join(ROOT, "assets", "stores", menu.storeId, menu.imageDir));
if (path.resolve(OUT) === SRC) die("出力先が元の写真のフォルダと同じです（元の写真は変更しない）");
const names = [...new Set(menu.sections.flatMap((s) => s.items).filter((it) => it.image).map((it) => it.image))];
const missing = names.filter((n) => !fs.existsSync(path.join(SRC, n)));
if (missing.length) die(`元の写真が足りません: ${missing.join(", ")}`);
const unused = fs.readdirSync(SRC).filter((f) => /\.jpe?g$/i.test(f) && !names.includes(f));
if (unused.length) console.log(`（menu-en.json で使っていないので飛ばす: ${unused.join(", ")}）`);

const sips = (...args) => execFileSync("/usr/bin/sips", args, { encoding: "utf8" });
const prop = (file, key) => (sips("-g", key, file).match(new RegExp(`${key}: (.*)`)) || [])[1]?.trim();

// JPEG の区切りを順に見て、撮影情報の区切り（APP1=Exif/XMP、APP13=Photoshop/IPTC、COM）だけを外す
function stripMetadata(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error("JPEG ではありません");
  const parts = [buf.subarray(0, 2)];
  let i = 2;
  for (;;) {
    if (buf[i] !== 0xff) throw new Error("JPEG の区切りを読めません");
    const m = buf[i + 1];
    if (m === 0xda) { parts.push(buf.subarray(i)); break; } // ここから先は画像の本体
    const len = buf.readUInt16BE(i + 2);
    if (![0xe1, 0xed, 0xfe].includes(m)) parts.push(buf.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return Buffer.concat(parts);
}
// verify 29 と同じ見方で、撮影情報が残っていないか
function hasMetadata(buf) {
  let i = 2;
  while (i + 4 < buf.length && buf[i] === 0xff && buf[i + 1] !== 0xda) {
    if ([0xe1, 0xed, 0xfe].includes(buf[i + 1])) return true;
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return /Exif|GPS|Canon|Nikon|Sony|FUJIFILM|Lightroom|Photoshop|SerialNumber/.test(buf.subarray(0, i).toString("latin1"));
}

fs.mkdirSync(OUT, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "menu-photos-"));
const bad = [];
try {
  for (const name of names) {
    const src = path.join(SRC, name);
    const w = +prop(src, "pixelWidth"), h = +prop(src, "pixelHeight");
    if (!w || w !== h) { bad.push(`${name}: 正方形ではありません（${w}×${h}）。正方形に切ってから入れてください`); continue; }
    if (w < SIZE) { bad.push(`${name}: ${w}px は小さすぎます（${SIZE}px 以上が必要。拡大はしない）`); continue; }
    const t = path.join(tmp, name);
    sips("-s", "format", "jpeg", "-s", "formatOptions", "82", "-z", String(SIZE), String(SIZE), src, "--out", t);
    const out = stripMetadata(fs.readFileSync(t));
    fs.writeFileSync(path.join(OUT, name), out);
    // 確かめる
    const f = path.join(OUT, name);
    const ok = !hasMetadata(out) && +prop(f, "pixelWidth") === SIZE && +prop(f, "pixelHeight") === SIZE && /sRGB/.test(prop(f, "profile") || "");
    console.log(`${ok ? "✓" : "✗"} ${name}  ${fs.statSync(f).size} bytes  ${SIZE}×${SIZE}  色=${prop(f, "profile") || "なし"}`);
    if (!ok) bad.push(`${name}: 確認で外れた（撮影情報・大きさ・色の情報のどれか）`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (bad.length) die(`${bad.length}枚に問題があります:\n  ${bad.join("\n  ")}`);
console.log(`\n✓ ${names.length}枚を ${path.relative(ROOT, OUT) || OUT} に置きました。次に npm run verify（28・29 で写真を点検）と、プレビューで見え方を確かめてください。`);
