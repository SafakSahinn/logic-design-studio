// The body colour row of evolution's Input/Output-Extra parts (slider, pass switch, two-way switch: Logisim-evolution
// 'color'). Texts come from the part's attributes.switchColor keys (label, title, options.white / red / ...). A colour
// read from a .circ file that is not one of the choices is kept and listed with its own value.
import type { PartAttribute, PartAttrOption } from '../registry';

const DEFAULT_COLOR = '#ffffff';

const CHOICES: PartAttrOption[] = [
  { value: '#ffffff', labelKey: 'attributes.switchColor.options.white', swatch: '#ffffff' },
  { value: '#ff0000', labelKey: 'attributes.switchColor.options.red', swatch: '#ff0000' },
  { value: '#00ff00', labelKey: 'attributes.switchColor.options.green', swatch: '#00ff00' },
  { value: '#0000ff', labelKey: 'attributes.switchColor.options.blue', swatch: '#0000ff' },
  { value: '#ffff00', labelKey: 'attributes.switchColor.options.yellow', swatch: '#ffff00' },
  { value: '#808080', labelKey: 'attributes.switchColor.options.gray', swatch: '#808080' },
];

export function switchColorAttribute(): PartAttribute {
  return {
    key: 'switchColor',
    kind: 'buttons',
    options: (c) => {
      const cur = c.state.switchColor;
      return cur && !CHOICES.some((o) => o.value === cur) ? [...CHOICES, { value: cur, label: cur, swatch: cur }] : CHOICES;
    },
    get: (c) => c.state.switchColor ?? DEFAULT_COLOR,
    set: (c, v) => {
      const color = String(v).toLowerCase();
      if ((c.state.switchColor ?? DEFAULT_COLOR) === color) return null;
      return { comp: { ...c, state: { ...c.state, switchColor: color === DEFAULT_COLOR ? undefined : color } }, stateOnly: true };
    },
  };
}
