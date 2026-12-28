// The environment a shell or an execute command starts with: the server's own, the config's
// `env` over it, and a UTF-8 locale when neither names one (ADR 030). A util, pure.

/** The variables that choose the character set, in the order the C library reads them. */
const LOCALE_VARS = ['LC_ALL', 'LC_CTYPE', 'LANG'];

/** `LANG` for a platform; undefined on Windows, whose programs do not read it. */
function fallbackLang(platform: string): string | undefined {
  if (platform === 'win32') return undefined;
  // en_US.UTF-8 ships with macOS; elsewhere it may not be installed, and C.UTF-8 is built in.
  return platform === 'darwin' ? 'en_US.UTF-8' : 'C.UTF-8';
}

/**
 * Layers the config's `env` over the server's environment. A server that no terminal started
 * (launchd, some SSH logins) has no locale, and programs then take UTF-8 for another
 * character set: macOS `pbcopy` garbles what it copies. So `LANG` is set, as terminals do,
 * but only when `LC_ALL`, `LC_CTYPE` and `LANG` are all unset or empty.
 */
export function spawnEnv(
  baseEnv: Record<string, string | undefined>,
  configEnv: Record<string, string>,
  platform: string = process.platform,
): Record<string, string | undefined> {
  const env = { ...baseEnv, ...configEnv };
  const lang = fallbackLang(platform);
  if (lang && !LOCALE_VARS.some((name) => env[name])) env.LANG = lang;
  return env;
}
