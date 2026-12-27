"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Highlighter, Pencil, StickyNote, Underline, X } from "lucide-react";
import { mergeReadingState, type Mark, type ReadingState, type Sticky } from "@/lib/books/android-reading-state";
import { findPassage, readerAnchor, selectionOffsets, textNodes, textRange } from "@/lib/books/web-reader-position";
import { recordProgress } from "@/lib/offline/progress-sync";

const empty: ReadingState = { progress: null, marks: {} };
const paper = { YELLOW: "#ffe68a", PINK: "#ffc6d8", BLUE: "#b8e1ff", GREEN: "#cdeab1", LILAC: "#decafa" };
const tools = [["HIGHLIGHT", "Highlight", Highlighter], ["UNDERLINE", "Underline", Underline],
  ["INK", "Pen", Pencil], ["STICKY", "Sticky note", StickyNote]] as const;
const defaultPaper: Sticky = { color: "YELLOW", opacity: 70, collapsed: false };
type Tool = (typeof tools)[number][0];
type Area = { left: number; top: number; width: number; height: number };
type Layout = { frame: HTMLElement; target: HTMLElement; scroller: HTMLElement; area: Area };
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const stamp = () => `${Date.now()}:${crypto.randomUUID()}`;

function readQueue(key: string): ReadingState {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? empty; }
  catch { return empty; }
}

