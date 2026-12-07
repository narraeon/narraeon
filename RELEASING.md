# Releasing Narraeon

Publishing a stable release or prerelease on GitHub is the sole automated
publication trigger. GitHub Actions runs the complete release gate once
against that release tag. `Validate and pack` verifies
that the tagged commit is on `main`, checks the release metadata, and runs
the dependency audit, static checks, unit and release-gate tests, package
and container tests, and tarball publish dry run. In parallel, four
Playwright shards run the complete browser suite, each on its own runner.
npm publishes the validated tarball only after `Validate and pack` and all
four browser shards pass. GitHub Container Registry publication follows npm,
and the same GitHub Release independently triggers the Android APK workflow.

## Release contract

- Both stable versions and SemVer prereleases use `v<version>` tags, such as
  `v1.2.3` and `v1.2.3-rc.1`. Mark the GitHub Release as a prerelease only
  when the version has a SemVer prerelease suffix.
- Stable releases publish to npm `latest` and prereleases publish to npm
  `next`. Container images publish the exact version and the corresponding
  `latest` or `next` tag.
- A version or tag is never reused. npm does not allow a published
  name-and-version pair to be published again.
- Versions must not contain SemVer build metadata (`+...`), because the same
  version must remain representable as an exact container tag.
- `.github/workflows/publish-npm.yml` is the exact workflow filename registered
  with npm Trusted Publishing.
- The release image is `ghcr.io/narraeon/narraeon`, with a manifest for
  `linux/amd64` and `linux/arm64`. It runs as a non-root user and persists
  `/var/lib/narraeon`.

## Trusted publishing

The one-time bootstrap publication of `narraeon@0.1.0` is complete. Its npm
token was revoked and the `NPM_BOOTSTRAP_TOKEN` GitHub secret was deleted. Do
not recreate either credential: every automated release now publishes only
through npm Trusted Publishing and GitHub OIDC.

The npm package settings must contain a GitHub Actions Trusted Publisher with
these exact values:

- organization or user: `narraeon`
- repository: `narraeon`
- workflow filename: `publish-npm.yml`
- environment: leave empty
- allowed action: `npm publish`

The package publishing-access setting should require 2FA and disallow tokens.
That restriction does not block the configured Trusted Publisher. The public
repository and public npm package allow npm to generate provenance linking each
published artifact to its source commit and workflow run.

## Prepare and publish a release

Local preflight covers the version, lockfile, proposed tag, and release scope.
GitHub Actions runs the full release gate after publication of the GitHub Release.

1. On an up-to-date `main`, update the package version. For example,
   `npm version patch --no-git-tag-version` bumps a stable patch. For a
   prerelease, pass the exact SemVer version in place of `patch`. Review
   `git diff -- package.json package-lock.json` and confirm that
   `package.json`'s `version`, the lockfile's top-level `version`, and the
   lockfile's `packages[""].version` all match the intended version.
2. Set `tag="v$(node -p 'require("./package.json").version')"`. Confirm that
   both `git tag --list "$tag"` and
   `git ls-remote --tags --refs origin "refs/tags/$tag"` succeed with no
   output, so the tag is unused locally and on GitHub.
3. Commit the two version files on `main` and set
   `release_sha=$(git rev-parse HEAD)`. Set `base_tag` to the previous release
   tag for the scope you intend to publish. Review
   `git log --oneline "$base_tag..$release_sha"` and
   `git diff "$base_tag" "$release_sha"` against that scope.
4. Push the release commit to `main` with `git push origin main`. Fetch with
   `git fetch origin main` and confirm
   `git merge-base --is-ancestor "$release_sha" origin/main` succeeds. Publish
   the GitHub Release at the reviewed commit, using the new tag and release
   notes prepared for that scope.

   ```bash
   gh release create "$tag" --target "$release_sha" --notes-file release-notes.md
   ```

   For a SemVer prerelease, add `--prerelease`.

## Verify published artifacts

1. Wait for the `Publish release artifacts` workflow to finish, then use these
   commands to verify the npm version and dist-tag.

   ```bash
   npm view narraeon version --registry=https://registry.npmjs.org/
   npm view narraeon dist-tags --json --registry=https://registry.npmjs.org/
   npm view narraeon@<version> dist --json --registry=https://registry.npmjs.org/
   ```

   An OIDC publication from this public repository must include
   `dist.attestations.provenance`. Verify the provenance links to the expected
   source commit and `publish-npm.yml`, and run `npm audit signatures` from a
   consumer project that installs the exact published version.

2. Verify the exact container version rather than relying on its moving tag:

   ```bash
   docker buildx imagetools inspect ghcr.io/narraeon/narraeon:<version>
   docker pull ghcr.io/narraeon/narraeon:<version>
   docker run --detach --name narraeon-release-check \
     --publish 127.0.0.1:4317:4317 \
     --volume narraeon-release-check:/var/lib/narraeon \
     ghcr.io/narraeon/narraeon:<version>
   curl --fail http://127.0.0.1:4317/health
   docker rm --force --volumes narraeon-release-check
   ```

   The manifest must contain both `linux/amd64` and `linux/arm64`. A stable
   release must resolve through `latest`; a prerelease must resolve through
   `next` while leaving `latest` unchanged.

The first GHCR publication creates a private package even when the repository
is public. To support the anonymous pull shown in the README, a package admin
must open the new package's settings and change its visibility to **Public**.
This is a one-time, irreversible visibility change and is deliberately not
performed by the workflow. The workflow publishes with `GITHUB_TOKEN`, embeds
the source-repository label, and does not require a long-lived registry token.

If a workflow fails before `npm publish`, fix the cause and rerun the job. If
the Docker job has a transient failure after npm succeeds, use **Re-run failed
jobs** so the successful npm job is not repeated. If npm already accepted the
version and the fix requires changing source or workflow files, do not reuse
the version or Release tag; bump the version and create a new Release instead.

## Android APK

The `Build Android APK` workflow (`.github/workflows/android-release.yml`)
runs on every published GitHub Release, including prereleases. It builds the
arm64 release APK and uploads it to the same Release as
`narraeon-<version>-android-arm64.apk`. The workflow has its own filename, so
it does not affect the npm Trusted Publishing registration.

- The APK version comes from `package.json`. `versionCode` is
  `major * 10000 + minor * 100 + patch`, so patch numbers must stay below 100.
- The APK supports `arm64-v8a` only.
- Release builds require all four signing variables below. For a local APK
  signed with the debug key, run `./gradlew assembleDebug` from `android/`.

### Signing secrets

Create one release keystore once, and keep a backup. Losing it means existing
installs can no longer be upgraded in place.

```bash
keytool -genkeypair -v -storetype PKCS12 -keystore narraeon-release.jks \
  -alias narraeon -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 narraeon-release.jks > narraeon-release.jks.b64   # use base64 -i on macOS
```

Store these repository secrets:

- `ANDROID_KEYSTORE_BASE64`: the contents of `narraeon-release.jks.b64`
- `ANDROID_KEYSTORE_PASSWORD`: the keystore password
- `ANDROID_KEY_ALIAS`: `narraeon`
- `ANDROID_KEY_PASSWORD`: the key password. For PKCS12 keystores this must equal
  the keystore password.

Delete the `.jks` and `.b64` files after the secrets are stored. The workflow
passes the secrets to Gradle as environment variables. If any are unset or
blank, the build fails before upload and reports the missing variable names.
