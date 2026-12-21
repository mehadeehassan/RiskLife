# First administrator bootstrap

This is a one-time operator action for a newly provisioned RiskLife database. It promotes an already registered, independently verified active donor; it does not create an account. There is no public admin-registration or bootstrap endpoint.

## Preconditions

1. Use an authorized operator workstation with Node.js 24 and the approved `server/.env`. Do not put `MONGODB_URI` in command arguments or logs.
2. Deploy the P13 server version and start it successfully once. Startup creates the `adminControl` singleton used to serialize administrator changes.
3. Through an independently verified channel, confirm the intended person's registered identity. In the `risklife.user` collection, verify the exact ObjectId, normalized email, `role: "donor"`, `status: "active"` and required profile fields. Confirm that the database has no existing admin.
4. Record the change request and have a second operator independently review the target identity and database. Do not select a user based only on a name or an email supplied in chat.

## Procedure

From the repository root, replace the placeholder with the verified 24-hex ObjectId:

```sh
node --env-file=server/.env server/scripts/bootstrap-first-admin.mjs <user-object-id>
```

The script loads the exact account and checks that it is an active donor. It prompts for the exact normalized email from the verified account record and then requires the operator to type `PROMOTE <user-object-id>`. These confirmations are read interactively, not included in shell history. Do not pipe unattended input into the script.

The server-side operation runs in a MongoDB transaction. It acquires the shared `adminControl` write lock, rejects an existing administrator or `firstAdminCompletedAt` marker, rechecks the exact active donor, promotes only that record, writes the one-time marker and removes that account's existing sessions. Concurrent bootstrap attempts serialize; at most one can succeed. A failed transaction does not partially promote the account.

## Verification

1. Confirm the script reports success and only the intended ObjectId now has `role: "admin"` and `status: "active"`.
2. Confirm `adminControl` contains that `firstAdminUserId` and a BSON date `firstAdminCompletedAt`.
3. Confirm sessions for the promoted account were removed. The operator must sign in again to create a fresh session.
4. Sign in as the promoted operator, verify `/api/auth/me` reports the expected active admin identity, and confirm the protected `/api/users` list is available. Verify a donor or volunteer receives 403 from user-management APIs.
5. Record the result, operator, reviewer and timestamp in the approved operational audit log. Never copy credentials, cookies or tokens into the record.

## Safety and rollback

- Never enable a public bootstrap route, change Better Auth signup defaults, or use a client-supplied role.
- Do not run this against a database with any existing admin or a completed marker. Do not unset `firstAdminCompletedAt` to make the script run again.
- If the transaction fails, inspect the account and marker before retrying; the script intentionally reports no success-shaped fallback.
- After a committed promotion, do not demote or block the only active administrator. The authenticated management API permits demoting or blocking an admin only when another active administrator remains. For a wrong-target incident, preserve access, stop further changes, and require a second authorized operator to review a manual recovery transaction that takes the same `adminControl` lock and leaves at least one verified active admin. Record the incident and recovery.
