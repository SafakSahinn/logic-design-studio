// The symbols of the loaded program (v2.0 step C-5): kept from the ELF in the ROM's state (state.programSymbols), so
// they are saved with the circuit, and used to name addresses in the listing and to set breakpoints by name.
import type { ProgramSymbol } from '../soc/program';
import { disassemble, rv32iModel } from '../isa';

/** Symbols sorted by address (a name per address: the first in name order), for the lookups below */
export class SymbolTable {
  readonly list: readonly ProgramSymbol[];
  private readonly byName: Map<string, number>;
  private readonly at: Map<number, string>;

  constructor(symbols: readonly ProgramSymbol[] = []) {
    const sorted = symbols
      // RISC-V mapping symbols ($x, $xrv32i2p1, $d) name no code
      .filter((s) => !s.name.startsWith('$'))
      .map((s) => ({ name: s.name, address: s.address >>> 0 }))
      .sort((a, b) => a.address - b.address || a.name.localeCompare(b.name));
    this.list = sorted;
    this.byName = new Map(sorted.map((s) => [s.name, s.address]));
    this.at = new Map();
    for (const s of sorted) if (!this.at.has(s.address)) this.at.set(s.address, s.name);
  }

  /** The symbol that starts at `address` */
  nameAt(address: number): string | undefined {
    return this.at.get(address >>> 0);
  }

  /** "name" or "name+0x10" for the nearest symbol at or below `address`, within `within` bytes */
  describe(address: number, within = 0x10000): string | undefined {
    const a = address >>> 0;
    let lo = 0;
    let hi = this.list.length - 1;
    let best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.list[mid].address <= a) {
        best = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (best < 0) return undefined;
    const at = this.list[best].address;
    const name = this.at.get(at)!;
    const off = a - at;
    if (off > within) return undefined;
    return off === 0 ? name : `${name}+0x${off.toString(16)}`;
  }

  /** The address of a symbol, a hex (0x..) or decimal number; undefined when neither */
  resolve(text: string): number | undefined {
    const t = text.trim();
    if (t === '') return undefined;
    const named = this.byName.get(t);
    if (named !== undefined) return named;
    if (/^0x[0-9a-f]+$/i.test(t)) return Number.parseInt(t.slice(2), 16) >>> 0;
    if (/^[0-9]+$/.test(t)) return Number(t) >>> 0;
    return undefined;
  }
}

export interface ListingRow {
  address: number;
  word: number;
  /** The disassembly, with the target of a jump or branch named */
  text: string;
  /** The symbol that starts here */
  label?: string;
}

/** Branch and jump targets end the text as an address (0x...): name it */
function withTarget(text: string, symbols: SymbolTable): string {
  const m = /(0x[0-9a-f]+)$/i.exec(text);
  if (!m || !/^(j|jal|b[a-z]*)\b/.test(text)) return text;
  const name = symbols.describe(Number.parseInt(m[1].slice(2), 16));
  return name ? `${text} <${name}>` : text;
}

/** Disassembly of one instruction word at `address` ("?" for a word that is no instruction) */
export function disassembleAt(word: number, address: number, symbols: SymbolTable): string {
  const text = disassemble(rv32iModel(), word >>> 0, address >>> 0);
  return text === null ? `.word 0x${(word >>> 0).toString(16).padStart(8, '0')}` : withTarget(text, symbols);
}

/** Listing rows of `count` instruction words from byte address `from` (word aligned) */
export function listing(read: (wordIndex: number) => number, from: number, count: number, symbols: SymbolTable): ListingRow[] {
  const start = (from >>> 0) & ~3;
  return Array.from({ length: count }, (_, i) => {
    const address = (start + 4 * i) >>> 0;
    const word = read(address >>> 2);
    return { address, word, text: disassembleAt(word, address, symbols), label: symbols.nameAt(address) };
  });
}
