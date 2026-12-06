/** ブログ記事配列を date 降順・同日なら slug 降順でソートした新配列を返す */
export function sortBlogPosts(posts) {
  return [...posts].sort((a, b) => {
    const da = String(a.date || "");
    const db = String(b.date || "");
    if (da !== db) return db.localeCompare(da);
    return String(b.slug || "").localeCompare(String(a.slug || ""));
  });
}

/** src/blog-data.json 形式（2 スペースインデント＋末尾改行）でシリアライズする */
export function serializeBlogData(posts) {
  return JSON.stringify(sortBlogPosts(posts), null, 2) + "\n";
}
