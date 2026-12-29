# Live Spec Driven Development

A lightweight development process using a single living SPEC per feature and Architecture Decision Records (ADRs)

This guide is authoritative for process; skills supply document structure.

---

## How It Works

Two document types, two purposes:

| Document | Purpose | Lifecycle |
|----------|---------|-----------|
| **SPEC** | Primary documentation for the feature — describes what it does, drives the architecture, and tracks changes | Created once, updated continuously |
| **ADR** | Architectural decision and implementation design record | Created per change, updated as needed |

**When to write a SPEC**: One per feature — a building block that stands on its own, can be independently designed and maintained, and is potentially reusable across the system.

> **Reference SPECs** record existing or external state — a convention, an inspection, a third-party document or protocol, another repository. Mark one with `**Kind**: Reference` under the title. It has no Changes table and no ADRs, and uses any structure that fits.

**When to write an ADR**: One per change — captures both the decision and implementation design. Each ADR becomes context for the next incremental decision: prior architecture, tech debt, and caveats.

**When to write neither**: Bug fixes, minor upgrades, or routine maintenance.

---

## File Patterns

Three layouts scale with project size. **Always read the existing `specs/` folder before creating anything — the layout is already decided.** If `specs/` is empty or absent, ask the user: *"Which layout: Flat, Package, or Module?"*

**SPEC**

| Layout | Pattern | Example |
|--------|---------|---------|
| Flat | `specs/{feature}.md` | `specs/webtty.md` |
| Package | `specs/{package}/{feature}.md` | `specs/harness/harness-pkg.md` |
| Module | `specs/{package}/{module}/{feature}.md` | `specs/components/chat/playground.md` |

**ADR**

| Layout | Pattern | Example |
|--------|---------|---------|
| Flat | `adrs/{NNN}.{title}.md` | `adrs/001.dice-expression-input-model.md` |
| Package | `adrs/{release}/{NNN}.{feature}.{change}.md` | `adrs/2606/013.harness-pkg-refactor.md` |
| Module | `adrs/{release}/{NNN}.{feature}.{change}.md` | `adrs/2606/001.chat-playground-poc.md` |

- **`{NNN}`** — 3-digit zero-padded sequence, global within the folder (`001`, `002`, …)
- **`{release}`** — release cycle identifier, e.g. `2612`, `2706`
- **`{package}`** — top-level grouping, e.g. `harness`, `repo`, `components`
- **`{module}`** — sub-grouping inside a package, e.g. `chat` inside `components`
- **`{feature}`** — short kebab-case identifier for the feature; must match the SPEC filename without `.md`, e.g. `webtty` (Flat), `harness-pkg` (Package), `playground` (Module)
- **`{change}`** — short kebab-case identifier for the change; tracked in the SPEC, e.g. `session-api`, `refactor`, `poc`

**Referring to an ADR**

With release folders, `{NNN}` restarts in each, so a number alone does not name an ADR. Everywhere —
ADRs, SPECs, READMEs, code comments, test names, commit messages and MR titles — refer to an ADR as
`{release}/{NNN}`:

- One ADR: `ADR 2612/077`; a link's label too: `[ADR 2706/027](../2706/032.ghcp.tools-added-mid-turn.md)`
- Several: every item carries its release — `ADRs 2612/077, 2612/079, 2706/004`
- A range within one release: the release once — `ADRs 2706/001–015`
- Another repo's ADR: name the repo too — `other-repo ADR 2612/016`
- Flat layout: there is one sequence and no release, so the number is the name — `ADR 077`

---

## SPEC & ADR Guidelines

Use the **`create-live-spec`** and **`create-live-adr`** skills — they own the templates, tier structure, validation rules, and length limits. This section covers only the process rules that sit above the skills.

- One SPEC per feature — don't combine unrelated topics
- When writing an ADR — update the SPEC (affected sections + add Changes row) in the same submission
- When a change is implemented — tick `✅` in the Changes table and update `Last Updated`

### Sources

A SPEC or ADR that digests external material (a third-party document, paper, protocol or another repository) ends with `## Sources`: one link per source, plus "retrieved YYYY-MM-DD" when it changes over time; another repository's code as a permalink. Label our own analysis as ours.

### Keeping ADRs current

The **current release** is the highest-numbered folder under `adrs/` (Flat layout: the whole `adrs/` folder).

- **Current release — revise in place.** A follow-up that corrects, extends or reverses a current-release decision edits that ADR until it reads as the current state; a separate follow-up ADR is merged in and deleted. A replaced approach becomes a one- or two-sentence rejected Considered Option. Git holds the history.
- **No amendment overlays.** no Amends / Amended-by markers, no Update or Addendum sections, no strikethrough.
- **Shipped release — supersede.** An ADR in a lower release folder is frozen (broken links excepted). A changed decision is a new current-release ADR with `**Supersedes**: ADR {release}/{NNN}`; the old one's Status becomes `Superseded by ADR {release}/{NNN}`.
- **Headers.** no `**Revised**` line; `**Date**` never changes; `**Last Updated**` holds one date. A Changes row states the current state in at most three sentences.
- **Numbering.** Never renumber; a new ADR takes the highest number + 1.

