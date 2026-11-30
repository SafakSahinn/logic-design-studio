// Pull resistor: pulls a net nothing drives to 0 or 1 (Aşama 0 part, moved into the registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { drawPullResistor } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { pullLevel, pullValue } from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 30,
  height: 56,
  inputs: [{ id: 'in', name: 'P', type: 'input', relX: 15, relY: 0 }],
  outputs: [],
  draw: drawPullResistor,
  attributes: [
    {
      key: 'pullValue',
      kind: 'buttons',
      options: [
        { value: 0, label: '0', titleKey: 'attributes.pullValue.options.0' },
        { value: 1, label: '1', titleKey: 'attributes.pullValue.options.1' },
        { value: 'X', label: 'X', titleKey: 'attributes.pullValue.options.X' },
      ],
      get: pullValue,
      set: (c, v) => (pullValue(c) === v ? null : { comp: { ...c, state: { ...c.state, pullValue: v as 0 | 1 | 'X' } }, stateOnly: true }),
    },
  ],
  // Acts only on a net nothing drives to a level; its pin takes the net's width
  net: { widthFollower: true, pull: pullLevel },
  // In the HDL a pullup / pulldown on the net it sits on (written by the net code), no part of its own
  hdlIo: { role: 'passive' },
});
