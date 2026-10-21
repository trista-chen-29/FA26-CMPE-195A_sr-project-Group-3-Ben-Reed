# Catch privacy policy

_Last updated: October 21, 2026. Applies to the Catch classroom pilot._

Catch records a lecture on your computer, transcribes it on your computer,
and keeps the results on your computer. This page explains what Catch saves,
where, who can see it, how long it stays, and how to delete it. It describes
how the app behaves; it is not legal advice.

## Before you record

You need your professor's permission to record a class. Before every
recording, Catch asks you to tick:

> I confirm that the professor has given permission for this lecture to be
> recorded.

Recording cannot start until you do. Catch asks every time, even if your
professor allowed recording for the whole semester. Catch does not remember
the answer.

At SJSU, University Policy S12-7 says you must get your instructor's
permission to record a class. The permission can be spoken or written and can
cover one class or the whole semester. Recordings are for your own private
study: you may not share or post them. If classmates or guests take part and
may be on the recording, S12-7 says their permission should be obtained as
well.

## What Catch saves

| What                         | When                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------- |
| Lecture audio                | While you record, saved in pieces as it is captured                           |
| Lecture title, date and time | When you stop recording                                                       |
| Transcript                   | After Catch transcribes the audio                                             |
| Tasks and deadlines          | When Catch finds them in the transcript or you add them (coming in an update) |
| Notebook notes and to-dos    | When you type them in **My notebook**                                         |
| Workspace name               | The name you enter in **Settings**, shown as "your name's workspace"          |
| Settings                     | Your consent choice and the **Live captions** setting                         |
| Speech model                 | Downloaded once, the first time Catch transcribes or shows live captions      |

Catch has no accounts and collects no email addresses, analytics or usage
statistics. The only name it keeps is the workspace name you enter, which
stays on your computer with your notebook and is never sent anywhere.

## Where it is stored

Everything stays in Catch's app-data folder on your computer:

| System  | Folder                                          |
| ------- | ----------------------------------------------- |
| Windows | `%APPDATA%\catch`                               |
| macOS   | `~/Library/Application Support/catch`           |
| Linux   | `~/.config/catch` (or `$XDG_CONFIG_HOME/catch`) |

Inside it, `catch.sqlite` holds titles, transcripts, tasks and settings, and
`recordings/` holds the audio files (`.webm`, `.ogg` or `.m4a`). A file ending
in `.partial` is a recording still in progress, or one that was interrupted
by a crash. Notebook notes, the workspace name and the downloaded speech model
are kept in the same folder.

## What leaves your computer

Audio, transcripts, tasks and notes never leave your computer. Transcription
runs on your computer.

Catch may download two kinds of files. Both only receive files; neither sends
anything about your lectures:

- **The speech model** (`onnx-community/whisper-base.en`), from the Hugging
  Face Hub, the first time Catch transcribes or shows live captions. After
  that, transcription works offline.
- **Spell-check dictionaries.** Electron, the framework Catch is built on, has
  a spell checker that may download dictionary files for your language from a
  Google server on Windows and Linux. Electron's documentation says the spell
  checker does not send what you type. In our Windows test, no dictionary was
  downloaded.

## How it is protected

- Catch's window cannot read files on its own. It can only ask the part of
  Catch that manages storage for a short, fixed list of actions, such as
  "save this audio" or "list my recordings".
- Catch can use the microphone only after you start a recording and confirm
  your professor's permission. It never asks for the camera or other devices.
- Catch does **not** encrypt your files. Anyone who can sign in to your
  computer account, or who has administrator access to the computer, can open
  them. Turn on your system's disk encryption (BitLocker, FileVault or LUKS)
  and use a password on your account.

## Who can access it

Only people with access to your computer account. Backup or sync tools that
copy your user folder may also copy Catch's folder; copies they make are not
removed when you delete something in Catch.

## How long it is kept

Catch keeps every recording, transcript and task until you delete it. It
never deletes anything on its own and has no expiry date.

