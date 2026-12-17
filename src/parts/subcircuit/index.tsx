// Custom IC (Logisim's subcircuit): an instance of a circuit the user packaged, its pins the definition's input and
// output ports. Built-in part since the start, moved into the registry in Aşama 7e-11b. The IC library stays where
// it was (definitions, the inner evaluation, the appearance editor, entering an IC's sheet, the HDL module of a
// definition) and reaches the part through host.ts.
import type { CircuitComponentInstance, CircuitPin, CustomSubcircuit } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { icHost } from './host';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

/** The definition an instance was made from */
function definitionOf(comp: CircuitComponentInstance): CustomSubcircuit | undefined {
  const subId = comp.state.subcircuitId;
  return subId ? icHost().definition(subId) : undefined;
}

/** The bits on each input port (LSB first, as wide as the port); a wide pin the net gave no bits floats */
function inputBitsOf(comp: CircuitComponentInstance, subDef: CustomSubcircuit): SignalValue[][] {
  const host = icHost();
  const inPorts = subDef.ports.filter((p) => p.type === 'input');
  return comp.inputs.map((pin, i): SignalValue[] => {
    const w = inPorts[i] ? host.portWidth(subDef, inPorts[i]) : 1;
    if (w === 1) return [pin.value];
    return pin.bits && pin.bits.length === w ? pin.bits : new Array<SignalValue>(w).fill('Z');
  });
}

/** Width of the chip look; its height grows with the longer pin column */
const CHIP_WIDTH = 120;
const chipHeight = (comp: CircuitComponentInstance) => Math.max(60, (Math.max(comp.inputs.length, comp.outputs.length) + 1) * 20);

