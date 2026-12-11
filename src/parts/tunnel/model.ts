// Tunnel: the name that joins it to the other tunnels (shared by the part's hooks and its drawing).
import i18n from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace } from '../registry';
import { PART_ID } from './id';

/**
 * Join name of a tunnel without a label. It stays the same in every UI language (the .circ importer gives unlabeled
 * tunnels this label too), so the nets of a circuit never depend on the language.
 */
const UNLABELED_KEY = 'Tünel';

/** The name shown on the body: the label, or "Tunnel" in the UI language for a tunnel without one */
export const tunnelName = (comp: CircuitComponentInstance): string => comp.label || i18n.t(`${partNamespace(PART_ID)}:unlabeled`);

/** Tunnels with the same name (spaces at the ends ignored) are one net */
export const tunnelKey = (comp: CircuitComponentInstance): string => (comp.label || UNLABELED_KEY).trim();
