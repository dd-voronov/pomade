// Pomade — which files are markdown, by extension: one list for the editor, the file tree and main.

export const MARKDOWN_EXTS: ReadonlySet<string> = new Set(['md', 'markdown', 'mdown', 'mkd', 'mdx'])

/** Whether the file at `path` is a markdown document. */
export const isMarkdownFile = (path: string): boolean =>
  MARKDOWN_EXTS.has(/\.([^./]+)$/.exec(path)?.[1].toLowerCase() ?? '')
