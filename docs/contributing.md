# Contributor workflow

Catch uses feature-sized GitHub issues with acceptance checklists. Each change
should make one issue, or one clearly identified checklist slice, easier to
review and verify.

## Choose the work

1. Start from an open issue with a priority, acceptance criteria, and one owner.
2. Confirm its dependencies and consolidated/superseded issues. A superseded
   issue is not completed; its requirements moved to the issue that replaced
   it.
3. Name one reviewer before considering the issue complete.
4. Create a new child issue only for a genuinely independent owner or a newly
   discovered blocker. Do not split work merely to increase ticket count.

Contribution balance is evaluated by effort, difficulty, risk, testing, and
review work rather than the number of issues assigned to each teammate.

## Set up a branch

Start from updated `main`:

```bash
git switch main
git pull --ff-only
git switch -c docs/short-description
```

Use `feature/`, `fix/`, `docs/`, or `refactor/` followed by a short descriptive
name. If the team has agreed to owner-prefixed branches for coordinated work,
keep the feature portion specific, for example
`trista/readme-installation-demo`, rather than `trista/my-feature`.

## Develop and test

Read the issue, trace the relevant flow, search existing patterns, and check
history and current official docs before editing. Share the context, approach,
files, risks, and verification plan and obtain human approval as required by
`AGENTS.md`. Changes to contracts, IPC, schema, dependencies, security settings,
or network access need explicit approval.

Install once from the lockfile:

```bash
nvm use 24
npm ci
```

Before requesting review, run:

```bash
npm run lint
npm test
npm run typecheck
npm run package
```

For UI or Electron work, also run `npm start` and exercise the changed flow with
synthetic data. Real-model, 75-minute, microphone, deletion, and platform checks
must identify the machine/OS and limitations; mocked tests cannot substitute for
that evidence.

Format only files you changed:

```bash
npx oxfmt path/to/changed-file.ts
```

Do not reformat unrelated teammate files in a feature PR.

## Privacy and contract rules

- Never commit real recordings, student data, credentials, or secrets.
- Never send audio, transcripts, or tasks off-device.
- Do not add network access, dependencies, IPC channels, database changes, or
  Electron security changes without team approval.
- Reuse `src/shared/contracts.ts` and `CatchApi`; main must validate every IPC
  input. Never expose raw `ipcRenderer`, Node APIs, or arbitrary paths.
- Use synthetic lecture fixtures in screenshots, tests, and demos.

## Pull request expectations

Keep the diff small enough that a reviewer can trace it end to end. The PR body
should contain:

- `Closes #N` only when all remaining acceptance criteria are met, otherwise
  `Part of #N`;
- a plain-language summary of the user-visible change;
- the files/architecture boundaries changed;
- exact automated commands and manual steps run;
- screenshots for visible UI changes;
- real-machine evidence and unresolved limitations;
- explicit follow-ups that remain owned by other issues.

At least one teammate reviews the change. The author resolves comments, keeps
the branch current with `main`, and waits for green CI. Do not merge your own PR.

## Definition of done

An issue is ready to close only when its acceptance checklist is actually
satisfied, directly relevant checks pass, and required OS/model/duration
evidence is recorded. A documentation PR can accurately describe open
dependencies without completing them.
