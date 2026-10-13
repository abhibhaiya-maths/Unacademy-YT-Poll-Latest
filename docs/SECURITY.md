# Security model

## Where authority lives
| Decision | Decided by | Not decided by |
|---|---|---|
| Is this person a real teacher? | Supabase Auth (server) | the app |
| Is the account active / expired / suspended? | `get_my_access()` in the database (server clock) | the teacher's computer clock |
| Who is the owner? | `profiles.role = 'owner'`, checked by `is_owner()` inside every admin function | the admin web page |
| Creating / resetting / deleting accounts | Edge Function `admin-users`, which re-checks `is_owner()` with the caller's own token | the browser |

## What is inside the installed app
Only the project URL and the **publishable** key. These are public by design: what they can do is limited by the
database's row-level security. There is **no** universal password, **no** master key, and **no** secret/service key.
The old local `padhleindia` / `ytpoll` passwords were removed in v1.14.0.

## Database rules (RLS)
- `profiles`: a logged-in user can only `SELECT` their own row. No insert/update/delete from any client.
  A teacher therefore cannot change their own status, role or expiry.
- `audit_log`: no direct access for anyone; append-only (update/delete/truncate are blocked by triggers).
- Every `admin_*` function raises `forbidden` unless the caller is an active owner. Owner accounts cannot be
  suspended, reset or deleted through the panel.

## Licence enforcement
- Re-checked with the server every 2 minutes while the app is open; a suspended/expired account is locked at once
  (chat watcher and poll stop).
- Internet loss: access continues for at most 24 hours, measured as the larger of the monotonic and wall clocks,
  so moving the computer clock backwards does not extend it. Expiry is also estimated from server time + elapsed time.
- The password is asked every time the app opens; nothing is remembered on disk except the last *username*.

## One device per account
`get_my_access()` records the login's own session id (from the signed token) and answers `in_use` to any other session while the
first keeps checking in (every 2 minutes; the claim expires after 5 minutes of silence). The app releases the claim on quit.
Owner accounts are exempt. This stops casual sharing of one login between several people; it is not a defence against someone
who modifies the app itself (the poll logic runs on the teacher's own computer).

## App hardening (Electron)
`contextIsolation`, `sandbox`, no `nodeIntegration`; IPC accepted only from the app's own pages; navigation,
new windows, `<webview>` and all permission requests are denied; single instance; CSV export neutralises
spreadsheet formulas; student names/answers are cleaned and length-limited; chat history delivered when
connecting is never counted as votes.

## Admin web page
Static files only. `_headers` sets a strict Content-Security-Policy (can only talk to the Supabase project),
`X-Frame-Options: DENY`, `no-store`, and `robots.txt` asks search engines to stay out. The owner session lives in
memory only (refresh = sign in again). Keep the page address private.

## Password strength
Minimum 6 characters (owner's choice, so a 6-digit PIN is allowed). Short or shared passwords are guessable by someone who knows a
username; Supabase rate-limits sign-ins, and the app pauses 30 seconds after 5 wrong tries, but a script can talk to Supabase directly.
Impact if a teacher account is guessed: free use of the app for that teacher (no student data is stored in the cloud).
Prefer longer passwords for important accounts and always for the owner.

## What you must still do yourself
1. Use a strong, unique owner password and keep a **second owner account** as a spare (see the Owner guide).
2. Never share the Supabase **database password**, **secret/service key**, or any teacher's password in chat or email.
3. Delete test accounts before real use.
4. Keep Electron reasonably current (see "Known gaps").

## Known gaps / not done yet
- **Electron 31** is old (Electron supports only the latest three major versions). Upgrade is a separate, tested step.
- No auto-update (deferred by the owner); each teacher installs new versions manually.
- Supabase Free has no automatic backups and pauses after 1 week of no activity: see the Owner guide.
- Windows `.exe` is unsigned, so Windows SmartScreen may warn on first run.
- Terms: the Supabase and Cloudflare pricing pages state no restriction on commercial use for the Free plans
  (checked October 2026), but the full terms of service were not reviewed. Re-check before scaling up.


## Auto-update

- The app only READS public release files from the releases repo. No token or secret exists inside the app.
- The publishing token (`RELEASES_TOKEN`) lives only in GitHub Actions secrets, limited to the releases repo (Contents: read/write). Anyone holding it could publish a build that every installed app would trust, so it must never be shared, and should expire yearly.
- The update is checked against the hash in `latest.yml`. The installer is not code-signed yet, so Windows may show an "unknown publisher" notice on the first manual install.
- An update is never installed in the middle of a live poll.
