// S-R latch: the basic asynchronous memory cell (it behaves like the S-R flip-flop
// driven only by its inputs). Moved into the registry in Aşama 7e-8.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import type { CircuitComponentInstance } from '../../types/circuit';
import { draw } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { srLatchHdl } from './model';
import { edgeByKey } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'sequential',
  group: 'memory',
  width: 84,
  height: 74,
  inputs: [
    { id: 'inS', name: 'S', type: 'input', relX: 0, relY: 20 },
    { id: 'inR', name: 'R', type: 'input', relX: 0, relY: 50 },
  ],
  outputs: [
    { id: 'outQ', name: 'Q', type: 'output', relX: 84, relY: 20 },
    { id: 'outQBar', name: "Q'", type: 'output', relX: 84, relY: 50 },
  ],
  // Timed simulation: as the S-R flip-flop (memory delay)
  delay: () => 5,
  edge: edgeByKey({ inS: 'async', inR: 'async' }),
  simulate: simulateSrLatch,
  kernel: { compile: compileSimulate(simulateSrLatch, true) },
  hdl: srLatchHdl,
  draw,
  chrono: { rows: (c, name) => [{ key: `${c.id}_q`, name: `${name} Q`, kind: 'state', width: 1, value: c.outputs[0]?.value ?? 0 }] },
  // Two cross-coupled NOR gates
  analysis: { role: 'sequential', breaksPath: () => true, transistors: () => 8 },
  test: { hasState: true },
  resetState: (comp) => {
    comp.state.q = 0;
    comp.state.qBar = 1;
  },
});

/** S = 1, R = 0 sets, S = 0, R = 1 resets; an x or E on S or R holds the state (as S = R = 1 does) */
function simulateSrLatch(comp: CircuitComponentInstance, ctx: SimContext): void {
  const [s, r] = ctx.raw;
  if (s === 1 && r === 0 && comp.state.q !== 1) {
    comp.state.q = 1;
    comp.state.qBar = 0;
  } else if (s === 0 && r === 1 && comp.state.q !== 0) {
    comp.state.q = 0;
    comp.state.qBar = 1;
  }
  ctx.setOut(0, comp.state.q ?? 0);
  ctx.setOut(1, comp.state.qBar ?? 1);
}
