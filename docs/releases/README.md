# Release notes

Each release has a hand-written notes file named after its tag, for example `v0.18.1.md`.

The [release workflow](../../.github/workflows/release.yml) makes a draft when a version tag is pushed. Only a separate manual dispatch on the same tag can publish that draft.

## Repository setup

- Protect `main` and restrict creation of `v*` tags to release operators. Block tag updates and deletion, including administrative bypasses. The workflow checks the tag against the reviewed commit at build, draft and publication time.
- Configure the GitHub environment `desktop-release` with the owner as the only required reviewer and allow deployment from version tags only. The owner may approve a release they started, so leave "Prevent self-review" off. Only the owner may create `v*` tags. Naming the environment in YAML does not configure its protection rules. Confirm these settings before the first release.
- Keep signing and notarization credentials available only to trusted release jobs. Only the macOS packaging step receives Apple credentials. The Windows installer currently ships unsigned and requires a separate operator decision each time.

## Before you tag

1. Verify all required production services and compatibility with installed clients. Packaged betas use production. Run the release test matrix against the candidate, including upgrades from the last stable and beta versions.
2. Set the same version in `package.json` and the root entries of `package-lock.json`. Write `docs/releases/vX.Y.Z.md` or the matching prerelease notes. Merge the reviewed files to `main`.
3. Tag the reviewed commit and push that single new tag. Accepted forms are `vX.Y.Z`, `vX.Y.Z-alpha.N`, `vX.Y.Z-beta.N` and `vX.Y.Z-rc.N`. The release must be newer than published versions. Check the tag and full commit in the build summary. Never reuse a release tag.

## Review the draft

Each platform checks the installer names, sizes, SHA-512 values in the updater feed, and applicable blockmaps. Both Mac installers must contain signed and stapled apps for Apple Silicon with the macOS 13.5 floor. The Windows job records Authenticode status. Invalid signatures fail the build. Linux checks both x64 packages. The draft job verifies transferred hashes and the SHA-256 digests GitHub reports for uploaded files.

- Compare the draft against the successful build summary. Verify the notes, version, prerelease flag, all installers, Mac ZIP, differential files and updater feeds. Download each installer and confirm its checksum. Test launch, login, vault access, pairing and update behavior on the supported platforms. Check a Mac below 13.5 is excluded.
- For a failed build, retry only jobs that have not uploaded their artifact. If a partial draft exists, keep it unpublished and investigate. Use a new version for changed bytes. This workflow never deletes releases, tags or prior artifacts.
- To publish after review, dispatch **Release** on the exact tag with `release_id`, `reviewed_sha` and `reviewed_digest` from the successful draft summary. For example, with the reviewed values already set in the shell, use the following command.

```sh
gh workflow run release.yml --ref "$TAG" \
  -f release_id="$RELEASE_ID" -f reviewed_sha="$REVIEWED_SHA" \
  -f reviewed_digest="$REVIEWED_DIGEST"
```

Only add `-f accept_unsigned_windows=true` after explicitly approving an unsigned Windows installer. Without that approval, leave the draft unpublished. Reviewers must check the deployment request for `desktop-release`. The publish step checks the exact draft, tag, commit, release body and complete asset list again. Any digest or asset ID change stops publication. Do not use GitHub's direct Publish button to skip these checks.

After publication, confirm the download links, channel selection and first upgrades. If an installer is defective, stop further rollout and ship a corrected higher version. Installed clients refuse automatic downgrades. Preserve server compatibility with updated devices throughout recovery.

## Betas

A beta is tagged `vX.Y.Z-beta.N` and needs its own notes file, `docs/releases/vX.Y.Z-beta.N.md`. The workflow marks alpha, beta and release candidates as prereleases and keeps them off stable latest. See [Beta channel](../BETA_CHANNEL.md) for upgrade behavior.

- Title it `## Conduit vX.Y.Z-beta.N`.
- Say in the first line that it is a beta and what to try.
- Add a `### Feedback` section that points to the Beta pill or Help > Submit Feedback.
- The regular `vX.Y.Z` notes cover everything again for users who skipped the betas.

## What's New entries

Older clients display the first entry in the public manifest regardless of their version. Keep upcoming notes in `release-notes/held.json` until stable release.

- To opt in a beta, list its exact version in the stable entry's `betaVersions` array. The beta shows that entry under its own version and uses the light and dark captures from the stable media directory. Other betas keep their usual behavior.
- For 1.1.0, maintain the single entry and the two GIFs in `release-notes/v1.1.0/` (`scripts/verify/capture-whatsnew.mjs` records them; `src/components/whats-new/bundledDemos.ts` names the folder the app ships). Keep release-specific test instructions in the GitHub beta notes.
- When releasing stable, move the same entry to the front of `release-notes/manifest.json`, remove `betaVersions`, and set the release date. Publish no duplicate beta card. Keep both GIFs at the original paths.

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