If Catch or your computer crashes during a recording, a `.partial` file with
the audio so far may stay in `recordings/`. Catch can't recover these yet
(recovery is planned in #10), so they stay there until you delete the folder.

**Uninstalling Catch does not delete your data.** On Windows, we tested this:
after uninstalling, the whole app-data folder, including recordings and the
database, was still there. On macOS and Linux, moving the app to the Trash or
removing the package does not touch your home folder either.

## How to delete your data

**Delete one lecture:** a History control that permanently removes a
lecture's audio, transcript and tasks is coming in an update. Until then, do
not delete single audio files by hand: the transcript and tasks stay in the
database.

**Delete everything:** quit Catch, then delete its app-data folder. This
removes all recordings, transcripts, tasks, notebook notes, the workspace
name, settings and the speech model.

- **Windows:** press Win+R, type `%APPDATA%`, press Enter, and delete the
  `catch` folder.
- **macOS:** in Finder, choose **Go → Go to Folder**, enter
  `~/Library/Application Support`, and move `catch` to the Trash.
- **Linux:** delete `~/.config/catch`. If you set `XDG_CONFIG_HOME`, also
  delete `$XDG_CONFIG_HOME/catch`.

Then empty the Recycle Bin or Trash. To remove Catch completely, also
uninstall the app.

Notes you export from **My notebook** are saved as `.txt` files wherever you
choose. They are yours to manage: deleting Catch's folder does not remove
them.

## Changes to this policy

We update this page when Catch changes how it handles your data, for example
when the deletion control or opt-in calendar export arrives. The date at the
top shows the latest version.

## Questions

Contact the Catch team through the project repository's issue tracker. Don't
include recordings, transcripts or other lecture content in an issue.

---

## Where this policy comes from

This section is for the team: keep each statement above tied to its source,
and update the policy when a source changes.

| Policy section            | Derived from                                                                                                                                                                                                                                          |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Before you record         | [#86](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/86) (checkbox wording); `src/workspace/permission-dialog.tsx` and `start()` in `src/workspace/recording-workspace.tsx`; SJSU policy below                    |
| What Catch saves          | `src/shared/contracts.ts` (`Recording`, `Task`, `Preferences`); [storage.md](storage.md) (schema); notebook key `catch-notebook-v1` in `src/app.tsx` (notes, to-dos and workspace `name`); task extraction and editing still open in #8 and #12       |
| Where it is stored        | [storage.md](storage.md) and `src/main/storage/paths.ts`; `app.getPath('userData')` in `src/main.ts`; product name `catch` in `package.json`; Electron `appData` defaults (below)                                                                     |
| What leaves your computer | [transcription.md](transcription.md) (model download, Cache API, bundled ONNX runtime, offline check); `env.allowLocalModels = false` in `src/transcription/whisper.worker.ts`; Electron spellchecker docs (below)                                    |
| How it is protected       | [storage.md](storage.md) (renderer boundary, validated IPC, sandbox); `src/preload.ts` and `src/shared/api.ts`; `src/main/permissions.ts` (audio-only permission handler); [workspace-consent.md](workspace-consent.md) (microphone lifecycle)        |
| How long it is kept       | `RecordingStatus` comment in `src/shared/contracts.ts` (`.partial` files left by a crash; recovery not built yet, planned in #10); Windows uninstall check (below)                                                                                    |
| How to delete your data   | `deleteRecording` in `src/shared/api.ts` and `src/main/storage/store.ts`; in-app control tracked in [#11](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/11); **Export notes** (`.txt` download) in `src/app.tsx` |
| Policy structure          | Apple App Review Guideline 5.1.1(i): what is collected and how, all uses, third parties, retention and deletion, and how to request deletion                                                                                                          |

External sources:

- SJSU [University Policy S12-7](https://gcp-web.sjsu.edu/senate/docs/S12-7.pdf),
  "Consent for Recording of Class and Public Sharing of Instructor Material",
  read in full on October 21, 2026: students "must obtain the instructor's
  permission"; permission may be written or oral and for the semester or
  class by class; recordings are for "private, study purposes only"; and
  where students or guests may be on the recording, "permission of those
  students or guests should be obtained as well".
- Electron [`app.getPath`](https://www.electronjs.org/docs/latest/api/app)
  (`appData` per platform, `userData` = `appData` + app name) and the
  [spellchecker](https://www.electronjs.org/docs/latest/tutorial/spellchecker)
  (Hunspell dictionaries downloaded from a Google CDN on Windows and Linux).
- Squirrel.Windows
  [install process](https://github.com/Squirrel/Squirrel.Windows/blob/develop/docs/using/install-process.md)
  (installs to `%LOCALAPPDATA%`, separate from `%APPDATA%`).
- Apple App Review Guideline 5.1.1, as quoted by
  [iubenda](https://www.iubenda.com/en/help/401-privacy-policy-for-ios-and-macos-apps).

Evidence recorded on October 21, 2026, on Windows 11:

- **Uninstall:** a Squirrel installer built from this branch (with a
  temporary `author` field: Squirrel fails with "Authors is required" without
  one, which is #14's to fix) installed to
  `%LOCALAPPDATA%\catch`, and the app created `catch.sqlite` and
  `recordings/` in `%APPDATA%\catch`. After `Update.exe --uninstall` (exit 0)
  the shortcuts and uninstall entry were gone, and `%APPDATA%\catch` still
  held the database, a synthetic file in `recordings/` and older profile data.
  `%LOCALAPPDATA%\catch` was left marked `.dead` for Squirrel to remove.
  macOS and Linux uninstall behaviour is not verified.
- **Spellchecker:** typing misspelled words into a text field in `npm start`
  created no `Dictionaries` folder in the app-data folder, so no dictionary
  download happened on Windows. Linux is not verified; the network audit in
  [#16](https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed/issues/16)
  should confirm all observed traffic.
- **Permission gate:** see the October 21 entry in
  [workspace-consent.md](workspace-consent.md#verification).

Not yet true, and must be updated here when it lands: the in-app deletion
control (#11), the diagnostic log (#10, `catch-diagnostics.log` is reserved
but not written), and opt-in Google Calendar and Tasks exports (P2).
