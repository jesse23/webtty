// The client-safe view of a Config, served by `GET /api/config`. A pure util module built on
// the one key list in config-schema.ts, so the served keys and their order are defined once
// (ADR 062, architecture SPEC "Contracts across the client/server line").
import { isWindows } from '../runtime';
import { CLIENT_CONFIG_KEYS, type ClientConfig, type Config } from './config-schema';

/**
 * Picks {@link CLIENT_CONFIG_KEYS} from `config`, in that order, so server-only keys never
 * reach the browser, and adds `conpty`, by default whether this server runs on Windows.
 */
export function toClientConfig(config: Config, conpty: boolean = isWindows()): ClientConfig {
  const keys = CLIENT_CONFIG_KEYS.map((key) => [key, config[key]]);
  return { ...Object.fromEntries(keys), conpty } as ClientConfig;
}
