/** A path on this site: starts with one "/" (not "//" or "/\"), no scheme, host, spaces or quotes. */
export function isSameSitePath(value: string): boolean {
  return /^\/(?![/\\])/.test(value) && !/[\s<>"'\\]/.test(value);
}