### Writing SPECs and ADRs

- State the current decision in the present tense, each fact once.
- No session leakage ("the user asked", "per instruction", "this session", first-person "I"); "we" is fine.
- No draft history or fix rounds. Measurements that justify a decision stay, with date and method; run logs and screenshots go in the MR.
- No local paths (`/Users/`, `~/u/…`). Code only where it is the contract, kept short.
- Run `npx --yes @awc/harness@next lint` before submitting (ADR 2706/075). It is a CLI, not a dependency of the repo; keep `@next`, as `latest` has no `lint` yet. The skills hold the length budgets.

---

## Implementation Workflow

Bundle the ADR (and SPEC updates) in the same submission (MR / PR / CP) as the implementation:

1. Include the ADR file(s) in the same submission as the implementation code
2. Mark the ADR status as `Accepted` directly (since the submission proves the decision)
3. Update the SPEC to reflect the new change proposal (affected sections) and add a row to the Changes table — tick `✅` now if implementing, leave `⬜` if this is a standalone ADR first. **The Generator agent ticks ✅ in the SPEC's Changes table for each implemented change in the same session.**
4. Add SPEC and ADR links to the submission description
5. Reviewer approves code + change together

If a developer wants to propose a SPEC or ADR independently first, they can send a standalone submission without implementation.

---

## Agent Instructions

Instructions live in `AGENTS.md`, at the root and in a package that needs its own. Do not add a `CLAUDE.md` or `CLAUDE.local.md`: Claude Code then skips the `AGENTS.md` files. `harness lint` reports them (awc ADR 2706/450).

---

## Verify

Tests and builds do not show that a change works in the running program. Check it there, and report what was not checked.

- Each app and service has a short `## Verify` section in its `AGENTS.md`; the root file's section links to them and says which app shows a library or cross-repo change.
- A section only unblocks the agent: how to start, what it needs, the traps. A few lines, no test steps, written from a run.
- Accounts and keys: read them from the app's local `.env`, never commit them. The section names the file and the variables.
- Check a service by calling it, and in the app too when a person sees the effect. Check a cross-repo change on local builds, before the first merge.

---

## Submissions

The same rules apply to GitLab MRs and GitHub PRs.

- **Template** — fill every section of the repo's template (`.gitlab/merge_request_templates/Default.md` or `.github/pull_request_template.md`); no free-form description. Put SPEC/ADR links under Description. Replace placeholders (e.g. a Polarion `PUT ID HERE`); if the value is unknown, ask — never invent one. Tick only the checklist items actually done.
- **Keep it short** — title: Conventional Commits (`type(scope): description`), one clause naming the outcome, ADRs cited as `ADR {release}/{NNN}`. Description: what and why in a few bullets; the diff, SPEC and ADR carry the detail — don't restate them.
- **Authorship** — commits and MR/PR descriptions carry human authorship only: no AI co-author trailers or "generated with" footers.

---

## Generator Workflow

Read the target ADR from harness/adrs/ and the relevant SPEC from harness/specs/.
Implement against the ADR's Decision, Consequences, and Risks sections. Write code to src/.
Do not modify harness/specs/ or harness/adrs/ — that is the Planner's domain. Exception:
after implementing a change, update the corresponding row in the SPEC's Changes table:
set Done? to ✅ and update Last Updated. This is the only allowed SPEC modification for a Generator-only assignment. An assistant assigned both planning and implementation also updates the affected SPEC/ADR text in the same submission.

---

## Quick Decision Guide

| Scenario | Action |
|----------|--------|
| New feature | Write a **SPEC** in `harness/specs/`, then ADRs for each change |
| New incremental change | Write an **ADR** in `harness/adrs/{release}/` + update SPEC (affected sections + add Changes row) |
| Implement an accepted change | Update SPEC's Changes table `⬜` → `✅` |
| Revise a change in the current release | Edit that ADR in place; merge and delete any follow-up ADR (see [Keeping ADRs current](#keeping-adrs-current)) |
| Change a decision from a shipped release | New ADR with `**Supersedes**`; the old one becomes `Superseded by` it |
| Reject an approach | Record it as a rejected Considered Option, or set the ADR's Status to `Rejected` |
| Document existing or external state | Write a reference SPEC (`**Kind**: Reference`, `## Sources` when external) |
| Bug fix, minor upgrade, or routine update | Just write code — no SPEC or ADR needed |

---

## Anti-Patterns

| Anti-Pattern | Why It's Bad | Prevention |
|---|---|---|
| **Over-documentation** | Not every code change needs an ADR — process becomes a tax | Write ADRs for architectural/technology changes, not implementation details |
| **Orphaned ADRs** | ADRs that are never updated after implementation | Link each Changes table entry to its implementation submission |
| **ADR-as-permission** | Process gates implementation instead of recording changes | If the team agrees in a call, write the ADR after — don't block shipping |
| **Stale SPECs** | Living doc that nobody updates is worse than no doc | Assign an owner per SPEC; review at sprint boundaries |
| **Skipping rejected decisions** | Future engineers will re-explore the same dead ends | Keep it as a rejected Considered Option, or the ADR with Status `Rejected` |
