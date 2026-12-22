// Typing into a terminal part on the canvas: a click on its screen focuses it, and while it is focused the keys
// typed (and pasted text) go into its inbox instead of the canvas shortcuts. Esc, or a click anywhere off its screen,
// lets go. The listeners sit on the window in the capture phase, so they see a key before the canvas's own
// listener and keep it from there; they are only installed while a terminal is focused.
import { requestSimulation } from '../parts/registry';
import { inboxType } from './inbox';
import { keyToBytes, textToBytes } from './keys';

/** Attribute on the element that holds a terminal's screen on the canvas: its value is the component id */
export const TERMINAL_SCREEN_ATTR = 'data-lds-terminal';

let focused: string | null = null;
/** What Enter sends for the focused part */
let enterMode: 'cr' | 'lf' | 'crlf' = 'cr';
const listeners = new Set<() => void>();

const notify = () => {
  for (const l of listeners) l();
};

/** The focused terminal part (component id), or null */
export const focusedTerminal = (): string | null => focused;

/** Calls `listener` when the focus moves; returns the unsubscribe function */
export function onTerminalFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function typing(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

function onKeyDown(e: KeyboardEvent): void {
  if (!focused || typing(e.target)) return;
  if (e.key === 'Escape') {
    // let go; the canvas still sees Esc (it clears the selection as usual)
    blurTerminal();
    return;
  }
  // Ctrl+V pastes (the paste event below)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
    e.stopImmediatePropagation();
    return;
  }
  const bytes = keyToBytes(e, enterMode);
  if (!bytes) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  inboxType(focused, bytes);
  requestSimulation();
}

function onPaste(e: ClipboardEvent): void {
  if (!focused || typing(e.target)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const bytes = textToBytes(e.clipboardData?.getData('text') ?? '', enterMode);
  if (bytes.length > 0) {
    inboxType(focused, bytes);
    requestSimulation();
  }
}

function onPointerDown(e: PointerEvent): void {
  if (!focused) return;
  const el = e.target as Element | null;
  const screen = el?.closest?.(`[${TERMINAL_SCREEN_ATTR}]`);
  if (screen?.getAttribute(TERMINAL_SCREEN_ATTR) === focused) return;
  blurTerminal();
}

function install(on: boolean): void {
  if (typeof window === 'undefined') return;
  if (on) {
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('paste', onPaste, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('blur', onWindowBlur);
  } else {
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('paste', onPaste, true);
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('blur', onWindowBlur);
  }
}

// the window itself lost focus (another app): an element losing focus does not reach here without capture
function onWindowBlur(e: Event): void {
  if (e.target === window) blurTerminal();
}

/** Focuses terminal part `id`: what is typed goes to it */
export function focusTerminal(id: string, enter: 'cr' | 'lf' | 'crlf' = 'cr'): void {
  enterMode = enter;
  if (focused === id) return;
  if (!focused) install(true);
  focused = id;
  notify();
}

/** No terminal part takes the keys any more */
export function blurTerminal(): void {
  if (!focused) return;
  focused = null;
  install(false);
  notify();
}
