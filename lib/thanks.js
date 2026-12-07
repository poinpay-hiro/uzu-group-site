// lib/thanks.js — うず食堂「来店ありがとう」ページ（店内QR用・noindex・どこからもリンクしない）。
// 文言はすべて data/thanks-en.json。営業時間・道順は既存の英語ページと同じ元から受け取る。
// 端末の localStorage に「最初に開いた日時」と「使用済みかどうか」だけを保存する（サーバー保存・Cookie・端末識別なし）。
"use strict";
const H = require("./hours");

// ブラウザで動く部分（toString() でページに埋め込む。外の変数は使わない）
function client(validDays, storeId) {
  var FIRST = "uzu-thanks-first", USED = "uzu-thanks-used", DAY = 86400000;
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var $ = function (id) { return document.getElementById(id); };
  var usedNow = false; // 使用済みの保存に失敗しても、この画面では使用済みのままにする
  // 日本時間の「日」の通し番号（端末の時差設定に左右されない）。営業が深夜1時までなので、日付は朝5時に切り替える
  var jstDay = function (ms) { return Math.floor((ms + (9 - 5) * 3600000) / DAY); };

  // 予約リンクの既定は英語（hl=en）。Google は日本の回線だと英語設定でも日本語で出すため。
  // スマホの言語が英語以外のときだけ hl を外し、その言語で表示させる。言語が取れなければ既定のまま
  try {
    var lang = navigator.language;
    if (lang && !/^en/i.test(lang)) $("reserve").href = $("reserve").href.replace("&hl=en", "");
  } catch (e) { /* 既定のまま */ }

  // 保存を読む（初回は書く）。使えない端末では null
  function load() {
    try {
      var now = Date.now(), first = Number(localStorage.getItem(FIRST));
      if (!(first > 0 && first <= now)) {
        localStorage.setItem(FIRST, String(now));
        first = Number(localStorage.getItem(FIRST));
        if (first !== now) return null;
      }
      return { first: first, used: localStorage.getItem(USED) === "1" };
    } catch (e) { return null; }
  }
  function render() {
    var s = load(), state = "nostorage";
    if (usedNow || (s && s.used)) state = "used";
    else if (s) {
      var last = jstDay(s.first) + validDays, left = last - jstDay(Date.now()), d = new Date(last * DAY);
      state = left < 0 ? "expired" : "valid";
      $("until-en").textContent = "Valid until " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate() + " (" + (left === 0 ? "last day" : left + (left === 1 ? " day left" : " days left")) + ")";
      $("until-ja").textContent = (d.getUTCMonth() + 1) + "月" + d.getUTCDate() + "日まで（" + (left === 0 ? "今日まで" : "あと" + left + "日") + "）";
    }
    $("coupon").setAttribute("data-state", state);
    if (state !== "valid") ask(false);
  }
  function ask(on) { $("use").hidden = on; $("confirm").hidden = !on; }

  $("use").addEventListener("click", function () { ask(true); });
  $("no").addEventListener("click", function () { ask(false); });
  $("yes").addEventListener("click", function () {
    render(); // 別のタブで使用済み・確認中に期限切れになっていないかを見直す
    if ($("coupon").getAttribute("data-state") !== "valid") return;
    usedNow = true;
    try { localStorage.setItem(USED, "1"); } catch (e) { /* この画面では usedNow で使用済みにする */ }
    window.va("event", { name: "coupon_used", data: { store: storeId } });
    render();
  });
  // 開いたままのタブに戻ってきたときも、日付と状態を見直す
  window.addEventListener("pageshow", render);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) render(); });
  render();
}

