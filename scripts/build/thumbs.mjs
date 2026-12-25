import { existsSync, statSync } from "fs";
import { mkdir, rename, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { OUTPUT_DIR, PROJECT_DIR } from "./context.mjs";

// ==========================================
// 一覧の絵の小さい版 (dist/blog/images/thumb/<幅>/<images からの相対パス>.webp)
// GP のトップも同じ住所を使うので、決まりを変えるときは両方を直す
// ==========================================

const THUMB_WIDTHS = [480, 800];
const CONCURRENCY = 8;

export const thumbRel = (rel, width) =>
  `thumb/${width}/${rel.replace(/\.[^./]+$/, "")}.webp`;

/**
 * 元より小さい幅だけを作り、元の絵の寸法と作った幅を返す。
 * 元が無い・読めない絵は Map に入れない（一覧は元の絵だけを出す）。
 */
export async function buildThumbnails(rels) {
  const startMs = Date.now();
  const { default: sharp } = await import("sharp");
  // 並べて処理するので、1 枚の中では並列にしない（全コアを使い切らないため）
  sharp.concurrency(1);

  const result = new Map();
  const queue = [...rels];
  let made = 0;
  let kept = 0;
  let failed = 0;

  async function handle(rel) {
    const source = join(PROJECT_DIR, "src", "images", rel);
    if (!existsSync(source)) {
      failed++;
      return;
    }
    const sourceTime = statSync(source).mtimeMs;
    const { width, height } = await sharp(source).metadata();
    const widths = THUMB_WIDTHS.filter((w) => w < width);
    for (const w of widths) {
      const out = join(OUTPUT_DIR, "blog", "images", thumbRel(rel, w));
      if (existsSync(out) && statSync(out).mtimeMs >= sourceTime) {
        kept++;
        continue;
      }
      const data = await sharp(source)
        .resize({ width: w })
        .webp({ quality: 80 })
        .toBuffer();
      await mkdir(dirname(out), { recursive: true });
      // 途中で止まった書きかけが「元より新しい」と扱われないように、別名で書いてから移す
      await writeFile(`${out}.tmp`, data);
      await rename(`${out}.tmp`, out);
      made++;
    }
    result.set(rel, { width, height, widths });
  }

  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (queue.length) {
        const rel = queue.shift();
        try {
          await handle(rel);
        } catch (e) {
          failed++;
          console.warn(`⚠️  小さい版を作れません ${rel}: ${e.message}`);
        }
      }
    }),
  );

  const seconds = ((Date.now() - startMs) / 1000).toFixed(1);
  console.log(
    `🖼️  一覧の小さい版: 元 ${result.size}枚・作成 ${made}枚・そのまま ${kept}枚・飛ばし ${failed}件 [${seconds}s]`,
  );
  // 処理の順は毎回変わるので、指紋に使えるように並べ直す
  return new Map([...result].sort(([a], [b]) => (a < b ? -1 : 1)));
}
