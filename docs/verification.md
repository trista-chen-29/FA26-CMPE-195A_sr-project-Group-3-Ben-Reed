# Verification evidence

This log records commands that were actually run for issue #15. It does not
turn mocked or packaging checks into product-feature evidence.

## October 17, 2026 - documentation baseline

Environment:

- macOS 26.6.2
- arm64
- Node.js 24.13.0
- npm 11.6.2

Working-tree checks:

- `npm run lint`: passed; oxlint and oxfmt reported no errors.
- `npm test`: passed; 5 test files and 21 tests.
- `npm run typecheck`: passed.
- `npm run package`: passed for `darwin/arm64`.
- `npm run make`: passed and created
  `catch-darwin-arm64-1.0.0.zip` (127,215,111 bytes; about 127 MB).

Manual checks:

- `npm start` opened the Electron notebook. The synthetic dashboard, editable
  session, disabled recording area, transcript placeholder, and to-do view all
  rendered. The three current screenshots and animated walkthrough were
  captured from that run.
- The packaged app launched from the generated `.app` bundle and rendered the
  notebook from its packaged `app.asar` resources.
- `codesign -dv --verbose=4` reported an ad-hoc signature and no team
  identifier. This is not a Developer ID distribution signature.
- `spctl -a -vv --type execute` did not provide a successful Gatekeeper
  assessment; no notarization evidence exists.

Fresh-copy validation:

- A local clean clone was overlaid only with this branch's documentation/media
  changes, with no copied `node_modules` or `out` directory.
- `npm ci` completed using the pinned Node.js 24.13.0 and npm 11.6.2.
- `npm run lint`, `npm test` (21 tests), `npm run typecheck`, and
  `npm run package` all passed in that isolated copy.

Dependency-audit observation:

- `npm ci` reported 9 known vulnerabilities (7 high and 2 critical) in the
  complete dependency tree.
- `npm audit --omit=dev` reported 7 high-severity transitive findings through
  the direct `shadcn` CLI package and its globbing/code-generation
  dependencies. No package was changed automatically: dependency changes need
  separate team review and are outside this documentation-only PR.

Not verified by this documentation work:

- real microphone capture or release;
- SQLite/audio persistence or recording deletion;
- any Whisper download, cache, WebGPU/WASM inference, or quality result;
- a 75-minute recording/transcription run;
- Developer ID signed/notarized macOS or signed Windows installers;
- installation on Windows or a Linux desktop.

Those checks remain with issues #3-#5 and #11-#14. Future evidence should state
the date, OS/architecture, artifact/model/backend, test duration, result, and
limitations without including private file paths or lecture content.
