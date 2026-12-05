/**
 * Does this device copy every picked file before the page may read it?
 *
 * An iPhone or iPad does. WebKit's document picker "always produces copies"
 * (webkit.org/b/228683): each chosen file is duplicated into the browser's own
 * storage before the page is told anything. Pick a rekordbox stick and that is
 * tens of gigabytes of audio copied first, with nothing on screen — which to
 * the person holding the phone is a page that has hung.
 *
 * There is no API that reports this, so it is inferred from the two things
 * that go with it: no File System Access picker (which reads in place), and a
 * finger as the primary pointer. Android Chrome has the picker and is excluded;
 * a desktop Firefox or Safari has a mouse and is excluded, and those read a
 * directory input in place.
 *
 * It decides only what is offered FIRST and how it is worded. Every route stays
 * available, so a wrong guess costs a tap, never a feature.
 */
export function picksAreCopied(): boolean {
  if (typeof window === 'undefined') return false;
  // Reflect.has rather than `in`: TypeScript's types say the picker always
  // exists, and narrow the window away to nothing in the branch where it does not.
  if (Reflect.has(window, 'showDirectoryPicker')) return false;
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}
