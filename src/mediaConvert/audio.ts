// Audio -> memory contents. PCM mode: mono, trimmed, resampled, normalized samples quantized to unsigned 4 / 8 bit
// words (for a ROM feeding a DAC-like output). Buzzer mode: a pitch track (normalized autocorrelation per frame)
// mapped onto the console buzzer's 15 notes (C4..C6, the white keys, as play_tone in toolchain/rv32i/lds.h and the
// buzzer part), merged into (note, frames) events. Pure functions on Float32Array samples in -1..1.
import { CHIPTUNE_NOTE_FREQS } from '../parts/buzzer/model';

/** The buzzer's notes 0..14 (C4 .. C6) in Hz */
export const BUZZER_NOTES: number[] = Array.from({ length: 15 }, (_, i) => CHIPTUNE_NOTE_FREQS[i]);
/** The note value of a rest (the buzzer part's silent note) */
export const NOTE_REST = 15;

/** The channels mixed down to one */
export function mixToMono(channels: Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0].slice();
  const n = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(n);
  for (const c of channels) for (let i = 0; i < n; i++) out[i] += c[i] / channels.length;
  return out;
}

/** The part from `start` to `end` seconds (end <= start or past the end: to the end) */
export function trimSamples(s: Float32Array, rate: number, start: number, end: number): Float32Array {
  const a = Math.max(0, Math.min(s.length, Math.round(start * rate)));
  const b = end > start ? Math.max(a, Math.min(s.length, Math.round(end * rate))) : s.length;
  return s.slice(a, b);
}

/**
 * The samples at another rate. Going down, each output sample is the mean of the input it covers (a box low-pass
 * that keeps most aliasing out); going up, it is interpolated linearly.
 */
export function resample(s: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate || !s.length) return s.slice();
  const n = Math.max(1, Math.floor((s.length * toRate) / fromRate));
  const out = new Float32Array(n);
  const step = fromRate / toRate;
  if (step > 1) {
    for (let i = 0; i < n; i++) {
      const a = i * step;
      const b = Math.min(s.length, a + step);
      let sum = 0;
      let w = 0;
      for (let k = Math.floor(a); k < b; k++) {
        const part = Math.min(b, k + 1) - Math.max(a, k);
        sum += s[k] * part;
        w += part;
      }
      out[i] = w ? sum / w : 0;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const x = i * step;
      const k = Math.floor(x);
      const f = x - k;
      out[i] = s[k] * (1 - f) + (s[Math.min(s.length - 1, k + 1)] ?? 0) * f;
    }
  }
  return out;
}

/** The samples scaled so the loudest is at full scale (after the mean is taken out) */
export function normalize(s: Float32Array): Float32Array {
  let mean = 0;
  for (const v of s) mean += v;
  mean /= s.length || 1;
  let peak = 0;
  for (const v of s) peak = Math.max(peak, Math.abs(v - mean));
  const out = new Float32Array(s.length);
  if (!peak) return out;
  for (let i = 0; i < s.length; i++) out[i] = (s[i] - mean) / peak;
  return out;
}

/** Unsigned `bits`-bit samples: -1 -> 0, 0 -> mid scale (rounded), 1 -> full scale */
export function quantizeUnsigned(s: Float32Array, bits: number): number[] {
  const max = 2 ** bits - 1;
  const out = new Array<number>(s.length);
  for (let i = 0; i < s.length; i++) {
    const v = Math.round(((Math.max(-1, Math.min(1, s[i])) + 1) / 2) * max);
    out[i] = v;
  }
  return out;
}

/** Unsigned samples back to -1..1 (to play the converted sound) */
export function dequantizeUnsigned(values: ArrayLike<number>, bits: number): Float32Array {
  const max = 2 ** bits - 1;
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) out[i] = (values[i] / max) * 2 - 1;
  return out;
}

/**
 * The pitch of a stretch of samples by normalized autocorrelation: among the lags of minHz..maxHz the first one whose
 * correlation is near the best (so an octave below is not taken), refined by a parabola. Clarity is that correlation
 * (1 = a perfectly periodic signal). Null for silence.
 */
export function detectPitch(frame: Float32Array, rate: number, minHz = 120, maxHz = 2400): { freq: number; clarity: number } | null {
  const minLag = Math.max(2, Math.floor(rate / maxHz));
  const maxLag = Math.min(Math.floor(frame.length / 2), Math.ceil(rate / minHz));
  if (maxLag <= minLag + 1) return null;
  const r = new Float64Array(maxLag + 2);
  let energy = 0;
  for (const v of frame) energy += v * v;
  if (energy < 1e-9) return null;
  const n = frame.length;
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let xy = 0;
    let xx = 0;
    let yy = 0;
    for (let i = 0; i + lag < n; i++) {
      const a = frame[i];
      const b = frame[i + lag];
      xy += a * b;
      xx += a * a;
      yy += b * b;
    }
    r[lag] = xx && yy ? xy / Math.sqrt(xx * yy) : 0;
  }
  let best = -1;
  for (let lag = minLag; lag <= maxLag; lag++) best = Math.max(best, r[lag]);
  if (best <= 0) return null;
  // the first local peak near the best one
  let pick = -1;
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag] >= 0.9 * best && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      pick = lag;
      break;
    }
  }
  if (pick < 0) return null;
  const a = r[pick - 1];
  const b = r[pick];
  const c = r[pick + 1];
  const den = a - 2 * b + c;
  const shift = den ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
  return { freq: rate / (pick + shift), clarity: b };
}

