# Live Spec Driven Development

A lightweight development process using a single living SPEC per module and Architecture Decision Records (ADRs).

This guide is authoritative for process; skills supply document structure.

---

## How It Works

Two document types, two purposes:

| Document | Purpose | Lifecycle |
|----------|---------|-----------|
| **SPEC** | Describes what a module does and how it is built, and tracks its features | Created once, updated continuously |
| **ADR** | One decision and its implementation design | Created per change, revised in place |

**When to write a SPEC**: A new module, or a repo-level concern that needs a living overview. One SPEC per module or concern.

**When to write an ADR**: A change that involves an architectural or technology decision. Each ADR is context for the next one: prior architecture, tech debt and caveats.

**When to write neither**: Bug fixes, minor upgrades, routine maintenance, implementation details.

> **Reference SPECs** record existing or external state: a convention, an inspection, a third-party protocol, another repository. Mark one with `**Kind**: Reference` under the title. It has no Features table and no ADRs, and uses any structure that fits.

---

## Naming Conventions

| Document | Pattern | Example |
|----------|---------|---------|
| SPEC | `{short-title}.md` | `my-new-module.md` |
| ADR | `{sequence}.{spec-title}.{adr-title}.md` | `001.server.websocket-protocol.md` |

```
docs/
├── specs/                # living architecture overviews
│   └── {short-title}.md
└── adrs/                 # decision records, flat sequence
    └── {seq}.{spec-title}.{adr-title}.md
```

**Sequencing**: ADR numbers are 3-digit and sequential across the entire repo, starting at `001`. A new ADR takes the highest number + 1. Never renumber.

**SPEC-title prefix**: The SPEC name in each ADR filename makes it possible to filter by scope (`ls docs/adrs/*.server.*`).

**Referring to an ADR**: `ADR 077`, everywhere: documents, code comments, test names, commits and PRs.

---

## Keeping Decisions Current

- **Revise in place.** A follow-up that corrects, extends or reverses a decision edits that ADR until it reads as the current state. Don't add a second ADR for the same decision. A replaced approach becomes a one- or two-sentence rejected Considered Option. Git holds the history.
- **No amendment overlays.** No "Amends" or "Amended by" markers, no Update or Addendum sections, no strikethrough.
- **Headers.** `Date` is the original decision date and never changes.
- **SPECs follow.** The same PR updates the affected SPEC sections, its Features table and `Last Updated`. A Features row states the current state in at most three sentences.

ADRs written before this rule can keep their form. Bring one up to date when its decision next changes.

| Status | Meaning |
|--------|---------|
| **Proposed** | Under review, not decided yet |
| **Accepted** | Decided; merged with the change or ready to implement |
| **Rejected** | Not adopted; kept so that it isn't explored again |

---

## Writing SPECs and ADRs

- Follow the structure of the existing files. The `create-live-spec` skill in `docs/skills/` has the SPEC template.
- State the current decision in the present tense, each fact once.
- Leave out drafts, fix rounds and the conversation that led to a decision.
- Measurements that justify a decision stay, with date and method. Run logs and screenshots go in the PR.
- No local paths. Code only where it is the contract, kept short.
- Include Considered Options when meaningful alternatives exist, and Related Decisions when ADRs are genuinely related.
- A document that digests external material (a third-party document, protocol or another repository) ends with `## Sources`: one link per source, plus "retrieved YYYY-MM-DD" when it changes over time, and code as a permalink. Label our own analysis as ours.

---

## Agent Instructions

Instructions for coding agents live in `AGENTS.md`. Don't add a `CLAUDE.md` or `CLAUDE.local.md`: Claude Code then skips `AGENTS.md`.

---

## Verify

Tests and builds don't show that a change works in the running program. Check it there, and report what was not checked. `AGENTS.md` has a short Verify section: how to start, what it needs, the traps.

---

## PR Workflow

1. Put the ADR and SPEC updates in the same PR as the implementation. A SPEC or ADR can also be proposed on its own first.
2. Mark the ADR `Accepted`, since merging the PR is the decision.
3. Tick the feature in the SPEC's Features table (`⬜` → `✅`).
4. Title the PR as a Conventional Commit, `type(scope): description`, and fill in every section of the PR template. Keep the description to what and why; the diff and the ADR carry the detail.
5. The reviewer approves code and decision together.

---

## Quick Decision Guide

| Scenario | Action |
|----------|--------|
| New module or repo-level concern | Write a **SPEC** in `docs/specs/`, then ADRs for its decisions |
| New change that involves a decision | Write an **ADR** in `docs/adrs/` and update the SPEC |
| Implement an accepted decision | Tick it in the SPEC's Features table |
| Change or reverse an earlier decision | Edit its ADR in place |
| Reject an approach | Record it as a rejected Considered Option, or set the ADR's status to `Rejected` |
| Document existing or external state | Write a reference SPEC |
| Bug fix, config change or routine update | Just write code, no SPEC or ADR needed |

---

## Anti-Patterns

| Anti-Pattern | Why It's Bad | Prevention |
|---|---|---|
| **Over-documentation** | Not every code change needs an ADR; the process becomes a tax | Write ADRs for decisions, not implementation details |
| **Orphaned ADRs** | ADRs that are never updated after implementation | Update the ADR in the PR that changes its decision |
| **ADR-as-permission** | Process gates implementation instead of recording decisions | Bundle the ADR with the code; don't block shipping |
| **Stale SPECs** | A living doc that nobody updates is worse than no doc | Update the SPEC in the same PR as the change |
| **Skipping rejected decisions** | The same dead ends get explored again | Keep them as rejected options or ADRs |
