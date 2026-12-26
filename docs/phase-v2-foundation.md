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

The staging Auth dashboard is accessible. Public signup and anonymous sign-ins are disabled, and email confirmation is enabled. The Cloudflare Preview environment has the staging Supabase bindings, the staging test owner, and `https://forth-phase-1.forth-9bt.pages.dev` as the account origin. The server key is stored as a Cloudflare secret. The staging Site URL and exact `/account/setup` callback were verified. These bindings apply on the next preview deployment. The latest v2 build has only been verified locally.

The approval review rejected deploying a temporary public Edge Function with Auth administration privileges. Browser policy blocked submission to the local one-use verifier. Neither attempt produced a hosted Auth test result. A follow-up database check found zero Auth users, preferences and workout sessions in the isolated project. Hosted password login, invitation and recovery, direct PostgREST requests with live Auth sessions, the original provider flow and a physical iPhone remain release gates.

## Local evidence

| Check | Result |
| --- | --- |
| JavaScript, types, build | 102 Node tests pass. TypeScript and the isolated Vite production build pass. Tests include old-client rejection for new accounts, access to the original provider, authenticated preferences and revision conflicts. |
| Database | 160 pgTAP assertions across four SQL files passed in isolated PGlite. A populated baseline archive restored successfully. All 47 pre-existing tables matched after applying the additive migration, and the RLS event trigger stayed enabled with client execution revoked. The dataset was synthetic. |
| Browser | Chromium with a phone viewport ran the production PWA bundle through the real Pages handler and PGlite-backed test adapter. Password sign-in, HttpOnly cookies, time-zone save and owner invitation passed. Both workout operations survived an offline reload. A dropped response replayed with the same ID and produced one session with two revisions. A second account completed password setup and received an empty workout cache and session list. Cross-account replay returned HTTP 409. The Auth provider and email used fixtures. |
| External verification | Hosted staging database migration and transactional role checks passed. Actual hosted Auth and email, PostgREST with live sessions, and physical iPhone checks remain open. |

The existing Node runner uses `pnpm test`. The standard Supabase test entry point is `supabase test db` against the isolated local stack. The local Windows verification used the existing PGlite and Chromium tooling because this checkout has no configured full Supabase local runtime.
