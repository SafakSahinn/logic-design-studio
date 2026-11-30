// Tunnel: joins its net to every other tunnel with the same name, without a wire (Aşama 0 part, moved into the
// registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { drawTunnel } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { tunnelKey } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 64,
  height: 32,
  inputs: [{ id: 'in', name: 'T', type: 'input', relX: 0, relY: 20 }],
  outputs: [{ id: 'out', name: 'T', type: 'output', relX: 64, relY: 20 }],
  draw: drawTunnel,
  // Only a conduit: never drives, takes the width and the value of the net it joins
  net: { passive: true, widthFollower: true, readsNet: true, joinKey: tunnelKey },
  // Not part of the HDL (its nets are joined there too), not counted in the report and adds no delay
  hdlIo: { role: 'passive' },
  analysis: { role: 'none', noDelay: true },
});
