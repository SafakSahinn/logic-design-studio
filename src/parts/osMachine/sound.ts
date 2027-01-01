// The OS machine's sound on the page (docs/design/os-machine-sound.md §3): the frames a machine's sound output
// (src/soc/osMachine/audio.ts) queues are taken at the page's audio clock and played through Web Audio. One
// AudioContext serves every machine; each playing machine has an AudioWorkletNode (the processor below, loaded from a
// Blob URL) that keeps its own queue and resamples the machine's rate to the context's with linear interpolation.
//
// Pacing: the host, not the machine, sets the pace. Every pump (runtime.ts, about every 10 ms between the machine's
// slices) takes the frames the audio clock has reached since the machine's sound started, plus LEAD_MS ahead (the
// worklet's cushion over the pumps' jitter). A FIFO that has fewer is an underrun: the gap plays as silence and the
// clock goes on, so a slow machine's sound breaks up instead of slowing down. The same rule as the headless harness
// (tests/doom-step0/run.ts), which takes at the RTC's clock.
//
// While the sound is muted (the window's Mute, or the app's sound switch) or the browser has not let the context start
// (its autoplay rule: it starts on the first click or key on the page), the frames are still taken, at the wall
// clock, and dropped: the program sees the same device either way.
//
// The music (MachineMusic): the song the program handed to the device (OsAudio.music) is read once per play command
// and played by midiSynth.ts on the same context; it stops while the sound is off or muted and goes on from there.
import type { OsMachine } from '../../soc/osMachine';
import { parseMidi } from './midi';
import { MidiSynth } from './midiSynth';

/** How far ahead of the audio clock the frames are taken (the worklet's cushion) */
const LEAD_MS = 80;
/** After a stall (a hidden tab, a long slice) at most this much of the backlog is taken; the rest is skipped */
const MAX_BACKLOG_MS = 250;
const GAIN = 0.8;

const PROCESSOR = `
class LdsPcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.q = []; this.qi = 0; this.queued = 0; this.ratio = 1; this.frac = 0; this.a = 0; this.b = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      this.ratio = d.rate / sampleRate;
      this.q.push(d.frames);
      this.queued += d.frames.length;
      // more than half a second queued (the page ran ahead): the oldest blocks go
      while (this.queued > d.rate / 2 && this.q.length > 1) { this.queued -= this.q[0].length - this.qi; this.q.shift(); this.qi = 0; }
    };
  }
  next() {
    while (this.q.length && this.qi >= this.q[0].length) { this.q.shift(); this.qi = 0; }
    if (!this.q.length) return 0;
    this.queued--;
    return this.q[0][this.qi++];
  }
  process(inputs, outputs) {
    const o = outputs[0], L = o[0], R = o[1] || o[0];
    for (let i = 0; i < L.length; i++) {
      const al = (this.a << 16) >> 16, ar = this.a >> 16, bl = (this.b << 16) >> 16, br = this.b >> 16;
      L[i] = (al + (bl - al) * this.frac) / 32768;
      R[i] = (ar + (br - ar) * this.frac) / 32768;
      this.frac += this.ratio;
      while (this.frac >= 1) { this.frac -= 1; this.a = this.b; this.b = this.next(); }
    }
    return true;
  }
}
registerProcessor('lds-pcm', LdsPcm);
`;

let ctx: AudioContext | null = null;
let worklet: 'none' | 'loading' | 'ready' | 'failed' = 'none';
let appMuted = false;

/** The app's sound switch (CircuitSimulator's mute, which the buzzer and the tone parts follow too) */
export function setAppSoundMuted(muted: boolean): void {
  appMuted = muted;
}

function context(): AudioContext | null {
  if (ctx) return ctx;
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return null;
  try {
    ctx = new AudioContext({ latencyHint: 'interactive' });
  } catch {
    return null;
  }
  const c = ctx;
  // the autoplay rule: a context made without a gesture starts suspended; the first click or key starts it
  const resume = () => {
    if (c.state === 'suspended') void c.resume().catch(() => {});
  };
  window.addEventListener('pointerdown', resume, true);
  window.addEventListener('keydown', resume, true);
  resume();
  if (c.audioWorklet) {
    worklet = 'loading';
    const url = URL.createObjectURL(new Blob([PROCESSOR], { type: 'text/javascript' }));
    c.audioWorklet.addModule(url).then(
      () => (worklet = 'ready'),
      () => (worklet = 'failed'),
    );
  } else worklet = 'failed';
  return c;
}

export type SoundState = 'off' | 'muted' | 'blocked' | 'playing';

