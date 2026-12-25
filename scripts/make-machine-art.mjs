// 機種バナーの背景の絵（オリジナル）を足すときに使う。この PC だけで動かす道具（ビルドでは使わない）
//   1. 下の SCENES に「絵の名前: 場面の英文」を足し、assets/machine-art/index.json の series に [機種名の正規表現, 絵の名前] を足す
//   2. node scripts/make-machine-art.mjs [枚数=5]  → まだ無い絵の分の実行ファイル gemini-run.js を scratch に書く
//   3. Playwright MCP の browser_run_code_unsafe（filename）で gemini-run.js を実行する（Gemini の Web 版。PNG が scratch にできる）
//   4. 絵を目で確かめる（文字・人物・既存の作品に似た物が入っていないか）
//   5. node scripts/make-machine-art.mjs --export  → assets/machine-art/<名前>.webp（1200×630）にする
//   6. node scripts/generate-machine-banners.mjs  → バナーとカード用の小さい絵を作り直す
// 注意点（送信が効かない・上限など）→ docs/knowledge/reference/dev-environment-setup.md「Gemini（Web・Pro アカウント）で作る」
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const DIR = "H:/gravity/archive/scratch/machine-art";
const ART_DIR = fileURLToPath(
  new URL("../assets/machine-art", import.meta.url),
);
fs.mkdirSync(DIR, { recursive: true });

if (process.argv[2] === "--export") {
  const files = fs.readdirSync(DIR).filter((f) => /^[a-z_]+\.png$/.test(f));
  for (const f of files)
    await sharp(`${DIR}/${f}`)
      .resize(1200, 630, { fit: "cover" })
      .webp({ quality: 82, smartSubsample: true })
      .toFile(`${ART_DIR}/${f.replace(/\.png$/, ".webp")}`);
  console.log(`${files.length} 枚を ${ART_DIR} へ入れた`);
  process.exit(0);
}

const N = Number(process.argv[2] || 5);
const HEAD =
  "Generate one 16:9 landscape image in Japanese anime style (not a photo). ";
const TAIL =
  "High-quality anime-style background illustration, clean line art, crisp edges, dramatic lighting, large simple shapes. Wide composition: the LEFT 50% of the frame is darker and nearly empty for a headline, the main visual is on the RIGHT side, keep the lower third calm. Completely original design: do not depict or resemble any existing character, franchise, brand or logo. No text, no letters, no numbers, no logos, no watermark.";
// 有名シリーズだけ（ユーザー指定 2026-12-25）。下に無い 9 枚（sea_day sea_deep sea_okinawa sengoku_sakura
// sengoku_gold red_lily_cafe highland_flowers night_sky_swords seven_stars）も作成済み
const SCENES = {
  crimson_sea:
    "A vast crimson sea under a strange red sky, broken giant concrete towers rising from the water, a thin ring of white light high in the sky, a futuristic fortress city far away.",
  golden_blade:
    "A night mountain top with a tall golden sword standing in dark rock, a wolf made of golden light on the ridge behind it, glowing embers floating in the air.",
  moonlit_chase:
    "A dark green classic vintage car racing along a winding cliff road above a moonlit sea, sparkling jewels and banknotes flying in the wind behind it, an old European castle in the distance.",
  space_colony:
    "Outer space above the blue Earth, gigantic cylindrical space colonies with lit windows, streaks of green and pink light crossing the starfield.",
  old_well:
    "An old stone well in a foggy dark forest clearing at night, an old cathode-ray television on the grass glowing with white static, eerie blue mood.",
  science_magic_city:
    "A futuristic academy city with white wind turbines and towers at blue hour, a giant glowing magic circle opening in the sky, the circle drawn only with plain rings and straight geometric lines (no runes, no glyphs, no script), blue lightning.",
  edo_night_rain:
    "A canal street in Edo-period Japan on a rainy night, paper lanterns, a lone red paper umbrella lying open on a wooden bridge, a thin silver thread shining across the dark.",
  snow_clockwork:
    "A snowy fantasy forest at night with a grand mansion, big ice crystals and floating golden clock gears around it, pale moonlight.",
  song_of_light:
    "A ruined futuristic stadium under a huge full moon, ribbons of glowing light flowing like a melody in the air, large orange and blue crystals.",
  tokyo_red_moon:
    "A rainy back alley of a big Japanese city at midnight, a huge red moon between buildings, crimson crystal tendrils spreading on wet walls.",
  dream_labyrinth:
    "A surreal dreamlike labyrinth of giant clock faces (blank dials with only hands and plain tick marks, absolutely no Roman or Arabic numerals), paper-cut flowers and floating stairs in pink and purple, soft magical light.",
  quarry_rider:
    "A powerful black motorcycle parked on a rocky quarry cliff at sunset, a huge explosion of sparks and dust behind it, strong wind.",
  fire_city:
    "A night city street with swirling blue and orange flames forming a huge vortex, a red fire engine with lights in the distance.",
  giant_shadow:
    "A Japanese city at dusk with the huge silhouette of a giant monster in smoke behind the buildings, a pillar of warm light falling from the clouds.",
  carpenter_festival:
    "A lively festival at a traditional wooden construction yard, a gigantic wooden mallet, a tall timber tower, wood shavings and confetti flying under a bright blue sky. The yard is completely deserted: absolutely no people, no figures, no faces. All cloth and lanterns are plain solid colors with no crests, emblems or writing.",
  circus_strings:
    "A big circus tent at night under a crescent moon, glowing puppet strings hanging from the dark sky, brass gears and wooden puppet hands in the shadows.",
};

