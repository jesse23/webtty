// Answers a feature query, `a=q` with `e=<action>` (util, pure, ADR 075): which of the
// keys in it this client supports for that action. Programs detect Unicode placeholders
// with it (`e=T,U=1`).

import { type KittyKeys, num } from './apc-command';

type Check = (keys: KittyKeys, key: string) => boolean;

const positive: Check = (keys, key) => num(keys, key) > 0;
const oneOf =
  (...values: string[]): Check =>
  (keys, key) =>
    values.includes(keys[key]);

// Only values that are not the default are reported, so f=32, t=d, C=0 and d=a are not here.
const TRANSMIT: Record<string, Check> = {
  f: oneOf('24', '100'),
  s: positive,
  v: positive,
  o: oneOf('z'),
};
const DISPLAY: Record<string, Check> = {
  p: positive,
  x: positive,
  y: positive,
  w: positive,
  h: positive,
  X: positive,
  Y: positive,
  c: positive,
  r: positive,
  C: oneOf('1'),
  U: oneOf('1'),
};
const inRangeDelete: Check = (keys, key) =>
  (keys.d === 'r' || keys.d === 'R') && positive(keys, key);

const ACTIONS: ReadonlyMap<string, Record<string, Check>> = new Map([
  ['t', TRANSMIT],
  ['q', TRANSMIT],
  ['p', DISPLAY],
  ['T', { ...TRANSMIT, ...DISPLAY }],
  [
    'd',
    {
      d: oneOf('A', 'i', 'I', 'n', 'N', 'r', 'R'),
      p: positive,
      x: inRangeDelete,
      y: inRangeDelete,
    },
  ],
]);

/** Whether a command is a feature query rather than a plain `a=q`. */
export function isFeatureQuery(keys: KittyKeys): boolean {
  return keys.a === 'q' && keys.e !== undefined;
}

/**
 * The `key=value` pairs a feature query is answered with: `e` and every supported key it
 * asked about, or nothing when the action itself is not supported.
 */
export function supportedFeatures(keys: KittyKeys): string[] {
  const checks = ACTIONS.get(keys.e);
  if (!checks) return [];
  const supported = Object.keys(checks).filter((key) => key in keys && checks[key](keys, key));
  return ['e', ...supported].map((key) => `${key}=${keys[key]}`);
}
