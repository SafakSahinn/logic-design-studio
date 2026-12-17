// The tone generator's settings, pins, layout and sound (Aşama 5h-d part, moved into the registry in Aşama 7e-9d),
// shared by the part, the engine (the set-up the .circ importer uses), the .circ files and the canvas, which plays
// the sound.
//
// A 40 x 40 round body: the frequency, enable and volume inputs on one side (the reference's west facing = not turned
// here: on the left) and the duty cycle in the middle of the bottom ('bl') or top ('tr') side.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { pinWithWidth } from '../shared/widePin';

export const TONE_GENERATOR_DEFAULT_VOL_WIDTH = 7;
export const TONE_GENERATOR_FREQ_BITS = 14;
export const TONE_GENERATOR_PW_BITS = 8;
export type ToneGeneratorWave = 'sine' | 'square' | 'triangle' | 'sawtooth' | 'noise';
export type ToneGeneratorChannel = 'both' | 'left' | 'right';

export interface ToneGeneratorConfig {
  volWidth: number;
  dHz: boolean;
  wave: ToneGeneratorWave;
  channel: ToneGeneratorChannel;
  smoothLevel: number;
  smoothWidth: number;
  selectLoc: 'bl' | 'tr';
}

export function getToneGeneratorConfig(comp: CircuitComponentInstance): ToneGeneratorConfig {
  const st = comp.state;
  return {
    volWidth: comp.inputs[2]?.width ?? 1,
    dHz: st.buzzerDHz === true,
    wave: st.buzzerWave ?? 'sine',
    channel: st.buzzerChannel ?? 'both',
    smoothLevel: st.buzzerSmoothLevel ?? 2,
    smoothWidth: st.buzzerSmoothWidth ?? 2,
    selectLoc: st.selectLoc === 'tr' ? 'tr' : 'bl',
  };
}

/**
 * Unrotated pin places of a tone generator (the reference's Buzzer.updateports). Whatever the facing, the reference
 * puts the frequency on the top / left of the enable and the volume on the bottom / right, and 'bl' / 'tr' names the
 * bottom or left / top or right side of the screen for the duty cycle. This layout turns with the part, so turned
 * 90 / 180 degrees the frequency and the volume swap locally, and turned 180 / 270 the duty cycle side swaps (as for
 * the plexers)
 */
export function toneGeneratorLayout(comp: CircuitComponentInstance): Record<'freq' | 'en' | 'vol' | 'pw', { x: number; y: number }> {
  const rot = comp.rotation || 0;
  const pairFlip = rot === 90 || rot === 180;
  const selFlip = rot === 180 || rot === 270;
  const edge = (comp.state.selectLoc === 'tr') !== selFlip ? 0 : 40;
  return {
    freq: { x: 0, y: pairFlip ? 30 : 10 },
    en: { x: 0, y: 20 },
    vol: { x: 0, y: pairFlip ? 10 : 30 },
    pw: { x: 20, y: edge },
  };
}

const PIN_KEYS = ['freq', 'en', 'vol', 'pw'] as const;

/** Pin points of the part, in pin order (frequency, enable, volume, duty cycle) */
export function toneGeneratorPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const l = toneGeneratorLayout(comp);
  return { inputs: comp.inputs.map((_, i) => l[PIN_KEYS[i] ?? 'en']), outputs: [] };
}

