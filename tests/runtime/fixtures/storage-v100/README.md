These snapshots contain the UTF-8 file bytes written by the released v1.0.0 Runtime at `5bab88d8701009de3c675426661cb149769a1237`. Each input fixture is available in that Git tag under `tests/runtime/fixtures/`.

- `upgraded-authority.json.gz` contains both worlds from `authority-v3/storage.json.gz` after v1.0.0 opened them with `FileNativeWorldStore.ensureCurrentStorage`. The expected endpoints come from the original V3 fixture.
- `upgraded-timeline.json.gz` contains the retryable context from `play-timeline-layout/released-v071.json.gz` after the same open. The request digest and expected diagnostics come from the original fixture.
- `upgraded-artifacts.json.gz` contains the output from opening both worlds in `artifact-store-v060/data` with v1.0.0's `FileNativeArtifactStore`. Each world's expected active projection, extension summaries and debug records were captured from that released reader.
