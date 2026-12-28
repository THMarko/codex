# FORTH v2 implementation roadmap and checklist

December 2026 · **Foundation and workspace Preview live. Owner sign-in and first hosted workflows verified.** · [Repository audit](forth-v2-audit.md)

The approved v2 specification governs each phase. The implementation extends the existing React/Vite PWA, Cloudflare Pages Functions, Supabase Auth/Postgres and modular FORTH Engine. Each phase ends with passing regressions, acceptance evidence and an updated checklist before the next phase starts. Host integration and production release use separate approval gates.

## Phase 0 – Audit and approval

- [x] Read the complete v2 specification and review the previous product and Engine decisions against the actual checkout.
- [x] Inventory routes, components, local persistence, API entry points, migrations, Auth, provider adapter and hosted configuration.
- [x] Compare the hosted ledger with the repository. Run the existing JavaScript and SQL suites, production build and browser baseline.
- [x] Document release blockers, source and licensing limits, data-preservation steps and the required tests.
- [x] Obtain owner approval to begin Phase 1.

## Phase 1 – Identity, schema and offline foundation

**Depends on** Phase 0 approval. **Covers** v2 §6.5 and §§12–14 foundations. [Local evidence and staging runbook](phase-v2-foundation.md)

- [x] Create the local implementation branch and preserve the existing workout-swipe edits.
- [x] Align the 13 baseline filenames to the verified hosted versions with their contents intact. Rehearse the additive upgrade and restore with synthetic legacy data.
- [x] Implement request-scoped Auth identity, owner-token reads, invite-led provisioning, password recovery/setup, refreshed sessions, and account-aware sign-out. Preserve the original owner and provider link.
- [x] Add owner policies, revision guards, a versioned account time zone, server rollout controls, and the event-trigger grant remediation. Exercise SQL roles and the Pages request paths locally.
- [x] Implement owner-keyed IndexedDB workout envelopes, atomic outbox writes, replay receipts, retry/backoff and explicit conflict review. Verify offline reload and a lost-response retry through Chromium and the database-backed test adapter.
- [x] Restrict legacy Local Storage imports to the verified original owner. Keep the raw and structured records and the existing sync format.
- [x] Create the authorized $0/month Supabase project in the existing organization. Replay the 13 baseline migrations and the foundation, verify their stored SQL fingerprints and canonical versions, and exercise the owner and service roles with rolled-back synthetic fixtures.
- [x] Disable public signup on staging and verify that anonymous sign-ins are disabled and email confirmation is enabled.
- [x] Connect and deploy the v2 Pages preview to the isolated Supabase project. Verify that signed-out clients can open the app and that private preferences require an authenticated session.
- [x] Verify password sign-in for the synthetic staging owner and confirm a Today check-in persists across reload under that owner. Verify the undo against staging.
- [x] Verify a second signed-in staging account in an independent browser profile. Its Today check-in synced only to the member account and remained unchecked in the owner's reloaded browser.
- [x] Verify same-profile account switching in Preview. The owner reported that the Reading check-in stayed with the correct account across sign-out, sign-in and reload.
- [x] Verify staging PostgreSQL role permissions with both staging identities represented in temporary preference rows. The member sees only the member's row and has no direct write grant.
- [x] Configure the approved Mailtrap Email Sandbox SMTP endpoint for staging and install both checked-in Auth templates.
- [x] Verify a hosted invitation and password recovery through the Mailtrap Sandbox. Open both callbacks via the delivered messages, set the passwords and verify a fresh sign-in with the recovered password.
- [ ] Verify public-inbox delivery, direct PostgREST permissions with live sessions, and the original provider flow. Decide hosted password protection within the approved plan before inviting external accounts.

**Acceptance** Existing and newly provisioned test accounts sign in and recover access. Cross-owner API, RPC, cache, preference and pending-queue requests are rejected or isolated. Duplicate retries and competing commits preserve canonical revisions. Upgrade dry run and restore rehearsal preserve every data domain listed below. Existing Node, SQL and browser checks remain green.

