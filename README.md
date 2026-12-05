# CDMM

CDMM is a personal planner for study and time tracking. Plan work in the calendar, organize tasks by subject, and record how you actually spend your time.

## What you can do

- Plan your day with calendar blocks, a daily checklist, and notes.
- Prioritize tasks in an Eisenhower matrix. Drag tasks between quadrants on desktop and give them a planned day so they appear in the calendar checklist.
- Set deadlines and reminders, estimate task duration, and track progress.
- Run focus sessions and compare planned time with actual time. Review study time and weekly goals by subject.
- Get reminders as Web Push notifications, on the Android app and widgets, and on a paired Wear OS watch.
- Give spoken or typed commands to the assistant (Russian only; needs an OpenRouter key).
- Export your data as a JSON backup or an `.ics` calendar file, change your password, sign out other devices, or delete your account under Settings → Account.

## Run locally

Use Node.js 24. Install dependencies with `npm ci`, then run each command in its own terminal.

```sh
npm run server:dev
npm run dev
```

Open the address printed by Vite. The API runs on port 5175 by default and stores its SQLite database under `data/`.

Check your changes with `npm run lint`, `npm run build` and `npm test`. CI runs the same three.

## Self-host with Docker

Point your hostname's DNS to your server and set `CDMM_HOST` when starting Docker Compose. Compose builds CDMM locally and Caddy serves it over HTTPS.

```sh
CDMM_HOST=planner.example.org docker compose -f compose.yaml up -d --build
```

The `data/` directory holds the SQLite database, the Web Push key (`vapid.json`) and daily backups. Keep the whole directory when upgrading or moving your instance: without `vapid.json`, every device has to turn notifications on again.

## Configuration

All settings are environment variables and all are optional.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `5173` | Port for the app and API. |
| `HOST` | `0.0.0.0` | Address to listen on. Set `127.0.0.1` when a reverse proxy runs on the same host, so it can't be bypassed. |
| `DATA_DIR` | `./data` | Database, push key and backups. |
| `BACKUP_KEEP` | `7` | Daily backups kept in `DATA_DIR/backups`. `0` turns backups off. |
| `TRUST_PROXY` | auto | Client addresses for rate limiting come from `X-Forwarded-For` only when the connection is from a loopback or private address (your proxy). `0` never trusts the header, `1` always does. |
| `CDMM_CSP` | built in | Replaces the Content-Security-Policy header. `off` removes it. |
| `OPENROUTER_API_KEY` | none | Turns on the assistant, voice input and spoken replies. |
| `CDMM_ASSISTANT_LANGUAGE` | `ru` | Language passed to speech recognition. The assistant's own prompts are Russian. |
| `CDMM_GEMINI_VOICE` | `Kore` | Default voice for spoken replies. |
| `VAPID_SUBJECT` | site origin | Contact for Web Push, such as `mailto:you@example.org`. |

## Backups and restore

CDMM writes a consistent copy of the database to `DATA_DIR/backups/cdmm-YYYY-MM-DD.db` once a day. To restore one, stop CDMM, replace `DATA_DIR/cdmm.db` with the backup (and delete any `cdmm.db-wal` and `cdmm.db-shm` files), then start it again.

Each user can also export a JSON backup from Settings → Account and import it into a new, empty account.
