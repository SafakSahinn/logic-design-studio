// Port I/O model (Aşama 5a, 64 pins in Aşama 7c-1): the levels the user gives the pins
// and the pins' levels as the port shows them. Moved out of circuitEngine in Aşama 7e-10b; its settings and pins are
// the Aşama 5a parts' (shared/io5.ts).
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { PORT_IO_BUS, getIo5Config, io5PinKey } from '../shared/io5';

/** Port I/O: a click on pin i cycles the level the user gives it: floating -> 0 -> 1 -> floating */
export function togglePortPin(comp: CircuitComponentInstance, i: number): CircuitComponentInstance {
  if (i < 0 || i >= getIo5Config(comp).portSize) return comp;
  const hi = i >= PORT_IO_BUS;
  const bit = 2 ** (hi ? i - PORT_IO_BUS : i);
  let k = (hi ? comp.state.portPokeKnownHi : comp.state.portPokeKnown) ?? 0;
  let v = (hi ? comp.state.portPokeValHi : comp.state.portPokeVal) ?? 0;
  const isKnown = Math.floor(k / bit) % 2 === 1;
  const isOne = Math.floor(v / bit) % 2 === 1;
  if (!isKnown) k += bit; // floating -> 0
  else if (!isOne) v += bit; // 0 -> 1
  else {
    k -= bit; // 1 -> floating
    v -= bit;
  }
  const st = hi ? { portPokeKnownHi: k >>> 0, portPokeValHi: v >>> 0 } : { portPokeKnown: k >>> 0, portPokeVal: v >>> 0 };
  return { ...comp, state: { ...comp.state, ...st } };
}

/** The level the user gave Port I/O pin i: 0, 1 or 'Z' (floating, unknown). Pins 32-63 are in the Hi fields */
export function portPokeOf(comp: CircuitComponentInstance, i: number): SignalValue {
  const hi = i >= PORT_IO_BUS;
  const bit = 2 ** (hi ? i - PORT_IO_BUS : i);
  if (Math.floor(((hi ? comp.state.portPokeKnownHi : comp.state.portPokeKnown) ?? 0) / bit) % 2 === 0) return 'Z';
  return Math.floor(((hi ? comp.state.portPokeValHi : comp.state.portPokeVal) ?? 0) / bit) % 2 === 1 ? 1 : 0;
}

/** Port I/O state fields for user levels (bit i = pin i; anything but 0 / 1 = floating) */
export function portPokeState(bits: readonly unknown[]): Pick<CircuitComponentInstance['state'], 'portPokeKnown' | 'portPokeVal' | 'portPokeKnownHi' | 'portPokeValHi'> {
  const word = (from: number, one: boolean) =>
    bits.slice(from, from + PORT_IO_BUS).reduce<number>((a, b, i) => a + ((one ? b === 1 : b === 0 || b === 1) ? 2 ** i : 0), 0);
  return {
    portPokeKnown: word(0, false),
    portPokeVal: word(0, true),
    portPokeKnownHi: word(PORT_IO_BUS, false) || undefined,
    portPokeValHi: word(PORT_IO_BUS, true) || undefined,
  };
}

/** The `w` bits a pin reads, LSB first (a floating bit reads x, as the simulator's readBits) */
const readBits = (pin: CircuitPin | undefined, w: number): SignalValue[] => {
  const raw = pin?.bits && pin.bits.length === w ? pin.bits : w === 1 && pin ? [pin.value] : new Array<SignalValue>(w).fill('X');
  return raw.map((b) => (b === 'Z' ? 'X' : b));
};

/**
 * The value of every pin: output-only shows the circuit's value, input-only the user's;
 * in/out: enable x -> E, enable 1 -> the circuit's value (E if the user set a different level), any other
 * enable (0 or E) -> the user's level. Unknown comes out floating. An input wired to nothing reads
 * as E: an open enable acts like E (the user's level), an
 * open data input gives E on every pin (state.portOpen, set by the simulation).
 */
export function portIoPins(comp: CircuitComponentInstance, read?: (key: string, w: number) => SignalValue[]): SignalValue[] {
  const cfg = getIo5Config(comp);
  const n = cfg.portSize;
  // The input pins as they stand, or as the simulation reads them (`read`: the kernel keeps no pins up to date)
  const readKey = read ?? ((k: string, w: number) => readBits(comp.inputs.find((p) => io5PinKey(comp, p) === k), w));
  const unk = (v: SignalValue) => v === 'X' || v === 'Z';
  const norm = (v: SignalValue): SignalValue => (unk(v) ? 'Z' : v);
  // portOpen: bit 0 / 1 = EN / IN wired to nothing, bit 2 / 3 = EN1 / IN1 (the second bus, pins 32-63)
  const open = comp.state.portOpen ?? 0;
  const w0 = Math.min(n, PORT_IO_BUS);
  const isOpen = (i: number, flag: number) => (open & (i < PORT_IO_BUS ? flag : flag << 2)) !== 0;
  const both = (k: string) => [...readKey(k, w0), ...(n > w0 ? readKey(`${k}1`, n - w0) : [])];
  const data = cfg.portDir === 'input' ? [] : both('in').map((v, i) => (isOpen(i, 2) ? 'E' : norm(v)));
  const en: SignalValue[] =
    cfg.portDir === 'inoutSingle'
      ? [open & 1 ? 'E' : readKey('en', 1)[0]]
      : cfg.portDir === 'inoutMulti'
        ? both('en').map((v, i) => (isOpen(i, 1) ? 'E' : v))
        : [];
  const out: SignalValue[] = [];
  for (let i = 0; i < n; i++) {
    const poke = portPokeOf(comp, i);
    if (cfg.portDir === 'output') out.push(data[i]);
    else if (cfg.portDir === 'input') out.push(poke);
    else {
      const input = data[i];
      const e = en[cfg.portDir === 'inoutSingle' ? 0 : i];
      const result: SignalValue = poke === 'Z' || poke === input ? input : 'E';
      out.push(unk(e) ? 'E' : e === 1 ? result : poke);
    }
  }
  return out;
}
