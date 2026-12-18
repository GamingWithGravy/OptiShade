# Fusion Engine contract — v1

This local CommonJS package is a pure decision layer. It receives structured data and returns structured data. No API in the package performs disk, process, network, shell, or Electron work. It validates evidence shape; it does not authenticate catalog signatures or independently confirm license claims. A later trusted catalog boundary must do that before supplying verified evidence.

## Inputs

- A versioned game profile with a safe profile id, game id, symbolic installation `scopeId`, build and architecture evidence, process state, explicit runtime API evidence, and selected route ids.
- A versioned component manifest with numeric version, architecture, supported game and build ids, dependencies, conflicts, file-relative paths, SHA-256 hashes, API routes, provenance evidence, and license evidence.
- Optional installed-component and claimed-route evidence supplied by a future caller.
- A complete observed inventory tagged with the selected symbolic scope id, plus a versioned ownership receipt, for planning, integrity, and recovery decisions. Partial or scope-mismatched inventories block the decision.

Absolute paths, drive letters, path separators from host platforms, traversal segments, command strings, executable hooks, and arbitrary URLs are outside the contract. `scopeId` identifies a preselected scope; it does not reveal or encode the game path.

## Public functions

- `validateGameProfile(profile)` and `validateComponentManifest(manifest)` return `{ valid, errors }`.
- `evaluateCompatibility({ profile, manifest, installedComponents, claimedSlots })` returns one of `supported`, `experimental`, `unsupported`, `conflicting`, or `needs-runtime-verification`, along with reasons, selected route, and review items.
- `buildInstallPlan({ profile, manifest, installedComponents, claimedSlots, inventory })` returns an abstract plan. `inventory` must be complete and match the selected scope. The plan cannot run and requires a selected route, closed game process, supported evidence, and safe ownership for every replacement.
- `validateReceipt(receipt)` and `assessIntegrity({ receipt, inventory })` compare caller-supplied hashes with receipt ownership. Files owned by another receipt are distinguished from unknown files; both are preserved.
- `buildRecoveryPlan({ intent, receipt, inventory, manifest })` supports `remove` and `repair` proposals. It only proposes removal when observed content still matches the receipt; modified and unknown files are preserved for review.

## Fail-closed rules

- Never infer a graphics API from a game title, executable name, or product family.
- A route must be selected explicitly and match explicit runtime evidence.
- Unsupported game builds, mismatched architecture, missing dependencies, declared conflicts, and occupied exclusive route slots block the decision.
- A replacement requires an exact component owner plus an unchanged receipt hash. Unknown, duplicate, or modified content is not overwritten.
- Unverified provenance, non-confirmed license evidence, documented-only runtime evidence, experimental channel, and synthetic-only fixtures require review.
- Plans use `create-if-absent`, `replace-owned-file`, and `keep-identical-owned-file` as descriptions. These are not commands or permission to write.

## Synthetic fixture boundary

`packages/fusion-engine/fixtures/reference-workspace.json` shows a fully synthetic profile, manifest, and receipt. It must not be used as an actual game profile or as evidence that a component is distributable or supported. No actual game or package files are included.
