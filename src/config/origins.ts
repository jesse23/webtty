// Reads host names and web origins out of text a stranger may have written: the Host and
// Origin headers and the `allowedOrigins` config key. A pure util module, shared by the config
// parser and the server's request policy so both compare the same normalised form (ADR 071).

/** A host and its port, as a Host header or the end of an origin carries them. */
export interface HostParts {
  /** Lower case, IP addresses in their usual form, IPv6 in brackets, no trailing dot. */
  hostname: string;
  /** The port as written, or empty when there is none. */
  port: string;
}

/** An origin such as `https://app.example.com:8443`, taken apart. */
export interface OriginParts extends HostParts {
  /** The scheme in lower case, without the colon. */
  scheme: string;
  /** The normalised origin: what two origins are compared by. */
  origin: string;
}

// A bracketed IPv6 address or a name, then a port. The characters left out are the ones that
// would let a URL hide its real host (`user@host`, a path, an escape) and the `*` wildcard.
const HOST = /^(\[[0-9a-f:.]+\]|[^\s/?#@\\:%*[\]]+)(?::(\d{1,5}))?$/i;
const ORIGIN = /^([a-z][a-z0-9+.-]*):\/\/(.+)$/i;

const DEFAULT_PORTS: Record<string, string> = { http: '80', https: '443', ws: '80', wss: '443' };

/** The port to compare under `scheme`: empty when it is the scheme's default. */
export function effectivePort(scheme: string, port: string): string {
  return DEFAULT_PORTS[scheme] === port ? '' : port;
}

/** Parses `name`, `name:port`, an IPv4 address or a bracketed IPv6 one; null for anything else. */
export function parseHost(value: string): HostParts | null {
  const match = HOST.exec(value);
  if (!match) return null;
  const port = match[2] === undefined ? '' : String(Number(match[2]));
  if (Number(port) > 65535) return null;
  let hostname: string;
  try {
    // The URL parser normalises as browsers do: case, IPv4 shorthands (`127.1`), IPv6, IDN.
    hostname = new URL(`http://${match[1]}`).hostname.replace(/\.$/, '');
  } catch {
    return null;
  }
  return hostname ? { hostname, port } : null;
}

/** Parses `scheme://host[:port]` with nothing after it; null for `null`, `*` and anything else. */
export function parseOrigin(value: string): OriginParts | null {
  const match = ORIGIN.exec(value);
  const host = match && parseHost(match[2]);
  if (!match || !host) return null;
  const scheme = match[1].toLowerCase();
  const port = effectivePort(scheme, host.port);
  const origin = `${scheme}://${host.hostname}${port && `:${port}`}`;
  return { scheme, hostname: host.hostname, port, origin };
}

/** The valid origins of a configured `allowedOrigins` list, normalised; the rest is dropped. */
export function parseAllowedOrigins(entries: unknown[]): string[] {
  const origins = entries.flatMap((entry) => {
    const parsed = typeof entry === 'string' ? parseOrigin(entry) : null;
    return parsed ? [parsed.origin] : [];
  });
  return [...new Set(origins)];
}
