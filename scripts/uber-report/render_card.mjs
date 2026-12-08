/**
 * 4/15 デザインの左揃えタイポグラフィを文字なし背景に合成し、1024x1024 WebP として出力する。
 *
 * 使い方:
 *   node scripts/uber-report/render_card.mjs --manifest cards.json
 */
import { existsSync, mkdirSync, readFileSync } from "fs";
import { dirname, extname, resolve } from "path";
import sharp from "sharp";

const SIZE = 1024;
const FONT_FAMILY =
  "'Meiryo', 'Yu Gothic UI', 'Noto Sans JP', 'Segoe UI', sans-serif";
const FULLWIDTH_RE = /[^\u0000-\u00ff]/;

const THEMES = {
  emerald: {
    heroFill: "url(#heroEmerald)",
    heroStart: "#6ee7b7",
    heroEnd: "#10b981",
    glowColor: "#10b981",
    pillStroke: "#2dd4bf",
    badgeStroke: "#22f08a",
    badgeAccent: "#22f08a",
    badgeRest: "#ffffff",
  },
  cyan: {
    heroFill: "url(#heroCyan)",
    heroStart: "#a5f3fc",
    heroEnd: "#06b6d4",
    glowColor: "#06b6d4",
    pillStroke: "#38bdf8",
    badgeStroke: "#22d3ee",
    badgeAccent: "#38e8ff",
    badgeRest: "#ffffff",
  },
  amber: {
    heroFill: "url(#heroEmerald)",
    heroStart: "#6ee7b7",
    heroEnd: "#10b981",
    glowColor: "#10b981",
    pillStroke: "#2dd4bf",
    badgeStroke: "#fbbf24",
    badgeAccent: "#fbbf24",
    badgeRest: "#ffffff",
  },
  gold: {
    heroFill: "url(#heroGold)",
    heroStart: "#fef08a",
    heroEnd: "#f59e0b",
    glowColor: "#f59e0b",
    pillStroke: "#34d399",
    badgeStroke: "#fbbf24",
    badgeAccent: "#ffd84d",
    badgeRest: "#ffffff",
  },
};

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function estimateTextWidth(text, fontSize, letterSpacing = 0) {
  const chars = Array.from(String(text || ""));
  let units = 0;
  for (const ch of chars) {
    if (ch === " ") units += 0.38;
    else if (ch === "|" || ch === "/") units += 0.48;
    else if (/[A-Z]/.test(ch)) units += 0.82;
    else if (FULLWIDTH_RE.test(ch)) units += 1.1;
    else units += 0.7;
  }
  return Math.ceil(
    units * fontSize + Math.max(0, chars.length - 1) * letterSpacing,
  );
}

function splitBadge(card) {
  if (card.badgeAccent !== undefined) {
    return {
      accent: String(card.badgeAccent).trim(),
      rest: String(card.badgeRest || "").trim(),
    };
  }
  const text = String(card.badge || "").trim();
  const idx = text.lastIndexOf(" ");
  if (idx > 0) {
    return {
      accent: text.slice(0, idx).trim(),
      rest: text.slice(idx + 1).trim(),
    };
  }
  return { accent: text, rest: "" };
}

function resolveBgPath(bgInput) {
  const abs = resolve(bgInput);
  if (existsSync(abs)) return abs;
  const base = extname(abs) ? abs.slice(0, -extname(abs).length) : abs;
  for (const ext of [".png", ".jpg", ".jpeg", ".webp"]) {
    if (existsSync(base + ext)) return base + ext;
  }
  throw new Error(`背景画像が見つかりません: ${bgInput}`);
}

