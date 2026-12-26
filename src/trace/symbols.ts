// The functions of a loaded program for the tracer: the ELF's symbols (ProgramImage.symbols) that lie in an
// executable section, sorted by address, and the lookup of the function a pc lies in (the nearest symbol at or below
// it, inside the same section).
import type { ProgramImage, ProgramSection, ProgramSymbol } from '../soc/program';

export interface CodeSymbol {
  name: string;
  address: number;
  /** End of the section it lies in (no function reaches past it) */
  end: number;
}

export class FunctionMap {
  readonly list: readonly CodeSymbol[];

  constructor(symbols: readonly ProgramSymbol[] = [], sections: readonly ProgramSection[] = []) {
    const code = sections.filter((s) => s.executable && s.size > 0);
    const sectionOf = (a: number) => code.find((s) => a >= s.start >>> 0 && a < (s.start >>> 0) + s.size);
    const out: CodeSymbol[] = [];
    const seen = new Set<number>();
    const sorted = symbols
      // RISC-V mapping symbols ($x, $d) and local labels name no function
      .filter((s) => !s.name.startsWith('$') && !s.name.startsWith('.L') && s.name !== '')
      .map((s) => ({ name: s.name, address: s.address >>> 0 }))
      .sort((a, b) => a.address - b.address || a.name.localeCompare(b.name));
    for (const s of sorted) {
      if (seen.has(s.address)) continue; // one name per address: the first in name order
      let end = 0x1_0000_0000;
      if (code.length) {
        const sec = sectionOf(s.address);
        if (!sec) continue; // a data symbol
        end = (sec.start >>> 0) + sec.size;
      }
      seen.add(s.address);
      out.push({ name: s.name, address: s.address, end });
    }
    this.list = out;
  }

  static of(program: ProgramImage | null | undefined): FunctionMap {
    return new FunctionMap(program?.symbols ?? [], program?.sections ?? []);
  }

  /** Index into list of the function `pc` lies in, -1 when none */
  indexOf(pc: number): number {
    const a = pc >>> 0;
    const l = this.list;
    let lo = 0;
    let hi = l.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (l[mid].address <= a) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return best >= 0 && a < l[best].end ? best : -1;
  }

  /** The function's name, undefined when none */
  nameOf(pc: number): string | undefined {
    const i = this.indexOf(pc);
    return i < 0 ? undefined : this.list[i].name;
  }

  /** "name" or "name+0x10"; undefined when the pc lies in no function */
  describe(pc: number): string | undefined {
    const i = this.indexOf(pc);
    if (i < 0) return undefined;
    const off = (pc >>> 0) - this.list[i].address;
    return off === 0 ? this.list[i].name : `${this.list[i].name}+0x${off.toString(16)}`;
  }

  /** The code range the functions cover ([start, end)), null when there are none */
  codeRange(): { start: number; end: number } | null {
    if (!this.list.length) return null;
    const start = this.list[0].address;
    let end = start;
    for (const s of this.list) end = Math.max(end, s.end === 0x1_0000_0000 ? s.address + 4 : s.end);
    return { start, end };
  }
}
