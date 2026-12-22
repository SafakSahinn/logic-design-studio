// Joystick: a stick dragged with the mouse gives X and Y outputs of 2-5 bits, about half the range
// while centred; let go, it springs back to the middle (Aşama 5a part, moved into the registry in Aşama 7e-10a).
import { registerNamespace } from '../../i18n';
import { bitsToNumber, numberToBits } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrOption, type SimContext } from '../registry';
import { configureIo5Pins, defaultIo5Pins, getIo5Config, reconfigureIo5 } from '../shared/io5';
import { compileSimulate } from '../shared/simKernel';
import type { CircuitComponentInstance } from '../../types/circuit';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { joystickPinPoints, joystickValue } from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

const pins = defaultIo5Pins(PART_ID);

/** Colours offered for the ball (any colour is allowed; a colour from a file is kept and listed) */
const BALL_COLORS: PartAttrOption[] = [
  { value: '#f00000', labelKey: 'attributes.ioOnColor.options.red', swatch: '#f00000' },
  { value: '#00ff00', labelKey: 'attributes.ioOnColor.options.green', swatch: '#00ff00' },
  { value: '#3b82f6', labelKey: 'attributes.ioOnColor.options.blue', swatch: '#3b82f6' },
  { value: '#fbbf24', labelKey: 'attributes.ioOnColor.options.yellow', swatch: '#fbbf24' },
  { value: '#f97316', labelKey: 'attributes.ioOnColor.options.orange', swatch: '#f97316' },
  { value: '#f8fafc', labelKey: 'attributes.ioOnColor.options.white', swatch: '#f8fafc' },
];
/** Default ball colour (red) */
const DEFAULT_BALL = '#ff0000';

const BODY_COLORS: PartAttrOption[] = [
  { value: 'transparent', labelKey: 'attributes.joyBg.options.transparent', swatch: 'transparent' },
  { value: '#ffffff', labelKey: 'attributes.joyBg.options.white', swatch: '#ffffff' },
  { value: '#c0c0c0', labelKey: 'attributes.joyBg.options.gray', swatch: '#c0c0c0' },
  { value: '#000000', labelKey: 'attributes.joyBg.options.black', swatch: '#000000' },
  { value: '#fef3c7', labelKey: 'attributes.joyBg.options.cream', swatch: '#fef3c7' },
];