const jobs = [];
let left = 0;
for (const [key, scene] of Object.entries(SCENES)) {
  const out = `${DIR}/${key}.png`;
  if (fs.existsSync(out) || fs.existsSync(`${ART_DIR}/${key}.webp`)) continue;
  left++;
  if (jobs.length < N)
    jobs.push({ key, out, prompt: `${HEAD}${scene} ${TAIL}` });
}

// Playwright MCP の browser_run_code_unsafe（filename）で実行する。中では fs が使えない
const code = `async (page) => {
  const JOBS = ${JSON.stringify(jobs)};
  const results = [];
  // 送れたら true。押しても画面が反応しないことがあるので、文が残っていたら false を返して開き直す
  const send = async (prompt) => {
    await page.goto('https://gemini.google.com/images');
    const box = page.getByRole('textbox', { name: 'Gemini へのプロンプトを入力' });
    await box.waitFor({ timeout: 30000 });
    await page.waitForTimeout(3000);
    const ar = page.getByRole('button', { name: 'アスペクト比' });
    if (await ar.count()) {
      await ar.click();
      await page.waitForTimeout(500);
      await page.getByRole('menuitemradio', { name: '16:9' }).click().catch(() => page.getByText('16:9', { exact: true }).first().click());
      await page.waitForTimeout(500);
    }
    await box.fill(prompt);
    await page.waitForTimeout(1000);
    await page.locator('button[aria-label="プロンプトを送信"]').click({ timeout: 5000 }).catch(() => box.press('Enter'));
    await page.waitForTimeout(6000);
    const rest = (await box.count()) ? ((await box.first().textContent().catch(() => '')) || '') : '';
    return page.url().includes('/app/') || rest.length < 40;
  };
  for (const j of JOBS) {
    const t0 = Date.now();
    let status = 'ok';
    let tries = 0;
    try {
      let sent = false;
      while (!sent && tries < 4) { tries++; sent = await send(j.prompt); }
      if (!sent) throw new Error('送信できない');
      const img = page.locator('img[alt="（AI 生成）"]').last();
      const limit = page.getByText(/limit resets|上限に達しました|上限は.*リセット/).first();
      const hit = await Promise.race([
        img.waitFor({ timeout: 150000 }).then(() => false),
        limit.waitFor({ timeout: 150000 }).then(() => true, () => new Promise(() => {})),
      ]);
      if (hit) throw new Error('LIMIT: ' + ((await limit.textContent().catch(() => '')) || ''));
      await page.waitForTimeout(1500);
      await img.click();
      await page.waitForTimeout(1500);
      await page.locator('button[aria-label="その他のオプション"]').last().click();
      await page.waitForTimeout(800);
      const [dl] = await Promise.all([
        page.waitForEvent('download', { timeout: 90000 }),
        page.locator('.cdk-overlay-container button').filter({ hasText: 'ダウンロード' }).last().click(),
      ]);
      await dl.saveAs(j.out);
    } catch (e) {
      status = 'fail: ' + String(e.message || e).split('\\n')[0].slice(0, 160);
    }
    results.push({ key: j.key, tries, sec: Math.round((Date.now() - t0) / 1000), status });
    if (status.includes('LIMIT')) break;
    if (j !== JOBS[JOBS.length - 1]) await page.waitForTimeout(20000);
  }
  return results;
}
`;
fs.writeFileSync(`${DIR}/gemini-run.js`, code);
console.log(
  `今回 ${jobs.length} 枚: ${jobs.map((j) => j.key).join(", ")}（残り ${left} / 全 ${Object.keys(SCENES).length}）`,
);
