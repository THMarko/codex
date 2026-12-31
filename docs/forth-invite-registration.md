# FORTH closed-beta registration

## Rollout checklist

- Apply the additive migration against the staging Supabase project. Keep production isolated.
- Install the tested frontend and Pages Functions preview on the staging branch.
- Verify the staging account UUID and confirmed email against the configured staging owner before bootstrapping the role.
- Confirm that open signup is disabled and the FORTH registration policy uses invitation codes.
- Get explicit approval for the production rollout after staging verification.

## Environment setup

Set FORTH_BETA_ORIGIN to the exact application origin. Both the database config row and the worker origin must match. Keep open signup and anonymous users disabled in Supabase Auth. Set forth_beta.config.verify_email to false for code-based registration.

For a pending account created under the previous email flow, the original invitation code and matching address allow the user to complete activation with their existing password.

Bootstrap the first administrator from the authorized Supabase SQL editor. Read the existing owner UUID from the production worker's `FORTH_OWNER_USER_ID`. Match it to the owner's confirmed email in Auth before inserting that UUID into `forth_beta.admins`. In the same transaction write an audit event with action `bootstrap_admin` and insert the exact production origin into `forth_beta.config`. Do not copy staging users or roles. This release has no public role-grant endpoint.

## Generate the first invitation

1. Sign in using the verified FORTH owner account.
2. Open **Settings → Administration → Account invitations**.
3. Optionally enter the invitee’s email address. Keep the default seven days or choose an expiration.
4. Choose **Generate invitation code**, then **Copy code**. Send the code privately. Each code works once.
5. The invitee opens FORTH, chooses **Register with an invitation code**, and enters the code, name, email, gender and a password of their own.

Together friend invitations are available independently to registered members.

## Data and rollback

Invitation hashes, role assignments, personal registration fields and audit data are isolated in the private `forth_beta` schema. The only access is through explicitly authorized backend procedures. Suspension and session revocation invalidate access at the API and through restrictive owner-table RLS. Previously authorized offline access retains the existing offline policy until the device reconnects.

For rollout recovery, redeploy the known-good previous Pages release and remove the beta origin binding only after reviewing pending and newly registered accounts. If admission must be paused, remove the exact origin configuration to disable the beta routes and Auth admission trigger, and keep public Auth signup disabled. Do not delete invitations, user profiles, sessions or existing production training data as part of rollback.
