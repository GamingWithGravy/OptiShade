# Finite installation plan V1

## Scope

This contract applies to the local Flight Simulator 2024 sandbox lifecycle. It does not authorize inspection or modification of a real simulator folder. All current file operations remain bound to the E: workspace sandbox.

## Plan identity

Fusion Engine creates a canonical SHA-256 fingerprint over the abstract plan, complete selected profile, component manifest, exact scoped inventory, installed-component evidence, and claimed route slots. The displayed plan ID includes a short prefix of that fingerprint.

The launcher service adds a second fingerprint for the user-facing operation. It binds the operation kind, component, scope, manifest, exact inventory, receipt being acted on, full starting receipt set, package steps, compatibility context, optional Image Effects selection, and the selected Core package digest where relevant. The review dialog displays this full fingerprint and sends it back on confirmation.

## Confirmation and revalidation

- Confirmation without the reviewed fingerprint is rejected.
- A pending approval expires after five minutes, is removed after use, and cannot be replayed.
- A changed receipt set or selected Core package invalidates the pending review.
- For installs, the service re-previews every package step and compares its full plan fingerprint and inventory with the reviewed versions before the first write.
- A combined Image Effects installation is rejected if package manifests contain overlapping destination paths.
- Local commits, package staging, and sandbox reset are serialized so concurrent user actions cannot interleave review and writes.
- Reparse points/symlinks in the selected root or declared target chain are rejected; manifests reject case-insensitive destination collisions.
- Each write then passes the stored plan and inventory into the transactional installer, which rechecks the exact scope, inventory, manifest, and compatibility plan under its lock.
- If a later step of a combined install fails, the service removes previously completed steps in reverse order. It reports a partial install and preserves receipts if any rollback step requires review.
- A failed/stale review must be previewed again; it cannot reuse the old operation ID.

## File and compatibility boundaries

Plans list normalized relative destination paths and declared payload hashes. They contain no absolute game path, shell command, or executable operation. The current package files are synthetic fixtures. Compatibility remains unverified, and the real-game path remains unavailable until package provenance, licensing, build/runtime evidence, graphics route, and a separate reviewed real-target installation plan are ready.

## Evidence

Local tests cover a mismatched displayed fingerprint, receipt-state drift, package-version changes that preserve destinations, serialized confirmations, multi-package Image Effects installs, composite rollback, transaction recovery, and safe removal. Passing those tests proves only sandbox lifecycle behavior, not a compatible native Core runtime or successful game integration.
