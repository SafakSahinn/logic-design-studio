// 4-bit parallel pass (D0-D3 -> Y0-Y3): four separate lines drawn as one bus, every bit passing through unchanged
// (Aşama 1 part, moved into the registry in Aşama 7e-4c). Inputs on the left, outputs on the right.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { drawSplitter4 } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'wiring',
  width: 84,
  height: 72,
  inputs: [
    { id: 'in0', name: 'D0', type: 'input', relX: 0, relY: 20 },
    { id: 'in1', name: 'D1', type: 'input', relX: 0, relY: 30 },
    { id: 'in2', name: 'D2', type: 'input', relX: 0, relY: 50 },
    { id: 'in3', name: 'D3', type: 'input', relX: 0, relY: 60 },
  ],
  outputs: [
    { id: 'out0', name: 'Y0', type: 'output', relX: 84, relY: 20 },
    { id: 'out1', name: 'Y1', type: 'output', relX: 84, relY: 30 },
    { id: 'out2', name: 'Y2', type: 'output', relX: 84, relY: 50 },
    { id: 'out3', name: 'Y3', type: 'output', relX: 84, relY: 60 },
  ],
  draw: drawSplitter4,
  // Like a Logisim splitter, every bit passes through unchanged (x/E included); an open input leaves its output floating
  pure: true,
  // Four independent lines: Y0 through a NOT back into D1 is no loop
  pureDeps: () => [[0], [1], [2], [3]],
  simulate: (_comp, ctx) => {
    for (let i = 0; i < 4; i++) ctx.setOut(i, ctx.raw[i] ?? 'Z');
  },
  hdl: (_comp, ctx) => {
    for (let i = 0; i < 4; i++) if (ctx.output(i)) ctx.assign(i, ctx.input(i));
  },
  // Wiring: adds no logic level to the critical path
  analysis: { noDelay: true },
});
