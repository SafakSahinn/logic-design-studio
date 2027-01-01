// The OS machine's music synthesizer (docs/design/os-machine-sound.md §4): plays a MIDI file (midi.ts) with a few Web
// Audio voice shapes, our own code with no sound font or instrument bank. Each General MIDI program family gets an
// oscillator shape and an envelope (pianos and guitars a plucked decay, organs and reeds a held tone, strings and pads
// a slow attack, basses a low triangle); channel 10 is the drum kit, made of noise bursts and a falling sine for the
// kicks. Controllers 7 (volume), 10 (pan) and 11 (expression), pitch bend (±2 semitones), all notes off. It will not
// sound like an OPL2 or a General MIDI module, but the tunes are recognizable and it costs the machine nothing.
//
// Scheduling: every pump (sound.ts, about every 10 ms) schedules the events of the next LOOKAHEAD_S on the audio
// clock. A looping song starts over at its end; stop() remembers where it was, so play() after a pause goes on there.
import type { MidiEvent, MidiSong } from './midi';

const LOOKAHEAD_S = 0.15;
const MAX_VOICES = 40;
/** A voice's level at velocity 127 and full volume (a few dozen voices may sound at once) */
const VOICE_GAIN = 0.09;
const DRUM_CHANNEL = 9;

interface Shape {
  wave: OscillatorType;
  attack: number;
  decay: number;
  /** The level held after the decay, of the peak */
  sustain: number;
  release: number;
  /** An octave down (the basses), up, or none */
  octave?: number;
}

/** The voice shape of a General MIDI program (0 .. 127), by its family of eight */
function shapeOf(program: number): Shape {
  switch (program >> 3) {
    case 0: // pianos
      return { wave: 'triangle', attack: 0.005, decay: 0.9, sustain: 0.15, release: 0.25 };
    case 1: // chromatic percussion
      return { wave: 'sine', attack: 0.002, decay: 0.5, sustain: 0.05, release: 0.3 };
    case 2: // organs
      return { wave: 'square', attack: 0.01, decay: 0.1, sustain: 0.6, release: 0.08 };
    case 3: // guitars
      return { wave: 'sawtooth', attack: 0.003, decay: 0.6, sustain: 0.2, release: 0.15 };
    case 4: // basses
      return { wave: 'triangle', attack: 0.005, decay: 0.4, sustain: 0.6, release: 0.1, octave: -1 };
    case 5: // strings
    case 6: // ensembles
      return { wave: 'sawtooth', attack: 0.08, decay: 0.3, sustain: 0.7, release: 0.3 };
    case 7: // brass
      return { wave: 'sawtooth', attack: 0.03, decay: 0.2, sustain: 0.7, release: 0.12 };
    case 8: // reeds
    case 9: // pipes
      return { wave: 'square', attack: 0.03, decay: 0.2, sustain: 0.6, release: 0.1 };
    case 10: // synth leads
      return { wave: 'square', attack: 0.005, decay: 0.2, sustain: 0.7, release: 0.1 };
    case 11: // synth pads
      return { wave: 'triangle', attack: 0.25, decay: 0.5, sustain: 0.7, release: 0.5 };
    default: // effects, ethnic, percussive, sound effects
      return { wave: 'triangle', attack: 0.01, decay: 0.4, sustain: 0.3, release: 0.2 };
  }
}

interface Channel {
  program: number;
  volume: number;
  expression: number;
  bend: number;
  pan: StereoPannerNode;
}

interface Voice {
  ch: number;
  key: number;
  osc: AudioScheduledSourceNode;
  gain: GainNode;
  /** The release's time constant, -1 once released or ended */
  release: number;
  /** The oscillator, for the pitch bend (null: a drum) */
  pitch: OscillatorNode | null;
  /** A drum: when it has stopped by itself */
  ends?: number;
}

/** Holds a parameter at its value at `at` and drops what was scheduled after (Firefox has no cancelAndHoldAtTime: there
 * the value now is held, which differs only for a note released during its attack) */
function holdAt(p: AudioParam, at: number): void {
  if (typeof p.cancelAndHoldAtTime === 'function') p.cancelAndHoldAtTime(at);
  else {
    const v = p.value;
    p.cancelScheduledValues(at);
    p.setValueAtTime(v, at);
  }
}

let noise: AudioBuffer | null = null;
function noiseOf(ctx: BaseAudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise;
  const b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = b.getChannelData(0);
  let x = 1;
  for (let i = 0; i < d.length; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    d[i] = (x / 0x80000000 - 1) * 0.8;
  }
  noise = b;
  return b;
}

