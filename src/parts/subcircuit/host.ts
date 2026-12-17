// What the custom IC part needs from the IC library and the canvas. The part module may not import them (the
// registry's dependency rule), so they hand their functions in here when they load: the engine the definitions,
// the port widths, the inner evaluation and the drawn appearance's geometry, the canvas the drawn appearance itself.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit, SubcircuitPortDefinition } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { InnerCircuit } from '../registry';

/** Geometry of a drawn appearance (classic / name on top / custom), in body coordinates */
export interface IcLayout {
  width: number;
  height: number;
  /** Connection points of the definition's input ports and output ports, in port order (the pin order) */
  inputs: { x: number; y: number }[];
  outputs: { x: number; y: number }[];
}

export interface IcHost {
  /** The definition of an IC id (reloads the library for an unknown id) */
  definition(id: string): CustomSubcircuit | undefined;
  /** Bit width of a port of a definition */
  portWidth(def: CustomSubcircuit, port: SubcircuitPortDefinition): number;
  /** Runs the inner circuit once from the input bits (one array per input port) and its previous inner state */
  evaluate(
    def: CustomSubcircuit,
    inputs: SignalValue[][],
    internal: CircuitComponentInstance['state']['subcircuitInternal'],
  ): { outputs: SignalValue[][]; internal: CircuitComponentInstance['state']['subcircuitInternal']; oscillating: boolean };
  /**
   * Timed simulation: the inner circuit of an instance for one run, from the input bits and its previous inner state
   * (the input ports driven by their inner parts, the output ports located)
   */
  openTimed(
    def: CustomSubcircuit,
    inputs: SignalValue[][],
    internal: CircuitComponentInstance['state']['subcircuitInternal'],
  ): Omit<InnerCircuit, 'inputBits' | 'readInputs'>;
  /** The inner state an instance keeps from where a timed run left its inner circuit */
  internalState(
    components: CircuitComponentInstance[],
    wires: CircuitWire[],
  ): NonNullable<CircuitComponentInstance['state']['subcircuitInternal']>;
  /**
   * Fast simulation: the outputs of the IC with this id follow its inputs alone, settled at once inside
   * (subcircuitIsPure); false for an id not loaded (the library is not reloaded for it)
   */
  isPure(id: string): boolean;
  /**
   * Fast simulation: per output port of a pure IC, the input ports its value depends on (subcircuitPureDeps), the
   * same array while the definition holds; undefined for an IC that is not pure or not loaded
   */
  pureDeps(id: string): number[][] | undefined;
  /** The drawn appearance of an instance, null for the chip look (also when its definition is not known) */
  layout(comp: CircuitComponentInstance): IcLayout | null;
  /** The body of an instance with a drawn appearance, null for the chip look (set by the canvas) */
  drawAppearance?(comp: CircuitComponentInstance, opts: { isSelected: boolean; dark: boolean }): ReactNode | null;
}

let host: Partial<IcHost> = {};

/** The IC library and the canvas register their parts of the host (merged with what is there) */
export function setIcHost(part: Partial<IcHost>): void {
  host = { ...host, ...part };
}

/** The host; a function nobody registered throws when called */
export function icHost(): IcHost {
  return host as IcHost;
}
