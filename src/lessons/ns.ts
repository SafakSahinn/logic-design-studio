// The i18n namespace of lesson mode's shared texts (panel, check results, binder messages), on its own so every
// module can name it without importing the dictionaries. Each series has its own namespace, 'lesson.<series id>'.
export const LESSONS_NAMESPACE = 'lessons';
export const seriesNamespace = (seriesId: string): string => `lesson.${seriesId}`;