registerPart({
  id: PART_ID,
  category: 'custom',
  // the user's ICs are listed in the palette's own tab, never in the toolbox
  group: 'wiring',
  toolboxHidden: true,
  width: 120,
  height: 80,
  inputs: [],
  outputs: [],
  size: (comp) => {
    const layout = icHost().layout(comp);
    return layout ? { width: layout.width, height: layout.height } : { width: CHIP_WIDTH, height: chipHeight(comp) };
  },
  // A drawn appearance places each pin at its port (pins follow the definition's input / output port order); the
  // chip look puts inputs on the left and outputs on the right, 20px apart
  pinPoints: (comp) => {
    const layout = icHost().layout(comp);
    const width = layout ? layout.width : CHIP_WIDTH;
    return {
      inputs: comp.inputs.map((_p, idx) => layout?.inputs[idx] ?? { x: 0, y: 20 * (idx + 1) }),
      outputs: comp.outputs.map((_p, idx) => layout?.outputs[idx] ?? { x: width, y: 20 * (idx + 1) }),
    };
  },
  // Every port passes its bits as they are (Logisim SubcircuitFactory.propagate); a wide pin the net gave no bits
  // floats inside
  // Settles its inner circuit, whose parts may change by themselves
  volatile: true,
  // Fast simulation: pure when its inner circuit is (no state, no loop, no source but its input ports)
  pureOf: (comp) => !!comp.state.subcircuitId && icHost().isPure(comp.state.subcircuitId),
  // Each output port depends on the input ports whose inner pins reach it: an output wired back into an input it does
  // not read is no loop in fast mode (pins follow the port order); the engine keeps the answer in the netlist's key
  pureDeps: (comp) => (comp.state.subcircuitId ? icHost().pureDeps(comp.state.subcircuitId) : undefined),
  simulate(comp, { setBitsOut }) {
    const subDef = definitionOf(comp);
    if (!subDef) return;
    const { outputs: outVals, internal, oscillating } = icHost().evaluate(subDef, inputBitsOf(comp, subDef), comp.state.subcircuitInternal);
    comp.state.subcircuitInternal = internal;
    if (oscillating) comp.state.oscillating = true;
    else delete comp.state.oscillating;
    outVals.forEach((bits, oIdx) => setBitsOut(oIdx, bits));
  },
  // Timed simulation: the inner parts join the run's event queue (Logisim-evolution's subcircuit state); the inner
  // state is stored when the run ends
  inner: {
    key: (comp) => comp.state.subcircuitId,
    open(comp) {
      const subDef = definitionOf(comp);
      if (!subDef) return undefined;
      const inputBits = inputBitsOf(comp, subDef);
      return {
        ...icHost().openTimed(subDef, inputBits, comp.state.subcircuitInternal),
        inputBits,
        readInputs: (c) => inputBitsOf(c, subDef),
      };
    },
    close(comp, inner, oscillating) {
      comp.state.subcircuitInternal = icHost().internalState(inner.components, inner.wires);
      if (oscillating) comp.state.oscillating = true;
      else delete comp.state.oscillating;
    },
  },
  // The report counts what is inside (an IC that holds itself counts nothing the second time)
  analysis: {
    transistors: (c, ctx) => {
      const def = c.state.subcircuitId ? icHost().definition(c.state.subcircuitId) : undefined;
      return def && ctx.circuit ? ctx.circuit(def.id, def.components, def.wires) : 0;
    },
    groupName: (c) => t('report.group', { name: c.state.subcircuitName || c.label || t('report.unnamed') }),
  },
  draw(comp, { cadTheme, isSelected }) {
    // A drawn appearance (Logisim classic / evolution / custom) is drawn by the canvas
    const drawn = icHost().drawAppearance?.(comp, { isSelected, dark: cadTheme === 'dark' });
    if (drawn) return drawn;
    const width = CHIP_WIDTH;
    const height = chipHeight(comp);
    const code = comp.state.subcircuitCode || 'IC-CUSTOM';
    const name = (comp.state.subcircuitName || comp.label || t('body.name')).toUpperCase();
    // Pin labels sit inside the body on top of it; the code and name in the middle get the room left between the two
    // label columns (monospace widths: 9px label ~5.4px a char, 11px code ~7.2px, 8.5px name ~5.3px)
    const labelText = (pin: CircuitPin) => pin.name + ((pin.width ?? 1) > 1 ? `[${pin.width}]` : '');
    const colWidth = (pins: CircuitPin[]) => (pins.length ? 8 + Math.max(...pins.map((p) => labelText(p).length)) * 5.4 + 4 : 4);
    const leftCol = colWidth(comp.inputs);
    const rightCol = colWidth(comp.outputs);
    const room = Math.max(0, width - 2 * Math.max(leftCol, rightCol));
    const fit = (text: string, charW: number) => {
      const max = Math.floor(room / charW);
      if (text.length <= max) return text;
      return max >= 3 ? text.substring(0, max - 1) + '…' : '';
    };
    const codeShown = fit(code, 7.2);
    const nameShown = fit(name, 5.3);
    const pinTitle = (pin: CircuitPin, wide: boolean, dir: 'input' | 'output') =>
      t(wide ? `body.${dir}Wide` : `body.${dir}`, { name: pin.name, width: pin.width });

    return (
      <g filter="url(#gateShadow)">
        {/* IC Epoxy Body */}
        <rect
          x={0}
          y={0}
          width={width}
          height={height}
          rx={6}
          fill="url(#icBody)"
          stroke={isSelected ? '#3b82f6' : '#475569'}
          strokeWidth={isSelected ? 2.5 : 1.5}
        />

        {/* Top Orientation Notch */}
        <path
          d={`M ${width / 2 - 8},0 A 8,8 0 0,0 ${width / 2 + 8},0 Z`}
          fill="#020617"
          stroke="#334155"
          strokeWidth={1}
        />

        {/* Pin 1 Dot */}
        <circle cx={10} cy={10} r={2.5} fill="#020617" stroke="#1e293b" strokeWidth={0.8} />

        {/* Laser-Etched Serigraphy (full code and name in the tooltip when shortened) */}
        <title>{`${code} · ${comp.state.subcircuitName || comp.label || ''}`}</title>
        {codeShown && (
          <text
            x={width / 2}
            y={height / 2 - 6}
            textAnchor="middle"
            className="text-[11px] font-mono font-black fill-sky-300 tracking-wider select-none"
          >
            {codeShown}
          </text>
        )}
        {nameShown && (
          <text
            x={width / 2}
            y={height / 2 + 8}
            textAnchor="middle"
            className="text-[8.5px] font-mono font-bold fill-slate-400 tracking-wide select-none"
          >
            {nameShown}
          </text>
        )}

        {/* Left and Right IC Pin Legs with signal labels (in local unrotated frame), drawn over the body so the labels
            show; a wide port has a thicker leg and its width in the label */}
        {comp.inputs.map((pin, idx) => {
          const relY = 20 * (idx + 1);
          const wide = (pin.width ?? 1) > 1;
          return (
            <g key={pin.id}>
              <rect x={-8} y={relY - (wide ? 4.5 : 3)} width={8} height={wide ? 9 : 6} rx={1} fill="url(#icPin)" stroke={wide ? '#94a3b8' : '#64748b'} strokeWidth={wide ? 1 : 0.5} />
              <text x={8} y={relY + 3} className="text-[9px] font-mono font-bold fill-slate-300 select-none">
                {pin.name}
                {wide && <tspan className="fill-sky-300 font-semibold">[{pin.width}]</tspan>}
              </text>
              <title>{pinTitle(pin, wide, 'input')}</title>
            </g>
          );
        })}
        {comp.outputs.map((pin, idx) => {
          const relY = 20 * (idx + 1);
          const wide = (pin.width ?? 1) > 1;
          return (
            <g key={pin.id}>
              <rect x={width} y={relY - (wide ? 4.5 : 3)} width={8} height={wide ? 9 : 6} rx={1} fill="url(#icPin)" stroke={wide ? '#94a3b8' : '#64748b'} strokeWidth={wide ? 1 : 0.5} />
              <text x={width - 8} y={relY + 3} textAnchor="end" className="text-[9px] font-mono font-bold fill-amber-300 select-none">
                {pin.name}
                {wide && <tspan className="fill-sky-300 font-semibold">[{pin.width}]</tspan>}
              </text>
              <title>{pinTitle(pin, wide, 'output')}</title>
            </g>
          );
        })}
      </g>
    );
  },
});