/**
 * The buzzer note nearest a frequency (by pitch, so a semitone between two white keys goes to one of them). With
 * `fold`, a pitch outside C4..C6 is moved by octaves into it; without, it is a rest.
 */
export function nearestNote(freq: number, fold = true): number {
  if (!(freq > 0)) return NOTE_REST;
  const lo = BUZZER_NOTES[0] / 2 ** (1 / 24);
  const hi = BUZZER_NOTES[14] * 2 ** (1 / 24);
  let f = freq;
  if (fold) {
    while (f < lo) f *= 2;
    while (f > hi) f /= 2;
  } else if (f < lo || f > hi) return NOTE_REST;
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < BUZZER_NOTES.length; i++) {
    const d = Math.abs(Math.log2(f / BUZZER_NOTES[i]));
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export interface TrackOptions {
  /** Frames a second (the console's game loop rate) */
  fps: number;
  /** A frame quieter than this share of the loudest frame (RMS) is a rest */
  minLevel: number;
  /** A frame whose pitch clarity is below this is a rest */
  minClarity: number;
  /** Fold pitches outside C4..C6 into it by octaves (else they are rests) */
  fold: boolean;
}

export const DEFAULT_TRACK: TrackOptions = { fps: 30, minLevel: 0.1, minClarity: 0.6, fold: true };

/** Rate the pitch tracker works at (the input is resampled to it) */
const TRACK_RATE = 11025;
/** Samples the tracker looks at for each frame (about 46 ms at TRACK_RATE) */
const TRACK_WINDOW = 512;

/** One buzzer note (or NOTE_REST) a frame */
export function trackNotes(samples: Float32Array, rate: number, opts: TrackOptions = DEFAULT_TRACK): number[] {
  const s = resample(samples, rate, TRACK_RATE);
  const hop = TRACK_RATE / opts.fps;
  const frames = Math.max(0, Math.floor((samples.length * opts.fps) / rate + 1e-9));
  const rms: number[] = [];
  const windows: Float32Array[] = [];
  for (let f = 0; f < frames; f++) {
    const centre = Math.round((f + 0.5) * hop);
    const a = Math.max(0, Math.min(s.length - TRACK_WINDOW, centre - TRACK_WINDOW / 2));
    const w = s.subarray(a, Math.min(s.length, a + TRACK_WINDOW));
    let e = 0;
    for (const v of w) e += v * v;
    rms.push(Math.sqrt(e / (w.length || 1)));
    windows.push(w);
  }
  const loudest = Math.max(0, ...rms);
  return windows.map((w, f) => {
    if (!loudest || rms[f] < opts.minLevel * loudest) return NOTE_REST;
    const p = detectPitch(w, TRACK_RATE);
    if (!p || p.clarity < opts.minClarity) return NOTE_REST;
    return nearestNote(p.freq, opts.fold);
  });
}

export interface NoteEvent {
  /** 0..14, or NOTE_REST */
  note: number;
  /** How long, in frames */
  frames: number;
}

/**
 * The frames' notes as events: runs of one note merged; a run shorter than `minFrames` joins the event before it
 * (so a one-frame blip does not cut a held note).
 */
export function noteEvents(perFrame: number[], minFrames = 1): NoteEvent[] {
  const out: NoteEvent[] = [];
  for (const note of perFrame) {
    const last = out[out.length - 1];
    if (last && last.note === note) last.frames++;
    else out.push({ note, frames: 1 });
  }
  if (minFrames <= 1) return out;
  const merged: NoteEvent[] = [];
  for (const e of out) {
    const last = merged[merged.length - 1];
    if (last && (e.frames < minFrames || last.note === e.note)) last.frames += e.frames;
    else merged.push({ ...e });
  }
  return merged;
}

/**
 * Note events as memory words: (frames << 4) | note, a long event split so its frames fit the word, and a closing
 * 0 word (frames 0) that marks the end. Needs a word of at least 5 bits.
 */
export function packNoteEvents(events: NoteEvent[], dataWidth: number): number[] {
  const maxFrames = 2 ** Math.max(1, dataWidth - 4) - 1;
  const out: number[] = [];
  for (const e of events) {
    for (let left = e.frames; left > 0; ) {
      const n = Math.min(left, maxFrames);
      out.push(n * 16 + (e.note & 15));
      left -= n;
    }
  }
  out.push(0);
  return out;
}

/** A square wave of the events at `rate` (to hear the note track; rests are silent) */
export function renderNoteEvents(events: NoteEvent[], fps: number, rate: number, volume = 0.25): Float32Array {
  const total = events.reduce((t, e) => t + e.frames, 0);
  const out = new Float32Array(Math.round((total / fps) * rate));
  let pos = 0;
  let phase = 0;
  for (const e of events) {
    const n = Math.round(((pos + e.frames) / fps) * rate) - Math.round((pos / fps) * rate);
    const start = Math.round((pos / fps) * rate);
    const f = e.note === NOTE_REST ? 0 : BUZZER_NOTES[e.note] ?? 0;
    for (let i = 0; i < n && start + i < out.length; i++) {
      if (f) {
        phase = (phase + f / rate) % 1;
        out[start + i] = phase < 0.5 ? volume : -volume;
      }
    }
    pos += e.frames;
  }
  return out;
}
