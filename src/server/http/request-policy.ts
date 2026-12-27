// Decides whether a request may reach webtty, from its Host, Origin and Sec-Fetch headers and
// the config. A pure module: any website can make a browser send requests to a local server,
// so this is what keeps other sites out of the terminals (ADR 071).
import type http from 'node:http';
import type { Config } from '../../config';
import { effectivePort, type HostParts, parseHost, parseOrigin } from '../../config/origins';

/** The config keys the policy reads. */
export type PolicySettings = Pick<Config, 'host' | 'allowedOrigins'>;

/** The outcome: `origin` is the value to echo in the CORS headers, null if none was sent. */
export type Verdict = { allowed: true; origin: string | null } | { allowed: false; reason: string };

/** Why a request is refused; the plain-text body of its 403. */
export const REFUSED = {
  HOST: 'Forbidden: unknown Host. Add its origin to "allowedOrigins" in the webtty config.',
  ORIGIN: 'Forbidden: unknown Origin. Add it to "allowedOrigins" in the webtty config.',
  CROSS_SITE: 'Forbidden: cross-site request without an Origin.',
} as const;

/** `localhost`, `*.localhost`, 127.0.0.0/8 or ::1, on a name {@link parseHost} returned. */
export function isLoopback(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '[::1]' ||
    /^127\.\d+\.\d+\.\d+$/.test(hostname)
  );
}

/** An IP address. DNS rebinding needs a name, so an address is safe as a Host. */
function isIpLiteral(hostname: string): boolean {
  return hostname.startsWith('[') || /^\d+\.\d+\.\d+\.\d+$/.test(hostname);
}

function isConfiguredHost(hostname: string, settings: PolicySettings): boolean {
  if (parseHost(settings.host)?.hostname === hostname) return true;
  return settings.allowedOrigins.some((entry) => parseOrigin(entry)?.hostname === hostname);
}

/** Same host and port. The scheme is not compared, so a proxy may terminate TLS. */
function isSameHost(origin: { scheme: string } & HostParts, host: HostParts): boolean {
  return (
    origin.hostname === host.hostname && origin.port === effectivePort(origin.scheme, host.port)
  );
}

/**
 * Checks one HTTP request or WebSocket upgrade, before any route or handshake runs.
 *
 * @param headers - The request's headers.
 * @param settings - Reads the config; called at most once, and only when the headers alone do
 *   not settle it, so ordinary local requests never touch the config file.
 */
export function checkRequest(
  headers: http.IncomingHttpHeaders,
  settings: () => PolicySettings,
): Verdict {
  let read: PolicySettings | undefined;
  const config = () => {
    read ??= settings();
    return read;
  };

  const host = parseHost(headers.host ?? '');
  if (!host) return { allowed: false, reason: REFUSED.HOST };
  const localHost = isLoopback(host.hostname) || isIpLiteral(host.hostname);
  if (!localHost && !isConfiguredHost(host.hostname, config())) {
    return { allowed: false, reason: REFUSED.HOST };
  }

  if (headers.origin === undefined) {
    // Browsers leave Origin out of navigations, which deep links need, and of loads such as
    // <img src>, which no page of another site needs and which `GET /` would answer by
    // creating a session.
    const crossSite = headers['sec-fetch-site'] === 'cross-site';
    if (crossSite && headers['sec-fetch-mode'] !== 'navigate') {
      return { allowed: false, reason: REFUSED.CROSS_SITE };
    }
    return { allowed: true, origin: null };
  }

  const origin = parseOrigin(headers.origin);
  if (
    origin &&
    (isLoopback(origin.hostname) ||
      isSameHost(origin, host) ||
      config().allowedOrigins.includes(origin.origin))
  ) {
    return { allowed: true, origin: headers.origin };
  }
  return { allowed: false, reason: REFUSED.ORIGIN };
}
