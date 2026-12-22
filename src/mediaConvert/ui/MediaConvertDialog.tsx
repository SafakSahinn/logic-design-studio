// The "Media to memory…" window: turns a picture (PNG, JPG, GIF, BMP) or a sound (WAV, MP3, OGG: whatever the page's
// WebAudio decodes) into memory words, shows / plays the converted result, and loads the words into a RAM / ROM of the
// circuit (through onLoad, which the caller applies as one undoable edit) or saves them as a "v2.0 raw", plain hex or
// C array file. Everything runs in the page (no Node APIs), so the web and the desktop builds work the same.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { FileAudio, FileImage, Play, Square, Upload, X } from 'lucide-react';
import type { CircuitComponentInstance } from '../../types/circuit';
import {
  COLOR_FORMATS,
  DEFAULT_TRACK,
  DITHERS,
  FIT_MODES,
  MEDIA_CONVERT_NAMESPACE,
  NOTE_REST,
  PACK_ORDERS,
  aspectHeight,
  aspectWidth,
  cArrayOf,
  cIdentifier,
  cNoteArrayOf,
  dequantizeUnsigned,
  formatBits,
  loadFit,
  loadedPages,
  maxPerWord,
  memoryTargets,
  mixToMono,
  normalize,
  noteEvents,
  packNoteEvents,
  packValues,
  plainHexOf,
  quantizeImage,
  quantizeUnsigned,
  rawTextOf,
  renderNoteEvents,
  resample,
  resizeImage,
  trackNotes,
  trimSamples,
  type ColorFormat,
  type Dither,
  type FitMode,
  type NoteEvent,
  type PackOrder,
  type RgbaImage,
} from '../index';

export interface MediaConvertDialogProps {
  components: CircuitComponentInstance[];
  dark: boolean;
  onClose: () => void;
  /** Put these contents into the memory part (one undoable edit) */
  onLoad: (compId: string, pages: Record<string, number[]>) => void;
}

type Tab = 'image' | 'audio';
type AudioMode = 'pcm' | 'notes';
type Notice = { tone: 'ok' | 'warn' | 'err'; text: string } | null;
interface DecodedAudio {
  channels: Float32Array[];
  rate: number;
}

const PCM_RATES = [4000, 6000, 8000, 11025, 16000];
const SIZE_MAX = 1024;
const PREVIEW_BOX = 256;
const NOTE_RENDER_RATE = 22050;

function colors(dark: boolean) {
  return dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'border-slate-700 bg-slate-800/60', field: 'bg-slate-950 border-slate-600 text-slate-100', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', primary: 'bg-blue-600 hover:bg-blue-500 text-white border-blue-500', sub: 'text-slate-400', ok: 'text-emerald-400', warn: 'text-amber-400', err: 'text-red-400', active: 'bg-blue-900/60 text-white', box: 'border-slate-700 bg-slate-950', drop: 'border-blue-400 bg-blue-900/30' }
    : { panel: 'bg-white border-slate-200 text-slate-900', head: 'border-slate-200 bg-slate-50', field: 'bg-white border-slate-300 text-slate-900', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', primary: 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600', sub: 'text-slate-500', ok: 'text-emerald-700', warn: 'text-amber-700', err: 'text-red-600', active: 'bg-blue-100 text-blue-900', box: 'border-slate-200 bg-slate-100', drop: 'border-blue-500 bg-blue-50' };
}

/** The data-* test hook of a control */
const hook = (name: string) => ({ 'data-media-convert': name });

/** "0x10" or "16" -> 16; null when it is not an address */
function parseAddress(text: string): number | null {
  const t = text.trim().replace(/_/g, '');
  const v = /^0x[0-9a-f]+$/i.test(t) ? Number.parseInt(t.slice(2), 16) : /^[0-9]+$/.test(t) ? Number(t) : NaN;
  return Number.isInteger(v) && v >= 0 && v < 2 ** 24 ? v : null;
}
const hexOf = (v: number) => `0x${v.toString(16)}`;
const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)));

