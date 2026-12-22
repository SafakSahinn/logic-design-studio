// Compact logic gates: NOT, AND, OR, NAND, NOR, XOR and XNOR in small bodies (40 x 40 for two or three inputs,
// 40 x 20 for NOT). One part per gate, like the full gates: each is its full gate's definition (src/parts/not,
// src/parts/shared/multiGate.tsx) with every behaviour hook kept (kernel, simulation, input count, negated inputs, XOR
// mode, output mode, gate width, HDL, formula, analysis, chronogram) and only the body, pins and drawing replaced.
import '../not';
import '../and';
import '../or';
import '../nand';
import '../nor';
import '../xor';
import '../xnor';
import type { PartId } from '../ids';
import { getPart } from '../registry';
import { registerCompactVariant } from '../shared/compactVariant';
import { drawSmallGate, drawSmallNot, type SmallGateKind } from './draw';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { SMALL_GATE_WIDTH, SMALL_NOT_HEIGHT, smallGateHeight, smallGatePinY } from './model';

type GateTexts = typeof en;
const texts = (id: keyof GateTexts) => ({ en: en[id], tr: tr[id] });

registerCompactVariant(
  'not',
  {
    id: 'notSmall',
    width: SMALL_GATE_WIDTH,
    height: SMALL_NOT_HEIGHT,
    inputs: [{ id: 'in', name: 'A', type: 'input', relX: 0, relY: SMALL_NOT_HEIGHT / 2 }],
    outputs: [{ id: 'out', name: "A'", type: 'output', relX: SMALL_GATE_WIDTH, relY: SMALL_NOT_HEIGHT / 2 }],
    draw: drawSmallNot,
  },
  texts('notSmall')
);

const GATES: [SmallGateKind, PartId & keyof GateTexts][] = [
  ['and', 'andSmall'],
  ['or', 'orSmall'],
  ['nand', 'nandSmall'],
  ['nor', 'norSmall'],
  ['xor', 'xorSmall'],
  ['xnor', 'xnorSmall'],
];

for (const [kind, id] of GATES) {
  const analysis = getPart(kind)?.analysis;
  const groupName = analysis?.groupName;
  registerCompactVariant(
    kind,
    {
      id,
      width: SMALL_GATE_WIDTH,
      height: 40,
      inputs: [
        { id: 'in0', name: 'A', type: 'input', relX: 0, relY: 10 },
        { id: 'in1', name: 'B', type: 'input', relX: 0, relY: 30 },
      ],
      outputs: [{ id: 'out', name: 'Y', type: 'output', relX: SMALL_GATE_WIDTH, relY: 20 }],
      size: (comp) => ({ width: SMALL_GATE_WIDTH, height: smallGateHeight(comp.inputs.length) }),
      pinPoints: (comp) => ({
        inputs: comp.inputs.map((_, i) => ({ x: 0, y: smallGatePinY(comp.inputs.length, i) })),
        outputs: [{ x: SMALL_GATE_WIDTH, y: smallGateHeight(comp.inputs.length) / 2 }],
      }),
      // The analysis groups the compact gate under its full gate's name ("AND (2 inputs)")
      ...(analysis && groupName ? { analysis: { ...analysis, groupName: (comp, actx) => groupName({ ...comp, type: kind }, actx) } } : {}),
      draw: (comp, ctx) => drawSmallGate(comp, ctx, kind, id),
    },
    texts(id)
  );
}
