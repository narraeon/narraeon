## Repository guide

### Issue tracker

Issues, specs, implementation progress, and acceptance status are tracked in GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

This repo uses the default canonical triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

This repo uses a single-context domain-doc layout: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### Product baseline

Before planning or implementing V1, read `GLOSSARY.md`, `docs/product-foundation.md`, the relevant topic spec under `docs/specs/` (indexed at the end of `docs/product-foundation.md`), and the current GitHub issue. Repository documents (`docs/product-foundation.md` and `docs/specs/`) define the current product and architectural contract; maintained guides (`docs/content-package-setting-authoring.md`, `docs/world-state-maintenance.md`) provide author tutorials and real-model evaluation guides; the issue defines the work and its acceptance state.

### Prompt changes

Before modifying built-in orchestration prompts or troubleshooting model behavior, read `docs/adr/0050-builtin-prompts-state-principles-not-case-patches.md` and `docs/prompt-troubleshooting.md` (check content-package and cross-block conflicts first, keep orthogonal block boundaries clean without cross-block priority overrides, and prefer positive guidance over negative exclusion lists).

### Workflow

1. The **lead** works with the maintainer to define the change. For bugs, reproduce the reported symptom with a repeatable check. Open or identify the GitHub issue before changing code, review the plan against its acceptance criteria, and hand the issue to a separate implementation session.
2. The **implementer** works in a dedicated Git worktree, references the issue in commits, and reports the branch and verification results to the lead.
3. The lead verifies the issue’s acceptance criteria and repeats the original reproduction check for a bug. For a routine merge, select the tests and checks that cover the affected behavior. Reuse any results that already cover the same final change and run the remaining checks once by default. Expand verification when the impact spans modules or requires more coverage. Merge once the checks pass and the criteria are met, then close the issue with evidence.

For a release, follow [RELEASING.md](RELEASING.md) for local preflight and the full GitHub release gate.