function buildOverlaySvg(card) {
  const theme = THEMES[card.theme || "emerald"] || THEMES.emerald;
  const subHeader =
    card.kind === "weekly" ? "WEEKLY SUMMARY" : "DELIVERY REPORT";
  const dateLabel = card.dateLabel || "";
  const amount = card.amount || "";
  const metrics = card.metrics || "";
  const { accent: badgeAccent, rest: badgeRest } = splitBadge(card);
  const fullBadge = `${badgeAccent}${badgeRest}`;

  // 3項目ピルバーのサイズ計算（右側の車を隠さないよう最大幅 640px に収める）
  let pillFontSize = 27;
  let pillTextWidth = estimateTextWidth(metrics, pillFontSize, 0.5);
  while (pillTextWidth + 56 > 640 && pillFontSize > 20) {
    pillFontSize -= 1;
    pillTextWidth = estimateTextWidth(metrics, pillFontSize, 0.5);
  }
  const pillWidth = Math.max(460, Math.min(640, pillTextWidth + 58));

  // 下部ハイライトバッジのサイズ計算
  let badgeFontSize = 36;
  const gapPx = badgeRest ? 16 : 0;
  const calcBadgeWidth = (fs) =>
    estimateTextWidth(badgeAccent, fs, 0.8) +
    gapPx +
    estimateTextWidth(badgeRest, fs, 0.8);
  let badgeTextWidth = calcBadgeWidth(badgeFontSize);
  while (badgeTextWidth + 84 > 620 && badgeFontSize > 22) {
    badgeFontSize -= 1;
    badgeTextWidth = calcBadgeWidth(badgeFontSize);
  }
  const badgeWidth = Math.max(440, Math.min(620, badgeTextWidth + 84));

  // 日付/週見出しのサイズ調整（右側車両に掛からないよう最大幅 560px 以内）
  let dateSize = 86;
  while (estimateTextWidth(dateLabel, dateSize, 1.0) > 550 && dateSize > 62) {
    dateSize -= 2;
  }

  // 金額サイズ調整（¥60,745 等で右側へはみ出さないようにする）
  let heroSize = 122;
  while (estimateTextWidth(amount, heroSize) > 570 && heroSize > 92) {
    heroSize -= 4;
  }

  return `<svg width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- 左側テキスト視認性確保用ダークネイビーグラデーション -->
    <linearGradient id="leftShade" x1="0%" y1="0%" x2="82%" y2="0%">
      <stop offset="0%" stop-color="rgba(6, 14, 30, 0.94)"/>
      <stop offset="36%" stop-color="rgba(6, 14, 30, 0.86)"/>
      <stop offset="58%" stop-color="rgba(6, 14, 30, 0.52)"/>
      <stop offset="78%" stop-color="rgba(6, 14, 30, 0.16)"/>
      <stop offset="100%" stop-color="rgba(6, 14, 30, 0.0)"/>
    </linearGradient>

    <linearGradient id="bottomShade" x1="0%" y1="70%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="rgba(6, 14, 30, 0.0)"/>
      <stop offset="100%" stop-color="rgba(6, 14, 30, 0.45)"/>
    </linearGradient>

    <linearGradient id="heroEmerald" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${THEMES.emerald.heroStart}"/>
      <stop offset="100%" stop-color="${THEMES.emerald.heroEnd}"/>
    </linearGradient>
    <linearGradient id="heroCyan" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${THEMES.cyan.heroStart}"/>
      <stop offset="100%" stop-color="${THEMES.cyan.heroEnd}"/>
    </linearGradient>
    <linearGradient id="heroGold" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${THEMES.gold.heroStart}"/>
      <stop offset="100%" stop-color="${THEMES.gold.heroEnd}"/>
    </linearGradient>

    <filter id="textShadow" x="-15%" y="-15%" width="130%" height="130%">
      <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#000000" flood-opacity="0.85"/>
    </filter>

    <filter id="heroGlow" x="-25%" y="-25%" width="150%" height="150%">
      <feDropShadow dx="0" dy="0" stdDeviation="10" flood-color="${theme.glowColor}" flood-opacity="0.55"/>
      <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#000000" flood-opacity="0.8"/>
    </filter>

    <filter id="borderGlow" x="-10%" y="-20%" width="120%" height="140%">
      <feDropShadow dx="0" dy="0" stdDeviation="6" flood-color="${theme.badgeStroke}" flood-opacity="0.45"/>
    </filter>
  </defs>

  <rect width="${SIZE}" height="${SIZE}" fill="url(#leftShade)"/>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#bottomShade)"/>

  <!-- 上部ブランドブロック -->
  <g transform="translate(62, 74)">
    <rect x="0" y="0" width="96" height="96" rx="22" fill="#16db7a"/>
    <!-- 配達バッグアイコン -->
    <path d="M35 30 V24 C35 18 40 14 48 14 C56 14 61 18 61 24 V30" fill="none" stroke="#061622" stroke-width="6" stroke-linecap="round"/>
    <rect x="23" y="30" width="50" height="44" rx="8" fill="#061622"/>
    <path d="M35 52 H58 M51 44 L59 52 L51 60" fill="none" stroke="#16db7a" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>

    <text x="122" y="54" font-family="${FONT_FAMILY}" font-size="60" font-weight="800" fill="#ffffff" letter-spacing="-0.5">Uber</text>
    <text x="124" y="92" font-family="${FONT_FAMILY}" font-size="24" font-weight="700" fill="#cbd5e1" letter-spacing="2.2">${escapeXml(subHeader)}</text>
  </g>

  <!-- 日付 / 週ラベル -->
  <text x="62" y="314" font-family="${FONT_FAMILY}" font-size="${dateSize}" font-weight="900" fill="#ffffff" filter="url(#textShadow)" letter-spacing="1">${escapeXml(dateLabel)}</text>

  <!-- 特大売上金額 -->
  <text x="58" y="452" font-family="${FONT_FAMILY}" font-size="${heroSize}" font-weight="900" fill="${theme.heroFill}" filter="url(#heroGlow)" letter-spacing="-1">${escapeXml(amount)}</text>

  <!-- TOTAL EARNINGS -->
  <text x="64" y="506" font-family="${FONT_FAMILY}" font-size="31" font-weight="700" fill="#cbd5e1" letter-spacing="2.4">TOTAL EARNINGS</text>

  <!-- 3項目ピルバー -->
  <g transform="translate(62, 548)">
    <rect x="0" y="0" width="${pillWidth}" height="64" rx="32" fill="rgba(6, 16, 32, 0.80)" stroke="${theme.pillStroke}" stroke-width="2.5"/>
    <text x="${pillWidth / 2}" y="42" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${pillFontSize}" font-weight="700" fill="#ffffff" letter-spacing="0.5">${escapeXml(metrics)}</text>
  </g>

  <!-- 下部ハイライトバッジ -->
  <g transform="translate(62, 650)">
    <rect x="0" y="0" width="${badgeWidth}" height="90" rx="16" fill="rgba(6, 20, 28, 0.84)" stroke="${theme.badgeStroke}" stroke-width="3" filter="url(#borderGlow)"/>
    <text x="${badgeWidth / 2 - gapPx / 2}" y="58" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="${badgeFontSize}" font-weight="900" letter-spacing="0.8">
      <tspan fill="${theme.badgeAccent}">${escapeXml(badgeAccent)}</tspan>${badgeRest ? `<tspan dx="${gapPx}" fill="${theme.badgeRest}">${escapeXml(badgeRest)}</tspan>` : ""}
    </text>
  </g>
</svg>`;
}