function thanksPage(t, store, directionsUrl, esc) {
  const c = t.coupon, b = t.reserve, r = t.review;
  const ja = (s) => `<small lang="ja">${esc(s)}</small>`;
  const both = (x) => `${esc(x.en)} ${ja(x.ja)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(t.title)}</title>
<style>
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#faf7f2;color:#2a2622;font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{max-width:540px;margin:0 auto;padding:24px 16px 40px}
h1{font-size:1.6rem;line-height:1.25;margin:0 0 20px}
h2{font-size:1.15rem;margin:0 0 10px}
p{margin:0 0 10px}
small{display:block;font-size:.78rem;line-height:1.4;font-weight:400;color:#5c544b}
button{font:inherit;cursor:pointer}
.coupon{background:#fff;border:2px dashed #1f6f43;border-radius:14px;padding:18px 16px}
.offer{font-size:1.35rem;line-height:1.3;font-weight:700}
.until{font-size:1.1rem;font-weight:700;color:#1f6f43}
.coupon ul{margin:0 0 14px;padding-left:1.2em}
.coupon li{margin-bottom:6px}
.s{display:none}
[data-state=valid] .s-valid,[data-state=used] .s-used,[data-state=expired] .s-expired,[data-state=nostorage] .s-nostorage{display:block}
.msg{font-size:1.2rem;font-weight:700}
[data-state=used],[data-state=expired]{background:#ece8e1;border-color:#8a8178}
[data-state=used] .body,[data-state=expired] .body{display:none}
.staff{border-top:1px solid #e4ddd2;padding-top:12px}
.staff button{display:block;width:100%;min-height:48px;padding:8px 12px;margin-top:8px;background:#fff;color:#2a2622;border:1px solid #8a8178;border-radius:10px}
.staff #yes{background:#2a2622;color:#fff}
.staff #yes small{color:#fff}
.reserve p:last-child{margin:10px 0 0}
.reserve,.review,.info{margin-top:44px;padding-top:24px;border-top:1px solid #d8d0c4}
.link{display:block;text-align:center;min-height:48px;padding:11px 12px;border:1px solid #2a2622;border-radius:10px;color:#2a2622;text-decoration:none;font-weight:600}
.hours{border-collapse:collapse;width:100%;margin-bottom:14px}
.hours th,.hours td{text-align:left;padding:6px 0;border-bottom:1px solid #e4ddd2;vertical-align:top}
.hours th{font-weight:600;width:42%}
</style>
<script>window.va=window.va||function(){(window.vaq=window.vaq||[]).push(arguments)};</script>
<script defer src="/_vercel/insights/script.js"></script>
</head>
<body>
<main>
  <h1>${esc(t.thanks)}</h1>
  <section class="coupon" id="coupon" data-state="nostorage">
    <h2>${esc(c.heading)}</h2>
    <div class="body">
      <p>${both(c.validFrom)}</p>
      <p class="offer">${both(c.offer)}</p>
      <p class="until s s-valid"><span id="until-en"></span><small lang="ja" id="until-ja"></small></p>
      <p class="until s s-nostorage">${both(c.noStorage)}</p>
      <ul>
        ${c.terms.map((x) => `<li>${both(x)}</li>`).join("\n        ")}
      </ul>
      <p>${both(c.nextVisit)}</p>
    </div>
    <p class="msg s s-used">${both(c.used)}</p>
    <p class="msg s s-expired">${both(c.expired)}</p>
    <div class="staff s s-valid">
      <b>${both(c.staffLabel)}</b>
      <button type="button" id="use">${both(c.useButton)}</button>
      <div id="confirm" role="group" hidden>
        <p>${both(c.confirm)}</p>
        <button type="button" id="yes">${both(c.confirmYes)}</button>
        <button type="button" id="no">${both(c.confirmNo)}</button>
      </div>
    </div>
  </section>
  <section class="reserve">
    <h2>${esc(b.heading)}</h2>
    <p>${both(b.text)}</p>
    <a class="link" id="reserve" href="${esc(b.url)}" target="_blank" rel="noopener">${esc(b.button)}</a>
    <p>${both(b.walkIn)}</p>
  </section>
  <section class="review">
    <h2>${esc(r.heading)}</h2>
    <p>${esc(r.text)}</p>
    <p>${esc(r.notRequired)}</p>
    <a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.button)}</a>
  </section>
  <section class="info">
    <h2>Hours</h2>
    <table class="hours">
      ${H.enRows(store.openingHours).map((h) => `<tr><th>${esc(h.days)}</th><td>${esc(h.time)}</td></tr>`).join("\n      ")}
    </table>
    <a class="link" href="${esc(directionsUrl)}" target="_blank" rel="noopener">Get directions on Google Maps</a>
  </section>
</main>
<script>(${client.toString()})(${Number(c.validDays)},${JSON.stringify(store.id)});</script>
</body>
</html>
`;
}

module.exports = { thanksPage };
