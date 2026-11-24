# Installation and build guide

This guide documents what can be verified from the current Catch rebuild. It
does not treat a successful source build as proof of a distribution-signed
installer or of the recording/transcription workflow.

## Prerequisites

- Git
- Node.js 24, pinned by `.nvmrc`
- npm, included with Node.js

`package.json` requires Node.js 22.12 or newer. Contributors should use the
pinned Node.js 24 release so local and CI results are easier to compare.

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
`package-lock.json`. It may download Electron and other dependency artifacts;
the speech model is downloaded by the running app when transcription first
loads it, not by `npm ci`.

## Run and verify the project

```bash
npm start          # Electron development mode
npm test           # Vitest suites
npm run typecheck  # TypeScript without emitting files
npm run lint       # oxlint plus oxfmt --check
npm run package    # unpacked app bundle for this host OS
```

The Electron app opens the recording workspace with real SQLite/audio storage
and local Whisper connected. Opening Catch or accepting its first-run disclosure
does not request microphone access. Start does; obtain permission from everyone
being recorded before using synthetic lecture content for checks.

For transcription, allow the initial Hugging Face model download (approximately
77–206 MB depending on backend/precision). Progress appears in the workspace.
A complete cache supports later offline use. Development and packaged builds
use different origins/caches, so each may require its own download. See
[transcription](transcription.md) for backend details and measurements.

Browser previews without `window.api` use in-memory recording storage and do
not prove restart persistence. They can still access the microphone and model.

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

