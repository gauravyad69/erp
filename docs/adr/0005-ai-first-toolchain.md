# ADR 0005: AI-first toolchain

Status: Accepted

## Context

Much of this codebase is written or reviewed with AI agents. Agents are
fast but unreliable narrators: they hallucinate APIs, invent dependencies,
and declare success without running anything. The toolchain must make the
correct path mechanical: strict types, lint-enforced rules, one verify
command, and written rules an agent can read before touching code.

## Decision

- **TypeScript strict** everywhere (`tsconfig.base.json`: `strict`,
  `noUncheckedIndexedAccess`, `noImplicitOverride`, `noFallthroughCasesInSwitch`).
- **One verify gate:** `pnpm verify` = `typecheck && lint && test && build`
  across all workspaces. Work is not done until it passes; agents must run
  it and report real output.
- **Lint as policy:** ESLint with `no-explicit-any` as error; formatting via
  Prettier. No `any`, no disabled rules without a reviewed reason.
- **Packages only from `package.json`:** agents must not invent or hand-roll
  dependencies/crypto; adding a dependency is a human-reviewed action.
- **Written law:** `AGENTS.md` (agent rules), `docs/specs/*` (normative
  behavior), `docs/adr/*` (why). Changing a rule means changing its doc in
  the same change.
- **PR-sized tasks:** one module, one slice, one concern per change — sized
  so a human or agent can review the whole diff against the specs.

## Consequences

- Verification is objective and repeatable by humans and agents alike.
- Strict types + lint catch a large class of agent errors mechanically
  (untyped escapes, missing index checks, unused code).
- Some changes are slower: no quick hacks, no unreviewed deps, no bypassing
  the gate. That friction is intentional for money/ledger/tenancy code.

## Alternatives

- **Trust agent self-reports** — rejected: unverifiable; the gate exists
  precisely because "done" claims without execution are unreliable.
- **Loose typing for speed** (`any` escapes, partial strictness) — rejected:
  in an ERP, a type escape around money or tenant IDs is a correctness and
  security risk, not a convenience.
- **Separate CI-only checks** — rejected: checks must run locally in one
  command or agents/humans will skip them.
