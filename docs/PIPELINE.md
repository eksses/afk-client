# The pipeline

Five workflows, one rule: **nothing reaches a person that has not been built and
started from the commit they are running.**

| Workflow | Runs on | Publishes | Takes |
| --- | --- | --- | --- |
| [`CI`](../.github/workflows/ci.yml) | every push to `main`, every PR | nothing | ~4 min |
| [`Security`](../.github/workflows/security.yml) | every push, every PR, Mondays | alerts | ~12 min |
| [`Container`](../.github/workflows/container.yml) | `main`, `v*` tags, PRs touching the Dockerfile | `ghcr.io/eksses/afk-client` | ~15 min |
| [`Self-hosted install`](../.github/workflows/self-host.yml) | `main` touching `install.sh`, server or client | nothing | ~8 min |
| [`Release`](../.github/workflows/release.yml) | `v*` tags, PRs touching `mobile-native/` | the GitHub release | ~25 min |

`Desktop installers` rebuilds the desktop app on `main` only; the installers that
ship come from `Release`. See [DESKTOP_RELEASES](#the-desktop-switch).

---

## What happens on a version tag

```bash
git tag v1.1.0 && git push origin v1.1.0
```

Then, in order:

1. **Check first** (`Release`). Engine tests, the resource and manifest checks, the
   TypeScript typecheck, the smoke suite. If this fails, nothing else runs and
   nothing is published.
2. **Android** (parallel with web). Node runtime fetched, engine packed, Kotlin
   compiled, JVM tests run, three APKs assembled and signed.
3. **Web and self-host bundle.** The React console and the Node server, packed as
   `afk-studio-server-<version>.tar.gz`.
4. **Publish** (`needs: [android, web]`). Takes the tag version from the tag itself,
   so `versionCode` is `10100` for `v1.1.0` and the APK installs **over** the one
   before it with no uninstall. Every asset is checksummed into `SHA256SUMS`.

`Container` runs on the same tag in parallel and pushes `:<version>`,
`:<major>.<minor>`, `:latest`, for `linux/amd64` and `linux/arm64`.

## What happens on a pull request

The full Android and web builds, with no publishing. That is the point: a broken
screen is caught in review, not after the tag. The APK from a pull request has a
throwaway version (`0.0.0-pr<n>`) that sorts below every release, so it can be
installed over anything for a test and replaced by the real thing afterwards.

## The checks that run before any build

Three of these exist because their failure mode cost a full build cycle each, and
all three are under a second:

```bash
node mobile-native/scripts/check-resources.mjs   # duplicate names, bad comments, missing refs
node mobile-native/scripts/check-manifest.mjs    # permissions and exported components
cd mobile-native/engine && npm test              # 25 bot-engine and config tests
```

`check-resources` catches the three resource mistakes that aapt only reports after
the whole merger has run, and reports them against the line that is wrong instead
of against a merged resource number. `check-manifest` prints the app's whole
security surface into the job summary and fails if a component is exported without
a permission, or if the expected permission set has grown.

## Security, and why it does not block

`Security` runs gitleaks over the full history, `dependency-review` on pull
requests, CodeQL for TypeScript and Kotlin, and a weekly dependency audit.

**None of it blocks a release.** An advisory published overnight should not turn
last week's green release red, and a pipeline that goes red for reasons nobody in
the room caused is a pipeline people learn to ignore. The job fails, the alert is
raised, and shipping is a separate decision.

The one exception is a committed secret: that job fails loudly, because a keystore
in the history is not a warning.

## The desktop switch

The Tauri matrix is **on**. It costs about twenty minutes per tag across three
platforms, and the installers are part of the product.

It used to be off unless a repository variable said otherwise. That default was
wrong: `v1.1.0` went out with three APKs and a server tarball and no `.dmg`, no
`.deb`, no `.AppImage` and no `.msi`, and nothing anywhere said so. An incomplete
release is loud — someone downloads it and asks. A missing one is quiet.

So: **unset means on**. To leave desktop out of a release, set the repository
variable `DESKTOP_RELEASES` to the string `false` under **Settings → Secrets and
variables → Actions → Variables**. No code change. It is a repository variable
rather than an environment variable because `env` is not one of the contexts a
job-level `if:` can read — using it there makes the whole workflow invalid, which
is exactly what happened the first time.

The macOS runner is capacity-limited: `Build for macOS (macos-latest)` can sit in
the queue for half an hour or be cancelled outright with *"The job was not
acquired by Runner"*. That is GitHub's pool, not this repo. Re-run the job; the
installers that already built are kept.

## Running any of it by hand

Every publishing workflow has `workflow_dispatch`, so a tag is not the only way to
build:

```bash
gh workflow run release.yml -f tag=v1.1.0     # build without tagging
gh workflow run container.yml                 # image only
gh workflow run security.yml                  # the scans, now
```

## What is where

```
.github/workflows/
  ci.yml            typecheck, smoke, build. Every push. No secrets needed.
  security.yml      secrets, dependencies, CodeQL, manifest audit.
  container.yml     multi-arch image to GHCR, smoke-started before it is pushed.
  self-host.yml     install.sh on a clean Ubuntu runner, then query the result.
  desktop.yml       Tauri matrix. Not run by release.yml while the switch is off.
  release.yml       the one pipeline. Tag in, release out.
.github/dependabot.yml   grouped weekly updates, majors excluded.
Dockerfile              three stages, non-root, multi-arch, self-describing.
```