## Phase 2 – Navigation, Today, Calendar and Settings

**Depends on** Phase 1 identity and preference contracts. **Covers** §§1–3 and §§11.1–11.2.

- [x] Route Today, Training, Progress and Together through a four-link phone pill and desktop sidebar. Give Calendar a full-page route, preserve legacy aliases, and restore scroll position and the Calendar date on Back, Forward and reload. Use the existing logo, sport colors and reduced-motion treatment.
- [x] Use a shared viewport, pointer and orientation policy for existing planning actions. Exercise mobile and desktop controls and resize from one mode to the other. Authorization remains tied to the verified user.
- [x] Assemble Today with greeting, weekly Calendar preview, Next Workout, sourced health metrics, habits, supplements, weekly activity and consistency. Add a mobile-only editor for order, visibility and reset. Restore access to hidden habits and supplements from Settings shortcuts and keep Calendar reachable from Training.
- [x] Reuse the ISO week Calendar with labeled completed, planned, skipped, partial and unconfirmed statuses. Count a matched activity once. Show measured partials only for comparable timed sessions, using the lower bound of the prescribed duration. Bound Calendar workout history to one year. Show recurring folk dance in Calendar and retain the prior-day running constraint.
- [x] Move check-ins into Today and make completion reversible in place. Keep archived supplement definitions and historical reminder times. Preserve desktop event scheduling and minute-level supplement reminders, with mobile view, check-in, allowed skip and completed-session corrections.
- [x] Add searchable Settings and invite-only onboarding with account-scoped sport, focus, experience and preset preferences. Keep mobile tile setup optional. Add the private Together group and invitation lifecycle starter. Program sharing, League and the Engine's use of the preferred preset remain in their later phases.
- [x] Verify group and invitation link creation and revocation through the hosted Preview as the staging owner. Confirm the database state and remove only the synthetic group and its dependent rows.
- [x] Verify invitation review, acceptance, owner/member roles, and member leave in two independently signed-in staging sessions. Confirm the invitation recipient and membership state in staging PostgreSQL.
- [ ] Investigate the transient Together sign-in message observed on resume if reproducible.
- [x] Run the Today check-in offline smoke test in the Preview iPhone Home Screen PWA. The project owner reported that the check-in survived an offline close and reopen and synced on reconnect.
- [ ] Connect production-backed Engine evidence for Recovery and the FORTH Score and verify the approved Score appearance on a real device. Today reads existing snapshots and displays unavailable readings without manufacturing values. Complete the physical iPhone matrix and exercise provider-backed data through the hosted preview. Gym Start/Resume, the full-page Gym route and its active-draft recovery are tracked in Phase 3.

The workspace SQL migrations are `20261226180000_forth_together_groups.sql` and `20261226181000_forth_training_preferences.sql`. Supabase staging matches the repository through all 16 migration versions. Hosted PostgreSQL passed group membership and one-time invitation checks, revisioned preferences, client grant checks and account isolation. Synthetic fixtures were rolled back.

The local suite passed 105 Node tests, 190 pgTAP assertions, TypeScript and the Vite build. Chromium exercised the production bundle at 320 and 390 pixels, in phone landscape, at a 768-pixel tablet viewport, and at 1440 pixels on desktop. The test covered touch swipe, scroll and date restoration, settings search and focus, mobile tile changes, desktop scheduling, an offline Calendar deep link and workout recovery after a dropped acknowledgement. Two synthetic accounts completed a password setup, onboarding, a one-time group invite and leave, and an account isolation check. The local adapter used fixture Auth and the real Pages handler and PGlite database. A foreground revalidation retry now recovers queues when the offline shell misses the initial reconnect session check.

**Acceptance** Verify primary navigation and deep links, Back context, keyboard and reduced motion, mobile tile sync/reset, editable desktop schedules, and completed/undo list behavior. Assert the exact device action matrix, including desktop planning and mobile live entry as those flows become available. Use synthetic user records to cover mobile, desktop, tablet, rotation and resize.

