// The truth table of a circuit: every input row is simulated, and each output column gets its formula and, for a
// small table, its minimal form.
import type { CircuitComponentInstance, CircuitPin, CircuitWire, TruthTableData, TruthTableEntry } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart } from '../parts';
import { simulateCircuit } from '../utils/circuitEngine';
import { COMPONENT_CATALOG } from '../utils/componentModel';
import { te } from '../utils/engineText';
import { generateBooleanExpressions, getInputSignalNames, getObservableOutputs, isInputVariable } from './expressions';
import { minimizeBooleanExpression } from './minimize';

// Input bits a truth table sweeps (2^8 = 256 rows) and the most it minimises
export const MAX_TRUTH_TABLE_INPUT_BITS = 8;
export const MAX_MINIMIZE_INPUT_BITS = 6;

// Bit width of an input source as the truth table drives it (a push button is always 1 bit)
const truthInputWidth = (c: CircuitComponentInstance) => getPart(c.type)?.boolean?.variable?.width?.(c) ?? 1;

// Bit `bit` of an input source's current value
const truthInputBit = (c: CircuitComponentInstance, bit: number): 0 | 1 =>
  (Math.floor((getPart(c.type)?.boolean?.variable?.value(c) ?? 0) / 2 ** bit) % 2) as 0 | 1;

/**
 * Sets input sources to the bits of one truth-table row. `values` follows `columns` (one entry per bit,
 * MSB first within a part); parts not in `columns` are left as they are.
 */
export function applyTruthTableInputs(
  components: CircuitComponentInstance[],
  columns: TruthTableData['inputs'],
  values: (SignalValue | number)[]
): CircuitComponentInstance[] {
  const byComp = new Map<string, { bit: number; v: 0 | 1 }[]>();
  columns.forEach((col, k) => {
    if (!col.compId || k >= values.length) return;
    const list = byComp.get(col.compId) || [];
    list.push({ bit: col.bit ?? 0, v: values[k] === 1 ? 1 : 0 });
    byComp.set(col.compId, list);
  });
  return components.map((c) => {
    const bits = byComp.get(c.id);
    const variable = getPart(c.type)?.boolean?.variable;
    if (!bits || !variable) return c;
    let n = variable.value(c);
    for (const { bit, v } of bits) n += (v - (Math.floor(n / 2 ** bit) % 2)) * 2 ** bit;
    return variable.set(c, n);
  });
}

/**
 * Automatically compute Truth Table (2^N combinations) for canvas circuit. Like a circuit analyzer's
 * Analyze.computeTable, a wide input or output is one column per bit, MSB first.
 */
