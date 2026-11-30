// Tunnel: the name that joins it to the other tunnels (shared by the part's hooks and its drawing).
import type { CircuitComponentInstance } from '../../types/circuit';

/** The name shown on the body: the label, or "Tünel" for a tunnel without one */
export const tunnelName = (comp: CircuitComponentInstance): string => comp.label || 'Tünel';

/** Tunnels with the same name (spaces at the ends ignored) are one net */
export const tunnelKey = (comp: CircuitComponentInstance): string => tunnelName(comp).trim();