## Phase 3 – Strength catalog, programs and mobile Gym Mode

**Depends on** Phase 1 session/outbox contracts, Phase 2 routes and verified catalog licensing. **Covers** §§4–6, with adaptation in Phase 4.

- [x] Add an offline text catalog to Training with versioned licensed content, stable source IDs, instructions, English aliases, combined filters and pagination. The import and provenance are documented in [Exercise catalog](exercise-catalog.md).
- [x] Provide static front and back muscle maps for every catalog exercise, with separate primary and secondary highlights. Keep exercise IDs and instructions stable. The latest owner direction specifies muscle maps in place of exercise animations and videos.
- [x] Deploy the muscle-map build to the `forth/phase-1` Preview and verify the live asset and Auth configuration.
- [ ] Exercise the new map in a signed-in hosted Preview on the owner's iPhone.
- [x] Implement private custom exercise creation, editing, archiving, measurement selection and generated muscle maps. Add editable Home, Jungle and custom gym profiles, current gym, equipment and weight increments, and confirmed-equipment filtering in Training.
- [x] Apply the strength workspace migration to staging before publishing the matching Preview bundle. Verify the deployed catalog controls, Gym Profiles, signed-in sync status, and unauthenticated rejection on the strength endpoint.
- [x] Verify phone-to-laptop sync for a custom exercise, its muscle map, and a gym profile with equipment. The project owner reported that both records appeared in the same staging account on the laptop.
- [x] Verify that a second independently signed-in staging account cannot see the first account’s custom exercises or gym profiles in Preview. The project owner reported that the saved records did not appear in the second account.
- [ ] Add built-in movement classification and measurement modes, Favorites, Recent, alternatives and gear-aware substitution. Capture immutable exercise and gym snapshots when programs and workout sessions reference them.
- [x] Build the desktop Manual Builder with ordered days and exercises from the catalog and private library. Save immutable prescriptions with source ID, name, equipment, measurement, priority, set type, targets and rest. Show saved programs and revision history on desktop and mobile. Store drafts per account in the browser and keep the same operation ID when retrying a save. Drafts require an explicit save to publish to the account.
- [x] Apply the additive program migration `20261227163815_forth_strength_programs.sql` to FORTH Staging. Confirm that RLS is enabled and the authenticated role cannot execute the write RPC.
- [x] Deploy the program builder to the `forth/phase-1` Preview at `72008a27c9f725a95203f02908c73ae02d78aacc`. The production deployment is still `33d10bf421c5d7ab6af98f21640ce4f6ffa028b4`. If the release needs a rollback, revert its commit on `forth/phase-1` and retain the additive table and its saved versions.
- [x] Verify hosted authenticated saves, version history, reload, and read-only display at a signed-in 390 px Chrome viewport. The staging database has exactly two revisions of the synthetic program, with a 75-second rest in the first and a 90-second rest in the second. A second signed-in account saw no saved programs. The signed-out endpoint returned HTTP 401 with private, no-store caching.
- [x] Add a regression check for a stylesheet URL that returns the SPA HTML. Reject the invalid precache, recover a poisoned asset with a fresh network request, and confirm the corrected stylesheet remains usable offline.
- [x] Verify the saved program on a physical iPhone. The owner confirmed that the staging test program appeared.
- [x] Add account-scoped selection of an immutable program version and display its next workout in Training. Keep the next workout independent of calendar dates and retain the same workout when it still exists in an explicitly adopted revision. Verify the database migration with a rolled-back staging transaction covering owner isolation and concurrent selection conflicts.
- [x] Apply the rotation migration `20261227165939_forth_strength_rotation.sql` to staging and release the next-workout view to Preview in commit `7497dc0de3c2154758c32854fdc3b513eb336b99`. Verify authenticated activation of version 2, retention on reload, and display at a 390 px Chrome viewport.
- [ ] Verify the next-workout view on a physical phone.
- [x] Add offline Finish workout and an account-scoped rotation result. Qualify only when every exercise is marked complete, every primary exercise has a non-warm-up set, and the original rotation generation is still current. Log partial workouts without moving the rotation. Verify atomic rotation advancement, duplicate receipts, stale generations and account isolation in a rolled-back staging transaction. Verify offline finish, reload, reconnection and the next-day display at 390 px with the local fixture.
- [x] Release Finish workout to Preview with staging migration `20261227223349_forth_finish_gym_workout.sql` and hotfix `d56cb07a0df6a556302f66b4996c53795b634870`. Verify that the queued exercise completion and finish survive the original PostgREST error, then sync and advance the separate two-day QA program from Push QA to Pull QA exactly once. Confirm the existing physical-iPhone test workout retains its three sets.
- [x] Verify Finish workout from a newly started workout on a physical iPhone. The owner reported the test worked. The two-day hosted QA independently verified a single rotation advance. Sessions started before the migration can be saved without automatic advancement because they lack a captured rotation generation.
- [ ] Add multiple general and exercise-specific goals with priorities, targets or continuous improvement, and accessory assignment. Support approved manual rotation changes, alternatives and corrections. A Skip retains the rotation pointer by default.
- [x] Add planned Start and Resume with a dedicated Gym route. Preserve program version, day, prescriptions, start time, timezone and current gym identity in the owner-scoped workout store and its outbox. Verify at 390 px with a synthetic account, exercise prescription, refresh on the Gym route, Resume priority, prevention of a second start in the UI, and discard. The staging SQL transaction verified idempotency, cross-owner rejection, concurrent-start conflict, discard, and compatibility with an older receipt.
- [x] Release planned Start and Resume to Preview in `64106e1b09b926d68e631d136a1420810bfb107e` after applying staging migration `20261227215117_forth_gym_workout_snapshot.sql`. Verify a signed-in 390 px start and reload, Resume priority, and exactly one active revision with the expected program version and exercise saved in staging.
- [x] Verify the same active workout on a physical iPhone, including an offline reopen after the initial online load. The owner reported that the test worked.
- [ ] Add alternative/template and freestyle start, gym selection and equipment snapshots, a skippable check-in, and explicit resolution of conflicting starts while preserving both devices' drafts.
- [x] Implement mobile actual set entry and Done/Next for programmed sets. Use the prescription measurement, keep actuals separate from targets, show the saved entries, and restore the next unfinished set after reload. Append a single set through the existing revisioned outbox and reject a duplicate set slot without overwriting it. At 390 px, record three sets during a simulated sync outage, reload between sets, reconnect, drop the first set acknowledgement and verify three exact server entries. A rolled-back staging transaction also verified old receipts, stale revisions and owner isolation.
- [x] Release set logging to Preview in `1460e30197be1d86131b44aef0a34e2ecce46fa4` after applying staging migration `20261227220616_forth_gym_sets.sql`. Resume the pre-upgrade test workout, log one set, reload and verify the next set in the UI and one actual set in PostgreSQL. Retain that abandoned test session and prepare a new empty three-set workout for the physical iPhone.
- [x] Add optional extra sets for a selected exercise and set group, before or after the planned sets. Keep extras separate from the prescription and its completion, and restore them after a reload. Verify at 390 px and cover the extra-set validation and API round trip.
- [x] Verify the physical iPhone offline log, reopen, and sync. The owner confirmed that three sets survived the offline reopen. Keeping the Preview in the foreground after reconnect completed the sync. Staging recorded exactly three sets at revision 4, with actual reps 13, 15 and 16.
- [x] Add a reversible Exercise complete checkbox. The current exercise stays open after its planned sets until the user checks it, and the user can check it early without generating missing sets. Verify early completion, reopening, two extras, reload, immutable actuals, and idempotent sync.
- [x] Release extra sets and exercise completion to Preview in commit `39ee11acd5703beed4bc88b9b5590e05881ec2d1` with migration `20261227222406_forth_gym_exercise_completion.sql`. Verify the checkbox and extra-set form on the existing signed-in session and confirm its three prior actual sets remain visible.
- [x] Add Copy previous set and individual corrections to active gym sessions. Copy the most recent recorded values of the same exercise into editable inputs. Keep a correction at its original set slot and timestamp, with the prior values in revision history. Verify the 390 px input flow, local reload, a rolled-back database replay, conflicting edits and account isolation.
- [x] Release copy and corrections to Preview in `710653fbb9d8828766b9dc800502ac047fc5b5ab` with staging migration `20261228002610_forth_gym_set_corrections.sql`. Verify the hosted Pull QA workout retained two sets after copying and correction, with 8 and 9 reps, the prior 7-rep value in its original revision, and the original timestamp unchanged.
- [x] Verify copy and correction sync on a physical iPhone. The owner reported the workflow works.
- [x] Implement active Gym Mode set skips, restore and exercise swaps. Record skipped slots apart from actuals. Choose a replacement from the catalog or active custom exercises, review its muscle map and select its measurement. Preserve the immutable program version and the identity of previously recorded sets. Only original working sets count toward the current rotation's automatic advancement.
- [x] Apply staging migration `20261228085046_forth_gym_adjustments.sql` before releasing the UI and API together to Preview.
- [x] Release skips and substitutions to Preview at `e054631a2e25cce4df4dae58a2ab12c0296a65a5`. Confirm the styled Gym screen, catalog search and muscle map, then swap and restore Pull QA through the deployed API. Staging confirmed the swap at revision 6, the restored original at revision 7 and all three original sets unchanged. A separate rolled-back staging test covered skip, restore, replay and owner isolation.
- [x] Verify skip, substitution and reopening the Preview on a physical iPhone. The owner reported the workflow works.
- [ ] Verify both adjustments across devices after offline reconnect on a physical iPhone. Retain the additive schema and accepted revisions during a rollback. Once substitutions exist, use a compatibility fix that understands replacement measurements instead of restoring an older API that could misread them.
- [x] Add workout-only exercise reordering in Gym Mode. Move exercises up or down, select an unfinished exercise with Train now and restore the program order. Keep recorded sets and completion flags attached to their original exercise slots.
- [x] Apply staging migration `20261228091739_forth_gym_exercise_order.sql`. Deploy the corresponding UI and API through the Preview branch.
- [ ] Verify exercise-order sync and reload on a physical iPhone.
- [ ] Add post-finish corrections, drop/superset/rest-pause subparts and optional failure. Store timestamped recommendations and add one-tap Completed as recommended. Keep strength logging free of RIR prompts.

