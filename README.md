# Catch

A privacy-first desktop app that transcribes lectures into notes and actionable items.

## Team

| Name        | GitHub                                                           | Email                  |
| ----------- | ---------------------------------------------------------------- | ---------------------- |
| Trista Chen | [@trista-chen-29](https://github.com/trista-chen-29)             | trista.chen@sjsu.edu   |
| Kevin Huang | [@NotMyPersonalAccount](https://github.com/NotMyPersonalAccount) | kevin.huang02@sjsu.edu |
| Emily Thach | [@codebyemily](https://github.com/codebyemily)                   | emily.thach01@sjsu.edu |
| Wesley Wong | [@weslayer](https://github.com/weslayer)                         | wesley.wong@sjsu.edu   |

**Advisor:** [Ben Reed](ben.reed@sjsu.edu)

---

## Problem Statement

[2-3 sentences describing the problem you're solving and why it matters]

## Solution

[2-3 sentences describing your solution approach]

### Key Features

- Feature 1
- Feature 2
- Feature 3

---

## Demo

[Link to demo video or GIF]

**Live Demo:** [URL if deployed]

---

## Screenshots

| Feature     | Screenshot                                   |
| ----------- | -------------------------------------------- |
| [Feature 1] | ![Screenshot](docs/screenshots/feature1.png) |
| [Feature 2] | ![Screenshot](docs/screenshots/feature2.png) |

---

## Tech Stack

| Category   | Technology |
| ---------- | ---------- |
| Frontend   |            |
| Backend    |            |
| Database   |            |
| Deployment |            |

---

## Privacy

Catch keeps lecture audio, transcripts and tasks on your computer and asks you
to confirm your professor's permission before every recording. See the
[privacy policy](docs/privacy-policy.md) for what is stored, where, for how
long, and how to delete it.

---

## Getting Started

### Prerequisites

- Node.js 24 (pinned in `.nvmrc`; run `nvm use 24` — Node 22.12+ also works)

### Installation

```bash
# Clone the repository
git clone https://github.com/SJSU-CMPE-195/FA26-CMPE-195A_sr-project-Group-3-Ben-Reed.git catch
cd catch

# Install dependencies from the lockfile
npm ci
```

### Running Locally

```bash
# Development mode
npm run start

```

### Notebook UI preview

The app opens in the issue #2 recording workspace preview with shared sample
transcript, tasks and history, and first-run recording consent. The minimum
supported desktop window is 720 × 600 pixels. See the
[workspace review checklist](docs/workspace-consent.md).

The Electron app includes a notebook dashboard with a sage and cream palette, lined paper, pastel course cards, and a sticky-note to-do list. Use `npm run start` to open it.

You can create sessions, edit and export notes, search and filter by course, add and complete to-dos, and personalize your workspace name in Settings. Notes and to-dos are saved in local browser storage on this device. The initial lectures and tasks are labeled sample content. Audio recording, transcription, and automatic task extraction are not connected yet.

Run `npm run typecheck` to check TypeScript and `npm run package` to build the desktop application.

### Running Tests

```bash
npm test            # Vitest: *.test.ts in node, *.test.tsx in happy-dom
npm run typecheck   # tsc --noEmit, includes tests
```

Tests need no microphone, Electron window or model download. Component tests can use `createMockApi()` from `src/shared/mock-api.ts` in place of `window.api`.

### Continuous Integration

`.github/workflows/ci.yml` runs `npm ci`, `npm test`, `npm run typecheck` and `npm run package` on pushes to `main` and on every pull request. Any failing step fails the run. To make it a merge gate, add the **`check`** status to `main`'s branch protection rules.

### Shared contracts

`src/shared/contracts.ts` defines recordings, tasks, preferences, diagnostics and transcription types as zod schemas; `src/shared/api.ts` defines `window.api` and its IPC channels. Main must validate every IPC payload with these schemas, and every API call resolves to `{ ok, value } | { ok, error: { code, message } }` rather than throwing.

---

## API Reference

<details>
<summary>Click to expand API endpoints</summary>

| Method | Endpoint            | Description         |
| ------ | ------------------- | ------------------- |
| GET    | `/api/resource`     | Get all resources   |
| GET    | `/api/resource/:id` | Get resource by ID  |
| POST   | `/api/resource`     | Create new resource |
| PUT    | `/api/resource/:id` | Update resource     |
| DELETE | `/api/resource/:id` | Delete resource     |

</details>

---

## Project Structure

```
.
├── [folder]/           # Description
├── src/                # Source code files
├── tests/              # Test files
├── docs/               # Documentation files
└── README.md
```

---

## Contributing

1. Create a feature branch (`git checkout -b feature/amazing-feature`)
2. Commit your changes (`git commit -m 'Add amazing feature'`)
3. Push to the branch (`git push origin feature/amazing-feature`)
4. Open a Pull Request

### Branch Naming

- `feature/` - New features
- `fix/` - Bug fixes
- `docs/` - Documentation updates
- `refactor/` - Code refactoring

### Commit Messages

Use clear, descriptive commit messages:

- `Add user authentication endpoint`
- `Fix database connection timeout issue`
- `Update README with setup instructions`

---

## Acknowledgments

- [Resource/Library/Person]
- [Resource/Library/Person]

---

## License

This project is licensed under the <FILL IN> License - see the [LICENSE](LICENSE) file for details.

---

_CMPE 195A/B - Senior Design Project | San José State University_