Build distributables on a suitable machine for the target OS. Forge documents
the additional tools for [Squirrel.Windows](https://www.electronforge.io/config/makers/squirrel.windows),
[Debian](https://www.electronforge.io/config/makers/deb), and
[RPM](https://www.electronforge.io/config/makers/rpm).
Squirrel.Windows shows the `package.json` `author` as the installer's
publisher. Issue #14 owns installer metadata and the platform checks.
`forge.config.mts` now requests a final local ad-hoc
macOS signature and fails packaging if signing or strict signature verification
fails. This requires macOS command-line signing tools, but no certificate or
timestamp-server connection. Notarization is not configured.

### macOS local signing checks

The bundle identifier remains `com.electron.catch`. Forge signs after plist,
fuse and ASAR integrity changes. The main app and general helper receive JIT
and audio-input entitlements, selected by bundle shape rather than product name.
Entitlement paths are relative to `build/macos-signing.ts`, independent of the
directory from which Forge is invoked.

`macSigningOptions('-')` selects local ad-hoc signing without hardened runtime
or timestamp-server access. It does not need the blanket library-validation
exception used by the initial #129 implementation. Passing a certificate
identity to that helper enables identity validation and hardened runtime and
uses the signer's default timestamp behavior. This tests the configuration
policy only; Developer ID signing/notarization still needs a real certificate
and separate verification before distribution.

Renderer, GPU and Plugin helpers retain `@electron/osx-sign`'s per-helper
entitlement defaults. In particular, Plugin retains its upstream unsigned-memory
and library-validation exceptions; those exceptions are not added to the main,
general, Renderer or GPU processes. Electron fuses and renderer sandbox settings
are unchanged.
The OS microphone prompt and Catch's recording consent remain separate gates.

```bash
npm run make
node scripts/verify-macos-package.mjs
# An explicit bundle path can also verify a freshly extracted ZIP:
node scripts/verify-macos-package.mjs /path/to/extracted/catch.app
```

The verifier discovers host macOS packages under `out/`, checks strict bundle
integrity, the local signing mode, microphone usage text and the actual main
and helper entitlements. The `macos-signing` CI job runs it after packaging on
`macos-latest`; Linux CI alone cannot exercise signing. Pure tests cover renamed
apps, different working directories and certificate/local policy selection.
Verify a freshly extracted ZIP as well. A valid signature establishes bundle integrity, not successful
launch, microphone access or Gatekeeper approval. The November 16 local check
verified ZIP-extracted launch, a granted OS microphone request and generated
audio capture/save/playback with mocked inference; see
[verification evidence](verification.md#november-16-2026---local-macos-signing-14).
This does not establish a complete classroom workflow or second-machine install.

Ad-hoc signatures have no Developer ID or stable certificate-backed identity.
Rebuilds may require fresh privacy approval. Distribution signing and
notarization remain #14 work; do not publish this local-test configuration as a
signed/notarized release or disable operating-system security checks to install it.

### Windows installer

Build on Windows x64 with the pinned Node.js 24. Electron Forge 8 refuses to
run on Node.js older than 22.13.

```bash
npm ci
npm run make
```

This creates `out/make/squirrel.windows/x64/catch-1.0.0 Setup.exe`, about
160 MB. Teammates who don't want to build it can download the
`catch-windows-x64-setup` artifact from the `windows-installer` CI job; GitHub
downloads it as a ZIP that contains the setup file.

To install, run `catch-1.0.0 Setup.exe`:

- It installs for the current user only and needs no administrator rights.
  The app goes in `%LOCALAPPDATA%\catch`, with a `Catch Team > catch` Start
  menu shortcut and a desktop shortcut, and opens when installation finishes.
- The installer is not code-signed, so a downloaded copy is expected to show
  "Windows protected your PC". Choose **More info**, then **Run anyway**, only
  for a copy you built or downloaded from this repository's CI. If Smart App
  Control is on, Windows may block unsigned apps with no override.
- Recording needs **Settings > Privacy & security > Microphone** with
  microphone access and "Let desktop apps access your microphone" turned on.
- Recordings, transcripts and tasks are saved in `%APPDATA%\catch`.
  Development runs (`npm start`) use the same folder.

To uninstall, use **Settings > Apps > Installed apps > catch > Uninstall**.
This removes the app, its shortcuts and its Apps entry but keeps
`%APPDATA%\catch`; delete that folder to remove saved lectures. Squirrel
leaves the old app files in `%LOCALAPPDATA%\catch` marked for removal and
deletes them the next time an installer runs.

The app uses the default Electron icon and is built for x64 only.

## Current platform evidence

Evidence is tied to the dated code/machine checks below, not a claim that every
current installer passes:

- **macOS 26.6.2 arm64:** source install, repository checks, an unpacked bundle,
  and the configured 127 MB ZIP distributable were created on this platform.
  The packaged app launched and rendered the notebook. It has only an ad-hoc
  signature, no Developer ID team, and no notarization; a clean-machine install
  has not been independently smoke-tested. See
  [verification evidence](verification.md).
- **Linux:** Ubuntu CI is configured for install, tests, typecheck, and host
  packaging. Fedora microphone release and short real-model WebGPU/WASM,
  packaged/offline checks are documented in [workspace consent](workspace-consent.md)
  and [transcription](transcription.md). Those are not `.deb`/`.rpm` installer
  or 75-minute workflow evidence.
- **Windows 11 Pro x64:** the Squirrel installer was built, installed, launched
  to the first-run disclosure with new empty storage, and uninstalled on the
  build machine. Microphone, recording, transcription, task editing and a
  second-machine install are not yet verified. See
  [verification evidence](verification.md#november-23-2026---windows-installer-14).

Issue [#14](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/14)
owns the final macOS, Windows, and Linux installer evidence, signing/notarizing
decisions, and real-machine smoke tests.

## Release limitations

- The macOS app is ad-hoc signed, not Developer ID signed or notarized. The
  Windows installer is unsigned. Gatekeeper, SmartScreen and Smart App Control
  may warn or block users.
- Hardware minimums have not been established. Whisper uses WebGPU when usable,
  a split GPU/WASM backend on Intel, or WASM fallback. Short Fedora measurements
  are in [transcription](transcription.md); they are not hardware minimums.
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
5. Exercise consent and microphone release with synthetic audio only. For the
   real model, record model/backend, first-download behavior,
   cached/offline behavior, duration, and known quality limits.
6. Add the dated evidence to [verification.md](verification.md); do not replace
   an untested status with a general claim.