Exercise-order verification covered the build, 118 Node tests and a rolled-back PostgreSQL replay of reordered, malformed, repeated and stale mutations. Chromium at 390 px logged an original set, went offline, selected an exercise and moved a third, recorded a second set, reloaded, completed an exercise, reconnected and restored the original order. PostgreSQL retained both sets and the original plan.

Local verification for set skips and swaps covered TypeScript and Vite, 117 Node tests, and a rolled-back PostgreSQL replay with stale-write and account-isolation checks. Chromium at 390 px recorded one original set, went offline, skipped a slot, selected an alternative from the cached library, recorded a set, reloaded, restored the skipped slot and replayed the queued edits into local PostgreSQL on reconnect.
- [x] Add the Gym Mode rest timer with manual start, pause, resume, reset and opt-in automatic start after a saved set. Persist its deadline or paused remainder per account, session and browser. At 390 px verify a pause and running deadline across reload, expiry, a weighted set and a rep-only exercise with optional added load.
- [x] Release the rest timer and optional added load to Preview at `4bf6caacb8ad8aff583b9c8154bb11ae6f0789b7`. Verify a 90-second automatic rest, paused state across reload, a four-second manual expiry, and PostgreSQL storage of a six-rep set with 5 kg added to a rep-only exercise.
- [x] Verify timer recovery after screen lock on a physical iPhone. The owner reported that the test worked.
- [ ] Verify a physical iPhone offline reopen with the rest timer running. Add smart rest estimates, sound, haptics and keep-awake preferences using capabilities and permissions. Finish and correct sessions from Calendar/Progress on allowed devices, preserving snapshots and revisions. Save as Template offline and enable detailed template edits on desktop.