/** The list with a colour from a .circ file added when it is none of them */
const withCurrent = (list: PartAttrOption[], cur: string | undefined): PartAttrOption[] =>
  cur && !list.some((o) => o.value === cur) ? [...list, { value: cur, label: cur, swatch: cur }] : list;

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 60,
  height: 60,
  inputs: pins.inputs,
  outputs: pins.outputs,
  create: (comp) => configureIo5Pins(comp, {}),
  pinPoints: joystickPinPoints,
  // Rounded box, stick from the centre to the ball. The stick position
  // is kept in screen directions; inside the rotated body it is turned back so the ball follows the mouse.
  draw(comp, { cadTheme, isSelected, actions }) {
    const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
    const rot = ((comp.rotation ?? 0) * Math.PI) / 180;
    const sx = comp.state.joyX ?? 0;
    const sy = comp.state.joyY ?? 0;
    const dx = Math.round(sx * Math.cos(rot) + sy * Math.sin(rot));
    const dy = Math.round(-sx * Math.sin(rot) + sy * Math.cos(rot));
    const x0 = 30 + 2 * (dx > 5 ? 1 : dx < -5 ? -1 : 0);
    const y0 = 30 + 2 * (dy > 5 ? 1 : dy < 0 ? -1 : 0);
    const x1 = 30 + 2 * dx;
    const y1 = 30 + 2 * dy;
    const ball = comp.state.ioOnColor ?? DEFAULT_BALL;
    const bits = getIo5Config(comp).joyBits;
    const num = (i: number) => bitsToNumber(comp.outputs[i]?.bits ?? []) ?? '?';
    return (
      <g onMouseDown={(e) => actions.joystickDown(e, comp)} className={isSelected ? 'cursor-move' : undefined}>
        <rect x={0} y={0} width={60} height={60} rx={8} fill={comp.state.joyBg ?? 'transparent'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 2.5 : 2} />
        <rect x={4} y={4} width={52} height={52} rx={4} fill="none" stroke={stroke} strokeWidth={1.5} />
        <circle cx={30} cy={30} r={8} fill={stroke} />
        {(sx !== 0 || sy !== 0) && <line x1={x0} y1={y0} x2={x1} y2={y1} stroke={stroke} strokeWidth={6} strokeLinecap="round" />}
        <circle cx={x1} cy={y1} r={8} fill={ball} stroke={stroke} strokeWidth={1.5} />
        <title>{t('body.tip', { x: num(0), y: num(1), bits })}</title>
      </g>
    );
  },
  attributes: [
    {
      key: 'joyBits',
      kind: 'select',
      options: [2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })),
      get: (c) => getIo5Config(c).joyBits,
      set: (c, v) => reconfigureIo5(c, { joyBits: Number(v) }),
    },
    {
      key: 'ioOnColor',
      kind: 'buttons',
      options: (c) => withCurrent(BALL_COLORS, c.state.ioOnColor),
      get: (c) => c.state.ioOnColor ?? DEFAULT_BALL,
      set: (c, v) => ((c.state.ioOnColor ?? DEFAULT_BALL) === v ? null : { comp: { ...c, state: { ...c.state, ioOnColor: String(v) } }, stateOnly: true }),
    },
    {
      key: 'joyBg',
      kind: 'buttons',
      options: (c) => withCurrent(BODY_COLORS, c.state.joyBg),
      get: (c) => c.state.joyBg ?? 'transparent',
      set: (c, v) =>
        (c.state.joyBg ?? 'transparent') === v ? null : { comp: { ...c, state: { ...c.state, joyBg: v === 'transparent' ? undefined : String(v) } }, stateOnly: true },
    },
  ],
  simulate: simulateJoystick,
  // On the compiled kernel through the same simulate: a moved stick is a new part object, which recompiles the circuit
  kernel: { compile: compileSimulate(simulateJoystick) },
  // Dragging the stick works the part: a double-click does not open the rename box
  clickControl: true,
  hdlIo: {
    role: 'input',
    // X and Y: one joyBits-wide input port each (the joystick has no HDL: a value from outside). Inside
    // an IC (no pins of its own) a constant at the current stick position
    ports(comp, ctx) {
      if (ctx.inIc) {
        const bits = getIo5Config(comp).joyBits;
        comp.outputs.slice(0, 2).forEach((p, i) => ctx.driven(p.id) || ctx.constant(p.id, joystickValue((i ? comp.state.joyY : comp.state.joyX) ?? 0, bits), bits));
        return;
      }
      const label = comp.label || comp.type;
      comp.outputs.slice(0, 2).forEach((p, i) => {
        const pn = ctx.name(`in_${label}_${i ? 'y' : 'x'}`, 'in_joy');
        ctx.port(pn, 'in', p.width ?? 1, { group: i ? 'y' : 'x', pins: [p.id] });
        ctx.drive(p.id, pn);
      });
    },
  },
  analysis: { role: 'input', noDelay: true },
  // Wide outputs: no formula, never an observable output
  boolean: { kind: 'source', source: () => null },
  test: { unsupportedInput: () => t('test.unsupported') },
  fpga: { noResource: true },
});

/** X and Y from the stick's position, always known */
function simulateJoystick(comp: CircuitComponentInstance, ctx: SimContext): void {
  const bits = getIo5Config(comp).joyBits;
  ctx.setBitsOut(0, numberToBits(joystickValue(comp.state.joyX ?? 0, bits), bits));
  ctx.setBitsOut(1, numberToBits(joystickValue(comp.state.joyY ?? 0, bits), bits));
}
