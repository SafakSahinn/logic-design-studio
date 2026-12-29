// v6 M6: where a generated IC came from, whether it was edited by hand, and what a (re)generation writes to the IC
// library (docs/design/v6-hdl-to-gates.md section 9). Pure: runs in Node (tests/v6-ui) and in the app.
//
// A generation's IC ids all start with one base made from the top module and the source (the part or the file the
// HDL belongs to), so running the same source again regenerates the same ids. An IC whose content still matches the
// contentHash stamped when it was generated is replaced silently; an edited one (or one with that id that this source
// did not make) is listed, and the user chooses: overwrite it, keep it as a renamed copy, or cancel.
import type { CustomSubcircuit, SubcircuitOrigin } from '../types/circuit';
import { fingerprint } from '../parts/shared/netlistPart';

/** An IC's content as generated: its name, ports, parts (place, pins, constants, ROM words, nested ICs) and wires */
export function contentHash(def: CustomSubcircuit): string {
  const pins = (list: { id: string; name?: string; width?: number }[]) => list.map((p) => [p.id, p.name ?? '', p.width ?? 1]);
  return fingerprint(
    JSON.stringify([
      def.name,
      def.ports.map((p) => [p.id, p.name, p.type, p.width ?? 1, p.targetCompId, p.targetPinId]),
      def.components.map((c) => [
        c.id,
        c.type,
        c.label ?? '',
        c.x,
        c.y,
        c.rotation ?? 0,
        pins(c.inputs),
        pins(c.outputs),
        c.state.constValue ?? null,
        c.state.subcircuitId ?? null,
        c.type === 'rom' ? (c.state.memPages ?? null) : null,
      ]),
      def.wires.map((w) => [w.fromCompId, w.fromPinId, w.toCompId, w.toPinId]),
    ]),
  );
}

/** Ids of a generation start with this (letters, digits and _ only) */
export function generatedBase(top: string, source: string): string {
  const slug = top.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40) || 'design';
  return `gs_${slug}_${fingerprint(source).slice(0, 6)}`;
}

/** An id the generation made (the top IC or one of its own), not a shared library cell such as MUX2 */
export const isGeneratedId = (id: string, base: string): boolean => id === base || id.startsWith(`${base}_`);

/** The definitions with their origin stamped (the generation's own ICs; shared cells as they are) */
export function stampOrigin(defs: readonly CustomSubcircuit[], base: string, origin: Omit<SubcircuitOrigin, 'contentHash' | 'generator'>): CustomSubcircuit[] {
  return defs.map((d) => (isGeneratedId(d.id, base) ? { ...d, origin: { generator: 6, ...origin, contentHash: contentHash(d) } } : d));
}

/** The library IC is the one this source generated and nobody changed it since */
export function unedited(lib: CustomSubcircuit, source: string): boolean {
  return lib.origin?.generator === 6 && lib.origin.source === source && lib.origin.contentHash === contentHash(lib);
}

/** The library ICs a generation would replace that were edited by hand (or that this source did not make) */
export function editedICs(defs: readonly CustomSubcircuit[], base: string, source: string, lookup: (id: string) => CustomSubcircuit | undefined): CustomSubcircuit[] {
  const out: CustomSubcircuit[] = [];
  for (const d of defs) {
    if (!isGeneratedId(d.id, base)) continue;
    const lib = lookup(d.id);
    if (lib && !unedited(lib, source)) out.push(lib);
  }
  return out;
}

/** The library holds ICs this source generated before (a part's earlier "Expand to gates", a sample's shipped core) */
export function generatedFrom(source: string, library: readonly CustomSubcircuit[]): boolean {
  return library.some((d) => d.origin?.generator === 6 && d.origin.source === source);
}

/**
 * The instances of `lib` show `next` as they are: the same pins in the same order (id, name, direction, width) and the
 * same body size. A regeneration that keeps them can update the library alone (placement "library")
 */
export function samePins(lib: CustomSubcircuit, next: CustomSubcircuit): boolean {
  const pins = (d: CustomSubcircuit) => JSON.stringify([d.width ?? null, d.height ?? null, d.ports.map((p) => [p.id, p.name, p.type, p.width ?? 1])]);
  return pins(lib) === pins(next);
}

/** What to do with edited ICs: replace them, or keep each as a renamed copy beside the fresh ones */
export type EditedChoice = 'overwrite' | 'keepCopies';

/**
 * The definitions to save: the generation's own (stamped) ones, the shared cells the library does not have yet, and
 * with 'keepCopies' a copy of each edited IC under a new id (`copyName` names it, e.g. "ALU (edited)"), without origin
 */
export function libraryUpdate(
  defs: readonly CustomSubcircuit[],
  base: string,
  edited: readonly CustomSubcircuit[],
  choice: EditedChoice,
  lookup: (id: string) => CustomSubcircuit | undefined,
  copyName: (name: string) => string,
): CustomSubcircuit[] {
  const save = defs.filter((d) => isGeneratedId(d.id, base) || !lookup(d.id));
  if (choice === 'overwrite') return save;
  const taken = new Set(defs.map((d) => d.id));
  const copies = edited.map((e) => {
    let id = `${e.id}_edited`;
    for (let n = 2; taken.has(id) || lookup(id); n++) id = `${e.id}_edited${n}`;
    taken.add(id);
    const { origin: _origin, ...rest } = e;
    return { ...rest, id, name: copyName(e.name), createdAt: Date.now() };
  });
  return [...save, ...copies];
}