**Manual Builder verification** The local Chrome test covered adding a catalog exercise, setting a rep range and rest, recovering a draft after reload, reordering days, rejecting an empty day and hiding the editor at a 390 px mobile viewport. The staging SQL test ran inside a rolled-back transaction and verified owner and second-account access, version order, immutable rows, idempotent retries, and stale revision handling. The rollback was confirmed in a separate query. The automated API test covers authentication, account binding, the save and history endpoints, and error mapping.

**Acceptance** Complete all Start/Resume paths, every set type, actual versus target, quick controls, session finish and correction. Log 3–5 sets offline, close/reopen, finish, save a template, reconnect and replay the same operations. Confirm one session, the exact sets, correct timer, and one qualified rotation advance. Test simultaneous starts, same-set edits, storage failure, activity swaps, no catalog media, and unrelated account switching.

## Phase 4 – Unified Engine and flexible adaptation

**Depends on** Phase 3 actual session history, program versions and rotation. **Covers** §4 generation and §7.

- [ ] Extend the existing Engine with repeatable strength generation for the AI Generated workflow, supported by goals, equipment, observed load and experience. Serve it through the existing plan/version and review model. Preserve goal-free Endurance Guides and multi-goal, outdoor and pacing decisions. Use one workload/recovery guard for run, strength, dance and other evidence.
- [ ] Keep planning source independent of Manual, Assisted and Adaptive change authority. Migrate prior accepted policy and allow per-feature settings. Implement Previous Performance, smart weight and reps, live conservative adjustments, progressive overload, deload, recovery-aware planning, optimization, smart rest and rotation independently. Use `AUTO`, `REVIEW`, and `BLOCK` with evidence quality, base revision and guard checks. Require preview/diff and approval for major changes. Never make future acceptance a prerequisite to logging actual work.
- [ ] Use comparable exercise/equipment/measurement cohorts with recorded units and confidence. Use repeated evidence for lasting changes and handle new or returning users with a conservative manual start. Preserve original plan snapshots. Account for substitutions, missed intent, partials, freestyle and corrected actuals. Reconcile rotation with actual muscle patterns and eligible completion evidence. Keep insights grounded in dated observations.

