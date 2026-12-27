import { mergeReadingState, readReadingState, type ReadingState } from "@/lib/books/android-reading-state";

export const emptyReadingState: ReadingState = { progress: null, marks: {} };
const prefix = (userId: string) => `risoread:marks:${userId}:`;
const keyFor = (userId: string, bookId: string) => prefix(userId) + bookId;

export function readAnnotationQueue(userId: string, bookId: string): ReadingState {
  try {
    return readReadingState(JSON.parse(localStorage.getItem(keyFor(userId, bookId)) ?? "null")) ?? emptyReadingState;
  } catch { return emptyReadingState; }
}

export function saveAnnotationQueue(userId: string, bookId: string, pending: ReadingState) {
  try {
    const key = keyFor(userId, bookId);
    if (Object.keys(pending.marks).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(pending));
  } catch { /* The open reader keeps its in-memory copy if browser storage is unavailable. */ }
}

export async function exchangeAnnotations(userId: string, bookId: string, pending: ReadingState): Promise<ReadingState> {
  const send = Object.keys(pending.marks).length > 0;
  const response = await fetch(`/books/${bookId}/reading-state`, {
    cache: "no-store",
    headers: { "X-RisoRead-User": userId, ...(send && { "Content-Type": "application/json" }) },
    ...(send && { method: "POST", body: JSON.stringify(pending) }),
  });
  if (!response.ok) throw new Error("Reading sync failed");
  const shared = readReadingState(await response.json());
  if (!shared) throw new Error("Invalid reading sync response");
  return shared;
}

export function outstandingAnnotations(pending: ReadingState, shared: ReadingState): ReadingState {
  return {
    progress: null,
    marks: Object.fromEntries(Object.entries(pending.marks).filter(([id, change]) =>
      (shared.marks[id]?.stamp ?? "") < change.stamp)),
  };
}

export async function syncAnnotationQueue(userId: string) {
  const start = prefix(userId);
  const books: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(start)) books.push(key.slice(start.length));
  }
  let pendingCount = 0;
  for (const bookId of books) {
    const pending = readAnnotationQueue(userId, bookId);
    if (Object.keys(pending.marks).length === 0) continue;
    try {
      const shared = await exchangeAnnotations(userId, bookId, pending);
      const remaining = outstandingAnnotations(
        mergeReadingState(pending, readAnnotationQueue(userId, bookId)), shared,
      );
      saveAnnotationQueue(userId, bookId, remaining);
      if (Object.keys(remaining.marks).length) pendingCount++;
    } catch { pendingCount++; }
  }
  return pendingCount;
}