export function ReaderAnnotations({ bookId, userId, at, pdf, initialOffset, initialPosition, initialContext }:
  { bookId: string; userId: string; at: number; pdf: boolean; initialOffset: number; initialPosition: number; initialContext: string }) {
  const [section, setSection] = useState(at);
  const [data, setData] = useState<ReadingState>(empty);
  const [tool, setTool] = useState<Tool | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [draftPoints, setDraftPoints] = useState<number[][]>([]);
  const [notice, setNotice] = useState("");
  const [notebook, setNotebook] = useState(false);
  const [editing, setEditing] = useState<{ id: string; mark: Mark } | null>(null);
  const points = useRef<number[][]>([]);
  const progress = useRef({ offset: initialOffset, position: initialPosition });
  const pending = useRef<ReadingState>(empty);
  const syncing = useRef(false);
  const syncAgain = useRef(false);
  const key = `risoread:marks:${userId}:${bookId}`;
  const endpoint = `/books/${bookId}/reading-state`;

  useEffect(() => {
    pending.current = readQueue(key);
    async function sync() {
      if (syncing.current) { syncAgain.current = true; return; }
      syncing.current = true;
      const sent = pending.current;
      const post = Object.keys(sent.marks).length > 0;
      try {
        const response = await fetch(endpoint, post ? {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sent),
        } : { cache: "no-store" });
        if (!response.ok) throw new Error("Reading sync failed");
        const shared: ReadingState = await response.json();
        const remaining = Object.fromEntries(Object.entries(pending.current.marks).filter(([id, change]) =>
          (shared.marks[id]?.stamp ?? "") < change.stamp));
        pending.current = { progress: null, marks: remaining };
        try { localStorage.setItem(key, JSON.stringify(pending.current)); } catch { /* Keep the session queue. */ }
        setData(mergeReadingState(shared, pending.current));
        if (post) setNotice("");
      } catch {
        setData(previous => mergeReadingState(previous, pending.current));
        if (post) setNotice("Annotations saved here. Sync will retry when connected.");
      } finally {
        syncing.current = false;
        if (syncAgain.current) {
          syncAgain.current = false;
          void sync();
        }
      }
    }
    void sync();
    const interval = window.setInterval(sync, 30_000);
    window.addEventListener("online", sync);
    window.addEventListener("focus", sync);
    window.addEventListener("risoread:markschange", sync);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("online", sync);
      window.removeEventListener("focus", sync);
      window.removeEventListener("risoread:markschange", sync);
    };
  }, [endpoint, key]);

  useEffect(() => {
    const frame = document.querySelector<HTMLElement>(pdf ? "[data-reader-pdf-frame]" : "[data-reader-surface]");
    const target = document.querySelector<HTMLElement>(pdf ? "[data-reader-image]" : "[data-reader-article]");
    const scroller = document.querySelector<HTMLElement>("[data-reader-scroll-container]");
    if (!frame || !target || !scroller) return;
    const measure = () => {
      const parent = frame.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      setLayout({ frame, target, scroller, area: pdf
        ? { left: rect.left - parent.left, top: rect.top - parent.top, width: rect.width, height: rect.height }
        : { left: rect.left - parent.left, top: scroller.scrollTop, width: rect.width,
          height: Math.min(scroller.clientHeight, frame.offsetHeight) } });
    };
    const update = new ResizeObserver(measure);
    [target, scroller].forEach(el => update.observe(el));
    target.addEventListener("load", measure);
    let timer = 0;
    const resume = requestAnimationFrame(() => {
      if (!pdf && section === at) {
        const nodes = textNodes(target);
        const offset = findPassage(nodes.map(node => node.data).join(""), initialContext, initialOffset)?.[0] ?? initialOffset;
        const range = textRange(nodes, offset, offset + 1);
        const bounds = scroller.getBoundingClientRect();
        const rect = range?.getBoundingClientRect();
        if (scroller.scrollWidth > scroller.clientWidth + 5) {
          scroller.scrollLeft = rect ? Math.floor((rect.left - bounds.left + scroller.scrollLeft) / scroller.clientWidth)
            * scroller.clientWidth : initialPosition * (scroller.scrollWidth - scroller.clientWidth);
        } else scroller.scrollTop = rect ? rect.top - bounds.top + scroller.scrollTop
          : initialPosition * (scroller.scrollHeight - scroller.clientHeight);
      }
      measure();
    });
    const savePosition = () => {
      if (pdf) return;
      const next = readerAnchor(scroller, textNodes(target));
      const previous = progress.current;
      if (next.offset === previous.offset && Math.abs(next.position - previous.position) < 0.002) return;
      progress.current = next;
      const context = next.offset < 0 ? "" : textNodes(target).map(node => node.data).join("").slice(next.offset, next.offset + 100);
      void recordProgress(userId, bookId, section, next.offset, next.position, context).catch(() => {});
    };
    const onScroll = () => {
      measure();
      window.clearTimeout(timer);
      timer = window.setTimeout(savePosition, 500);
    };
    // Avoid recording the initial programmatic jump as a new reading session.
    const listen = window.setTimeout(() => scroller.addEventListener("scroll", onScroll, { passive: true }), 350);
    const onChapter = (event: Event) => {
      const next = (event as CustomEvent<{ at: number }>).detail.at;
      progress.current = { offset: -1, position: 0 };
      setSection(next);
    };
    window.addEventListener("risoread:chapterchange", onChapter);
    window.addEventListener("pagehide", savePosition);
    return () => {
      cancelAnimationFrame(resume);
      window.clearTimeout(listen);
      window.clearTimeout(timer);
      update.disconnect();
      target.removeEventListener("load", measure);
      scroller.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", savePosition);
      window.removeEventListener("risoread:chapterchange", onChapter);
    };
  }, [at, bookId, initialContext, initialOffset, initialPosition, pdf, section, userId]);

  useEffect(() => {
    if (pdf || !layout || !("highlights" in CSS)) return;
    const nodes = textNodes(layout.target);
    const text = nodes.map(node => node.data).join("");
    const highlights = new Highlight();
    const underlines = new Highlight();
    for (const { mark } of Object.values(data.marks)) {
      if (!mark || mark.section !== section || !mark.anchor) continue;
      if (mark.tool !== "HIGHLIGHT" && mark.tool !== "UNDERLINE") continue;
      let [start, end] = mark.anchor.split(",").map(Number);
      const match = findPassage(text, mark.quote, start);
      if (match) [start, end] = match;
      const range = textRange(nodes, start, end);
      if (range) (mark.tool === "HIGHLIGHT" ? highlights : underlines).add(range);
    }
    CSS.highlights.set("risoread-highlight", highlights);
    CSS.highlights.set("risoread-underline", underlines);
    return () => { CSS.highlights.delete("risoread-highlight"); CSS.highlights.delete("risoread-underline"); };
  }, [data, layout, pdf, section]);

  function save(id: string, mark: Mark | null) {
    const change: ReadingState = { progress: null, marks: { [id]: { stamp: stamp(), mark } } };
    pending.current = mergeReadingState(pending.current, change);
    try { localStorage.setItem(key, JSON.stringify(pending.current)); } catch { /* Keep the session queue. */ }
    setData(previous => mergeReadingState(previous, change));
    window.dispatchEvent(new Event("risoread:markschange"));
  }

  function markFor(kind: Tool, path: number[][]): Mark {
    const place = layout && !pdf ? readerAnchor(layout.scroller, textNodes(layout.target)) : { offset: -1, position: 0 };
    return { section, position: place.position, tool: kind, quote: "", note: "", points: path,
      anchor: place.offset < 0 ? "" : `${place.offset},${place.offset + 1}` };
  }

  function choose(kind: Tool) {
    setNotice("");
    if (!pdf && kind !== "INK" && kind !== "STICKY") {
      const selection = window.getSelection();
      if (!layout || !selection?.rangeCount || selection.isCollapsed) {
        setNotice("Select a passage, then choose Highlight or Underline.");
        return;
      }
      const [start, end] = selectionOffsets(textNodes(layout.target), selection.getRangeAt(0));
      if (start < 0 || end <= start) return;
      save(crypto.randomUUID(), { ...markFor(kind, []), quote: selection.toString(), anchor: `${start},${end}` });
      selection.removeAllRanges();
    } else setTool(tool === kind ? null : kind);
  }

  function draw(event: PointerEvent<SVGSVGElement>, phase: "start" | "move" | "end") {
    if (!tool || !layout) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const point = [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
    event.preventDefault();
    event.stopPropagation();
    if (phase === "start") {
      if (tool === "STICKY") {
        const mark = markFor("STICKY", [point]);
        setEditing(editing ? { ...editing, mark: { ...editing.mark, anchor: mark.anchor, position: mark.position, points: [point] } }
          : { id: crypto.randomUUID(), mark: { ...mark, sticky: defaultPaper } });
        setTool(null);
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      points.current = [point];
    } else if (points.current.length > 0) {
      if (points.current.length < 2000) points.current.push(point);
      if (phase === "end") {
        save(crypto.randomUUID(), markFor(tool, points.current));
        points.current = [];
      }
    }
    setDraftPoints([...points.current]);
  }

  function markArea(mark: Mark): Area {
    if (!layout || pdf) return layout?.area ?? { left: 0, top: 0, width: 0, height: 0 };
    const nodes = textNodes(layout.target);
    const offset = Number(mark.anchor.split(",")[0] || -1);
    const rect = textRange(nodes, offset, offset + 1)?.getBoundingClientRect();
    const bounds = layout.frame.getBoundingClientRect();
    const horizontal = layout.scroller.scrollWidth > layout.scroller.clientWidth + 5;
    if (horizontal) {
      const width = layout.scroller.clientWidth;
      return { ...layout.area, width, top: 0, left: rect
        ? Math.floor((rect.left - bounds.left) / width) * width
        : mark.position * (layout.scroller.scrollWidth - width) };
    }
    const fallback = mark.position * Math.max(0, layout.frame.offsetHeight - layout.area.height);
    return { ...layout.area, top: Math.max(0, rect ? rect.top - bounds.top : fallback) };
  }

  const entries = Object.entries(data.marks).flatMap(([id, { mark }]) => mark && mark.tool !== "BOOKMARK" ? [[id, mark] as const] : []);
  const layer = (area: Area) => ({ position: "absolute" as const, ...area, pointerEvents: "none" as const });
  function stroke(path: number[][], kind: string) {
    if (!path.length) return null;
    const [first, last] = [path[0], path.at(-1)!];
    const line = kind === "UNDERLINE" ? [first, [last[0], first[1]]] : path.length === 1 ? [first, first] : path;
    return <polyline points={line.map(([x, y]) => `${1000 * x},${1000 * y}`).join(" ")}
      fill="none" stroke={kind === "HIGHLIGHT" ? "#ffcb3668" : kind === "UNDERLINE" ? "#ad513e" : "#4374c9"}
      strokeWidth={kind === "HIGHLIGHT" ? 17 : 3} strokeLinecap="round" strokeLinejoin="round" />;
  }

  return <div className="flex flex-wrap items-center gap-1">
    {tools.map(([kind, label, Icon]) => <button key={kind} type="button" title={label} aria-label={label}
      aria-pressed={tool === kind} onMouseDown={event => event.preventDefault()}
      className={`rounded p-2 ${tool === kind ? "bg-[var(--surface-2)] text-[var(--accent)]" : ""}`}
      onClick={() => choose(kind)}><Icon size={16} /></button>)}
    <button type="button" className="px-2 py-1 text-xs" onClick={() => setNotebook(!notebook)}>Annotations</button>
    {notice && <span role="status" className="text-xs">{notice}</span>}
    {(notebook || editing) && <div className="absolute right-3 top-12 z-30 max-h-[60vh] w-72 overflow-auto rounded-lg border bg-[var(--surface)] p-3 shadow-lg">
      {editing ? <div className="grid gap-2">
        <label className="text-xs">Sticky note<textarea className="block w-full border p-2" rows={3}
          value={editing.mark.note} onChange={event => setEditing({ ...editing, mark: { ...editing.mark, note: event.target.value } })} /></label>
        <label className="text-xs">Color <select value={editing.mark.sticky?.color ?? defaultPaper.color}
          onChange={event => setEditing({ ...editing, mark: { ...editing.mark,
            sticky: { ...(editing.mark.sticky ?? defaultPaper), color: event.target.value } } })}>
          {Object.keys(paper).map(color => <option key={color}>{color}</option>)}</select></label>
        <label className="text-xs">Opacity <input type="range" min={20} max={100} value={editing.mark.sticky?.opacity ?? 70}
          onChange={event => setEditing({ ...editing, mark: { ...editing.mark, sticky: {
            ...(editing.mark.sticky ?? defaultPaper), opacity: Number(event.target.value) } } })} /></label>
        <div className="flex flex-wrap gap-3 text-xs">
          <button type="button" onClick={() => { save(editing.id, editing.mark); setEditing(null); }}>Save</button>
          <button type="button" onClick={() => setTool("STICKY")}>Move pin</button>
          <button type="button" onClick={() => { setEditing(null); setTool(null); }}>Cancel</button>
        </div>
      </div> : <>
        <div className="mb-2 flex items-center justify-between"><strong className="text-sm">Annotations</strong>
          <button type="button" aria-label="Close annotations" onClick={() => setNotebook(false)}><X size={16} /></button></div>
        {entries.length === 0 && <p className="text-xs">No annotations yet.</p>}
        {entries.map(([id, mark]) => <div key={id} className="flex items-start gap-2 border-t py-2 text-xs">
          <a href={`?at=${mark.section}${mark.anchor ? `&offset=${mark.anchor.split(",")[0]}` : ""}${new URLSearchParams(location.search).get("focus") === "1" ? "&focus=1" : ""}`}
            className="min-w-0 flex-1 break-words">{pdf ? "Page" : "Chapter"} {mark.section + 1} · {mark.note || mark.quote || tools.find(([kind]) => kind === mark.tool)?.[1]}</a>
          <button type="button" onClick={() => save(id, null)}>Remove</button>
        </div>)}
      </>}
    </div>}
    {layout && createPortal(<>
      {entries.filter(([, mark]) => mark.section === section && mark.points.length > 0).map(([id, mark]) => {
        const area = markArea(mark);
        const [x, y] = mark.points[0];
        const sticky = mark.sticky ?? defaultPaper;
        if (mark.tool === "STICKY") return <div key={id} style={layer(area)}>
          <div className="absolute max-w-48 rounded border border-black/15 text-neutral-900 shadow" style={{
            left: `${Math.min(x, .9) * 100}%`, top: `${y * 100}%`, pointerEvents: "auto",
            background: `${paper[sticky.color as keyof typeof paper] ?? paper.YELLOW}${Math.round(sticky.opacity * 2.55).toString(16).padStart(2, "0")}`,
          }}>
            <button type="button" title={sticky.collapsed ? "Expand sticky note" : "Collapse sticky note"}
              aria-label={sticky.collapsed ? "Expand sticky note" : "Collapse sticky note"} className="p-1"
              onClick={() => save(id, { ...mark, sticky: { ...sticky, collapsed: !sticky.collapsed } })}><StickyNote size={16} /></button>
            {!sticky.collapsed && <button type="button" className="block whitespace-pre-wrap px-2 pb-2 text-left text-xs"
              onClick={() => setEditing({ id, mark })}>{mark.note || "Edit note"}</button>}
          </div>
        </div>;
        return <svg key={id} style={layer(area)} viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden>{stroke(mark.points, mark.tool)}</svg>;
      })}
      {tool && <svg data-annotation-input aria-label={tool === "STICKY" ? "Place sticky note" : "Draw annotation"}
        style={{ ...layer(!pdf && layout.scroller.scrollWidth > layout.scroller.clientWidth + 5 ? {
          ...layout.area, left: layout.scroller.scrollLeft, top: 0, width: layout.scroller.clientWidth,
        } : layout.area), pointerEvents: "auto", touchAction: "none", cursor: "crosshair", zIndex: 5 }}
        viewBox="0 0 1000 1000" preserveAspectRatio="none"
        onPointerDown={event => draw(event, "start")} onPointerMove={event => draw(event, "move")}
        onPointerUp={event => draw(event, "end")} onPointerCancel={() => { points.current = []; setDraftPoints([]); }}>
        {stroke(draftPoints, tool)}
      </svg>}
    </>, layout.frame)}
  </div>;
}