export class MidiSynth {
  private readonly ctx: BaseAudioContext;
  private readonly master: GainNode;
  private song: MidiSong | null = null;
  private loop = false;
  /** The audio time the song's time 0 is at */
  private t0 = 0;
  /** The next event to schedule */
  private next = 0;
  private playing = false;
  /** Where stop() left the song (seconds) */
  private pos = 0;
  private channels: Channel[] = [];
  private voices: Voice[] = [];
  /** Notes started since the song was set (a test reads it) */
  notes = 0;

  constructor(ctx: BaseAudioContext, out: AudioNode) {
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.connect(out);
    for (let c = 0; c < 16; c++) {
      const pan = ctx.createStereoPanner();
      pan.connect(this.master);
      this.channels.push({ program: 0, volume: 100, expression: 127, bend: 0, pan });
    }
  }

  /** A new song, from its start (null: none) */
  setSong(song: MidiSong | null, loop: boolean): void {
    this.stop();
    this.song = song;
    this.loop = loop;
    this.pos = 0;
    this.notes = 0;
  }

  /** 0 .. 127 (MUSIC_VOLUME) */
  setVolume(v: number): void {
    this.master.gain.setTargetAtTime((v / 127) ** 2, this.ctx.currentTime, 0.02);
  }

  /** A song played once has come to its end */
  get finished(): boolean {
    return !!this.song && !this.playing && !this.loop && this.pos >= this.song.duration;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Plays on from where the song is (its start, or where stop() left it) */
  play(): void {
    const s = this.song;
    if (this.playing || !s) return;
    if (this.pos >= s.duration && !this.loop) return;
    this.resetChannels();
    const now = this.ctx.currentTime + 0.05;
    this.t0 = now - this.pos;
    // the programs and controllers before the position, so the song goes on with its instruments
    this.next = 0;
    while (this.next < s.events.length && s.events[this.next].time < this.pos) this.apply(s.events[this.next++], null);
    this.playing = true;
  }

  /** Stops every voice; remembers the position */
  stop(): void {
    if (this.playing) this.pos = Math.max(0, this.ctx.currentTime - this.t0);
    this.playing = false;
    const now = this.ctx.currentTime;
    for (const v of this.voices) this.end(v, now, 0.03);
    this.voices = [];
  }

  dispose(): void {
    this.stop();
    this.master.disconnect();
  }

  /** Schedules the events of the next `ahead` seconds (an offline rendering asks for the whole song at once) */
  pump(ahead = LOOKAHEAD_S): void {
    const s = this.song;
    if (!this.playing || !s) return;
    const horizon = this.ctx.currentTime + ahead;
    for (;;) {
      if (this.next >= s.events.length) {
        if (!this.loop || s.duration <= 0) {
          if (this.t0 + s.duration < this.ctx.currentTime) {
            this.playing = false;
            this.pos = s.duration;
          }
          return;
        }
        // a loop: the song starts over at its end
        this.t0 += s.duration;
        this.next = 0;
        this.resetChannels();
      }
      const e = s.events[this.next];
      const at = this.t0 + e.time;
      if (at > horizon) return;
      this.apply(e, Math.max(at, this.ctx.currentTime));
      this.next++;
    }
  }

  private resetChannels(): void {
    const now = this.ctx.currentTime;
    for (const c of this.channels) {
      c.program = 0;
      c.volume = 100;
      c.expression = 127;
      c.bend = 0;
      c.pan.pan.setValueAtTime(0, now);
    }
  }

  /** One event at audio time `at` (null: before the position, only the channel's state) */
  private apply(e: MidiEvent, at: number | null): void {
    const c = this.channels[e.ch];
    switch (e.type) {
      case 'program':
        c.program = e.program;
        return;
      case 'control':
        if (e.control === 7) c.volume = e.value;
        else if (e.control === 11) c.expression = e.value;
        else if (e.control === 10 && at !== null) c.pan.pan.setValueAtTime((e.value - 64) / 64, at);
        else if (e.control === 10) c.pan.pan.value = (e.value - 64) / 64;
        else if ((e.control === 123 || e.control === 120) && at !== null) for (const v of this.voices) if (v.ch === e.ch) this.release(v, at);
        return;
      case 'bend':
        c.bend = e.value;
        if (at !== null) for (const v of this.voices) if (v.ch === e.ch && v.pitch) v.pitch.detune.setValueAtTime((e.value / 8192) * 200, at);
        return;
      case 'on':
        if (at !== null) this.noteOn(e.ch, e.key, e.vel, at);
        return;
      case 'off':
        // (a drum plays its whole length: songs send the note off right after the note on)
        if (at !== null && e.ch !== DRUM_CHANNEL) for (const v of this.voices) if (v.ch === e.ch && v.key === e.key) this.release(v, at);
    }
  }

  private noteOn(ch: number, key: number, vel: number, at: number): void {
    const c = this.channels[ch];
    // (a voice still sounding on the same key ends first; past MAX_VOICES the oldest goes)
    for (const v of this.voices) if (v.ch === ch && v.key === key) this.release(v, at);
    this.voices = this.voices.filter((v) => v.release >= 0 && !(v.ends !== undefined && v.ends <= at));
    while (this.voices.length >= MAX_VOICES) this.end(this.voices.shift()!, at, 0.01);
    const level = VOICE_GAIN * (vel / 127) * (c.volume / 127) * (c.expression / 127);
    if (level <= 0) return;
    const gain = this.ctx.createGain();
    gain.connect(c.pan);
    let v: Voice;
    if (ch === DRUM_CHANNEL) v = this.drum(key, level, gain, at);
    else {
      const sh = shapeOf(c.program);
      const osc = this.ctx.createOscillator();
      osc.type = sh.wave;
      osc.frequency.value = 440 * 2 ** ((key - 69) / 12 + (sh.octave ?? 0));
      osc.detune.value = (c.bend / 8192) * 200;
      // (the square and saw shapes carry more energy than a triangle: a little quieter)
      const peak = level * (sh.wave === 'square' || sh.wave === 'sawtooth' ? 0.55 : 1);
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(peak, at + sh.attack);
      gain.gain.setTargetAtTime(peak * sh.sustain, at + sh.attack, sh.decay / 3);
      osc.connect(gain);
      osc.start(at);
      v = { ch, key, osc, gain, release: sh.release, pitch: osc };
    }
    this.voices.push(v);
    this.notes++;
  }

  /** A drum of the General MIDI kit: kicks a falling sine, the rest noise through a filter, cymbals longer */
  private drum(key: number, level: number, gain: GainNode, at: number): Voice {
    const kick = key === 35 || key === 36;
    if (kick) {
      const osc = this.ctx.createOscillator();
      osc.frequency.setValueAtTime(120, at);
      osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
      gain.gain.setValueAtTime(level * 2.2, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      osc.connect(gain);
      osc.start(at);
      osc.stop(at + 0.3);
      return { ch: DRUM_CHANNEL, key, osc, gain, release: 0.05, pitch: null, ends: at + 0.3 };
    }
    const src = this.ctx.createBufferSource();
    src.buffer = noiseOf(this.ctx);
    const filter = this.ctx.createBiquadFilter();
    const cymbal = key === 49 || key === 51 || key === 52 || key === 55 || key === 57 || key === 59;
    const hat = key === 42 || key === 44 || key === 46;
    const snare = key === 38 || key === 40 || key === 37 || key === 39;
    filter.type = cymbal || hat ? 'highpass' : 'bandpass';
    filter.frequency.value = cymbal || hat ? 7000 : snare ? 1800 : 400 + (key - 41) * 60;
    const length = cymbal ? 0.9 : key === 46 ? 0.35 : hat ? 0.06 : snare ? 0.18 : 0.25;
    gain.gain.setValueAtTime(level * (snare ? 1.6 : 1.2), at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    src.connect(filter).connect(gain);
    src.start(at);
    src.stop(at + length + 0.05);
    return { ch: DRUM_CHANNEL, key, osc: src, gain, release: 0.05, pitch: null, ends: at + length + 0.05 };
  }

  /** The note's release from its held level */
  private release(v: Voice, at: number): void {
    if (v.release < 0) return;
    // (from the level the envelope has reached then, wherever in the attack or the decay that is)
    holdAt(v.gain.gain, at);
    v.gain.gain.setTargetAtTime(0, at, v.release / 3);
    try {
      v.osc.stop(at + v.release * 2);
    } catch {
      // (a drum already stopped itself)
    }
    v.release = -1;
  }

  /** Ends a voice now (stop, a stolen voice) */
  private end(v: Voice, at: number, fade: number): void {
    holdAt(v.gain.gain, at);
    v.gain.gain.setTargetAtTime(0, at, fade / 3);
    try {
      v.osc.stop(at + fade * 2);
    } catch {
      // (already stopped)
    }
    v.release = -1;
  }
}