**Acceptance** Run deterministic fixture replays with sparse data and a weak day, multiple goals and accessory choices, each feature toggle, Manual/Assisted/Adaptive approval behavior, Prescribed vs Recommended vs Actual, and Push/Pull/Legs skip and freestyle scenarios. Regression-test running plans, Guides, prior-day dance, plan approval, and unchanged historic snapshots.

## Phase 5 – Strength Analytics and correction projections

**Depends on** Phase 3 revised session records and Phase 4 comparability definitions. **Covers** §8.

- [ ] Project exercise history, comparable working sets, volume and set-type counts, PR history, e1RM and confidence from validated actual data. Keep time, distance, bodyweight, assistance and kg convention distinct. Deduplicate drop/rest-pause parts and aggregate paired sessions once. Attribute major and secondary muscle groups by documented method.
- [ ] Maintain versioned, owner-specific projections with a bounded recompute when a session is corrected. Preserve a raw revision trail and invalidate affected charts, Engine inputs and downstream shared projections. Present compact mobile summaries and desktop charts, filters, comparison and tabular detail. Keep Endurance, wellness and existing detail links reachable.

**Acceptance** Check comparable and incompatible measurements, missing and extreme inputs, corrected PRs, date/period boundaries and deterministic recomputation. Test volume rules by set type, usability with no wearable, and the existing personal FORTH Score independently of Growth League.

