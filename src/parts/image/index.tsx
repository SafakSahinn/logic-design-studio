// Image (Logisim-evolution std/base Image): a picture in a frame, no pins, no logic, not in HDL. Aşama 5e part, moved
// into the registry in Aşama 7e-11a. The canvas keeps the file picker, the clipboard paste and the image tools
// (reset size, optimise, white to transparent), which go through the rows here.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamesAll, partNamespace, registerPart, type PartAttrEdit, type PartAttribute } from '../registry';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  IMAGE_DEFAULT_SIZE,
  IMAGE_LICENSES,
  IMAGE_SCALES,
  configureImage,
  getImageConfig,
  imageDataSize,
  imageDrawRect,
  imageWithSize,
  imageWithSource,
  type ImageConfig,
  type ImageScale,
} from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

// No pins, so every edit is state only; the frame grows from its top-left corner
const imageEdit = (c: CircuitComponentInstance, next: CircuitComponentInstance): PartAttrEdit | null => {
  const a = getImageConfig(c);
  const b = getImageConfig(next);
  return (Object.keys(a) as (keyof ImageConfig)[]).every((k) => a[k] === b[k]) ? null : { comp: next, stateOnly: true };
};

/** The picture: a data URL from the file chooser / clipboard, '' = none (evolution "Image") */
export const IMAGE_SRC_ATTRIBUTE: PartAttribute = {
  key: 'imageSrc',
  kind: 'image',
  get: (c) => getImageConfig(c).src,
  set: (c, v) => imageEdit(c, imageWithSource(c, String(v))),
};

/**
 * Panel tools (evolution's menu items "Reset size", "Optimize", "Make white transparent"): JSON {src?, width?, height?}
 * applied in that order like evolution's mutation; not listed in the attribute rows
 */
export const IMAGE_EDIT_ATTRIBUTE: PartAttribute = {
  key: 'imageEdit',
  kind: 'image',
  get: () => '',
  set: (c, v) => {
    let cmd: { src?: unknown; width?: unknown; height?: unknown };
    try {
      cmd = JSON.parse(String(v));
    } catch {
      return null;
    }
    let next = c;
    if (typeof cmd.src === 'string') next = imageWithSource(next, cmd.src);
    if (typeof cmd.width === 'number') next = imageWithSize(next, 'width', cmd.width);
    if (typeof cmd.height === 'number') next = imageWithSize(next, 'height', cmd.height);
    return imageEdit(c, next);
  },
};

const sizeRow = (key: 'width' | 'height'): PartAttribute => ({
  key: key === 'width' ? 'imageWidth' : 'imageHeight',
  kind: 'int',
  get: (c) => getImageConfig(c)[key],
  set: (c, v) => imageEdit(c, imageWithSize(c, key, Number(v))),
});

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: IMAGE_DEFAULT_SIZE,
  height: IMAGE_DEFAULT_SIZE,
  inputs: [],
  outputs: [],
  // evolution's Image has no label: a new one gets none (a label given on creation is kept, as before)
  noLabel: true,
  create: (comp) => (partNamesAll(PART_ID).includes(comp.label ?? '') ? { ...comp, label: '' } : comp),
  size: (comp) => {
    const cfg = getImageConfig(comp);
    return { width: cfg.width, height: cfg.height };
  },
  // evolution Image.paintGhost: the picture placed in the frame (fit / stretch / cover, cover clipped); without a
  // picture it could decode, a light grey box with a cross
  draw(comp) {
    const cfg = getImageConfig(comp);
    const { width: w, height: h } = cfg;
    const isData = cfg.src.startsWith('data:image/');
    const r = isData ? imageDrawRect(cfg) : null;
    const clipId = `imgclip_${comp.id}`;
    const tip = !cfg.src
      ? t('body.empty')
      : isData
        ? `${t('body.data', { width: w, height: h })}${cfg.attribution ? ` · ${cfg.attribution}` : ''}`
        : t('body.path', { src: cfg.src });
    return (
      <g>
        <title>{tip}</title>
        <rect x={0} y={0} width={w} height={h} fill="transparent" />
        {isData ? (
          <>
            {cfg.scale === 'cover' && (
              <clipPath id={clipId}>
                <rect x={0} y={0} width={w} height={h} />
              </clipPath>
            )}
            <image
              href={cfg.src}
              x={r?.x ?? 0}
              y={r?.y ?? 0}
              width={r?.width ?? w}
              height={r?.height ?? h}
              preserveAspectRatio={r || cfg.scale === 'stretch' ? 'none' : cfg.scale === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'}
              clipPath={cfg.scale === 'cover' ? `url(#${clipId})` : undefined}
              className="select-none"
            />
          </>
        ) : (
          <g className="pointer-events-none">
            <rect x={0} y={0} width={w} height={h} fill="#c0c0c0" />
            <rect x={0.5} y={0.5} width={Math.max(0, w - 1)} height={Math.max(0, h - 1)} fill="none" stroke="#808080" strokeWidth={1} />
            <line x1={0} y1={0} x2={w - 1} y2={h - 1} stroke="#808080" strokeWidth={1} />
            <line x1={0} y1={h - 1} x2={w - 1} y2={0} stroke="#808080" strokeWidth={1} />
          </g>
        )}
      </g>
    );
  },
  // evolution's order
  attributes: [
    IMAGE_SRC_ATTRIBUTE,
    sizeRow('width'),
    sizeRow('height'),
    {
      key: 'imageScale',
      kind: 'select',
      options: IMAGE_SCALES.map((value) => ({ value, labelKey: `attributes.imageScale.options.${value}` })),
      get: (c) => getImageConfig(c).scale,
      set: (c, v) => imageEdit(c, configureImage(c, { scale: IMAGE_SCALES.includes(v as ImageScale) ? (v as ImageScale) : 'fit' })),
    },
    {
      key: 'imageDataSize',
      kind: 'info',
      get: (c) => imageDataSize(getImageConfig(c).src),
    },
    {
      key: 'imageLicense',
      kind: 'select',
      // the licence names are evolution's .circ values; only the two plain words are translated
      options: IMAGE_LICENSES.map((l) => (l === 'Unspecified' || l === 'Other' ? { value: l, labelKey: `attributes.imageLicense.options.${l}` } : { value: l, label: l })),
      get: (c) => getImageConfig(c).license,
      set: (c, v) => imageEdit(c, configureImage(c, { license: IMAGE_LICENSES.includes(String(v)) ? String(v) : 'Unspecified' })),
    },
    {
      key: 'imageAttribution',
      kind: 'text',
      get: (c) => getImageConfig(c).attribution,
      set: (c, v) => imageEdit(c, configureImage(c, { attribution: String(v) })),
    },
  ],
  hdlIo: { role: 'passive' },
  analysis: { role: 'none', noDelay: true },
});
