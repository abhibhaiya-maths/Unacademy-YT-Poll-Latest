# Unacademy YT Poll (PollVerse) - admin-controlled edition

This is the **admin-controlled** version (login + licences). It keeps the original app name and id, so installing it
replaces the older no-login version on a computer (uninstall the old one first to be clean).

Desktop app (Electron + React + TypeScript) for running live YouTube-chat polls in a class.
The teacher pastes a YouTube Live link; students answer in chat (A/B/C/D, multi-select, True/False, integer);
the app shows live results, a Top-10 board and an Overall class leaderboard. Built for touch (smart boards).

Access is owner-controlled: teachers sign in with a username + password, and the owner manages
accounts, monthly renewal and suspension from a private web admin panel.

## What is where

| Part | Folder | Runs on |
|---|---|---|
| Poll engine, chat watcher, login + licence logic (pure TypeScript, unit-tested) | `src/core/` | inside the app |
| Electron main process (windows, security, login wiring) | `src/main/` | teacher's computer |
| UI | `src/renderer/` | teacher's computer |
| Database schema + owner functions | `supabase/001_init.sql`, `002_admin.sql`, `003_single_session.sql` | Supabase (free) |
| Account-management server function | `supabase/functions/admin-users/` | Supabase Edge Function |
| Owner admin web page | `admin/` | Cloudflare (free), static files |
| Secret scanner | `scripts/check-secrets.mjs` | local + CI |
| Windows build | `.github/workflows/build-windows.yml` | GitHub Actions |
| Guides | `docs/` | |

## Develop

```bash
npm install        # first time (creates package-lock.json - commit it)
npm run dev        # run the app
npm test           # unit tests (node --test)
npm run check:secrets
npm run typecheck  # needs the installed dependencies
```

## Build the Windows installer

GitHub -> Actions -> "Build Windows app" -> Run workflow. The `.exe` appears under the run's *Artifacts*.
The workflow runs the secret scan and the tests before building. It does **not** publish anything.

## Documentation

- [Owner guide](docs/OWNER_GUIDE.md) - daily tasks, monthly renewal, backups (Hinglish)
- [Security model](docs/SECURITY.md)
- [Privacy notice](docs/PRIVACY.md)

## Important rules

- No secret key is ever placed in this repo, the app or the admin page. Only the *publishable* key and project URL
  (public by design) appear in `src/main/config.ts` and `admin/index.html`.
- The poll rules (first valid answer per student wins) and the chat-reading method are unchanged by the login work.

## v1.19.13 update
See [UPDATE-v1.19.13.txt](UPDATE-v1.19.13.txt) for class-scoped Hall of Fame, installation, and test instructions.

## v1.20.0 educator analytics
See `UPDATE-v1.20.0.txt` for setup, privacy, data limitations and validation.

## v1.21.0 engagement update
See `UPDATE-v1.21.0.txt` for live participant globe, answer history, touch drag and smart-board verification.

## v1.21.1

See `UPDATE-v1.21.1.txt` for compact content-fit windows, bottom-right anchoring, holographic response globe, installation and validation limits.

## v1.21.2 — ORBIT / Smart-board Edition

See `UPDATE-v1.21.2.txt` for adaptive content-based width, compact broadcast styling, long-name wrapping, installation and validation limits.

## v1.21.3 — Original theme restored

See `UPDATE-v1.21.3.txt`. This release restores the v1.19.12 visual stylesheet and 2-by-2 poll-type tiles, retaining the v1.21.2 functional improvements and only the new-feature/compact-layout CSS needed for them.

## v1.21.4 — Compact layout repair

See `UPDATE-v1.21.4.txt` for the pinned Hall of Fame action and content-fitted answer history.