## Phase 6 – Together and Growth League

**Depends on** Phase 1 multi-user authorization, Phase 3 immutable program/template snapshots and Phase 5 evidence projections. **Covers** §9 and Together settings.

- [x] Implement private group creation, one-time invitation accept/decline/revoke/expiry, member leave and minimal membership read models. Exercise owner and member permissions locally and on staging PostgreSQL.
- [ ] Extend the starter with the full Friends and Group workflow. Gate summary sharing and League participation on separate opt-ins. Restrict raw sets, private custom exercise IDs, sleep, weight, heart rate, GPS, check-ins, health records and credentials to their owner. Remove shared projections and related notifications promptly on revocation or leaving.
- [ ] Support desktop Group Programs and per-participant adoption/revision acceptance. Keep individual overrides, workload and rotation independent. Add explicit summary and template sharing, Use Template and Save a Copy from immutable versions, with private exercise aliases resolved to reusable copies. Keep shared data minimal and permit revocation.
- [ ] Implement weekly and monthly Growth League as independently calculated periods using pre-period versioned personal baselines and goals. Apply bounded improvements, cap adherence at 100% of the agreed rotation and exempt rest days. Ignore wearable data and extra-session volume. Use confidence, deterministic ties and timezone boundaries. With insufficient evidence return Calibrating or Insufficient data. Recompute only affected periods on corrections while preserving audit and formula version. Scope scores to gym Strength actuals.

**Acceptance** Test invitation lifecycle and expiry, shared resource permissions through direct APIs with at least two accounts, copy/adopt/revise and revocation, optional sharing, and individual workout edits. Check absolute-load independence, equivalent relative improvements, rest exemption, cap, insufficient evidence, no wearable, outliers and revised scores. Confirm shared objects contain only approved fields.

## Phase 7 – Integrations, delivery and release hardening

**Depends on** Phases 1–6 for the full release. Provider contract and licensing checks start earlier so access delays are visible. **Covers** §§10–11.3 and release-wide §14 checks.

- [ ] Register and validate Intervals.icu OAuth for per-account opt-in and the exact activity, wellness and calendar scopes. Keep secrets server-side. Keep the original owner's link functional during a rehearsed transition and bind the legacy key exclusively to that verified account while supported by provider terms. Use the established source IDs, import lease and export outbox. Preserve sync-on-open, up to one year of history, and the existing outdoor-run export.
- [ ] Pair actual gym logs and wearable imports by same owner, compatible sport, provider identity and reliable start/duration overlap. Keep ambiguous matches in review. Use actual FORTH sets for gym data and documented wearable metadata for provenance. Count once across Calendar, load, analytics and League. Require explicit review for provider deletion or revocation decisions and handle expired access, empty responses, throttling and duplicate retries.
- [ ] Add opt-in notifications for workout encouragement, shared achievements and optional reminders, with quiet hours, privacy-safe text, event-level deduplication and permission-aware foreground or Web Push behavior. Preserve scheduled supplement reminders and their minute precision. Use existing Postgres jobs with a durable, measured dispatcher. Select its scheduler only after confirming the hosting limits and billing. Keep last delivery, retry and failure status observable without logging private payloads.
- [ ] Validate a real iPhone Home Screen PWA and a Windows desktop against the full acceptance list. Test browser restart, lock and resume, lost connectivity, limited storage, update mid-session, tap/keyboard/safe areas, access expiry and unsupported capabilities. Test a real authorized Intervals connection and outbound run in staging. Record Huawei status for the actual supported device and format.
- [ ] Publish release evidence covering schema and restores, API and policy contracts, device and provider limitations, dataset licenses, Engine and League settings, regressions and exact test results. Share staging results and obtain production release approval. Roll out the smallest cohort first and watch sync receipts, rejected authorization, queue age, import/export errors and readiness.

