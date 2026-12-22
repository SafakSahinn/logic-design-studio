// Texts of the tile and sprite graphics processor in the current UI language (with values filled in).
import i18n from '../../i18n';
import { partNamespace } from '../registry';
import { PART_ID } from './id';

export const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);
