# FORTH closed-beta registration

## Rollout checklist

- Apply the additive migration against the staging Supabase project. Keep production isolated.
- Install the tested frontend and Pages Functions preview on the staging branch.
- Verify the staging account UUID and confirmed email against the configured staging owner before bootstrapping the role.
- Configure the optional email verification flow with the confirmation template, exact redirect URL and Supabase SMTP. Test inbox delivery with a controlled email address before enabling it for real registrations.
- Get explicit approval for the production rollout after staging verification.

## Environment setup

Set `FORTH_BETA_ORIGIN` to the exact application origin for the deployment. Keep unrestricted signup and anonymous accounts disabled in Supabase Auth. Enable email verification and install `supabase/templates/forth-confirm.html` as the Confirm signup template. Allow exactly `<origin>/account/confirm` in the Auth redirect list and configure SMTP appropriate for external recipients. Both the database's `forth_beta.config` row and the worker origin must match. The staging test path can use `verify_email=false` with synthetic accounts. Enable `verify_email=true` for a verified-email rollout.

An invitation that reaches account creation before its expiry is reserved for that one address while verification is pending. The invitee can reopen the original link to resend verification. Revoking the pending invitation blocks activation.

Bootstrap the first administrator from the authorized Supabase SQL editor. Read the existing owner UUID from the production worker's `FORTH_OWNER_USER_ID`. Match it to the owner's confirmed email in Auth before inserting that UUID into `forth_beta.admins`. In the same transaction write an audit event with action `bootstrap_admin` and insert the exact production origin into `forth_beta.config`. Do not copy staging users or roles. This release has no public role-grant endpoint.

## Generate the first invitation

1. Sign in using the verified FORTH owner account.
2. Open **Settings → Administration → Account invitations**.
3. Optionally enter the invitee’s email address. Keep the default seven days or choose an expiration.
4. Choose **Generate invitation**, then **Copy link** or **Share**. The raw link is displayed once. If it is lost, revoke the pending invitation and generate a new one.
5. The invitee opens the link, enters their name, email, password and gender, and completes verification when configured. FORTH opens the existing onboarding on Today.

Together friend invitations are available independently to registered members. Optional outgoing invitation email can be sent by sharing the generated link through the system share sheet or via the sender’s email client. The app does not run a second email delivery service.

## Data and rollback

Invitation hashes, role assignments, personal registration fields and audit data are isolated in the private `forth_beta` schema. The only access is through explicitly authorized backend procedures. Suspension and session revocation invalidate access at the API and through restrictive owner-table RLS. Previously authorized offline access retains the existing offline policy until the device reconnects.

For rollout recovery, redeploy the known-good previous Pages release and remove the beta origin binding only after reviewing pending and newly registered accounts. If admission must be paused, remove the exact origin configuration to disable the beta routes and Auth admission trigger, and keep public Auth signup disabled. Do not delete invitations, user profiles, sessions or existing production training data as part of rollback.
