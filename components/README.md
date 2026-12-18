# Components

Each folder pins one runtime that OptiShade builds from upstream open-source code:

| Folder | OptiShade name |
| --- | --- |
| `effects-runtime/` | Fusion Engine — effects runtime |
| `upscaling-runtime/` | Fusion Engine — upscaling runtime |
| `framegen-runtime/` | OptiMFG — frame generation runtime |

`component.json` holds the upstream pin (repository, tag, commit, licence), the build outputs and their hashes, and `optishadeChanges`: every change OptiShade makes, so upstream updates can be re-applied. Upstream licence texts are copied into each folder's `licences/` when the source is fetched.

This folder is the only place upstream project names are recorded.
