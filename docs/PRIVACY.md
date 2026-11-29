# Privacy notice (what the app stores)

**Stored in the cloud (Supabase):** for each teacher - username, account status, expiry date, creation date, last
sign-in time, and an audit entry for each owner action (who changed what, when).
Passwords are stored only as salted hashes by Supabase Auth; the owner cannot read them.

**Not stored in the cloud:** live chat messages, student names/ids, poll answers, scores, leaderboards.
These exist only in the app's memory while the app is open and disappear when it closes. CSV files the teacher
saves stay on that teacher's computer.

**Stored on the teacher's computer:** the last username typed (to pre-fill the sign-in box). Nothing else.

**Data read from YouTube:** only the public live-chat messages of the link the teacher pastes.

Cloud history of past classes is intentionally not built; if added later, only summaries will be stored.

## Current version clarification (1.21.0)
Class-wise Hall of Fame summary records (including learner display names/identifiers and aggregate scores) are stored locally and synced to the teacher account via the existing Hall of Fame service. Educator analytics are stored locally. The new per-poll answer change timeline and participant avatar references are held in memory only, cleared at the next poll/reset, and are not added to cloud sync or CSV. Public avatar thumbnails, if available, are loaded from the restricted YouTube image CDN; missing photos use initials. During a live poll only respondent display names, thumbnail references and local sequence numbers are displayed by the globe, not answers or correctness. Educators should use names/photos in accordance with their classroom privacy policy.
