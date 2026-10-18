# Installation and build guide

This guide documents what can be verified from the current Catch rebuild. It
does not treat a successful source build as proof of a distribution-signed
installer or of the recording/transcription workflow.

## Prerequisites

- Git
- Node.js 24, pinned by `.nvmrc`
- npm, included with Node.js

The current toolchain supports Node.js 22.13.x, 24.x, and 26 or newer. Node.js
23 and 25 are intentionally excluded because Vitest 5 does not support those
odd-numbered release lines. Contributors should use the pinned Node.js 24
release so local and CI results are easier to compare.

If `nvm` is installed:

```bash
nvm install 24
nvm use 24
```

## Install from source

```bash
git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git catch
cd catch
npm ci
```

`npm ci` installs exactly the dependency versions recorded in
`package-lock.json`. It does not download a Whisper model in the current
rebuild because local transcription is not implemented yet.

## Run and verify the project

```bash
npm start          # Electron development mode
npm test           # Vitest suites
npm run typecheck  # TypeScript without emitting files
npm run lint       # oxlint plus oxfmt --check
npm run package    # unpacked app bundle for this host OS
```

The current app opens a synthetic notebook preview. Audio recording,
transcription, SQLite storage, and playback are not connected, so running the
preview does not request microphone permission or prove the pilot workflow.

## Package versus installer

Electron Forge uses two different build stages:

- `npm run package` creates a platform-specific executable bundle in `out/`.
  Electron Forge explicitly notes that this is not a distributable format.
- `npm run make` packages the app and asks the configured maker for this host
  OS to create distributable artifacts in `out/make/`.

See the [Electron Forge CLI documentation](https://www.electronforge.io/cli#build-commands)
for the upstream distinction. The Forge configuration currently lists
Squirrel.Windows, macOS ZIP, Debian, and RPM makers, but configuration alone is
not installation evidence.

## Current platform evidence

Evidence last updated on October 17, 2026:

- **macOS 26.6.2 arm64:** source install, repository checks, an unpacked bundle,
  and the configured 127 MB ZIP distributable were created on this platform.
  The packaged app launched and rendered the notebook. It has only an ad-hoc
  signature, no Developer ID team, and no notarization; a clean-machine install
  has not been independently smoke-tested. See
  [verification evidence](verification.md).
- **Linux:** GitHub Actions runs install, tests, typecheck, and host packaging
  on Ubuntu. A `.deb`/`.rpm` installation and microphone workflow have not been
  smoke-tested on a real Linux desktop.
- **Windows:** no current fresh-install or microphone evidence is recorded.
  Squirrel is configured, but an installer has not been built and tested on a
  Windows machine.

Issue [#14](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/14)
owns the final macOS, Windows, and Linux installer evidence, signing/notarizing
decisions, and real-machine smoke tests.

## Release limitations

- The macOS app is ad-hoc signed, not Developer ID signed or notarized. No
  Windows signing evidence exists. Gatekeeper and Windows reputation checks may
  warn or block users.
- Hardware minimums have not been established. The planned local model needs
  WebGPU when available and a WASM fallback, but neither path has been measured
  in the rebuild.
- A 75-minute recording has not been verified. Do not infer that shared chunk
  contracts prove bounded memory, durable audio, or long-duration inference.
- Transcription quality varies with microphones, background noise, accents,
  overlapping speakers, and specialized vocabulary. No accuracy claim in the
  team report has been validated yet.

## Fresh-clone validation procedure

Before changing this guide to claim support for a platform:

1. Use a clean clone with no existing `node_modules`, `out`, application data,
   or model cache.
2. Record OS version, CPU architecture, Node.js version, and npm version without
   including usernames or private paths.
3. Run `npm ci`, `npm run lint`, `npm test`, `npm run typecheck`, and
   `npm run package`.
4. When issue #14 is ready, run `npm run make`, install the artifact on the same
   OS, launch it, and record artifact type and result.
5. Exercise consent and microphone release with synthetic audio only. When the
   real model is available, record model/backend, first-download behavior,
   cached/offline behavior, duration, and known quality limits.
6. Add the dated evidence to [verification.md](verification.md); do not replace
   an untested status with a general claim.
