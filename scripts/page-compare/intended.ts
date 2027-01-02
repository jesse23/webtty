// The differences of the page that a change makes on purpose (util, pure, ADR 084). They are
// written in intended.json, in the change itself.

/** What a change says about its differences. */
export interface Intended {
  /** What is different now, and why. */
  why: string;
  /** The steps it shows in. */
  steps: readonly string[] | 'all';
}

/**
 * The entries that belong to this change: those the commit before it does not have. An entry
 * counts once, as the next change is compared with a page that is different already.
 */
export function newEntries(now: readonly Intended[], before: readonly Intended[]): Intended[] {
  const old = new Set(before.map((entry) => JSON.stringify(entry)));
  return now.filter((entry) => !old.has(JSON.stringify(entry)));
}

export interface Verdict {
  /** Steps that differ, and no entry says so. */
  unexpected: string[];
  /** Steps an entry names that are the same, or entries for all that changed nothing. */
  missing: string[];
}

/** Holds the steps that `differ` against what the change says. */
export function judge(differ: readonly string[], entries: readonly Intended[]): Verdict {
  const named = entries.flatMap(({ steps }) => (steps === 'all' ? [] : steps));
  const all = entries.some(({ steps }) => steps === 'all');
  return {
    unexpected: all ? [] : differ.filter((step) => !named.includes(step)),
    missing: [
      ...named.filter((step) => !differ.includes(step)),
      ...(all && !differ.length ? ['all'] : []),
    ],
  };
}
