// Matrix keypad model (Logisim-evolution MatrixKeypad; Aşama 5a): 4 x 4 keys between four row inputs and four column
// outputs, raw or wired as a Digilent PmodKYPD. Moved out of circuitEngine in Aşama 7e-10a; its settings and pins are
// the Aşama 5a parts' (shared/io5.ts).
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { KEYPAD_CUSTOM_KEYS, KEYPAD_LABELS_PMOD, KEYPAD_LABELS_RAW, getIo5Config } from '../shared/io5';

/** Matrix keypad: press / release the key in row `row`, column `col` (0-3) */
export function setKeypadKey(comp: CircuitComponentInstance, row: number, col: number, pressed: boolean): CircuitComponentInstance {
  if (row < 0 || row > 3 || col < 0 || col > 3) return comp;
  const bit = 1 << (row * 4 + col);
  const cur = comp.state.keypadPressed ?? 0;
  return { ...comp, state: { ...comp.state, keypadPressed: pressed ? cur | bit : cur & ~bit } };
}

/** Matrix keypad key labels as drawn (row-major): raw mode takes the custom A-D / * / # labels, first character only */
export function keypadLabels(comp: CircuitComponentInstance): string[] {
  if (getIo5Config(comp).keypadMode === 'pmod') return [...KEYPAD_LABELS_PMOD];
  const labels = [...KEYPAD_LABELS_RAW];
  const custom = comp.state.keypadKeys ?? [];
  KEYPAD_CUSTOM_KEYS.forEach((k, i) => {
    const l = custom[i];
    if (l) labels[k] = l.slice(0, 1);
  });
  return labels;
}

/**
 * Evolution MatrixKeypad.propagate: column outputs from the row inputs through the pressed keys.
 * Raw: no pressed key floats; pressed keys pass their row's value, two different known values give E.
 * PmodKYPD: 1 unless a pressed key's row is 0 (then 0); E on a row, or a 1 row against a 0 column, gives E.
 * (Evolution's unknown is our x on an input and a floating output.)
 */
export function keypadColumns(pressed: number, mode: 'raw' | 'pmod', rows: SignalValue[]): SignalValue[] {
  const U: SignalValue = 'Z';
  const cols: SignalValue[] = [];
  for (let col = 0; col < 4; col++) {
    let v: SignalValue = mode === 'pmod' ? 1 : U;
    for (let row = 0; row < 4; row++) {
      if (!((pressed >>> (row * 4 + col)) & 1)) continue;
      const r: SignalValue = rows[row] === 'X' || rows[row] === 'Z' ? U : rows[row];
      if (mode === 'raw') {
        if (v === U) v = r;
        else if (r !== U && v !== r) v = 'E';
      } else if (r === 0) {
        if (v === 1) v = 0;
        else if (v !== 0) v = 'E';
      } else if (r === 'E') v = 'E';
      else if (r === 1 && v === 0) v = 'E';
    }
    cols.push(v);
  }
  return cols;
}
