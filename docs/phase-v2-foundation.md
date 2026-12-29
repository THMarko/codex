# FORTH v2 foundation

Local implementation on `forth/v2-foundation` · [Roadmap and acceptance checklist](forth-v2-roadmap.md)

The foundation binds protected API requests to a verified Supabase user. Owner-readable rows use that user's token and RLS. Pages uses the server credential for controlled writes and three private Intervals/export read models. The original owner alone can claim this browser's unscoped legacy data, use the current Intervals server key, or send account invitations. Account changes close outstanding UI requests and reopen the correct local workspace. Multi-user sessions require the updated account protocol so an older cached app cannot open a newly provisioned account.

## Schema and offline behavior

- The 13 baseline SQL files use the corresponding hosted migration versions. All 13 renames preserve the original file bytes. The [audit ledger](forth-v2-audit.md#migration-ledger) records the old and hosted identifiers. A database previously migrated from the old local filenames needs its ledger reconciled against that map before another push.
- `20261226175000_forth_v2_foundation.sql` adds account time zones, versioned workout session envelopes and immutable session revisions with owner RLS. It narrows the existing RLS event-trigger helper's client grants when that helper is installed. The workout write reuses the existing mutation receipts. A matching owner and operation ID replays its original acknowledgement. A stale revision, second active session, or change to a protected field is held for review.
- A workout envelope and its operation are committed together in owner-keyed IndexedDB. The queue keeps the stable operation ID after a lost response, backs off on failures and retains reviewable drafts. Account time zone is stored in Supabase and cached per owner for offline use. Existing calendar and history dates stay in their original representation. Set logging, program snapshots and the mobile Gym Mode UI depend on later phases.

## Enablement and email

| Server setting | Effect |
| --- | --- |
| `FORTH_MULTI_USER_ENABLED` | Defaults off. Enable in isolated staging after checking that Supabase public signup and anonymous sign-ins are disabled and creating authorized test identities. |
| `FORTH_OWNER_USER_ID` | Identifies the original account for legacy browser import, the current Intervals connection, and account invitations. |
| `FORTH_ACCOUNT_ORIGIN` | Exact origin for invitation and recovery. Add its `/account/setup` URL to the Supabase Auth redirect allowlist. |
| `FORTH_STRENGTH_SYNC_ENABLED` | Defaults off. Enables workout envelope sync for authenticated clients. Turning it off leaves pending device work in IndexedDB. |
| `FORTH_INTERVALS_PAUSED` | Pauses the legacy connection's provider requests. Stored activity history is still available to its owner. |

Use the checked-in Supabase invitation and recovery templates. Their one-time tokens travel in URL fragments and are cleared from the browser address bar before the visitor submits the password form. Use the local mail catcher for isolated Auth checks. A hosted pilot for invitees outside the Supabase team requires configured email delivery. Supabase's default SMTP sends only to project team addresses. [Auth email templates](https://supabase.com/docs/guides/auth/auth-email-templates) · [Supabase SMTP limits](https://supabase.com/docs/guides/auth/auth-smtp)

## Migration and release gates

1. Use a separate Supabase project or local Supabase stack and the Pages preview backend bindings. Compare the target's migration ledger and run an upgrade dry run. Record baseline account and record counts and restore the staging backup before enabling new accounts.
2. Apply the additive migration to staging ahead of the Pages bundle. Verify two actual Auth accounts through sign-in, invitation, password recovery, sign-out and refresh. Confirm preview email redirect configuration, actual delivery and direct PostgREST/RPC permissions. Test the original provider link in its authorized test environment.
3. Run the offline and retry sequence on a real iPhone Home Screen PWA before release. Keep the fixture records used for the cross-account test synthetic. Track unresolved platform behavior in the roadmap.
4. An application rollback keeps the additive schema, database revisions and unattended device queues. Pause v2 sync or provider traffic as needed. If the previous bundle lacks a compatible writer, recover by restoring compatible API handling for queued edits. Use database restoration only after confirming integrity loss and rehearsing replay of legitimate post-backup writes. Production migration, SMTP and publication use the agreed release approvals.

The planned account deletion flow requires an authenticated, explicit user confirmation. Revoke sessions and remove shared visibility before deleting account-scoped data. Rehearse deletion and its effect on references, invitations and retention obligations with a synthetic account before exposing the action.

## Hosted staging evidence

The authorized $0/month **FORTH Staging** project (`oumzezjlnxtsmsdwidwf`) is active in the same Supabase organization. All 16 repository migrations through `20261226181000_forth_training_preferences.sql` were applied there. The stored SQL body fingerprints matched the checkout and the stage ledger now uses the canonical versions. Hosted PostgreSQL passed owner-only preference and workout reads, stale writes, workout replay, group creation and invitation replay, membership visibility and role grants. All hosted fixtures were synthetic and rolled back.

The staging Auth dashboard is accessible. Public signup and anonymous sign-ins are disabled, and email confirmation is enabled. The Cloudflare Preview environment uses the staging Supabase bindings, the replacement staging test owner, and `https://forth-phase-1.forth-9bt.pages.dev` as the account origin. The server key is stored as a Cloudflare secret. The staging Site URL and exact `/account/setup` callback were verified.

Commit `ab2e76c2ecb5b0064a3c528e59ae389a75a95175` passed the build and 105 Node tests and deployed successfully on `forth/phase-1` as [FORTH v2 Preview](https://forth-phase-1.forth-9bt.pages.dev). The live bundle matches the tested local build. The signed-out session endpoint reports the backend configured and recovery enabled. The private preferences endpoint returns HTTP 401 without a session. The Calendar deep link and service worker load. The production deployment still points to `33d10bf421c5d7ab6af98f21640ce4f6ffa028b4` on `main`.

The synthetic staging owner signed in with a password through the regular Preview UI. Marking Reading complete on Today showed a synced status, wrote the staging row only under the test owner, and persisted after reload. Undoing the check-in cleared the saved completion. In Together, the owner created a group and a link, then revoked the invitation. Staging recorded one owner membership, one revoked invitation and zero pending invitations. Cleanup removed the test group and its dependent rows. On one resumed Together page, the list initially showed “Sign in to continue.” Retry loaded the list in the same session. The cause of the initial error remains unconfirmed.

A second synthetic staging account signed in through a separate Chrome Guest profile. The account had no group before accepting the Together link. After accepting, both sessions displayed two members, and each displayed its respective role. The member left through the UI. Staging PostgreSQL confirmed the actual recipient, the departed membership and the active owner membership. The second account's Reading check-in reached only its own staging record. The owner's browser still showed Reading unchecked after a reload. The check-in was undone and the test group was removed.

The project owner also completed the same-profile account switch test in Preview and reported that the Reading check-in stayed with the correct account across sign-out, sign-in and reload.

Using the second staging account's identity under PostgreSQL's `authenticated` role, the staging check returned one own preference and zero foreign preferences with both rows present in a rolled-back transaction. The role had no direct permission to update preferences or workouts or to read the invitation table. The check exercised PostgreSQL grants and row policies.

FORTH Staging uses Mailtrap Email Sandbox as its custom SMTP endpoint. Both checked-in Auth templates were saved in Supabase. Using the regular FORTH Preview, the owner invited a synthetic `example.com` address. The invitation reached the Sandbox, opened the expected Preview callback, and let the recipient set a password and reach Today. The same account requested a password reset, received the recovery message in the Sandbox, and used the link to set a new password. After signing out, the account signed in again with the new password. The synthetic session was signed out after verification. Delivery to public inboxes requires a separate test with the production mail configuration.

The project owner reported that the Today Reading check-in worked in the Preview iPhone Home Screen PWA with airplane mode and Wi-Fi off, survived closing and reopening the app offline, and synced after reconnecting.

Direct PostgREST isolation with live tokens, public-inbox delivery, the original provider flow and the rest of the physical iPhone acceptance matrix remain release gates.

The staging PostgREST endpoint returned HTTP 401 to the request without credentials. The authenticated HTTP test is still open. Automatic approval review rejected transferring disposable account credentials from the browser to the local runner, even in encrypted form. Neither disposable account signed in. Both accounts were removed after the test attempt.

## Local evidence

| Check | Result |
| --- | --- |
| JavaScript, types, build | 102 Node tests pass. TypeScript and the isolated Vite production build pass. Tests include old-client rejection for new accounts, access to the original provider, authenticated preferences and revision conflicts. |
| Database | 160 pgTAP assertions across four SQL files passed in isolated PGlite. A populated baseline archive restored successfully. All 47 pre-existing tables matched after applying the additive migration, and the RLS event trigger stayed enabled with client execution revoked. The dataset was synthetic. |
| Browser | Chromium with a phone viewport ran the production PWA bundle through the real Pages handler and PGlite-backed test adapter. Password sign-in, HttpOnly cookies, time-zone save and owner invitation passed. Both workout operations survived an offline reload. A dropped response replayed with the same ID and produced one session with two revisions. A second account completed password setup and received an empty workout cache and session list. Cross-account replay returned HTTP 409. The Auth provider and email used fixtures. |
| External verification | Hosted staging migration, transactional role checks, two live sessions, cross-account Today isolation, group creation, invitation link acceptance and revocation, and member leave passed. The project owner reported successful same-profile account switching and a physical iPhone offline check-in and reconnect. Hosted account invitation and password recovery passed through the Mailtrap Sandbox. Public-inbox delivery, PostgREST with live sessions and the remaining physical iPhone checks stay open. |

The existing Node runner uses `pnpm test`. The standard Supabase test entry point is `supabase test db` against the isolated local stack. The local Windows verification used the existing PGlite and Chromium tooling because this checkout has no configured full Supabase local runtime.
