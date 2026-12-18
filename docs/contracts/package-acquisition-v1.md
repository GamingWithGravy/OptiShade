# Component package acquisition V1

## Core package lifecycle

Core is a separately acquired package and a separately installed component. Acquisition and installation are distinct actions:

1. Obtain a package through the local synthetic feed or choose a package folder through the native folder picker.
2. Inspect the package manifest and every declared file before staging.
3. Show file paths, sizes, hashes, source folder, and trust status for review.
4. Copy the reviewed bytes to the E: package cache and recheck the staged package.
5. Preview and confirm a separate Core install plan for the isolated Flight Simulator 2024 sandbox.

The renderer never chooses a filesystem path. The native picker runs in the main process; package validation and staging run in the local test system. The only accepted package id in this milestone is `core`.

## Package folder format

```text
package-folder/
  manifest.json
  payload/
    <manifest.files[].path>
```

`manifest.json` is a JSON descriptor with `formatId: "optishade-component-package"`, `formatVersion: 1`, and a Fusion Engine component manifest. The folder must contain exactly the declared files and their parent directories. Symlinks, extra files, extra directories, invalid relative paths, mismatched sizes, and mismatched SHA-256 hashes are rejected.

The current limits are a 1 MiB descriptor, 2,048 files, and 1 GiB of payload. Staging writes only below `delete when work is complete/package-staging/msfs24/core/` on E:. It maintains a selected-package pointer and a review report. The package source remains untouched.

## Trust and download boundary

Hash integrity means package bytes match the package's own manifest. It does not establish package authorship, signature validity, license approval, or compatibility. Imported manifests are forcibly marked `user-import`, `verified: false`, and `review-required`; the report shows signatures as not checked and limits the package to the local sandbox.

The local demo includes a synthetic offline feed so the separate acquire, review, stage, and install actions can be exercised without network access or runtime binaries. The native folder picker also accepts an externally obtained package directory from E:. Existing public release binaries and implementation code are not used.

### Signed channel envelope V1

The acquisition package can verify a future channel document without performing a network request. The envelope has exactly these fields:

```json
{
  "formatId": "optishade-signed-channel",
  "formatVersion": 1,
  "keyId": "release-key-id",
  "payload": "<base64 of exact UTF-8 channel JSON bytes>",
  "signature": "<base64 Ed25519 signature over the decoded payload bytes>"
}
```

The channel payload uses `schemaVersion`, `channelId`, `sequence`, `publishedUtc`, and `packages`. Each package record has `packageId`, `version`, `bytes`, `sha256`, and `url`. Verification requires an injected pinned public key, the expected channel id, an HTTPS host allowlist, and optionally the locally accepted sequence number to reject rollback. Unknown keys, altered bytes, stale sequence numbers, duplicate package ids, invalid hashes, and URLs outside the allowlist are rejected. Signature validity authenticates the channel document only; package bytes, source provenance, licensing, compatibility, and actual installation remain separate checks. The report explicitly says package payloads were not downloaded.

Tests generate an ephemeral signing key and never store a private key. No production trust key or signed download channel is configured in this rebuild yet, so this verifier is not wired to the Core acquisition buttons. The only prewired Core source is the synthetic offline fixture; local user imports remain explicitly unverified and sandbox-only until a payload passes the source/license review.

## Replacement and recovery

A staged package is revalidated on every launcher initialization. If its pointer or contents fail verification, Core install and repair are blocked and the UI requests package review; removal by the existing install receipt remains available. Replacing the selected package is blocked while Core is installed. Remove Core and all dependents first, then acquire and install the new package.
