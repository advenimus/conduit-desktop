# Release notes

Each release has a hand-written notes file named after its tag, for example `v0.18.1.md`.

The release workflow (`.github/workflows/release.yml`) reads `docs/releases/<tag>.md` when it creates the GitHub release, then adds the Downloads table underneath. If the file is missing, the workflow falls back to GitHub's generated list of merged PRs and prints a warning.

## Before you tag

1. Write `docs/releases/vX.Y.Z.md` and merge it to `main`.
2. Tag and push. The workflow publishes the notes with the installers.

To fix notes after release, edit the file and the GitHub release (`gh release edit vX.Y.Z --notes-file ...`).

## Betas

A beta is tagged `vX.Y.Z-beta.N` and needs its own notes file, `docs/releases/vX.Y.Z-beta.N.md`. The workflow marks any tag with `beta`, `alpha` or `rc` as a GitHub pre-release. It also stops if the tag does not match the `package.json` version exactly. See `docs/BETA_CHANNEL.md` for the whole process.

- Title it `## Conduit vX.Y.Z-beta.N`.
- Say in the first line that it is a beta and what to try.
- Add a `### Feedback` section that points to the Beta pill or Help > Submit Feedback.
- The regular `vX.Y.Z` notes cover everything again for users who skipped the betas.

## What's New entries

The app's What's New dialog reads `release-notes/manifest.json` from `main`. A build shows only entries at or below its own version, but apps from before 0.19.0 show the newest entry whatever its version. So the entry for a coming release waits in `release-notes/held.json`, which nothing reads, while betas of it ship from `main`.

- At the release, move the entry from `held.json` to the top of `manifest.json` in the same merge as the notes file. The 0.19.0 entry moves at the 0.19.0 release.
- A beta gets no entry of its own; the app marks the What's New check as seen for it.
- Media stays in `release-notes/v<version>/` either way: nothing asks for it until its entry is in the manifest.

## Format

```markdown
## Conduit vX.Y.Z

One or two plain sentences on what this release is about.

### Highlights      (big releases only)
### New
### Improved
### Fixed
### Good to know    (changes that affect existing users)
### Under the hood  (internal work, at most a bullet or two)
```

- Leave out empty sections.
- Write for end users. Say what they see or can now do, not file or function names.
- One line per bullet.
- Do not add the Downloads table. The workflow adds it.
