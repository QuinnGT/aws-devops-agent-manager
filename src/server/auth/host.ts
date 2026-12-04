/** `localhost`, `127.0.0.1` or `[::1]`, with an optional port. Nothing else counts as this machine, not even `localhost.`. */
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/;

function hostOfOrigin(origin: string): string {
  try {
    return new URL(origin).host.toLowerCase();
  } catch {
    return "";
  }
}

/**
 * Whether a request's Host header names this machine or an origin the operator
 * allowed (DAM_ALLOWED_ORIGINS, as a host or a full origin, the forms
 * isCrossSiteRequest accepts). The local sign-in bypass uses it so a page that
 * rebinds its DNS name to 127.0.0.1 gets no session. Fails closed: a missing
 * header is refused. Only Host counts, never x-forwarded-host, which such a
 * page can set itself.
 */
export function isTrustedHost(host: string | null | undefined, allowedOrigins: readonly string[]): boolean {
  const h = host?.trim().toLowerCase();
  if (!h) return false;
  if (LOOPBACK_HOST.test(h)) return true;
  return allowedOrigins.some((a) => a.toLowerCase() === h || hostOfOrigin(a) === h);
}
