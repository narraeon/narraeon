# v1.0.0 storage compatibility fixtures

The workspace in `tests/fixtures/workspace-v1.0.0.json.gz` was written by
v1.0.0 (`5bab88d8701009de3c675426661cb149769a1237`) using public Runtime
commands and deterministic model replies. It includes a content package,
selected orchestration, played world, live world revision and setting
improvement conversation. To regenerate it, install the dependencies in a
clean checkout of that tag and run:

```sh
node scripts/generate-v100-workspace-fixture.mjs /path/to/v1.0.0 /tmp/workspace-v1.0.0.json.gz
```

The test restores the original file contents into an isolated workspace. An
ordinary continuation of each conversation must preserve its prior messages,
and the resulting world must support a new turn, a fork and an archive export.
The fixtures in `storage-v100/` and `v1.0.0-authoring/` cover data upgraded
by that same release.
