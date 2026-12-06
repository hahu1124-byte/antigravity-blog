let _matter = null;
let _remarkProcessor = null;

async function getMatter() {
  if (!_matter) {
    _matter = (await import("gray-matter")).default;
  }
  return _matter;
}

async function getRemarkProcessor() {
  if (!_remarkProcessor) {
    const [{ remark }, { default: remarkGfm }, { default: remarkHtml }] =
      await Promise.all([
        import("remark"),
        import("remark-gfm"),
        import("remark-html"),
      ]);
    _remarkProcessor = remark()
      .use(remarkGfm)
      .use(remarkHtml, { sanitize: false });
  }
  return _remarkProcessor;
}

/** Markdown 文字列の Frontmatter と本文をパースする（遅延ロード） */
export async function parseMarkdownFrontmatter(raw) {
  const matter = await getMatter();
  return matter(raw);
}

/** Markdown 本文を HTML 文字列へ変換する（遅延ロード） */
export async function renderMarkdownToHtml(content) {
  const processor = await getRemarkProcessor();
  const result = await processor.process(content);
  return result.toString();
}
