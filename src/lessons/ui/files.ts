// Files of lesson mode (lesson files, progress files, the CSV table): saved as the project file is (a download the
// desktop edition turns into a save dialog), read from <input type="file"> elements the components render.

/** Saves a text as a file */
export function downloadText(name: string, text: string, type = 'application/json'): void {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The texts of the files an <input type="file"> holds (the input is cleared, so the same file can be picked again) */
export async function readPickedFiles(input: HTMLInputElement): Promise<{ name: string; text: string }[]> {
  const files = [...(input.files ?? [])];
  const out = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
  input.value = '';
  return out;
}

/** A file name from a free text: letters, digits, dashes */
export const fileNameOf = (s: string, fallback: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^A-Za-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || fallback;
