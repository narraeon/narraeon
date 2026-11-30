# Authoring records opened with v1.0.0

These files were captured with the unmodified v1.0.0 stores at tag commit
`5bab88d8701009de3c675426661cb149769a1237`. The two setting samples contain
a map of paths to the exact bytes of the active package and session files.

- `applied-setting-draft.json.gz` comes from `author-schema1-applied-ab70bf9.json.gz`.
  Opening its package with `ContentWorkspace.readCurrentTreeContentPackage`
  and its session with `FileNativeSettingImprovementStore.read` in v1.0.0
  published the independent package title and schema 2 audit record. The old
  isolated draft had already been applied.
- `setting-tool-history.json.gz` comes from the `pre38-author.json.gz` sample
  in the release tag. The same v1.0.0 reads published the package title and
  preserved the schema 2 conversation, including native tool exchanges.
- `applied-epoch.json` is the file written by calling the release's
  `FileNativeWorldRevisionStore.listEpochs("world-applied")` on its
  `world-revision-epochs-v0.7.4` samples.
- `revision-session.json.gz` contains the file written by the release's
  `saveSession(await readSession(id))` on its
  `world-revision-session-ae20e1f/session.json` sample. v1.0.0 wrote schema 3.

Generated identity, timestamps, frozen prompts and provider records were kept
as written. The three gzip files only compress fixture storage.
