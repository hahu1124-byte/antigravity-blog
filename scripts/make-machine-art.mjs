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
  // ここから 2 回目（2026-12-25・3 機種以上ある作品か、広く知られた作品）
  explosion_meadow:
    "A bright fantasy meadow with a small stone-walled starter town, a colossal distant pillar of orange and red magic light blooming like a flower into the blue sky, ring-shaped clouds around it.",
  infected_city:
    "An abandoned American city street on a rainy night, overturned police barricades, broken windows, green chemical fog and red emergency lights, a dark laboratory tower far away.",
  wild_valley:
    "A vast primeval valley at golden hour with giant ribs of an ancient beast arching over the grass, a hunter's camp with a tent and a cooking fire, the distant silhouette of a huge winged creature in the clouds.",
  monster_harbor:
    "A stormy harbor at night, an enormous unseen creature moving under the black sea with pale blue light glowing through the water, a towering wave behind cargo cranes, searchlights in the rain.",
  tomb_throne:
    "A colossal ancient tomb of white and black marble rising from a misty swamp at night, an empty obsidian throne on the steps, violet flames and dark banners without emblems.",
  chess_throne:
    "Huge black and white chess pieces standing in a ruined futuristic city at dusk, crimson light breaking through dark purple clouds, falling feathers.",
  time_lab:
    "A cluttered retro electronics laboratory at sunset, old CRT monitors, copper coils and nixie-like glass tubes glowing without any digits, blue electric sparks forming a tunnel of light.",
  sky_concert:
    "A floating concert stage high above an alien ocean planet with two moons, streaks of white missile-like contrails weaving through the sky, waves of colorful sound light.",
  moon_module:
    "A lunar surface base inside a huge glass sphere colony, a towering column of red and green light blades crossing the starry sky, Earth in the distance.",
  dungeon_crystal:
    "A gigantic underground dungeon cavern with glowing blue crystals, a stone staircase spiralling down, torches, a lone adventurer's sword stuck in the ground.",
  blue_lake_kingdom:
    "A peaceful fantasy forest kingdom around a glowing turquoise lake, waterfalls, wooden towers and a huge cavern gate, magic particles in the air.",
  wizard_plateau:
    "A wide green plateau with a small wooden farmhouse, a wizard's staff leaning on a stone wall, a giant swirl of water and wind magic in the evening sky.",
  shield_dawn:
    "A large round metal shield with a plain green gem standing upright on a battlefield at dawn, the sky cracked with waves of red and purple light, a line of distant castles.",
  bike_shrine_night:
    "A line of customized Japanese motorcycles parked at the bottom of shrine steps at night, a red torii gate, headlights cutting through mist, cherry petals.",
  underground_arena:
    "A secret underground fighting arena with a circular sand floor and high wooden fence, harsh spotlights from above, dust and sweat steam in the air, nobody inside.",
  night_pitch:
    "A futuristic soccer stadium at night glowing in electric blue, a soccer ball with a trail of blue flames flying toward the goal net, shards of light.",
  crater_city:
    "A modern city with a gigantic perfectly round crater in the middle, clouds blown apart in a ring by a single shockwave, bright midday sun.",
  kingdom_ruins_green:
    "Ancient castle ruins covered by green hills and giant roots, a wooden tavern on a hill, seven beams of light rising to the sky, medieval fantasy.",
  guild_dragon:
    "A lively medieval port town with a huge guild hall by the sea, a gigantic dragon shape made only of swirling flames circling in the evening sky.",
  nine_meteors:
    "Nine bright streaks of light flying in formation across the stratosphere above a dark ocean, a hidden island base with searchlights, retro-futuristic mood.",
  yokai_forest:
    "A deep Japanese forest at midnight with floating blue will-o'-the-wisps, an old thatched hut on stilts beside a pond, crooked trees and a huge yellow moon.",
  ufo_night_town:
    "A cozy 1980s Japanese suburban town at night, a round colorful flying saucer hovering above the roofs, yellow lightning bolts and twinkling pop stars.",
  pink_comet_town:
    "A Japanese residential hill town at twilight, a pink comet exploding into hearts and flower petals in the sky, dreamy sparkling air.",
  school_council_moon:
    "An elegant old wooden study at night with a huge arched window and a full moon outside, two empty chairs facing each other across a desk with a tea set, deep red curtains.",
  date_aquarium:
    "A romantic aquarium tunnel with blue light and fish swimming overhead, two paper cups on a bench, soft bokeh, no people.",
  otaku_town:
    "A colorful Japanese electronics district street at evening with many plain blank signboards and glowing shop lights, a pile of game boxes with blank covers in front.",
  sakura_slope:
    "A long residential slope lined with cherry trees in full bloom, a white beret carried by the wind, pencils and blank sketch paper flying in the spring light.",
  stairwell_school:
    "A surreal modern school with an endless spiral stairwell seen from below, bold red and white geometric shapes, a huge crescent moon, scattered stationery floating in the air.",
  cicada_village:
    "A small mountain village with steep thatched roofs at a burning orange sunset, rice terraces, a shrine storehouse, long eerie shadows.",
  cyber_city_net:
    "A cyberpunk Asian megacity at night seen from a rooftop, dense buildings and canals, translucent green network lines of light spreading across the sky with no characters or code.",
  star_fleet:
    "A grand space fleet of hundreds of plain elongated warships in formation before a giant golden nebula, beams of light crossing the darkness.",
  sacred_tree_moon:
    "A giant sacred tree with a rope around its trunk in a feudal Japanese forest, a pink shard of crystal glowing on the roots, full moon, drifting mist.",
  spear_shrine:
    "An old stone cellar under a mountain temple broken open, an ancient ragged spear stuck in rock, golden lightning and storm clouds swirling above the roof.",
  spirit_stars:
    "A hilltop Japanese cemetery at night under an enormous river of stars, small floating spirit flames, one huge shooting star crossing the sky.",
  mountain_pass_night:
    "A steep Japanese mountain pass at night seen from above, hairpin corners with long red and white light trails, tire smoke, city lights below.",
  gym_morning:
    "A bright modern gym in the morning sun, a heavy barbell on the floor, dumbbells and a punching bag, dynamic light rays and floating chalk dust.",
  ring_spotlight:
    "An empty wrestling ring under blazing spotlights in a packed dark arena, lightning-like energy around the ropes, golden confetti falling.",
  underground_casino:
    "A luxurious secret underground casino with green tables, blank playing cards and gold chips flying, a giant steel vault machine at the back, sinister red light.",
  riverbank_sunset:
    "A Japanese riverbank at a fiery sunset with an old wooden school building, a tall wooden geta sandal pair and a wooden sword on the grass, cherry blossoms in strong wind.",
  edo_castle_gold:
    "A magnificent Edo castle keep with golden roof ornaments shining at night, fireworks and gold coins without markings raining down, a white hawk flying.",
  edo_highway:
    "The old Tokaido highway in Edo Japan on a clear morning, rows of pine trees, a tea house with plain banners, travel hats and a walking stick on a bench, distant Mount Fuji.",
  petal_battlefield:
    "A Sengoku-era battlefield covered with pink petals, colorful plain war banners in the wind, a decorated naginata and a sword crossed in the ground, brilliant sunrise.",
  sengoku_night_battle:
    "A Sengoku-era night battle camp seen from a hill, thousands of torches, a burning castle, a black iron samurai helmet on a rock, sparks in the wind.",
  three_kingdoms:
    "An ancient Chinese river battle at night with hundreds of wooden warships in flames, a great fortress gate, a halberd standing on a cliff, red sky.",
  showa_town:
    "A cheerful Showa-era Japanese downtown street with a huge plain red setting sun, wooden houses, a single wooden geta sandal tumbling through the air, swirling rainbow clouds, playful comic mood, nobody around.",
  winter_avenue:
    "A long avenue of tall straight snow-covered trees in soft morning light, a single wooden bench with a white scarf, gentle snowflakes, romantic and quiet.",
  armored_train:
    "A massive black armored steam locomotive crossing an iron bridge at night in feudal-steampunk Japan, glowing orange furnace light, green mist in the valley.",
  ruin_frontier:
    "An endless game-like frontier with colossal broken ancient machines overgrown by forest, a floating ruined gate, a black moonlit wolf-shaped cloud far away.",
  star_magic_sea:
    "A seaside city at night, a gigantic beam of pink starlight shot into the sky, layers of glowing plain geometric circles without letters, white feathers.",
  tank_town:
    "A plain olive-green battle tank parked on a grassy hill above a small sunny Japanese seaside port town, blue sky with big clouds.",
  gun_desert:
    "A ruined futuristic city half buried in red desert at sunset, a sniper rifle resting on a collapsed highway, thin red laser lines across the dust.",
  warship_sea:
    "A powerful grey battleship cutting through a brilliant blue ocean, huge white spray, sparkling cubes of blue light rising from the water, summer clouds.",
  black_wings_night:
    "A pair of gigantic black wings made of shadow spreading across a deep red night sky above a modern city skyline, black feathers and glowing embers drifting down.",
  light_beam_city:
    "A dark Tokyo rooftop at midnight with thin vertical blue laser beams scanning the air, wet concrete, cold white moonlight, tense science-fiction mood.",
  eclipse_sword:
    "A hill of countless old swords under a black solar eclipse, one enormously large plain iron sword in the center, dark red clouds, medieval dark fantasy.",
  pirate_port:
    "A lawless Southeast Asian harbor at dusk, an old torpedo boat at a wooden pier, neon lights without letters, palm trees, two crossed smoke trails.",
  shanghai_night:
    "1930s Shanghai at night with art deco buildings along the river, a vintage black car, jazz club lights without letters, blue energy swirling around a stone lion.",
  bamboo_moon:
    "A dense bamboo forest at night under a large pale moon, a single cane sword half drawn on a stone, a clean slash of light cutting falling bamboo leaves.",
  spider_lily_field:
    "An abandoned European battlefield overgrown with endless red spider lilies, wrecked rusty multi-legged machines, broken train tracks, grey-blue sky.",
  chess_rainbow_sky:
    "An impossible fantasy world with gigantic colorful chess pieces standing on the horizon, floating islands and stacked books, vivid pink and cyan sky.",
  dead_town_sunset:
    "A barricaded Japanese school gate at blood-orange sunset, abandoned cars and a school bus, torn curtains in the wind, birds circling, no people and no corpses.",
  valhalla_arena:
    "A colossal white marble coliseum floating among golden clouds, divine light from above, a cracked arena floor, broken spears and a giant war horn.",
  thunder_temple:
    "A gigantic Greek temple on a mountain peak struck by golden and rainbow lightning, dark storm clouds, molten red fire deep below the cliff.",
  toy_train_coast:
    "A cute retro steam train running along a miniature-like map of colorful Japanese islands, castles, hot springs and harbors as toy models, blue sky.",
  live_stage:
    "A huge live concert stage with electric guitars on stands, a drum kit and microphone stands, no amplifiers or speakers on stage (nothing with brand plates), sweeping starlight beams in pink, blue and gold, a sea of glow sticks.",
  static_city:
    "A Japanese city in summer haze, colossal motionless silhouettes standing in thick fog far beyond the buildings, a blue-violet glitch of light in the sky, power lines.",
  cat_hills:
    "A comical battlefield of round green hills with two toy-like castles facing each other, small puffy clouds shaped like paw prints, bright flat colors.",
  summer_yokai_town:
    "A nostalgic Japanese hillside town on a summer evening, an old capsule toy machine glowing under a giant tree, tiny friendly spirit lights, big thunderhead clouds.",
  twilight_lake:
    "An eternal crimson twilight over a still lake, an old thatched house on the shore, floating paper lanterns drifting on the water, red spider lilies.",
  crimson_moon_palace:
    "A gothic palace on a cliff under a giant crimson moon, red rose petals and glowing ruby magic in the air, a half-open velvet curtain window.",
  dark_castle_storm:
    "A dark fantasy castle in ruins under a violent thunderstorm, a giant stone demon gate with violet fire, heavy metal album mood.",
  scarlet_harbor:
    "A futuristic artificial island academy in a night harbor with a long suspension bridge, scarlet flames swirling above the sea, empty golden bullet shells in the air.",
  ninja_rooftop:
    "Traditional tiled rooftops at night under a full moon, shuriken and cherry petals in a whirlwind, a scroll unrolling with blank paper, green and purple ninja smoke.",
  colosseum_dusk:
    "A medieval fantasy colosseum at dusk with plain flags of many countries, a crown resting on a stone pedestal, crossed sword and shield, glowing clouds.",
  ancient_village:
    "An ancient mountain village with straw-roofed houses in a wide green field, a carved white wooden mask on an altar with a bonfire, misty mountains at dawn.",
  seaside_cafe:
    "A white retro cafe on a seaside cliff in summer, terrace tables with iced coffee, five flower pots of different colors, turquoise sea and big clouds.",
  // 3 回目（2026-12-25・残りの作品もの）
  abyss_pit:
    "A gigantic circular pit in the middle of an island town, layered cliffs going down into glowing green-gold mist, hanging wooden houses and windmills on the edge.",
  street_fight_alley:
    "An empty back-alley fighting spot in a big city at night, wire fence, stacked crates, a pair of worn red fighting gloves on an oil drum, a burst of blue energy light.",
  cloud_wave_sky:
    "Huge ocean-like waves made of clouds and shining green light particles in the sky, a small glowing surfboard flying along the wave, coral-like rock towers.",
  devoured_wasteland:
    "A ruined Japanese city eaten away with enormous round bite-like holes through the skyscrapers, orange sunset, a huge black mechanical scythe-like weapon stuck in the ground.",
  derby_turf:
    "A beautiful horse racing turf course on a sunny afternoon, white rails, flying grass and dust, a golden trophy without engraving in the foreground, grandstand far away.",
  demon_academy:
    "A grand black magic academy castle floating over a moonlit lake, a colossal plain ring of dark violet light above the towers, cracked ancient stone throne.",
  elite_school:
    "An ultra-modern elite high school campus built on an artificial island, glass buildings, a long corridor in cold evening light, a single white chess king on a desk.",
  virtual_meadow:
    "A fantasy virtual world meadow full of colorful flowers, one enormous black tower shield standing alone, soft purple smoke, floating glowing cubes in the sky.",
  club_feather_fan:
    "A colorful city nightclub at midnight with laser lights and a DJ booth, a white crane-feather fan lying on the turntable, ancient Chinese paper lanterns hanging above.",
  mahjong_night:
    "A green mahjong table under a warm spotlight, the ivory tiles seen only from their blank back side, a tile flying with a trail of lightning, golden sparks.",
  insect_sky:
    "A fantasy sky world between land and sea with a rainbow aurora road, medieval castles on cliffs, giant translucent insect wings glowing in the light.",
  hero_tree:
    "A colossal divine tree with rainbow-colored roots spreading over a peaceful seaside town and a big bridge, colorful flower petals dancing in light.",
  atelier_summer:
    "A sunny summer island with a small hideout cabin full of plants, a big iron cauldron with sparkling liquid, glass bottles and fruits on a table, a quiet lake and ruins.",
  cosmic_harbor:
    "A pirate-like wooden and steel sailing ship floating in a colorful cosmic sea of galaxies, a clockwork planet and rings of light behind it.",
  symphony_ruin:
    "A ruined grand concert hall with an open broken roof, a black grand piano in moonlight, ribbons of plain light flowing like music, a conductor's baton glowing red.",
  frozen_blue_world:
    "A digital world where a modern city is frozen in transparent blue, crystal buildings, a pair of black butterfly wings made of light in the sky.",
  neon_rail_city:
    "A cyberpunk Osaka-like entertainment district at night, dense blank neon signs, a sleek bullet train running on an elevated track, steam and red-purple light.",
  lily_fortress:
    "A modern girls' academy fortress by the sea at dawn, white lilies blooming in front, a huge futuristic greatsword stuck in the ground, distant strange clouds.",
  crystal_ruin_city:
    "A ruined Tokyo-like bay city overgrown with violet crystals, a giant half-built tower, thin red threads of light crossing the dark sky, snow-like glittering dust.",
  moon_magic_field:
    "A gigantic full moon low over a silver grass field at night, seven plain colored light rings floating, two huge round-shaped stone puppets facing each other far away.",
  office_dawn:
    "A Tokyo business district at dawn seen from a construction rooftop, a loosened necktie and a white helmet on a steel beam, burning red sun between skyscrapers.",
  necromancer_alley:
    "A Shinjuku-like night district alley with purple fog, floating blue ghost flames, an ornate old skull-shaped mask on a heap of old books, blank neon signs.",
  steam_london:
    "A foggy steampunk London at night divided by a huge wall, clock tower with a blank dial, green glowing spheres floating above the roofs, a vintage black car.",
  old_storehouse_tools:
    "An old Kyoto storehouse at dusk with antique tools floating in soft light: a paper umbrella, a mirror, a comb box and a folding fan, falling maple leaves.",
  door_between_worlds:
    "An old wooden door standing open between two worlds: a cozy Japanese countryside house room on one side and a bright fantasy forest with a castle on the other.",
  summoning_tower:
    "A lone tall stone tower in a starry fantasy forest at night, a huge plain glowing summoning ring on its roof, blue butterflies of light and a dark throne.",
  noble_manor_night:
    "A noble European manor garden at night, a silver dagger and a red rose on a stone rail, a black cloak flying on the balcony, cold moonlight.",
  broom_palace:
    "A pastel royal palace under a rainbow night sky, a hand-made flying broom with small gadgets leaning on a balcony, floating glowing gemstones.",
  angel_heaven:
    "Heaven's golden gate above bright clouds with white feathers falling, a dark cracked gate of the underworld with embers below, dramatic contrast of light and dark.",
  witch_city:
    "A gothic European town at night with crooked roofs, a coffin with chains standing on the cobblestone street, purple witchfire, a crescent moon.",
  peach_river:
    "A giant shining peach floating on a clear Japanese mountain river, cherry petals, a katana and a small flag without emblem on the shore, a demon island far away.",
  night_stadium:
    "A baseball stadium at night under floodlights, a white ball with a comet tail flying over the outfield, a wooden bat on the grass, bright pop colors.",
  savanna_king:
    "A wide golden grassland at sunrise with a big rock and an acacia tree, the dark shape of a lion resting on the rock, distant zebras and elephants, warm light and drifting dust.",
  clear_stream:
    "A crystal-clear Japanese mountain stream in early summer, sweetfish jumping with water splashes, a fishing rod on a rock, fresh green leaves.",
  zodiac_shrine:
    "A festive New Year shrine on a snowy mountain at sunrise, twelve different colored paper lanterns without drawings floating around a red torii gate.",
  adventure_island:
    "A bright tropical adventure island with a volcano, palm trees, a stone axe and a skateboard on a jungle path, floating fruits, retro game mood without pixels.",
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
      const img = page.locator('img[alt="（AI 生成）"]').last();
      const limit = page.getByText(/limit resets|上限に達しました|上限は.*リセット/).first();
      // 「お手伝いが難しい」と返ることがある（たまたまのことが多い）→ 新しい会話で 1 回だけ送り直す
      const refuse = page.getByText(/having a hard time fulfilling|can't (create|generate|help)|生成できません|お手伝いできません|お応えできません/).first();
      const seen = (loc, name) => loc.waitFor({ timeout: 150000 }).then(() => name, () => new Promise(() => {}));
      let got = '';
      for (let round = 0; round < 2 && got !== 'img'; round++) {
        let sent = false;
        for (let k = 0; k < 4 && !sent; k++) { tries++; sent = await send(j.prompt); }
        if (!sent) throw new Error('送信できない');
        got = await Promise.race([
          img.waitFor({ timeout: 150000 }).then(() => 'img'),
          seen(limit, 'limit'),
          seen(refuse, 'refuse'),
        ]);
        if (got === 'limit') throw new Error('LIMIT: ' + ((await limit.textContent().catch(() => '')) || ''));
      }
      if (got !== 'img') throw new Error('断られた');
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
