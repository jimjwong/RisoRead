/** PDF progress counts pages reached. EPUB progress includes the position in the chapter. */
export function readingPercent(format: string, section: number, total: number, position = 0) {
  if (total < 1) return 0;
  const within = format === "pdf" ? 1 : Math.max(0, Math.min(1, position));
  return Math.max(0, Math.min(100, Math.round((section + within) * 100 / total)));
}