const newPin = (comp: CircuitComponentInstance, id: string, name: string): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type: 'input',
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New volume width (1-32) / duty cycle side of a tone generator; the other inputs keep their fixed widths. The pins
 * are not placed: the caller places them (the engine's configureToneGenerator, or the attribute panel after an edit)
 */
export function configureToneGeneratorPins(comp: CircuitComponentInstance, patch: { volWidth?: number; selectLoc?: 'bl' | 'tr' }): CircuitComponentInstance {
  const cur = getToneGeneratorConfig(comp);
  const vw = Math.max(1, Math.min(32, Math.round(patch.volWidth ?? cur.volWidth)));
  const state = { ...comp.state };
  if ((patch.selectLoc ?? cur.selectLoc) === 'tr') state.selectLoc = 'tr';
  else delete state.selectLoc;
  const ids: [string, string, number][] = [['freq', 'F', TONE_GENERATOR_FREQ_BITS], ['en', 'EN', 1], ['vol', 'V', vw], ['pw', 'PW', TONE_GENERATOR_PW_BITS]];
  const inputs = ids.map(([id, name, w], i) => {
    const old = comp.inputs[i];
    return pinWithWidth(old ?? newPin(comp, id, name), w);
  });
  return { ...comp, inputs, state };
}

/** Does a tone generator sound: enabled, with a frequency the reference's sound thread plays (20 Hz - 20 kHz) */
export function toneGeneratorSounding(comp: CircuitComponentInstance): boolean {
  const hz = comp.state.buzzerHz ?? 0;
  return comp.state.buzzerOn === true && hz >= 20 && hz <= 20000;
}

/**
 * The sound a tone generator plays, sample for sample as the reference's Buzzer.Data.threadFunc builds its clip: a
 * sample rate that holds a whole number of samples per period (ceil(44100 / hz) * hz), four periods of the waveform,
 * smoothed by moving averages (not the sine), one second made of copies of the third period, scaled by the volume to
 * 16-bit samples on the chosen channels. The clip loops while the buzzer plays. Returns the samples as -1..1 floats
 */
export function toneGeneratorSamples(
  p: { hz: number; vol: number; pw: number; wave: ToneGeneratorWave; channel: ToneGeneratorChannel; smoothLevel: number; smoothWidth: number },
  random: () => number = Math.random,
): { sampleRate: number; left: Float32Array; right: Float32Array } {
  const hz = p.hz;
  const sampleRate = Math.ceil(44100 / hz) * hz;
  const cycle = Math.max(1, Math.trunc(sampleRate / hz));
  const duty = p.pw / 256;
  const sine = (i: number) => Math.sin(i * hz * 2 * Math.PI);
  const amp = (i: number): number => {
    switch (p.wave) {
      case 'square': return (hz * i) % 1 < duty ? 1 : -1;
      case 'triangle': return (Math.asin(sine(i)) * 2) / Math.PI;
      case 'sawtooth': return 2 * ((hz * i) % 1) - 1;
      case 'noise': return random() * 2 - 1;
      default: return sine(i);
    }
  };
  const values = new Float64Array(4 * cycle);
  for (let i = 0; i < values.length; i++) values[i] = amp(i / sampleRate);
  const sw = p.smoothWidth;
  if (p.wave !== 'sine' && p.smoothLevel > 0 && sw > 0) {
    const nsig = new Float64Array(values.length);
    for (let k = 0; k < p.smoothLevel; k++) {
      let sum = 0;
      for (let i = 0; i < values.length; i++) {
        if (i > 2 * sw) {
          nsig[i - sw - 1] = (sum - values[i - sw - 1]) / (2 * sw);
          sum -= values[i - 2 * sw - 1];
        }
        sum += values[i];
      }
      // (a negative length makes the reference's System.arraycopy throw: its sound thread stops, the buzzer is silent)
      const n = values.length - 2 * sw;
      if (n < 0) return { sampleRate, left: new Float32Array(sampleRate), right: new Float32Array(sampleRate) };
      values.set(nsig.subarray(sw, sw + n), sw);
    }
  }
  const left = new Float32Array(sampleRate);
  const right = new Float32Array(sampleRate);
  const useL = p.channel !== 'right';
  const useR = p.channel !== 'left';
  for (let i = 0; i < sampleRate; i += cycle) {
    for (let j = 0; j < Math.min(cycle, sampleRate - i); j++) {
      // Java (short) Math.round(x): round half up, then keep the low 16 bits
      let v = Math.floor(values[2 * cycle + j] * p.vol + 0.5);
      v = ((v & 0xffff) << 16) >> 16;
      const f = v / 32768;
      if (useL) left[i + j] = f;
      if (useR) right[i + j] = f;
    }
  }
  return { sampleRate, left, right };
}