/** A text file saved through the browser's download (Electron asks where to save it) */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function decodeImage(file: File): Promise<RgbaImage> {
  const bmp = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bmp.width;
  canvas.height = bmp.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2d');
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const d = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { width: d.width, height: d.height, data: d.data };
}

async function decodeAudio(file: File): Promise<DecodedAudio> {
  const ctx = new AudioContext();
  try {
    const buf = await ctx.decodeAudioData(await file.arrayBuffer());
    const channels = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i).slice());
    return { channels, rate: buf.sampleRate };
  } finally {
    void ctx.close();
  }
}

export function MediaConvertDialog({ components, dark, onClose, onLoad }: MediaConvertDialogProps) {
  const { t } = useTranslation(MEDIA_CONVERT_NAMESPACE);
  const c = colors(dark);
  const [tab, setTab] = useState<Tab>('image');
  const [notice, setNotice] = useState<Notice>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  // output
  const targets = useMemo(() => memoryTargets(components), [components]);
  const [targetId, setTargetId] = useState<string>(() => targets[0]?.id ?? '');
  const target = targets.find((m) => m.id === targetId);
  const [fileWidth, setFileWidth] = useState(8);
  const targetWidth = useMemo(() => targets.find((m) => m.id === targetId)?.dataWidth, [targets, targetId]);
  const dataWidth = targetWidth ?? fileWidth;
  const [startText, setStartText] = useState('0');
  const start = parseAddress(startText);
  const [order, setOrder] = useState<PackOrder>('lsb');
  const [perWordPick, setPerWordPick] = useState(0); // 0 = as many as fit
  const [rowPad, setRowPad] = useState(false);
  const [name, setName] = useState('');

  // image
  const [img, setImg] = useState<RgbaImage | null>(null);
  const [imgName, setImgName] = useState('');
  const [width, setWidth] = useState(64);
  const [height, setHeight] = useState(64);
  const [lockAspect, setLockAspect] = useState(true);
  const [fit, setFit] = useState<FitMode>('keep');
  const [format, setFormat] = useState<ColorFormat>('rgb332');
  const [dither, setDither] = useState<Dither>('floyd');
  const [threshold, setThreshold] = useState(128);
  const [background, setBackground] = useState('#000000');

  // audio
  const [snd, setSnd] = useState<DecodedAudio | null>(null);
  const [sndName, setSndName] = useState('');
  const [mode, setMode] = useState<AudioMode>('pcm');
  const [rate, setRate] = useState(8000);
  const [sampleBits, setSampleBits] = useState<4 | 8>(8);
  const [norm, setNorm] = useState(true);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [fps, setFps] = useState(DEFAULT_TRACK.fps);
  const [minLevel, setMinLevel] = useState(DEFAULT_TRACK.minLevel);
  const [fold, setFold] = useState(DEFAULT_TRACK.fold);
  const [minFrames, setMinFrames] = useState(2);
  const audioCtx = useRef<AudioContext | null>(null);
  const playing = useRef<AudioBufferSourceNode | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(
    () => () => {
      playing.current?.stop();
      void audioCtx.current?.close();
    },
    [],
  );

  // ---- image conversion
  const quantized = useMemo(() => {
    if (!img) return null;
    const bg = Number.parseInt(background.slice(1), 16) || 0;
    return quantizeImage(resizeImage(img, width, height, fit, bg), format, { dither, threshold });
  }, [img, width, height, fit, format, dither, threshold, background]);
  const pixelBits = formatBits(format);

  // ---- audio conversion
  const duration = snd ? snd.channels[0].length / snd.rate : 0;
  const mono = useMemo(() => (snd ? trimSamples(mixToMono(snd.channels), snd.rate, trimStart, trimEnd) : null), [snd, trimStart, trimEnd]);
  const pcm = useMemo(() => {
    if (!mono || !snd || mode !== 'pcm') return null;
    const r = resample(mono, snd.rate, rate);
    return quantizeUnsigned(norm ? normalize(r) : r, sampleBits);
  }, [mono, snd, mode, rate, norm, sampleBits]);
  const events = useMemo<NoteEvent[] | null>(() => {
    if (!mono || !snd || mode !== 'notes') return null;
    return noteEvents(trackNotes(mono, snd.rate, { ...DEFAULT_TRACK, fps, minLevel, fold }), minFrames);
  }, [mono, snd, mode, fps, minLevel, fold, minFrames]);

  // ---- words
  const valueBits = tab === 'image' ? pixelBits : sampleBits;
  const fitCount = maxPerWord(valueBits, dataWidth);
  const perWord = fitCount < 1 ? 1 : perWordPick < 1 ? fitCount : Math.min(perWordPick, fitCount);
  const packing = tab === 'image' || mode === 'pcm';
  const words = useMemo<number[] | null>(() => {
    if (tab === 'image') {
      if (!quantized) return null;
      return packValues(quantized.values, { bits: pixelBits, dataWidth, perWord, order, rowLength: quantized.width, rowPad });
    }
    if (mode === 'pcm') return pcm ? packValues(pcm, { bits: sampleBits, dataWidth, perWord, order }) : null;
    if (!events || dataWidth < 5) return null;
    return packNoteEvents(events, dataWidth);
  }, [tab, quantized, pixelBits, dataWidth, perWord, order, rowPad, mode, pcm, sampleBits, events]);
  const sourceName = tab === 'image' ? imgName : sndName;
  const cName = name.trim() ? cIdentifier(name) : cIdentifier(sourceName || (tab === 'image' ? 'image' : 'sound'));

  // ---- preview canvas
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !quantized) return;
    cv.width = quantized.width;
    cv.height = quantized.height;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(quantized.preview.data), quantized.width, quantized.height), 0, 0);
  }, [quantized, tab]);
  const zoom = quantized ? Math.max(1, Math.floor(PREVIEW_BOX / Math.max(quantized.width, quantized.height))) : 1;
  const shown = quantized ? Math.min(1, PREVIEW_BOX / Math.max(quantized.width, quantized.height)) * zoom : 1;

  // ---- files
  const openFile = async (file: File | undefined) => {
    if (!file) return;
    setNotice(null);
    const isImage = tab === 'image';
    try {
      if (isImage) {
        const d = await decodeImage(file);
        setImg(d);
        setImgName(file.name);
        const w = Math.min(d.width, 128);
        setWidth(w);
        setHeight(Math.min(SIZE_MAX, aspectHeight(d.width, d.height, w)));
      } else {
        const d = await decodeAudio(file);
        setSnd(d);
        setSndName(file.name);
        setTrimStart(0);
        setTrimEnd(0);
      }
    } catch {
      setNotice({ tone: 'err', text: t(isImage ? 'notice.imageUnreadable' : 'notice.audioUnreadable', { name: file.name }) });
    }
  };

  const setW = (v: number) => {
    const w = clampInt(v, 1, SIZE_MAX);
    setWidth(w);
    if (lockAspect && img) setHeight(Math.min(SIZE_MAX, aspectHeight(img.width, img.height, w)));
  };
  const setH = (v: number) => {
    const h = clampInt(v, 1, SIZE_MAX);
    setHeight(h);
    if (lockAspect && img) setWidth(Math.min(SIZE_MAX, aspectWidth(img.width, img.height, h)));
  };

  // ---- playback
  const stop = () => {
    playing.current?.stop();
    playing.current = null;
    setIsPlaying(false);
  };
  const play = () => {
    stop();
    let samples: Float32Array | null = null;
    let at = rate;
    if (mode === 'pcm' && pcm) samples = dequantizeUnsigned(pcm, sampleBits);
    else if (mode === 'notes' && events) {
      samples = renderNoteEvents(events, fps, NOTE_RENDER_RATE);
      at = NOTE_RENDER_RATE;
    }
    if (!samples?.length) return;
    const ctx = (audioCtx.current ??= new AudioContext());
    const buf = ctx.createBuffer(1, samples.length, at);
    buf.getChannelData(0).set(samples);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = 0.5;
    src.connect(gain).connect(ctx.destination);
    src.onended = () => {
      if (playing.current === src) stop();
    };
    src.start();
    playing.current = src;
    setIsPlaying(true);
  };

  // ---- output
  const canOutput = !!words?.length && start !== null;
  const fitInfo = target && words && start !== null ? loadFit(target, start, words.length) : null;
  const load = () => {
    const comp = components.find((x) => x.id === targetId);
    if (!comp || !words || start === null || !target) return;
    if (start >= target.capacity) {
      setNotice({ tone: 'err', text: t('notice.startPastEnd', { capacity: target.capacity }) });
      return;
    }
    onLoad(comp.id, loadedPages(comp, start, words));
    const f = loadFit(target, start, words.length);
    setNotice(
      f.dropped
        ? { tone: 'warn', text: t('notice.loadedCut', { count: f.stored, dropped: f.dropped, name: targetName(target) }) }
        : { tone: 'ok', text: t('notice.loaded', { count: f.stored, name: targetName(target) }) },
    );
  };
  const defines = (): Record<string, number> =>
    tab === 'image' && quantized
      ? { WIDTH: quantized.width, HEIGHT: quantized.height, BPP: pixelBits, PER_WORD: pixelBits > dataWidth ? 1 : perWord }
      : { RATE: rate, BITS: sampleBits, PER_WORD: perWord, SAMPLES: pcm?.length ?? 0 };
  const save = (kind: 'raw' | 'hex' | 'c') => {
    if (!words || start === null) return;
    if (kind === 'raw') download(`${cName}.txt`, rawTextOf(words, start, dataWidth));
    else if (kind === 'hex') download(`${cName}.hex`, plainHexOf(words, dataWidth));
    else if (tab === 'audio' && mode === 'notes' && events) download(`${cName}.h`, cNoteArrayOf(cName, events, fps));
    else download(`${cName}.h`, cArrayOf(cName, words, dataWidth, defines()));
  };
  const targetName = (m: (typeof targets)[number]) => `${t(`target.type.${m.type}`)}${m.label ? ` "${m.label}"` : ''}`;

  const field = `border rounded-md px-1.5 py-0.5 text-xs ${c.field}`;
  const row = (label: string, control: ReactNode, title?: string) => (
    <label className="flex items-center gap-2 text-xs" title={title}>
      <span className={`w-32 shrink-0 ${c.sub}`}>{label}</span>
      {control}
    </label>
  );
  const num = (value: number, set: (v: number) => void, min: number, max: number, step = 1, h?: string) => (
    <input type="number" {...(h ? hook(h) : {})} className={`${field} w-24`} value={value} min={min} max={max} step={step} onChange={(e) => set(Number(e.target.value))} />
  );
  const fmt = COLOR_FORMATS.find((f) => f.id === format);
  const close = () => {
    stop();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') close();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={t('dialog.title')} {...hook('dialog')} className={`rounded-2xl w-full max-w-5xl max-h-[90vh] border shadow-2xl overflow-hidden flex flex-col ${c.panel}`}>
        <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${c.head}`}>
          {tab === 'image' ? <FileImage size={16} /> : <FileAudio size={16} />}
          <h2 className="font-semibold text-sm truncate flex-1">{t('dialog.title')}</h2>
          <button type="button" {...hook('close')} className={`p-1.5 rounded-lg border cursor-pointer ${c.btn}`} onClick={close} aria-label={t('dialog.close')} title={t('dialog.close')}>
            <X size={16} />
          </button>
        </div>

        <div className={`px-3 pt-1.5 border-b flex items-end gap-1 ${c.head}`}>
          {(['image', 'audio'] as Tab[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              data-media-convert-tab={k}
              aria-selected={k === tab}
              className={`px-3 py-1 rounded-t-lg border border-b-0 text-xs font-semibold cursor-pointer ${k === tab ? c.active : c.btn}`}
              onClick={() => {
                stop();
                setTab(k);
                setNotice(null);
              }}
            >
              {t(`tab.${k}`)}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-auto p-4 grid grid-cols-1 md:grid-cols-[1fr_300px] gap-4">
          {/* source and conversion settings */}
          <div className="flex flex-col gap-3 min-w-0">
            <div
              {...hook('drop')}
              className={`border-2 border-dashed rounded-xl p-3 flex items-center gap-3 text-xs ${dragging ? c.drop : c.box}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void openFile(e.dataTransfer.files[0]);
              }}
            >
              <button type="button" {...hook('open')} className={`px-3 py-1.5 rounded-lg border font-semibold flex items-center gap-1.5 cursor-pointer ${c.btn}`} onClick={() => fileRef.current?.click()}>
                <Upload size={14} />
                {t(tab === 'image' ? 'source.openImage' : 'source.openAudio')}
              </button>
              <span className={`truncate ${c.sub}`}>
                {tab === 'image'
                  ? img
                    ? t('source.imageInfo', { name: imgName, width: img.width, height: img.height })
                    : t('source.dropImage')
                  : snd
                    ? t('source.audioInfo', { name: sndName, rate: snd.rate, channels: snd.channels.length, seconds: duration.toFixed(2) })
                    : t('source.dropAudio')}
              </span>
              <input
                ref={fileRef}
                type="file"
                className="hidden"
                {...hook('file')}
                accept={tab === 'image' ? 'image/png,image/jpeg,image/gif,image/bmp,.bmp' : 'audio/*,.wav,.mp3,.ogg'}
                onChange={(e) => {
                  void openFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
            </div>

            {tab === 'image' ? (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-2">
                {row(t('image.width'), num(width, setW, 1, SIZE_MAX, 1, 'width'))}
                {row(t('image.height'), num(height, setH, 1, SIZE_MAX, 1, 'height'))}
                {row(t('image.lockAspect'), <input type="checkbox" checked={lockAspect} onChange={(e) => setLockAspect(e.target.checked)} />, t('image.lockAspectTitle'))}
                {row(
                  t('image.fit'),
                  <select {...hook('fit')} className={field} value={fit} onChange={(e) => setFit(e.target.value as FitMode)}>
                    {FIT_MODES.map((m) => (
                      <option key={m} value={m}>
                        {t(`fit.${m}`)}
                      </option>
                    ))}
                  </select>,
                )}
                {row(
                  t('image.format'),
                  <select {...hook('format')} className={field} value={format} onChange={(e) => setFormat(e.target.value as ColorFormat)}>
                    {COLOR_FORMATS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {t(`format.${f.id}`)}
                      </option>
                    ))}
                  </select>,
                )}
                {row(
                  t('image.dither'),
                  <select {...hook('dither')} className={field} value={dither} onChange={(e) => setDither(e.target.value as Dither)}>
                    {DITHERS.map((d) => (
                      <option key={d} value={d}>
                        {t(`dither.${d}`)}
                      </option>
                    ))}
                  </select>,
                )}
                {format === 'mono' && row(t('image.threshold'), num(threshold, (v) => setThreshold(clampInt(v, 0, 255)), 0, 255), t('image.thresholdTitle'))}
                {row(t('image.background'), <input type="color" className="h-6 w-10" value={background} onChange={(e) => setBackground(e.target.value)} />, t('image.backgroundTitle'))}
                <p className={`text-xs lg:col-span-2 ${c.sub}`}>
                  {fmt?.video ? t('image.videoHint', { bits: pixelBits, model: t(`format.${format}`) }) : t('image.noVideoHint', { bits: pixelBits })}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-2">
                {row(
                  t('audio.mode'),
                  <select {...hook('mode')} className={field} value={mode} onChange={(e) => setMode(e.target.value as AudioMode)}>
                    <option value="pcm">{t('mode.pcm')}</option>
                    <option value="notes">{t('mode.notes')}</option>
                  </select>,
                )}
                {row(t('audio.trimStart'), num(trimStart, (v) => setTrimStart(Math.max(0, v || 0)), 0, 3600, 0.1))}
                {row(t('audio.trimEnd'), num(trimEnd, (v) => setTrimEnd(Math.max(0, v || 0)), 0, 3600, 0.1), t('audio.trimEndTitle'))}
                {mode === 'pcm' ? (
                  <>
                    {row(
                      t('audio.rate'),
                      <select {...hook('rate')} className={field} value={rate} onChange={(e) => setRate(Number(e.target.value))}>
                        {PCM_RATES.map((r) => (
                          <option key={r} value={r}>
                            {t('audio.rateValue', { rate: r })}
                          </option>
                        ))}
                      </select>,
                    )}
                    {row(
                      t('audio.bits'),
                      <select {...hook('bits')} className={field} value={sampleBits} onChange={(e) => setSampleBits(Number(e.target.value) === 4 ? 4 : 8)}>
                        <option value={8}>{t('audio.bitsValue', { bits: 8 })}</option>
                        <option value={4}>{t('audio.bitsValue', { bits: 4 })}</option>
                      </select>,
                    )}
                    {row(t('audio.normalize'), <input type="checkbox" checked={norm} onChange={(e) => setNorm(e.target.checked)} />)}
                    <p className={`text-xs lg:col-span-2 ${c.sub}`}>{t('audio.pcmHint')}</p>
                  </>
                ) : (
                  <>
                    {row(t('audio.fps'), num(fps, (v) => setFps(clampInt(v, 1, 120)), 1, 120, 1, 'fps'), t('audio.fpsTitle'))}
                    {row(t('audio.minLevel'), num(Math.round(minLevel * 100), (v) => setMinLevel(clampInt(v, 0, 100) / 100), 0, 100), t('audio.minLevelTitle'))}
                    {row(t('audio.minFrames'), num(minFrames, (v) => setMinFrames(clampInt(v, 1, 60)), 1, 60), t('audio.minFramesTitle'))}
                    {row(t('audio.fold'), <input type="checkbox" checked={fold} onChange={(e) => setFold(e.target.checked)} />, t('audio.foldTitle'))}
                    <p className={`text-xs lg:col-span-2 ${c.sub}`}>{t('audio.notesHint')}</p>
                  </>
                )}
              </div>
            )}

            {/* packing and where it goes */}
            <div className={`border-t pt-3 grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-2 ${c.head.split(' ')[0]}`}>
              {row(
                t('out.target'),
                <select {...hook('target')} className={`${field} min-w-0 flex-1`} value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                  <option value="">{t('out.fileOnly')}</option>
                  {targets.map((m) => (
                    <option key={m.id} value={m.id}>
                      {t('target.option', { name: targetName(m), words: m.capacity, bits: m.dataWidth })}
                    </option>
                  ))}
                </select>,
              )}
              {row(
                t('out.dataWidth'),
                target ? (
                  <span className="text-xs">{t('out.dataWidthOf', { bits: dataWidth })}</span>
                ) : (
                  num(fileWidth, (v) => setFileWidth(clampInt(v, 1, 32)), 1, 32, 1, 'data-width')
                ),
              )}
              {row(
                t('out.start'),
                <input {...hook('start')} className={`${field} w-24 ${start === null ? 'border-red-500' : ''}`} value={startText} onChange={(e) => setStartText(e.target.value)} />,
                t('out.startTitle'),
              )}
              {packing &&
                row(
                  t('out.perWord'),
                  valueBits > dataWidth ? (
                    <span className="text-xs">{t('out.split', { count: Math.ceil(valueBits / dataWidth) })}</span>
                  ) : (
                    <select {...hook('per-word')} className={field} value={perWord} onChange={(e) => setPerWordPick(Number(e.target.value))}>
                      {Array.from({ length: fitCount }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  ),
                  t('out.perWordTitle'),
                )}
              {packing &&
                row(
                  t('out.order'),
                  <select {...hook('order')} className={field} value={order} onChange={(e) => setOrder(e.target.value as PackOrder)}>
                    {PACK_ORDERS.map((o) => (
                      <option key={o} value={o}>
                        {t(`order.${o}`)}
                      </option>
                    ))}
                  </select>,
                  t('out.orderTitle'),
                )}
              {packing && tab === 'image' && row(t('out.rowPad'), <input type="checkbox" checked={rowPad} onChange={(e) => setRowPad(e.target.checked)} />, t('out.rowPadTitle'))}
              {row(t('out.name'), <input className={`${field} w-40`} value={name} placeholder={cName} onChange={(e) => setName(e.target.value)} />, t('out.nameTitle'))}
            </div>
          </div>

          {/* preview and output */}
          <div className="flex flex-col gap-3">
            {tab === 'image' ? (
              <div className={`rounded-xl border flex items-center justify-center ${c.box}`} style={{ height: PREVIEW_BOX + 16 }}>
                {quantized ? (
                  <canvas
                    ref={canvasRef}
                    {...hook('preview')}
                    style={{ width: quantized.width * shown, height: quantized.height * shown, imageRendering: 'pixelated' }}
                  />
                ) : (
                  <span className={`text-xs ${c.sub}`}>{t('preview.none')}</span>
                )}
              </div>
            ) : (
              <div className={`rounded-xl border p-3 flex flex-col gap-2 text-xs ${c.box}`}>
                <button
                  type="button"
                  {...hook('play')}
                  disabled={!(mode === 'pcm' ? pcm?.length : events?.length)}
                  className={`px-3 py-1.5 rounded-lg border font-semibold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${c.btn}`}
                  onClick={isPlaying ? stop : play}
                >
                  {isPlaying ? <Square size={14} /> : <Play size={14} />}
                  {t(isPlaying ? 'preview.stop' : 'preview.play')}
                </button>
                {mode === 'pcm' && pcm && <span className={c.sub}>{t('preview.samples', { count: pcm.length, seconds: (pcm.length / rate).toFixed(2) })}</span>}
                {mode === 'notes' && events && (
                  <>
                    <span className={c.sub}>{t('preview.events', { count: events.length, notes: events.filter((e) => e.note !== NOTE_REST).length })}</span>
                    <div {...hook('events')} className="font-mono max-h-40 overflow-auto leading-5">
                      {events.slice(0, 200).map((e, i) => (
                        <span key={i} className="mr-2 whitespace-nowrap">
                          {e.note === NOTE_REST ? t('preview.rest') : e.note}×{e.frames}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            <div className={`rounded-xl border p-3 flex flex-col gap-2 text-xs ${c.box}`}>
              <span {...hook('summary')}>
                {words && start !== null
                  ? t('out.summary', { count: words.length, first: hexOf(start), last: hexOf(start + Math.max(0, words.length - 1)), bits: dataWidth })
                  : tab === 'audio' && mode === 'notes' && dataWidth < 5 && events
                    ? t('notice.notesWidth')
                    : t('out.nothing')}
              </span>
              {fitInfo && fitInfo.dropped > 0 && <span className={c.warn}>{t('out.tooBig', { dropped: fitInfo.dropped, capacity: target!.capacity })}</span>}
              {tab === 'audio' && mode === 'notes' && <span className={c.sub}>{t('out.notesFormat')}</span>}
              <button
                type="button"
                {...hook('load')}
                disabled={!canOutput || !target}
                className={`px-3 py-1.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${c.primary}`}
                onClick={load}
                title={target ? undefined : t('out.loadNoTarget')}
              >
                {t('out.load')}
              </button>
              <div className="grid grid-cols-3 gap-1.5">
                {(['raw', 'hex', 'c'] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    data-media-convert-save={k}
                    disabled={!canOutput}
                    className={`px-2 py-1.5 rounded-lg border font-semibold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${c.btn}`}
                    onClick={() => save(k)}
                    title={t(`save.${k}Title`)}
                  >
                    {t(`save.${k}`)}
                  </button>
                ))}
              </div>
            </div>
            {notice && (
              <p {...hook('notice')} className={`text-xs ${c[notice.tone]}`}>
                {notice.text}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
