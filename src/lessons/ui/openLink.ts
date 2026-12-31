// Links that leave the app (a lesson's book section). The desktop edition opens them in the system browser through
// the main process (electron/main.cjs, 'lds-shell:open-external'); the web edition follows the link itself.
import { isOpenableUrl } from '../book';

interface LdsShell {
  openExternal(url: string): Promise<{ ok: boolean; error?: string }>;
}

const desktopShell = (): LdsShell | undefined => (typeof window === 'undefined' ? undefined : (window as unknown as { ldsShell?: LdsShell }).ldsShell);

/**
 * The click handler of an external link (an <a href target="_blank">): in the desktop edition the system browser opens
 * it and the page stays; in the web edition the browser follows the link as usual.
 */
export function onExternalLinkClick(e: { preventDefault(): void }, url: string): void {
  const shell = desktopShell();
  if (!isOpenableUrl(url)) {
    e.preventDefault();
    return;
  }
  if (!shell) return;
  e.preventDefault();
  void shell.openExternal(url);
}
