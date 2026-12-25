// 機種 DB の一覧（src/machine-db/machine-db.js）が最初に読む、軽いデータの控えを作る。
//   machine-db/list-recent.json : 最初に出る年代（今年の 2 年前以降）と、導入日の分からない機種。これで先に描く
//   machine-db/list-older.json  : それより前の機種。描いたあとに裏で読む
// DB から全機種を取ると 1 秒以上待つので、一覧はこの控えで描き、控えより新しい分だけを裏で DB に聞く。
// 列の名前は、一覧が DB から取るとき（SELECT の別名）と同じにする（同じ関数 toMachine で読むため）
const SOURCE_BASE = "https://pachinko-spec.info/spec/";

/** 0・空文字・空の配列は null にする（一覧側は「無い」と同じに扱う。並びが短くなり、圧縮も効く） */
const orNull = (v) =>
  v === 0 || v === "" || v === undefined || (Array.isArray(v) && v.length === 0)
    ? null
    : v;

const COLUMNS = {
  name: (m) => m.name,
  slug: (m) => m.slug,
  type: (m) => m.type,
  prob: (m) => m.prob,
  base_probability: (m) => m.baseProbability,
  border_equiv: (m) => m.borderEquiv,
  rb: (m) => m.rb,
  yutime_trigger: (m) => m.yutimeTrigger,
  yutime_spins: (m) => m.yutimeSpins,
  avg_chain: (m) => (m.avgChainCalc ? null : m.avgChain),
  avg_chain_calc: (m) => m.avgChainCalc,
  avg_acquired: (m) => m.avgAcquired,
  entry_rate: (m) => m.entryRate,
  real_cont_rate: (m) => m.realContRate,
  rush_rate: (m) => m.rushRate,
  aliases: (m) => m.aliases,
  name_kana: (m) => m.nameKana,
  release_date: (m) => m.releaseDate,
  maker: (m) => m.maker,
  // 収集元の番号だけにして短くする（一覧側で元の形に戻す）
  source_url: (m) =>
    m.sourceUrl?.startsWith(SOURCE_BASE)
      ? Number(m.sourceUrl.slice(SOURCE_BASE.length).replace(/\/$/, "")) ||
        m.sourceUrl
      : m.sourceUrl,
  created_at: (m) => m.createdAt,
  formerNames: (m) => m.formerNames,
  hitStatus: (m) => m.hitSpec?.status,
  hitTotal: (m) => m.hitSpec?.total,
  hitZugara: (m) => m.hitSpec?.zugara,
  hitCharge: (m) => m.hitSpec?.charge,
  hitPublished: (m) => m.hitSpec?.published,
  // 突入率は、確かめている途中の機種では使わないので運ばない
  hitRush: (m) => (m.hitSpec?.status === "review" ? null : m.hitSpec?.rush),
  hitJitan: (m) => (m.hitSpec?.status === "review" ? null : m.hitSpec?.jitan),
  hitEntryBasis: (m) => m.hitSpec?.entryBasis,
  hitSuddenRush: (m) => m.hitSpec?.suddenRush,
  hitRushText: (m) =>
    m.hitSpec?.rushText ? { value: m.hitSpec.rushText.value } : null,
  // 一覧では名前・確率・回転数だけ使う（条件や出玉の内訳は機種ページで見る）
  hitSpecials: (m) =>
    m.hitSpec?.specials?.map(({ name, denom, spins }) => ({
      name,
      denom,
      spins,
    })),
};

/**
 * @param {object[]} machines 住所（slug）を付けた機種
 * @param {string | undefined} updatedAt 控えを作った時点の、DB の最後の更新日時
 * @param {number} [thisYear] 今年
 * @returns {{ recent: string, older: string }} 2 つの控えの中身
 */
export function machineListJson(
  machines,
  updatedAt,
  thisYear = new Date().getFullYear(),
) {
  // 一覧の年代の基本（machine-db.js の DEFAULT_YEAR）と同じ区切り
  const since = `${thisYear - 2}-01-01`;
  const isOlder = (m) => Boolean(m.releaseDate) && m.releaseDate < since;
  const columns = Object.entries(COLUMNS);
  const toJson = (list) =>
    JSON.stringify({
      updatedAt: updatedAt ?? null,
      since,
      total: machines.length,
      sourceBase: SOURCE_BASE,
      cols: columns.map(([name]) => name),
      rows: list.map((m) => columns.map(([, read]) => orNull(read(m)))),
    });
  return {
    recent: toJson(machines.filter((m) => !isOlder(m))),
    older: toJson(machines.filter(isOlder)),
  };
}
