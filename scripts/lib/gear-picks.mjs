/**
 * 配達の記事の末尾の Amazon 枠に出す品を、天気と季節で選ぶ。
 * 品の表は scripts/uber-gear-picks.json。
 *
 * 選び方: 天気（getWeatherType の種類）の品 → その月の季節の品 → いつもの品 の順に、
 * 同じ品を重ねず maxItems まで並べる。見出しは天気が合えば天気の、無ければ季節の見出し。
 */
import { readFileSync } from "fs";
import { dirname, join } from "path";
import { fileURLToPath } from "url";

const CONFIG_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "uber-gear-picks.json",
);

let cached = null;
function loadConfig() {
  if (!cached) cached = JSON.parse(readFileSync(CONFIG_PATH, "utf8"));
  return cached;
}

/** "2026-04-23" や "2026-12-08 06:00" から月（1〜12）を取る。取れなければ null */
export function monthOf(date) {
  const m = /^\d{4}-(\d{2})/.exec(String(date || ""));
  return m ? Number(m[1]) : null;
}

/**
 * 日報の本文（generate-uber-daily.mjs が書いた天気の欄）から天気の種類を読む。
 * Frontmatter に gear: が無い過去の日報用。判定は generate-uber-daily.mjs の getWeatherType と同じ。
 * 天気の欄が無い（後から作った日・稼働日報）ときは ""。
 */
export function weatherFromDailyHtml(html) {
  const telop = /weather-telop-large">([^<]*)</.exec(html || "")?.[1];
  if (!telop) return "";
  const max = parseInt(/weather-temp-large">(-?\d+)/.exec(html)?.[1], 10);
  if (telop.includes("雪")) return "snow";
  if (telop.includes("暴風") || telop.includes("雷")) return "storm";
  if (telop.includes("雨")) return "rainy";
  if (telop.includes("曇")) return "cloudy";
  if (!Number.isNaN(max)) {
    if (max >= 33) return "hot";
    if (max <= 5) return "cold";
  }
  return "sunny";
}

/**
 * @param {{ weather?: string, month?: number|null }} opts
 * @returns {{ heading: string, lead: string, items: {title:string,search:string,emoji:string}[] }}
 */
export function pickGear({ weather = "", month = null } = {}) {
  const cfg = loadConfig();
  const w = weather ? cfg.weather[weather] : null;
  const s = month ? cfg.season.find((x) => x.months.includes(month)) : null;

  const items = [];
  const seen = new Set();
  for (const item of [...(w?.items || []), ...(s?.items || []), ...cfg.base]) {
    if (items.length >= cfg.maxItems) break;
    if (seen.has(item.title)) continue;
    seen.add(item.title);
    items.push(item);
  }

  let heading = cfg.defaultHeading;
  let lead = "";
  if (w) {
    heading = w.heading;
    lead = `この日の予報（${w.label}）に合わせて選んでいます。`;
  } else if (s) {
    heading = s.heading;
    lead = `季節（${month}月）に合わせて選んでいます。`;
  }
  return { heading, lead, items };
}
