export function textNodes(article: HTMLElement): Text[] {
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT, {
    acceptNode: node => node.parentElement?.closest("script, style, svg, noscript")
      ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  return nodes;
}

export function textRange(nodes: Text[], start: number, end: number) {
  if (start < 0 || end <= start) return null;
  const range = document.createRange();
  let offset = 0;
  let started = false;
  for (const node of nodes) {
    const next = offset + node.length;
    if (!started && start < next) {
      range.setStart(node, start - offset);
      started = true;
    }
    if (started && end <= next) {
      range.setEnd(node, end - offset);
      return range;
    }
    offset = next;
  }
  return null;
}

export function selectionOffsets(nodes: Text[], selection: Range) {
  let offset = 0;
  let start = -1;
  let end = -1;
  for (const node of nodes) {
    if (selection.intersectsNode(node)) {
      if (start < 0) start = offset + (selection.startContainer === node ? selection.startOffset : 0);
      end = offset + (selection.endContainer === node ? selection.endOffset : node.length);
    }
    offset += node.length;
  }
  return [start, end] as const;
}

export function readerAnchor(scroller: HTMLElement, nodes: Text[]) {
  const bounds = scroller.getBoundingClientRect();
  const horizontal = scroller.scrollWidth > scroller.clientWidth + 5;
  const position = horizontal
    ? scroller.scrollLeft / Math.max(1, scroller.scrollWidth - scroller.clientWidth)
    : scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight);
  let offset = 0;
  const range = document.createRange();
  for (const node of nodes) {
    if (node.data.trim()) {
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.bottom <= bounds.top || rect.top >= bounds.bottom || rect.right <= bounds.left || rect.left >= bounds.right) continue;
        const x = Math.max(bounds.left + 1, rect.left + 1);
        const y = Math.max(bounds.top + 1, Math.min(bounds.bottom - 1, (rect.top + rect.bottom) / 2));
        const caret = document.caretRangeFromPoint?.(x, y);
        return { offset: offset + (caret?.startContainer === node ? Math.min(node.length - 1, caret.startOffset) : 0),
          position: Math.max(0, Math.min(1, position)) };
      }
    }
    offset += node.length;
  }
  return { offset: -1, position: 0 };
}

/** Find the same excerpt when the two renderers insert different whitespace. */
export function findPassage(text: string, excerpt: string, near: number) {
  const canonical = (value: string) => value.replace(/\s+/g, "");
  const needle = canonical(excerpt);
  if (!needle) return null;
  if (canonical(text.slice(near, near + excerpt.length)) === needle) return [near, near + excerpt.length];
  const offsets: number[] = [];
  const letters: string[] = [];
  for (let index = 0; index < text.length; index++) {
    if (/\s/.test(text[index])) continue;
    offsets.push(index);
    letters.push(text[index]);
  }
  const compact = letters.join("");
  let hit = -1;
  for (let index = compact.indexOf(needle); index >= 0; index = compact.indexOf(needle, index + 1)) {
    if (hit < 0 || Math.abs(offsets[index] - near) < Math.abs(offsets[hit] - near)) hit = index;
  }
  return hit < 0 ? null : [offsets[hit], offsets[hit + needle.length - 1] + 1];
}