**Acceptance** Verify the full no-wearable flow and duplicate/manual/provider pairing with two real staging accounts, successful run export, truthful integration statuses, and protected notification delivery. Run the prior regression suites and documented real-device sequence. Confirm rollback works with an active draft and with already acknowledged v2 records.

## Database migration and rollback

| Step | Data handling and verification |
| --- | --- |
| 1. Snapshot | Record the production Pages build/commit, Auth and schema configuration, provider account relationships, migration ledger, and baseline record counts. Take a recoverable, encrypted backup through approved storage. Confirm that Auth identities, referenced Storage, roles, and any secrets needed for recovery are covered by the backup/restore runbook. Exercise restore in isolation. [Supabase backups](https://supabase.com/docs/guides/platform/backups) |
| 2. Expand | Align the ledger after rehearsing the [13 exact mappings](forth-v2-audit.md#migration-ledger). Add columns, tables, restricted grants, RLS and indexes with existing contracts supported. Reuse `athlete_settings`, `athlete_policies`, `training_goals`, activity sources, templates, mutation receipts and outbox where their semantics fit. Introduce dedicated set/revision, rotation, catalog and sharing records. |
| 3. Backfill | Use owner-scoped, batched, restartable transforms for timezones, preferences, legacy sessions and supplement definitions. Preserve IDs, original time and source, raw values, archived days, tombstones, due times, goals, records and source bindings. Verify counts, key mappings and aggregate parity per owner. Park ambiguous records for review. |
| 4. Pilot | Turn on reversible per-user flags after isolated authorization, synchronization and restore tests pass. Keep old readers and acknowledge both supported operation versions during cache transition. Verify the original owner and a newly invited account through normal app entry points. |
| 5. Roll back safely | Pause new features and outgoing side effects, retain queued work and v2 data, and drain or archive operations with receipts. If compatible, restore the last known-good Pages deployment and keep additive schema. If that build cannot read or safely accept new records, restore UI/API compatibility with a forward patch. Use a database backup only for confirmed integrity loss and rehearse replay of accepted changes after the backup before any restore. [Cloudflare Pages rollbacks](https://developers.cloudflare.com/pages/configuration/rollbacks/) |
| 6. Retire | Retire legacy code and storage only after parity, preservation of pending edits, a successful pilot and explicit approval for destructive steps. Keep or migrate readable record history according to the approved retention policy. |

## Decisions and dependencies for approval

| Topic | Proposed decision and dependency |
| --- | --- |
| Account rollout | Invite-led Auth for the initial cohort. Keep the original owner UUID and preserve their current connection. Review open signup and paid authentication features separately if needed. |
| Architecture | Reuse Pages Functions, PostgreSQL RPCs and the Engine monolith. Keep IndexedDB for durable device work and Supabase as the canonical store. Require evidence before introducing a queue product, hosted compute or paid media. |
| Exercise content | Evaluate wger as a candidate. A license and attribution manifest and actual accepted coverage are prerequisites for inclusion. Missing visual media gets a stated and functional text fallback. |
| Engine policy | Preserve prior accepted authority. Recommend Adaptive where suitable after explicit consent. Use conservative configurable thresholds until fixture replay and user review approve their defaults. |
| Analytics and Growth League | Use the specification's conservative Epley candidate where the weighted reps and movement protocol support a labelled e1RM. For League, review the proposed 40% strength trend, 25% adherence, 20% comparable rep/work capacity trend and 15% pre-registered goal attainment, with roughly two weeks of calibration. Minimum evidence, caps, period timezone, tie rule and revision policy remain provisional until tested and approved. |
| Production dependencies | Isolated Supabase/Pages staging, an authorized OAuth test account, tested backup/restore, approved media, and a real iPhone are required to sign off the relevant features. Confirm any plan upgrade or third-party spend before provisioning it. |

For each completed phase, record the implementation commit, migrations and rollback notes, exact commands and pass counts, any device/provider evidence still pending, and the next phase's dependencies. Mark a box complete only after its normal entry point and acceptance test have been exercised.
