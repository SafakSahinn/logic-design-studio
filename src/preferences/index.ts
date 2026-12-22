// User preferences: the Settings > Preferences… window (ui/PreferencesDialog.tsx) and the small store of the
// preferences that have no other home (store.ts, kept in localStorage).
import { registerNamespace } from '../i18n';
import { PREFERENCES_NAMESPACE } from './ns';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(PREFERENCES_NAMESPACE, { en, tr });

export { PREFERENCES_NAMESPACE } from './ns';
export * from './store';
