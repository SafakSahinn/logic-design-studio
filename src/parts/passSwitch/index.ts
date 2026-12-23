// Pass switch (Input/Output-Extra): a click closes or opens it; closed it passes its input as
// it is, open its output floats (Aşama 5h part, moved into the registry in Aşama 7e-3d). The body is 20 x 30
// with the ports on its middle line; the box here is 40 high (the body 5 below its top), so the ports stay on the grid
// whatever the facing.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { extraSwitchHdl, extraSwitchHeld, extraSwitchWidthAttribute, simulateExtraSwitch } from '../shared/extraSwitch';
import { compileSimulate } from '../shared/simKernel';
import { switchColorAttribute } from '../shared/switchColor';
import { drawPassSwitch } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { t } from './text';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 20,
  height: 40,
  inputs: [{ id: 'in', name: 'in', type: 'input', relX: 0, relY: 20 }],
  outputs: [{ id: 'out', name: 'out', type: 'output', relX: 20, relY: 20 }],
  draw: drawPassSwitch,
  attributes: [extraSwitchWidthAttribute(), switchColorAttribute()],
  edge: EDGE_ALL_LEVEL,
  simulate: simulateExtraSwitch,
  // On the compiled kernel through the same simulate: a moved lever is a new part object, which recompiles the circuit
  kernel: { compile: compileSimulate(simulateExtraSwitch) },
  // A click moves the lever: a double-click does not open the rename box
  clickControl: true,
  hdl: (comp, ctx) =>
    extraSwitchHdl(comp, ctx, {
      lever: (lever) => t('hdl.lever', { lever }),
      inIc: (closed) => t('hdl.inIc', { position: t(closed ? 'hdl.closed' : 'hdl.open') }),
    }),
  // An open switch leaves its output floating; its bits are no Boolean formula
  hdlIo: { canFloat: () => true },
  boolean: { kind: 'bus' },
  analysis: { role: 'input', noDelay: true },
  test: { held: extraSwitchHeld },
  // The lever's HDL port goes on a board switch
  fpga: { kinds: ['dipSwitch', 'button', 'pin', 'portIo'] },
});
