// The "Radix" attribute row of parts that show a value as text (a probe, a slider): binary, octal, decimal (unsigned
// or two's complement) or hexadecimal. The row's label and the options' tooltips come from the part's own
// attributes.radix keys (label, options.bin / oct / dec / sdec / hex).
import type { Radix } from '../../types/logic';
import type { PartAttribute } from '../registry';

/** The base a part shows its value in; default binary */
export const radixOf = (comp: { state: { radix?: Radix } }): Radix => comp.state.radix ?? '2';

export function radixAttribute(): PartAttribute {
  return {
    key: 'radix',
    kind: 'buttons',
    options: [
      { value: '2', label: 'BIN', titleKey: 'attributes.radix.options.bin' },
      { value: '8', label: 'OCT', titleKey: 'attributes.radix.options.oct' },
      { value: '10u', label: 'DEC', titleKey: 'attributes.radix.options.dec' },
      { value: '10s', label: '±DEC', titleKey: 'attributes.radix.options.sdec' },
      { value: '16', label: 'HEX', titleKey: 'attributes.radix.options.hex' },
    ],
    get: (c) => radixOf(c),
    set: (c, v) => (radixOf(c) === v ? null : { comp: { ...c, state: { ...c.state, radix: v as Radix } }, stateOnly: true }),
  };
}
