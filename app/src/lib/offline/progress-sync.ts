import { openDb } from "@/lib/offline/db";

/**
 * Where a reader left off, recorded locally first and pushed to the server
 * when possible.
 *
 * One row per (userId, bookId), not a queue of every position visited —
 * once a newer position is recorded, an older unsynced one is simply moot,
 * so there is nothing to keep around for it.
 */

export type ProgressEntry = {
  key: string;
  userId: string;
  bookId: string;
  at: number;
  syncedAt: string | null;
  offset?: number;
  position?: number;
  observedAt?: number;
  context?: string;
};

const STORE = "progress";

function keyFor(userId: string, bookId: string): string {
  return `${userId}:${bookId}`;
}

async function putLocal(entry: ProgressEntry, confirm = false): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const read = store.get(entry.key);
    read.onsuccess = () => {
      const current = read.result as ProgressEntry | undefined;
      if (confirm) {
        if (current && current.observedAt === entry.observedAt && current.at === entry.at)
          store.put({ ...current, syncedAt: new Date().toISOString() });
      } else if ((current?.observedAt ?? 0) <= (entry.observedAt ?? 0)) store.put(entry);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listUnsynced(userId: string): Promise<ProgressEntry[]> {
  const db = await openDb();
  const rows = await new Promise<ProgressEntry[]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).index("by-user").getAll(userId);
    req.onsuccess = () => resolve(req.result as ProgressEntry[]);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.filter((r) => r.syncedAt === null);
}

async function trySync(entry: ProgressEntry): Promise<boolean> {
  try {
    const res = await fetch(`/books/${entry.bookId}/progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-RisoRead-User": entry.userId },
      body: JSON.stringify({ at: entry.at, offset: entry.offset, position: entry.position, observedAt: entry.observedAt, context: entry.context }),
    });
    if (!res.ok) return false;
    await putLocal(entry, true);
    return true;
  } catch {
    // Offline, or the request otherwise failed — the local row stays
    // unsynced for the next retry. Not an application error.
    return false;
  }
}

/** Record a page turn locally, then try to push it. Never throws. */
export async function recordProgress(userId: string, bookId: string, at: number, offset = -1, position = 0, context = ""): Promise<void> {
  const entry = { key: keyFor(userId, bookId), userId, bookId, at, offset, position, context, observedAt: Date.now(), syncedAt: null };
  await putLocal(entry);
  await trySync(entry);
}

/** Retry every position this user turned to while disconnected. */
export async function syncAll(userId: string): Promise<number> {
  for (const row of await listUnsynced(userId)) await trySync(row);
  return (await listUnsynced(userId)).length;
}