export function generateTruthTable(
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): TruthTableData | null {
  // 1. Identify input switches & buttons
  const switchComps = components.filter(isInputVariable);
  if (switchComps.length === 0) return null;

  // 2. Identify observable outputs (LEDs, Probes, Buzzer, or output pins of gates/blocks)
  const outputList = getObservableOutputs(components);

  if (outputList.length === 0) return null;

  const inputNames = getInputSignalNames(components);
  const nameOf = (s: CircuitComponentInstance) => inputNames.get(s.id) || te('truthTable.inputFallback');

  // Whole parts, in canvas order, while their bits fit; a part that does not fit and every part after
  // it keep their current value
  const activeSwitches: CircuitComponentInstance[] = [];
  let inputBits = 0;
  for (const s of switchComps) {
    const w = truthInputWidth(s);
    if (inputBits + w > MAX_TRUTH_TABLE_INPUT_BITS) break;
    activeSwitches.push(s);
    inputBits += w;
  }

  const inputColumns: TruthTableData['inputs'] = [];
  activeSwitches.forEach((s) => {
    const w = truthInputWidth(s);
    const name = nameOf(s);
    for (let b = w - 1; b >= 0; b--) {
      inputColumns.push(
        w > 1
          ? { id: `${s.id}#${b}`, name: `${name}[${b}]`, compId: s.id, bit: b, group: name, width: w }
          : { id: s.id, name, compId: s.id, bit: 0 }
      );
    }
  });
  const outputColumns: TruthTableData['outputs'] = [];
  outputList.forEach((o) => {
    for (let b = o.width - 1; b >= 0; b--) {
      outputColumns.push(
        o.width > 1
          ? { id: `${o.id}#${b}`, name: `${o.name}[${b}]`, compId: o.compId, bit: b, group: o.name, width: o.width }
          : { id: o.id, name: o.name, compId: o.compId, bit: 0 }
      );
    }
  });

  const notes: string[] = [];
  const restSwitches = switchComps.slice(activeSwitches.length);
  if (restSwitches.length > 0) {
    notes.push(
      te('truthTable.capped', {
        max: MAX_TRUTH_TABLE_INPUT_BITS,
        rest: restSwitches
          .map((s) => (truthInputWidth(s) > 1 ? `${nameOf(s)} (${truthInputWidth(s)} bit)` : nameOf(s)))
          .join(', '),
      })
    );
  }
  if (inputColumns.length === 0) {
    return { inputs: [], outputs: outputColumns, rows: [], notes };
  }

  const numCombinations = Math.pow(2, inputColumns.length);
  const rows: TruthTableData['rows'] = [];

  // Determine current live inputs
  const switchById = new Map(activeSwitches.map((s) => [s.id, s]));
  const currentInputs = inputColumns.map((col) => truthInputBit(switchById.get(col.compId!)!, col.bit ?? 0));

  for (let i = 0; i < numCombinations; i++) {
    // Generate binary representation
    const inputVals: SignalValue[] = [];
    for (let bit = inputColumns.length - 1; bit >= 0; bit--) {
      inputVals.push(((i >> bit) & 1) as SignalValue);
    }

    // Clone components with new input switch states
    const testComps = applyTruthTableInputs(components, inputColumns, inputVals);

    const sim = simulateCircuit(testComps, wires);
    const simById = new Map(sim.components.map((c) => [c.id, c]));

    // Read outputs: an oscillating row is '@' in
    // every column, E is a conflict, X / Z are don't cares
    const outputVals: TruthTableEntry[] = [];
    outputList.forEach((out) => {
      const found = simById.get(out.compId);
      let pin: CircuitPin | undefined;
      if (found && getPart(found.type)?.boolean?.kind === 'sink') {
        pin = found.inputs[0];
      } else if (found && out.pinIndex !== undefined) {
        pin = found.outputs[out.pinIndex];
      }
      for (let b = out.width - 1; b >= 0; b--) {
        if (sim.oscillating) {
          outputVals.push('@');
          continue;
        }
        const v = out.width > 1 ? pin?.bits?.[b] : pin?.value;
        outputVals.push(v === 1 ? 1 : v === 0 ? 0 : v === 'E' ? 'E' : '-');
      }
    });

    const isCurrent = inputVals.every((v, idx) => v === currentInputs[idx]);

    rows.push({
      inputValues: inputVals,
      outputValues: outputVals,
      isCurrentState: isCurrent,
    });
  }

  // Extract Boolean algebraic expression for each output
  const booleanExpressions = generateBooleanExpressions(components, wires);

  // Extract minimal SOP expressions via Quine-McCluskey
  const minimalExpressions: {
    [outputName: string]: {
      expression: string;
      primeImplicants: string[];
      essentialImplicants: string[];
    };
  } = {};

  if (inputColumns.length <= MAX_MINIMIZE_INPUT_BITS) {
    const varNames = inputColumns.map((c) => c.name);
    outputColumns.forEach((out, outIdx) => {
      const { minterms, dontCares } = truthTableColumnTerms(rows, outIdx);
      minimalExpressions[out.name] = minimizeBooleanExpression(varNames, minterms, dontCares);
    });
  } else {
    notes.push(
      te('truthTable.noMinimize', { bits: inputColumns.length, max: MAX_MINIMIZE_INPUT_BITS })
    );
  }

  const stateful = components.filter(
    (c) => COMPONENT_CATALOG[c.type]?.category === 'sequential'
  );
  if (stateful.length > 0) {
    notes.push(
      te('truthTable.stateful', {
        parts: `${stateful.map((c) => c.label || c.type).slice(0, 3).join(', ')}${stateful.length > 3 ? '…' : ''}`,
      })
    );
  }

  return {
    inputs: inputColumns,
    outputs: outputColumns,
    booleanExpressions,
    minimalExpressions,
    rows,
    notes,
  };
}

/**
 * Minterms and don't cares of one truth-table output column. Like a circuit analyzer's
 * Implicant.computeMinimal, every cell that is not 0 or 1 ('-', 'E', '@') is a don't care.
 */
export function truthTableColumnTerms(
  rows: TruthTableData['rows'],
  outIdx: number
): { minterms: number[]; dontCares: number[] } {
  const minterms: number[] = [];
  const dontCares: number[] = [];
  rows.forEach((r, rIdx) => {
    const v = r.outputValues[outIdx];
    if (v === 1) minterms.push(rIdx);
    else if (v !== 0) dontCares.push(rIdx);
  });
  return { minterms, dontCares };
}
