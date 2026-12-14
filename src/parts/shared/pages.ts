// Paged contents in a part's state (RAM / ROM words in memPages, video pixels in videoPages): a dict of fixed-size
// pages. A state's pages are shared with earlier steps' states and with undo history, so they are copy on write; but
// a run that writes the same page many times copies it only once. The dicts and pages a run copies or creates belong
// to that run (the current epoch) and are written in place until the engine releases them, which it does whenever
// parts leave it (a run starts or ends, a slice snapshot is taken). So:
//   - a page or dict not owned by the current epoch is never changed: it is copied first;
//   - the engine sees a part that wrote its pages as changed (the same dict object stays in its state), so the part
//     is evaluated again exactly as when every write made a new dict.

type PagedKey = 'memPages' | 'videoPages';
type PagedState = { [K in PagedKey]?: Record<string, number[]> };

let epoch = 1;
const owner = new WeakMap<object, number>();
let writes = 0;
const writers = new WeakSet<object>();

/** End the current owner: every dict and page written so far is shared again (copied before its next write) */
export function releasePages(): void {
  epoch++;
}

/** Number of page writes so far (the engine compares it around an evaluation) */
export function pageWriteCount(): number {
  return writes;
}

/** Whether this state wrote its pages since the last call for it */
export function takePageWrite(state: object): boolean {
  if (!writers.has(state)) return false;
  writers.delete(state);
  return true;
}

/** Page k of state[key], writable in place: the dict and the page are copied (or made) once per owner */
export function writablePage(state: PagedState, key: PagedKey, k: string, size: number): number[] {
  writes++;
  writers.add(state);
  let dict = state[key];
  if (!dict || owner.get(dict) !== epoch) {
    dict = { ...(dict ?? {}) };
    owner.set(dict, epoch);
    state[key] = dict;
  }
  let page = dict[k];
  if (!page || owner.get(page) !== epoch) {
    page = page ? page.slice() : new Array<number>(size).fill(0);
    owner.set(page, epoch);
    dict[k] = page;
  }
  return page;
}