/** A machine's sound while its program has it on */
export class SoundPump {
  readonly rate: number;
  /** 'audio': the context's clock, the frames play; 'wall': performance.now(), the frames are dropped */
  readonly clock: 'audio' | 'wall';
  private readonly startMs: number;
  private taken = 0;
  private node: AudioWorkletNode | null = null;
  private gain: GainNode | null = null;
  private readonly buf = new Uint32Array(4096);
  /** Frames taken from the machine, and frames its FIFO did not have (underrun gaps) */
  frames = 0;
  missing = 0;

  constructor(rate: number, clock: 'audio' | 'wall') {
    this.rate = rate;
    this.clock = clock;
    if (clock === 'audio' && ctx) {
      this.node = new AudioWorkletNode(ctx, 'lds-pcm', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
      this.gain = ctx.createGain();
      this.gain.gain.value = GAIN;
      this.node.connect(this.gain).connect(ctx.destination);
    }
    this.startMs = this.now();
  }

  private now(): number {
    return this.clock === 'audio' && ctx ? ctx.currentTime * 1000 : performance.now();
  }

  /** Takes what the clock has reached from the machine; plays it on the audio clock */
  pump(m: OsMachine): void {
    let want = Math.floor(((this.now() - this.startMs + LEAD_MS) * this.rate) / 1000) - this.taken;
    if (want <= 0) return;
    const backlog = Math.floor((MAX_BACKLOG_MS * this.rate) / 1000);
    if (want > backlog) {
      this.taken += want - backlog;
      want = backlog;
    }
    while (want > 0) {
      const ask = Math.min(want, this.buf.length);
      const got = m.takeAudio(this.buf, ask);
      if (this.node) {
        const block = new Uint32Array(ask);
        block.set(this.buf.subarray(0, got));
        this.node.port.postMessage({ rate: this.rate, frames: block }, [block.buffer]);
      }
      this.frames += got;
      this.missing += ask - got;
      this.taken += ask;
      want -= ask;
    }
  }

  dispose(): void {
    this.node?.disconnect();
    this.gain?.disconnect();
    this.node = null;
    this.gain = null;
  }
}

/** A machine's music: its synthesizer, following the device's song */
export class MachineMusic {
  private synth: MidiSynth | null = null;
  private gain: GainNode | null = null;
  private seq = -1;
  private volume = -1;

  /** Notes the song has started (a test reads it) */
  get notes(): number {
    return this.synth?.notes ?? 0;
  }

  /** Follows the device's song; it plays only while the plan is 'playing' */
  sync(m: OsMachine, plan: SoundState): void {
    const music = m.audio?.music;
    if (plan !== 'playing' || !music || !ctx) {
      this.synth?.stop();
      return;
    }
    if (!this.synth) {
      this.gain = ctx.createGain();
      this.gain.gain.value = GAIN;
      this.gain.connect(ctx.destination);
      this.synth = new MidiSynth(ctx, this.gain);
    }
    if (music.seq !== this.seq) {
      this.seq = music.seq;
      let song = null;
      try {
        song = music.bytes ? parseMidi(music.bytes) : null;
      } catch {
        // (a file the reader cannot follow plays nothing)
      }
      this.synth.setSong(song, music.loop);
    }
    if (music.volume !== this.volume) {
      this.volume = music.volume;
      this.synth.setVolume(music.volume);
    }
    if (music.paused) this.synth.stop();
    else {
      this.synth.play();
      this.synth.pump();
      // a song played once is over: MUSIC_CTRL reads 0 from now on
      if (this.synth.finished) m.audio!.endMusic(this.seq);
    }
  }

  dispose(): void {
    this.synth?.dispose();
    this.gain?.disconnect();
    this.synth = null;
    this.gain = null;
  }
}

/** What a machine's sound is to do now: off (not running, or its program has it off), dropped, or played */
export function soundPlan(m: OsMachine, running: boolean, muted: boolean): SoundState {
  if (!running || !m.audio?.on) return 'off';
  if (muted || appMuted) return 'muted';
  const c = context();
  return c && c.state === 'running' && worklet === 'ready' ? 'playing' : 'blocked';
}

/**
 * One pump of a machine's sound: the pump it had (null: none) becomes the one it needs now (a new one when the plan,
 * the clock or the rate changed), and takes its frames. Returns the pump to keep (null: the sound is off)
 */
export function pumpSound(m: OsMachine, pump: SoundPump | null, plan: SoundState): SoundPump | null {
  const audio = m.audio;
  if (plan === 'off' || !audio) {
    pump?.dispose();
    return null;
  }
  const clock = plan === 'playing' ? 'audio' : 'wall';
  if (!pump || pump.clock !== clock || pump.rate !== audio.rate) {
    pump?.dispose();
    pump = new SoundPump(audio.rate, clock);
  }
  pump.pump(m);
  return pump;
}
