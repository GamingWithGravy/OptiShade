# Install Core

This package is the disk-backed boundary for approved component plans. It operates only on a caller-selected absolute target root, probes manifest and declared conflict paths only, verifies payload hashes, stages beside destination files, writes receipts/journals/backups under a separate E: data root, and refuses stale plans or ambiguous ownership.

The package does not discover games, choose graphics routes, download components, run games, or expose filesystem paths to the renderer. It is not currently connected to the launcher's UI. Before any real scope is used, the Electron main process must obtain the target through a native directory picker and bind it to a validated game profile. Unit and integration tests use synthetic game-like folders under the E: workspace.

File-backed installation, rollback, receipt-based removal, and hash-checked interrupted install/removal recovery are implemented here. Game-specific identity, route validation, approved package provenance, and the native UI boundary remain separate gates before real target writes are enabled in the UI.
