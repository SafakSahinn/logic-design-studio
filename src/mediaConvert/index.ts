// Media converters: an image or a sound turned into memory contents for the circuit's ROM / RAM parts (or into
// "v2.0 raw", plain hex and C array files). The conversions are pure functions (image, audio, pack, writers); the
// window is ui/MediaConvertDialog.tsx.
import { registerNamespace } from '../i18n';
import { MEDIA_CONVERT_NAMESPACE } from './ns';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(MEDIA_CONVERT_NAMESPACE, { en, tr });

export { MEDIA_CONVERT_NAMESPACE } from './ns';
export * from './image';
export * from './pack';
export * from './audio';
export * from './writers';
export * from './memory';
