/**
 * Whether a HUD part that opens may still take the focus (SW6). Parts can load after the click that opened them; by
 * then the viewer may be typing somewhere else. Whoever opens one notes the element that had the focus (its opener); as
 * the part mounts it takes the focus only if that is still there, or nowhere. DOM focus only, set in event handlers.
 */

let opener: Element | null = null;

const focused = (): Element | null => (typeof document === "undefined" ? null : document.activeElement);

/** From the click or key that opens a part; `from` when the caller knows its opener. */
export function noteOpener(from: Element | null = null): void {
  opener = from ?? focused();
}

export function mayTakeFocus(): boolean {
  const now = focused();
  return now === null || now === document.body || opener === null || !opener.isConnected || now === opener;
}