function buildWeeklyDashboardSvg(card) {
  const daily = Array.isArray(card.daily) ? card.daily : [];
  const breakdown = card.breakdown || { net: 0, promo: 0, tip: 0 };
  const yen = (n) => `¥${Number(n || 0).toLocaleString("en-US")}`;
  const fmtTick = (v) => {
    if (v === 0) return "¥0";
    if (v >= 1000 && v % 1000 === 0) return `¥${v / 1000}k`;
    return yen(v);
  };

  const weekLabel = card.weekLabel || card.dateLabel || "WEEKLY SUMMARY";
  const periodText =
    `${card.period || ""}  |  ${card.activeDays || ""}`.replace(
      /^\s*\|\s*|\s*\|\s*$/g,
      "",
    );
  const amountText = card.amount || "¥0";
  const diffText = card.diffText || "";

  // Y軸最大値（日別売上の最大を5,000円単位で切り上げ、最低10,000）
  const rawMax = daily.reduce((m, d) => Math.max(m, Number(d.total || 0)), 0);
  const maxY = Math.max(10000, Math.ceil(rawMax / 5000) * 5000);

  // 日別棒グラフ描画要素
  const chartX = 104;
  const chartY = 566;
  const chartW = 846;
  const chartH = 156;
  const baseY = chartY + chartH;
  const slotW = chartW / Math.max(1, daily.length);
  const barW = 56;

  const yTicks = [0, Math.round(maxY / 2), maxY];
  const gridSvg = yTicks
    .map((tick) => {
      const ty = Math.round(baseY - (tick / maxY) * chartH);
      const stroke =
        tick === 0 ? "rgba(148, 163, 184, 0.35)" : "rgba(148, 163, 184, 0.14)";
      const dash = tick === 0 ? "" : ' stroke-dasharray="4 4"';
      return `<line x1="${chartX}" y1="${ty}" x2="${chartX + chartW}" y2="${ty}" stroke="${stroke}" stroke-width="1.5"${dash}/>
    <text x="${chartX - 10}" y="${ty + 5}" text-anchor="end" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#64748b">${escapeXml(fmtTick(tick))}</text>`;
    })
    .join("\n    ");

  const barsSvg = daily
    .map((d, idx) => {
      const cx = Math.round(chartX + slotW * (idx + 0.5));
      const bx = Math.round(cx - barW / 2);
      const total = Number(d.total || 0);
      const netTip = Number(d.net || 0) + Number(d.tip || 0);
      const promo = Number(d.promo || 0);
      const count = Number(d.count || 0);
      const dayLabel = d.dow
        ? `${d.label || ""}(${d.dow})`
        : String(d.label || "");
      const countLabel = count > 0 ? `${count}件` : "-";
      const isPeak = rawMax > 0 && total === rawMax;

      let barInner = "";
      if (total <= 0) {
        barInner = `<rect x="${bx}" y="${baseY - 4}" width="${barW}" height="4" rx="2" fill="rgba(100, 116, 139, 0.45)"/>
      <text x="${cx}" y="${baseY - 14}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="17" font-weight="800" fill="#64748b">OFF</text>`;
      } else {
        const totalH = Math.max(10, Math.round((total / maxY) * chartH));
        const topY = baseY - totalH;
        let promoH =
          promo > 0 ? Math.max(4, Math.round((promo / total) * totalH)) : 0;
        let netH = Math.max(0, totalH - promoH);
        if (netTip > 0 && netH < 4) {
          netH = 4;
          promoH = Math.max(0, totalH - netH);
        }
        const clipId = `barClip${idx}`;
        const valColor = isPeak ? "#fde047" : "#e2e8f0";
        barInner = `<clipPath id="${clipId}">
        <rect x="${bx}" y="${topY}" width="${barW}" height="${totalH}" rx="6"/>
      </clipPath>
      <g clip-path="url(#${clipId})">
        ${netH > 0 ? `<rect x="${bx}" y="${baseY - netH}" width="${barW}" height="${netH}" fill="url(#barEmerald)"/>` : ""}
        ${promoH > 0 ? `<rect x="${bx}" y="${topY}" width="${barW}" height="${promoH}" fill="url(#barGold)"/>` : ""}
      </g>
      <text x="${cx}" y="${topY - 9}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="900" fill="${valColor}">${escapeXml(yen(total))}</text>`;
      }

      return `<g>
      ${barInner}
      <text x="${cx}" y="${baseY + 26}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="18" font-weight="700" fill="#f1f5f9">${escapeXml(dayLabel)}</text>
      <text x="${cx}" y="${baseY + 49}" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="16" font-weight="600" fill="#94a3b8">${escapeXml(countLabel)}</text>
    </g>`;
    })
    .join("\n    ");

  // 収入内訳バー計算
  const netVal = Number(breakdown.net || 0);
  const promoVal = Number(breakdown.promo || 0);
  const tipVal = Number(breakdown.tip || 0);
  const sumVal = Math.max(1, netVal + promoVal + tipVal);
  const ratioW = 880;
  const tipW =
    tipVal > 0 ? Math.max(6, Math.round((tipVal / sumVal) * ratioW)) : 0;
  const promoW =
    promoVal > 0 ? Math.max(6, Math.round((promoVal / sumVal) * ratioW)) : 0;
  const netW = Math.max(0, ratioW - promoW - tipW);
  const pct = (v) => ((v / sumVal) * 100).toFixed(1);

  const kpis = [
    {
      x: 44,
      accent: "#10b981",
      label: "総配達件数",
      value: `${card.deliveries ?? "-"}件`,
      valColor: "#ffffff",
      sub: `件単価 ${card.unitPrice || "-"}`,
    },
    {
      x: 364,
      accent: "#38bdf8",
      label: "総稼働時間",
      value: String(card.hours || "-"),
      valColor: "#ffffff",
      sub: String(card.activeDays || "-"),
    },
    {
      x: 684,
      accent: "#fbbf24",
      label: "総合時給",
      value: String(card.hourly || "-"),
      valColor: "#fde047",
      sub: `正味時給 ${card.netHourly || "-"}`,
    },
  ];

  const kpiSvg = kpis
    .map(
      (k) => `<g>
    <rect x="${k.x}" y="338" width="296" height="132" rx="16" fill="rgba(10, 22, 42, 0.86)" stroke="rgba(148, 163, 184, 0.22)" stroke-width="1.5"/>
    <rect x="${k.x + 20}" y="338" width="256" height="4" rx="2" fill="${k.accent}"/>
    <text x="${k.x + 26}" y="374" font-family="${FONT_FAMILY}" font-size="20" font-weight="700" fill="#94a3b8">${escapeXml(k.label)}</text>
    <text x="${k.x + 26}" y="425" font-family="${FONT_FAMILY}" font-size="44" font-weight="900" fill="${k.valColor}">${escapeXml(k.value)}</text>
    <text x="${k.x + 26}" y="454" font-family="${FONT_FAMILY}" font-size="19" font-weight="600" fill="#cbd5e1">${escapeXml(k.sub)}</text>
  </g>`,
    )
    .join("\n  ");

  const breakdownItems = [
    { x: 72, color: "#10b981", name: "正味 (Net)", val: netVal },
    { x: 382, color: "#fbbf24", name: "プロモ (Promo)", val: promoVal },
    { x: 702, color: "#38bdf8", name: "チップ (Tip)", val: tipVal },
  ];

  const breakdownSvg = breakdownItems
    .map(
      (b) => `<g>
    <circle cx="${b.x + 8}" cy="942" r="7" fill="${b.color}"/>
    <text x="${b.x + 24}" y="949" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="#cbd5e1">${escapeXml(b.name)}</text>
    <text x="${b.x + 24}" y="974" font-family="${FONT_FAMILY}" font-size="21" font-weight="900" fill="#ffffff">${escapeXml(`${yen(b.val)} (${pct(b.val)}%)`)}</text>
  </g>`,
    )
    .join("\n    ");

  return `<svg width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="weeklyBg" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#060d1c"/>
      <stop offset="100%" stop-color="#0c1a33"/>
    </linearGradient>
    <radialGradient id="glowGold" cx="85%" cy="15%" r="55%">
      <stop offset="0%" stop-color="rgba(245, 158, 11, 0.18)"/>
      <stop offset="100%" stop-color="rgba(245, 158, 11, 0.0)"/>
    </radialGradient>
    <radialGradient id="glowEmerald" cx="15%" cy="85%" r="55%">
      <stop offset="0%" stop-color="rgba(16, 185, 129, 0.16)"/>
      <stop offset="100%" stop-color="rgba(16, 185, 129, 0.0)"/>
    </radialGradient>
    <pattern id="hudGrid" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(45, 212, 191, 0.055)" stroke-width="1"/>
    </pattern>
    <linearGradient id="weeklyGold" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fef08a"/>
      <stop offset="100%" stop-color="#f59e0b"/>
    </linearGradient>
    <linearGradient id="barEmerald" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#34d399"/>
      <stop offset="100%" stop-color="#059669"/>
    </linearGradient>
    <linearGradient id="barGold" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fde047"/>
      <stop offset="100%" stop-color="#d97706"/>
    </linearGradient>
    <filter id="weeklyHeroGlow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="0" stdDeviation="10" flood-color="#f59e0b" flood-opacity="0.45"/>
      <feDropShadow dx="0" dy="4" stdDeviation="6" flood-color="#000000" flood-opacity="0.8"/>
    </filter>
    <clipPath id="ratioClip">
      <rect x="72" y="882" width="${ratioW}" height="22" rx="11"/>
    </clipPath>
  </defs>

  <!-- 背景とHUDフレーム -->
  <rect width="${SIZE}" height="${SIZE}" fill="url(#weeklyBg)"/>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#hudGrid)"/>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#glowGold)"/>
  <rect width="${SIZE}" height="${SIZE}" fill="url(#glowEmerald)"/>
  <rect x="18" y="18" width="988" height="988" rx="20" fill="none" stroke="rgba(45, 212, 191, 0.25)" stroke-width="1.5"/>

  <!-- 四隅HUDブラケット -->
  <path d="M 18 46 V 38 A 20 20 0 0 1 38 18 H 46" fill="none" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M 978 18 H 986 A 20 20 0 0 1 1006 38 V 46" fill="none" stroke="#f59e0b" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M 18 978 V 986 A 20 20 0 0 0 38 1006 H 46" fill="none" stroke="#f59e0b" stroke-width="3.5" stroke-linecap="round"/>
  <path d="M 978 1006 H 986 A 20 20 0 0 0 1006 986 V 978" fill="none" stroke="#10b981" stroke-width="3.5" stroke-linecap="round"/>

  <!-- セクション① 上部ヒーローバナー -->
  <rect x="44" y="42" width="936" height="272" rx="20" fill="rgba(10, 22, 42, 0.88)" stroke="rgba(45, 212, 191, 0.30)" stroke-width="1.5"/>
  <g transform="translate(72, 66)">
    <g transform="scale(0.5625)">
      <rect x="0" y="0" width="96" height="96" rx="22" fill="#16db7a"/>
      <path d="M35 30 V24 C35 18 40 14 48 14 C56 14 61 18 61 24 V30" fill="none" stroke="#061622" stroke-width="6" stroke-linecap="round"/>
      <rect x="23" y="30" width="50" height="44" rx="8" fill="#061622"/>
      <path d="M35 52 H58 M51 44 L59 52 L51 60" fill="none" stroke="#16db7a" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
    <text x="72" y="31" font-family="${FONT_FAMILY}" font-size="34" font-weight="800" fill="#ffffff" letter-spacing="-0.3">Uber</text>
    <text x="73" y="53" font-family="${FONT_FAMILY}" font-size="16" font-weight="700" fill="#94a3b8" letter-spacing="2">${card.kind === "monthly" ? "MONTHLY SUMMARY" : "WEEKLY SUMMARY"}</text>
  </g>

  <rect x="616" y="68" width="336" height="46" rx="23" fill="rgba(245, 158, 11, 0.14)" stroke="#fbbf24" stroke-width="2"/>
  <text x="784" y="99" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="22" font-weight="800" fill="#fde047">${escapeXml(periodText)}</text>

  <text x="72" y="168" font-family="${FONT_FAMILY}" font-size="38" font-weight="900" fill="#ffffff">${escapeXml(weekLabel)}</text>
  <text x="68" y="280" font-family="${FONT_FAMILY}" font-size="112" font-weight="900" fill="url(#weeklyGold)" filter="url(#weeklyHeroGlow)" letter-spacing="-2">${escapeXml(amountText)}</text>

  ${
    diffText
      ? `<rect x="616" y="218" width="336" height="58" rx="29" fill="rgba(16, 185, 129, 0.14)" stroke="#10b981" stroke-width="2"/>
  <text x="784" y="256" text-anchor="middle" font-family="${FONT_FAMILY}" font-size="26" font-weight="800" fill="#6ee7b7">${escapeXml(diffText)}</text>`
      : ""
  }

  <!-- セクション② KPI 3カード -->
  ${kpiSvg}

  <!-- セクション③ 日別売上推移 -->
  <rect x="44" y="494" width="936" height="304" rx="18" fill="rgba(10, 22, 42, 0.86)" stroke="rgba(148, 163, 184, 0.22)" stroke-width="1.5"/>
  <rect x="68" y="514" width="6" height="26" rx="3" fill="#10b981"/>
  <text x="84" y="536" font-family="${FONT_FAMILY}" font-size="24" font-weight="900" fill="#ffffff">${escapeXml(card.chartTitle || "日別売上推移（月〜日）")}</text>
  <rect x="646" y="519" width="16" height="16" rx="4" fill="#10b981"/>
  <text x="670" y="534" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="#cbd5e1">正味 (Net)</text>
  <rect x="798" y="519" width="16" height="16" rx="4" fill="#fbbf24"/>
  <text x="822" y="534" font-family="${FONT_FAMILY}" font-size="19" font-weight="700" fill="#cbd5e1">プロモ (Promo)</text>

  ${gridSvg}
  ${barsSvg}

  <!-- セクション④ 収入内訳パネル -->
  <rect x="44" y="822" width="936" height="164" rx="18" fill="rgba(10, 22, 42, 0.86)" stroke="rgba(148, 163, 184, 0.22)" stroke-width="1.5"/>
  <rect x="68" y="840" width="6" height="24" rx="3" fill="#fbbf24"/>
  <text x="84" y="861" font-family="${FONT_FAMILY}" font-size="24" font-weight="900" fill="#ffffff">収入内訳</text>
  ${card.highlight ? `<text x="952" y="860" text-anchor="end" font-family="${FONT_FAMILY}" font-size="21" font-weight="800" fill="#fde047">${escapeXml(card.highlight)}</text>` : ""}

  <rect x="72" y="882" width="${ratioW}" height="22" rx="11" fill="rgba(30, 41, 59, 0.9)"/>
  <g clip-path="url(#ratioClip)">
    ${netW > 0 ? `<rect x="72" y="882" width="${netW}" height="22" fill="#10b981"/>` : ""}
    ${promoW > 0 ? `<rect x="${72 + netW}" y="882" width="${promoW}" height="22" fill="#fbbf24"/>` : ""}
    ${tipW > 0 ? `<rect x="${72 + netW + promoW}" y="882" width="${tipW}" height="22" fill="#38bdf8"/>` : ""}
  </g>

  ${breakdownSvg}
</svg>`;
}

