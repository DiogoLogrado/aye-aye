# Security

Aye-aye runs entirely on your machine. It talks to the databases you add, and to GitHub to check for updates.

| | |
|---|---|
| Passwords | Connection strings are stored only in the operating system's credential store (Windows Credential Manager, macOS Keychain, Secret Service on Linux). They're never written to a file, logged, or sent to the page, and error messages are redacted. |
| Network | The built-in server listens on `127.0.0.1` only. |
| Other websites | Every request needs a random token created at startup, and Host and Origin headers are checked, which blocks CSRF and DNS rebinding. Strict Content Security Policy. |
| Desktop window | Sandboxed: no Node.js access from the page, no navigation to other sites, no popups, and every permission is denied except clipboard writes. |
| App files | Electron's hardening fuses are on: the app only loads its own packaged, integrity-checked code, and can't be started as a plain Node.js runtime or with a debugger. |
| Queries | Parsed without `eval`. Server-side JavaScript operators are rejected. |
| Saved tabs | Open tabs and their query text are saved in `workspace.json` in the data folder, so values typed into filters are stored there in plain text, as the backups store documents. Connection strings never are. |
| Files | Exports and saved queries are written only where you choose in a Save dialog, and query files are read only from a file you pick or from the recent list. The page never names a file path itself. Exports and query files are plain text. |
| Writes | Previewed, confirmed, backed up and undoable. Destructive operations such as dropping collections are not available at all. See [Editing data](user-guide.md#editing-data). |

## Updates

The installed app downloads updates from this repository's [GitHub Releases](../../../releases) over HTTPS. Each download is checked against the SHA-512 hash published with the release before it's installed. The installer isn't code-signed, so updates are trusted on the basis of the GitHub repository they come from.

## Light on shared databases

Aye-aye is meant to be safe to point at a database other applications depend on:

- Every read is stopped by the server after 15 seconds, and pages are capped at 200 documents.
- At most 5 connections, closed after 60 seconds idle.
- Nothing polls or refreshes on its own. Exact counts of a filter only run when you click **Count**.
- Exports only run when you click **Export**. Exporting every match reads in batches of 500, is capped at 50,000 documents and 60 seconds of server time, and stops at once when cancelled.
- Tabs restored from the last session don't run until you click **Run**, so starting the app doesn't touch any database.
- Field samples used for autocomplete are cached for 5 minutes.
- Connections identify themselves in `db.currentOp()` and the server logs as
  `Aye-aye (local MongoDB query tool) <user>@<computer>`.
