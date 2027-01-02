// What the npm packages of webtty 3 are: `webtty` with the launcher, and one package per system
// with the program (ADR 082). Names, package.json and files, as pure data.

/** The released systems, named as Node names them: `process.platform`-`process.arch`. */
export const SYSTEMS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'] as const;
export type System = (typeof SYSTEMS)[number];

/** What the name of a system's package starts with. This line is the only place that says it. */
export const SYSTEM_PACKAGE = '@cd6oy/webtty-';

export const MAIN_PACKAGE = 'webtty';
/** The launcher, in `webtty`, and the program, in the package of a system. */
export const LAUNCHER = 'bin/webtty';
export const PROGRAM = 'webtty';

/** The files of each package, and no others. */
export const MAIN_FILES = ['LICENSE', 'README.md', LAUNCHER, 'package.json'];
export const SYSTEM_FILES = [
  'LICENSE',
  'README.md',
  'THIRD_PARTY_LICENSES',
  'package.json',
  PROGRAM,
];

const OS_NAMES: Record<string, string> = { darwin: 'macOS', linux: 'Linux' };

/** What the repository's package.json says about webtty, for all packages. */
export interface About {
  description: string;
  license: string;
  repository: { type: string; url: string };
}

/** A package, before it is packed. */
export interface PackageJson extends About {
  name: string;
  version: string;
  /** In every package that is not for a release: `npm publish` refuses it. */
  private?: true;
  /** The commit a release is made from. npm shows it, so a later run knows what was begun. */
  gitHead?: string;
  os: string[];
  cpu: string[];
  files: string[];
  bin?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

export const packageOf = (system: System): string => SYSTEM_PACKAGE + system;

/** In words: `macOS on arm64`. */
export function systemName(system: System): string {
  const [os, cpu] = system.split('-');
  return `${OS_NAMES[os]} on ${cpu}`;
}

/** Digits, then what semver allows; npm would change or refuse the rest. */
export function isVersion(text: string): boolean {
  const number = '(0|[1-9]\\d*)';
  const part = '(0|[1-9]\\d*|\\d*[a-zA-Z-][\\da-zA-Z-]*)';
  return new RegExp(`^${number}\\.${number}\\.${number}(-${part}(\\.${part})*)?$`).test(text);
}

/** What a package is made for: a release from `commit`, or without one only to be tried. */
const common = ({ description, license, repository }: About, version: string, commit?: string) => ({
  ...{ version, description, license, repository },
  ...(commit ? { gitHead: commit } : { private: true as const }),
});

/**
 * `webtty`. Its `os` and `cpu` make npm refuse it where there is no program, so that an update
 * there leaves webtty 2 in place.
 */
export function mainPackage(about: About, version: string, commit?: string): PackageJson {
  const parts = SYSTEMS.map((system) => system.split('-'));
  return {
    name: MAIN_PACKAGE,
    ...common(about, version, commit),
    bin: { webtty: LAUNCHER },
    files: [LAUNCHER],
    os: [...new Set(parts.map(([os]) => os))],
    cpu: [...new Set(parts.map(([, cpu]) => cpu))],
    // Exactly this version: launcher and program belong together
    optionalDependencies: Object.fromEntries(SYSTEMS.map((s) => [packageOf(s), version])),
  };
}

/** The package of one system. It has no `bin`, which would take the place of the launcher. */
export function systemPackage(
  about: About,
  version: string,
  system: System,
  commit?: string,
): PackageJson {
  const [os, cpu] = system.split('-');
  return {
    name: packageOf(system),
    ...common(about, version, commit),
    description: `The program of webtty for ${systemName(system)}`,
    files: [PROGRAM, 'THIRD_PARTY_LICENSES'],
    os: [os],
    cpu: [cpu],
  };
}

export function systemReadme(system: System): string {
  return `# ${packageOf(system)}

The program of [webtty](https://www.npmjs.com/package/${MAIN_PACKAGE}) for ${systemName(system)}. Install \`${MAIN_PACKAGE}\`, which brings the one for your system.

It is built from [${MAIN_PACKAGE}'s repository](https://github.com/jesse23/webtty). \`THIRD_PARTY_LICENSES\` has the licences of all that is in it.
`;
}