async function main() {
  const args = process.argv.slice(2);
  const mIdx = args.indexOf("--manifest");
  if (mIdx === -1 || !args[mIdx + 1]) {
    console.error(
      "使い方: node scripts/uber-report/render_card.mjs --manifest cards.json",
    );
    process.exit(1);
  }
  const manifestPath = resolve(args[mIdx + 1]);
  const cards = JSON.parse(readFileSync(manifestPath, "utf-8"));

  for (const card of cards) {
    const outPath = resolve(card.out);
    mkdirSync(dirname(outPath), { recursive: true });

    // 週次・月次（kind: "monthly"。棒グラフの daily に週ごとの値を入れ、chartTitle で見出しを変える）
    if (
      (card.kind === "weekly" || card.kind === "monthly") &&
      Array.isArray(card.daily)
    ) {
      const svg = buildWeeklyDashboardSvg(card);
      await sharp(Buffer.from(svg)).webp({ quality: 88 }).toFile(outPath);
      console.log(
        `✅ ${card.kind === "monthly" ? "月次" : "週次"}ダッシュボード生成: ${card.out} (${card.weekLabel || card.dateLabel} / ${card.amount})`,
      );
      continue;
    }

    const bgPath = resolveBgPath(card.bg);
    const svg = buildOverlaySvg(card);

    await sharp(bgPath)
      .resize(SIZE, SIZE, { fit: "cover" })
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .webp({ quality: 85 })
      .toFile(outPath);

    console.log(
      `✅ 合成完了: ${card.out} (${card.dateLabel} / ${card.amount})`,
    );
  }
}

main().catch((err) => {
  console.error("❌ 合成エラー:", err);
  process.exit(1);
});
