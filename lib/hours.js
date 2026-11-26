// lib/hours.js — 営業時間の「元」（stores.json の openingHours）から、日本語・英語・schema.org の表記を作る。
// 日本語トップと英語ページで営業時間を二重に持たないための共通部品（2026-11-26・ops id=49）。build.js と verify.mjs の両方が使う。
"use strict";

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const JA = { Mo: "月", Tu: "火", We: "水", Th: "木", Fr: "金", Sa: "土", Su: "日" };
const EN = { Mo: "Mon", Tu: "Tue", We: "Wed", Th: "Thu", Fr: "Fri", Sa: "Sat", Su: "Sun" };
const FULL = { Mo: "Monday", Tu: "Tuesday", We: "Wednesday", Th: "Thursday", Fr: "Friday", Sa: "Saturday", Su: "Sunday" };

// 形式チェック。問題があれば文言を返す（無ければ null）。
function validate(oh) {
  if (!oh || !Array.isArray(oh.weekly) || !oh.weekly.length) return "openingHours.weekly は空でない配列";
  for (const w of oh.weekly) {
    if (!Array.isArray(w.days) || !w.days.length || w.days.some((d) => !DAYS.includes(d))) return `days は ${DAYS.join("/")} の配列`;
    if (!/^\d{2}:\d{2}$/.test(w.opens || "") || !/^\d{2}:\d{2}$/.test(w.closes || "")) return "opens/closes は HH:MM";
  }
  if (!Array.isArray(oh.closed) || !oh.closed.length || oh.closed.some((d) => !DAYS.includes(d))) return "openingHours.closed は曜日の配列";
  return null;
}

// 日本語: 「月・水・木・金 17:00〜翌1:00」。閉店が開店以前なら翌日扱い（「翌」＋先頭0なし）。
function jaLines(oh) {
  return oh.weekly.map((w) => {
    const next = w.closes <= w.opens;
    const close = next ? `翌${String(Number(w.closes.slice(0, 2)))}${w.closes.slice(2)}` : w.closes;
    return `${w.days.map((d) => JA[d]).join("・")} ${w.opens}〜${close}`;
  });
}
const jaClosed = (oh) => oh.closed.map((d) => `${JA[d]}曜`).join("・");

// 英語の曜日: 3日以上の連続は「Wed–Fri」、2日だけなら「Sat & Sun」、それ以外は「, 」区切り。
function enDays(days) {
  const idx = days.map((d) => DAYS.indexOf(d));
  if (idx.length === 2) return `${EN[days[0]]} & ${EN[days[1]]}`;
  const parts = [];
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1] === idx[j] + 1) j++;
    if (j - i >= 2) parts.push(`${EN[DAYS[idx[i]]]}–${EN[DAYS[idx[j]]]}`);
    else for (let k = i; k <= j; k++) parts.push(EN[DAYS[idx[k]]]);
    i = j + 1;
  }
  return parts.join(", ");
}
const en12 = (t) => {
  const h = Number(t.slice(0, 2));
  return `${h % 12 === 0 ? 12 : h % 12}:${t.slice(3)} ${h < 12 ? "AM" : "PM"}`;
};
// 英語の表: [{ days, time }]（休みの曜日は time = "Closed"）
function enRows(oh) {
  return [
    ...oh.weekly.map((w) => ({ days: enDays(w.days), time: `${en12(w.opens)}–${en12(w.closes)}` })),
    { days: enDays(oh.closed), time: "Closed" },
  ];
}
// schema.org OpeningHoursSpecification
const schemaSpec = (oh) => oh.weekly.map((w) => ({ "@type": "OpeningHoursSpecification", dayOfWeek: w.days.map((d) => FULL[d]), opens: w.opens, closes: w.closes }));

module.exports = { validate, jaLines, jaClosed, enRows, schemaSpec };
