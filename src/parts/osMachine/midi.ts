// A Standard MIDI File reader for the OS machine's music (docs/design/os-machine-sound.md §4): format 0 and 1 with
// ticks per quarter note, the tempo map, and the channel events a synthesizer plays (note on / off, program change,
// controllers, pitch bend). Sysex, meta events other than the tempo and running status are understood and left out
// of the result. Pure TypeScript (no DOM): the page's synthesizer (midiSynth.ts) and the headless harness
// (tests/doom-step0/run.ts) both read songs with it.

export type MidiEvent =
  | { time: number; type: 'on'; ch: number; key: number; vel: number }
  | { time: number; type: 'off'; ch: number; key: number }
  | { time: number; type: 'program'; ch: number; program: number }
  | { time: number; type: 'control'; ch: number; control: number; value: number }
  | { time: number; type: 'bend'; ch: number; value: number };

/** An event before its time is known (distributes over the union, as Omit alone does not) */
type Untimed<E = MidiEvent> = E extends unknown ? Omit<E, 'time'> : never;

export interface MidiSong {
  /** The channel events in time order (seconds from the start) */
  events: MidiEvent[];
  /** The time of the last event, at least the end of track meta event */
  duration: number;
  /** Tempo changes seen (the first one included) */
  tempos: number;
}

export class MidiError extends Error {}

const DEFAULT_TEMPO = 500000; // µs a quarter note: 120 bpm

/** Reads a MIDI file; throws MidiError on anything it cannot follow */
export function parseMidi(bytes: Uint8Array): MidiSong {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (bytes.length < 14 || tag(0) !== 'MThd') throw new MidiError('not a MIDI file');
  const headerLen = v.getUint32(4);
  const format = v.getUint16(8);
  const tracks = v.getUint16(10);
  const division = v.getUint16(12);
  if (format > 1) throw new MidiError(`format ${format} is not played`);
  if (division & 0x8000) throw new MidiError('SMPTE time is not played');
  // every event of every track at its absolute tick; the tempo changes apart
  type Raw = { tick: number; order: number; ev: Untimed };
  const raws: Raw[] = [];
  const tempoMap: { tick: number; tempo: number }[] = [];
  let endTick = 0;
  let order = 0;
  let p = 8 + headerLen;
  for (let t = 0; t < tracks && p + 8 <= bytes.length; t++) {
    if (tag(p) !== 'MTrk') throw new MidiError('a track is missing');
    const end = Math.min(bytes.length, p + 8 + v.getUint32(p + 4));
    p += 8;
    let tick = 0;
    let status = 0;
    const vlq = () => {
      let n = 0;
      for (let i = 0; i < 4 && p < end; i++) {
        const b = bytes[p++];
        n = (n << 7) | (b & 0x7f);
        if (!(b & 0x80)) return n;
      }
      return n;
    };
    while (p < end) {
      tick += vlq();
      let b = bytes[p];
      if (b & 0x80) {
        p++;
        if (b < 0xf0) status = b;
      } else if (status === 0) throw new MidiError('running status without a status');
      else b = status;
      if (b === 0xff) {
        const type = bytes[p++];
        const len = vlq();
        if (type === 0x51 && len === 3) tempoMap.push({ tick, tempo: (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2] });
        p += len;
        if (type === 0x2f) break;
        continue;
      }
      if (b === 0xf0 || b === 0xf7) {
        p += vlq();
        continue;
      }
      const ch = b & 0x0f;
      const kind = b & 0xf0;
      const d1 = bytes[p++] ?? 0;
      const d2 = kind === 0xc0 || kind === 0xd0 ? 0 : (bytes[p++] ?? 0);
      let ev: Untimed | null = null;
      if (kind === 0x90) ev = d2 > 0 ? { type: 'on', ch, key: d1, vel: d2 } : { type: 'off', ch, key: d1 };
      else if (kind === 0x80) ev = { type: 'off', ch, key: d1 };
      else if (kind === 0xc0) ev = { type: 'program', ch, program: d1 };
      else if (kind === 0xb0) ev = { type: 'control', ch, control: d1, value: d2 };
      else if (kind === 0xe0) ev = { type: 'bend', ch, value: ((d2 << 7) | d1) - 8192 };
      if (ev) raws.push({ tick, order: order++, ev });
    }
    endTick = Math.max(endTick, tick);
    p = end;
  }
  // ticks to seconds through the tempo map (format 1 keeps it in the first track; it applies to all)
  tempoMap.sort((a, b) => a.tick - b.tick);
  const seconds = (() => {
    const map = tempoMap.length && tempoMap[0].tick === 0 ? tempoMap : [{ tick: 0, tempo: DEFAULT_TEMPO }, ...tempoMap];
    const starts: number[] = [0];
    for (let i = 1; i < map.length; i++) starts.push(starts[i - 1] + ((map[i].tick - map[i - 1].tick) * map[i - 1].tempo) / division / 1e6);
    return (tick: number) => {
      let i = map.length - 1;
      while (i > 0 && map[i].tick > tick) i--;
      return starts[i] + ((tick - map[i].tick) * map[i].tempo) / division / 1e6;
    };
  })();
  raws.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const events = raws.map((r) => ({ ...r.ev, time: seconds(r.tick) }) as MidiEvent);
  return { events, duration: seconds(endTick), tempos: tempoMap.length };
}
