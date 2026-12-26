# ADR-0052: Content package recommendations and independent world orchestration bindings

Accepted (#560, part of #556). Binding rules updated by [ADR-0053](0053-orchestrations-own-explicit-ordered-members.md) (#576).

The package's portable recommendation is a stable built-in template key in
`control/orchestration.yaml` (`recommended: interactive-fiction`, for example).
It is package control metadata, not a world document or an instruction to the model.
A package's explicit local applied orchestration overrides the portable recommendation;
otherwise the recommendation wins, with a gameplay-appropriate default if missing
or unrecognized. The gameplay contract remains independent from orchestration.

Creating a world resolves and records the binding and applicable local switches,
even without a model. It does not copy the orchestration body, nor the recommendation
file into world control. A world no longer follows the source package or workspace
default. Same-device forks inherit the source world's local choices independently.
A pre-existing world with no binding resolves the gameplay default on its
first ordinary entry or send; there is no bulk migration. Later world reset means
choose the current gameplay default, not follow the workspace.

Built-in templates keep stable identities and follow the application's current
shipped files and prompt catalog. Copy a template to customize it as a local
orchestration. Changing a shared local applied orchestration affects objects that
explicitly share it only on their next normal send. Frozen historic requests and
already-started model exchanges remain unchanged.

An archive may carry its bound built-in key, not a local UUID or model credentials. An archive without a key imports with the gameplay default.
Unknown portable keys remain stored and are shown with the fallback choice; a missing
or invalid explicitly chosen local orchestration requires reselection. Older
applications may reject newer archive metadata; no downgrade guarantee is implied.

`play.apply` applies a saved draft without changing object bindings. The workspace default and whole-solution enable/disable were removed by ADR-0053.
Object preferences explicitly choose a local scheme or restore recommendations
(packages) / set the gameplay default (worlds). Model connection inheritance is unchanged.
