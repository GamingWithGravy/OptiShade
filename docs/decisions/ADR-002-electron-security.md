# ADR-002: Sandboxed Electron launcher

- **Status:** accepted
- **Decision:** Use a local-only Electron renderer with context isolation, sandboxing, `nodeIntegration: false`, a restrictive CSP, and one read-only app-environment IPC query.
- **Reason:** Stage 1 needs a desktop shell while keeping renderer code away from Node and arbitrary filesystem access.
- **Consequences:** Local demo state is renderer-owned mock state. Future privileged operations require separately versioned, validated contracts and must not be added as broad IPC.
