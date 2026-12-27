const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Progress = { stamp: string; section: number; position: number; textOffset: number; context?: string };
export type Sticky = { color: string; opacity: number; collapsed: boolean };
export type Mark = Omit<Progress, "stamp" | "textOffset"> & {
  quote: string;
  note: string;
  anchor: string;
  tool: string;
  points: number[][];
  sticky?: Sticky;
};
type Change = { stamp: string; mark: Mark | null };
export type ReadingState = { progress: Progress | null; marks: Record<string, Change> };

const stampPattern = /^\d{13}:[0-9a-f-]{36}$/;
const tools = new Set(["BOOKMARK", "HIGHLIGHT", "UNDERLINE", "INK", "STICKY"]);
const paperColors = new Set(["YELLOW", "PINK", "BLUE", "GREEN", "LILAC"]);
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const integer = (value: unknown, min = 0): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= 2_147_483_647;
const fraction = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
const stamp = (value: unknown): value is string => typeof value === "string" && stampPattern.test(value);
const sticky = (value: unknown): value is Sticky =>
  record(value) && typeof value.color === "string" && paperColors.has(value.color)
  && integer(value.opacity, 20) && value.opacity <= 100 && typeof value.collapsed === "boolean";

function mark(value: unknown): value is Mark {
  return record(value) && integer(value.section) && fraction(value.position)
    && typeof value.quote === "string" && typeof value.note === "string"
    && typeof value.anchor === "string" && /^(\d+,\d+)?$/.test(value.anchor)
    && typeof value.tool === "string" && tools.has(value.tool) && Array.isArray(value.points)
    && value.points.every(point => Array.isArray(point) && point.length === 2 && point.every(fraction))
    && (value.sticky === undefined || (value.tool === "STICKY" && sticky(value.sticky)));
}

export function readReadingState(value: unknown): ReadingState | null {
  if (!record(value) || !record(value.marks)) return null;
  const { progress } = value;
  if (progress !== null && (!record(progress) || !stamp(progress.stamp) || !integer(progress.section)
    || !fraction(progress.position) || !integer(progress.textOffset, -1) || (progress.context !== undefined
      && (typeof progress.context !== "string" || progress.context.length > 160)))) return null;
  for (const [id, change] of Object.entries(value.marks)) {
    if (!uuidPattern.test(id) || !record(change) || !stamp(change.stamp)
      || (change.mark !== null && !mark(change.mark))) return null;
  }
  return value as ReadingState;
}

export function mergeReadingState(current: ReadingState, incoming: ReadingState): ReadingState {
  const nextProgress = incoming.progress;
  const progress = nextProgress && (!current.progress || nextProgress.stamp > current.progress.stamp)
    ? nextProgress : current.progress;
  let marks = current.marks;
  for (const [id, change] of Object.entries(incoming.marks)) {
    if (current.marks[id] && current.marks[id].stamp >= change.stamp) continue;
    if (marks === current.marks) marks = { ...current.marks };
    const currentStyle = current.marks[id]?.mark?.sticky;
    marks[id] = currentStyle && change.mark?.tool === "STICKY" && !change.mark.sticky
      ? { ...change, mark: { ...change.mark, sticky: currentStyle } }
      : change;
  }
  return progress === current.progress && marks === current.marks ? current : { progress, marks };
}
