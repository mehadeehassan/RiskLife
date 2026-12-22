# MongoDB design

P03 implements connectivity, P04 adds authentication storage, P08.5 adds master data and P09 adds donation-request storage. P15 adds sandbox funding attempts. Later business collections remain planned. Use the native `mongodb` driver directly and through the [Better Auth adapter](https://better-auth.com/docs/adapters/mongo). One Atlas database named by the path of `MONGODB_URI`. No ODM.

## Ownership and lifecycle

Create one pooled MongoClient per server process. Validate config, connect with a bounded timeout, ping, verify required indexes and only then listen. Fail startup cleanly on bad credentials, unavailable storage or uniqueness conflicts. Share the Db and client with the adapter on Atlas. On SIGTERM/SIGINT stop accepting requests, drain with a deadline and close the pool. Keep liveness separate from readiness. Use an isolated test database, never production fixtures.

Use BSON ObjectId for application identities and references. Expose canonical 24-hex strings, validate before conversion and reject malformed IDs. The P04 Atlas round trip verified ObjectId user and session keys and the session userId reference. If its representation differs, centralize mapping at the boundary and test round trips. Never mix string and ObjectId filters. Store timestamps as UTC BSON dates. Use Asia/Dhaka for input, display and reporting periods. Return ISO timestamps.

## Adapter-owned collections

Follow the [installed schema](https://better-auth.com/docs/concepts/database) rather than manually recreating password or key fields. Check generated or required indexes before accepting signups. Better Auth 1.7.31 uses its official MongoDB adapter with the shared Db and db.client. No SQL migration or duplicate profile store is required. Startup ensures unique user email and session token, session and account userId indexes, session expiry TTL and unique providerId/accountId. Resolve conflicting indexes or duplicates before restarting. The adapter may also maintain indexes. Signing keys are generated on demand.

The additionalFields schema makes role (donor, volunteer, admin) and status (active, blocked) required with input disabled. For a pre-existing store, review and backfill missing values before rollout. Missing or unknown permissions fail closed. Email changes and generic user updates are inaccessible.

| Model | Important data and relationships | Constraints and access |
|---|---|---|
| `user` | _id, name, normalized email, emailVerified, image, optional canonical `phoneNumber` (`01XXXXXXXXX`), createdAt, updatedAt. P04 adds role and status. P05 adds required bloodGroup, districtId and upazilaId strings | Unique normalized email. Server defaults donor and active. Only allowlisted profile edits or dedicated admin actions. Older users may omit phoneNumber. |
| `session` | _id, token, userId → user, expiresAt, createdAt, updatedAt, optional adapter metadata | Unique token, userId lookup, expiry cleanup per adapter. Check expiry even before cleanup. |
| `account` | providerId, accountId, userId → user, credential hash, adapter dates | User lookup, unique provider/account identity per verified adapter schema. Never expose. |
| `verification` | identifier, value, expiresAt and adapter dates | Adapter-managed transient records when used. No required email verification or recovery during grading. |
| `jwks` | Key identity, public material, encrypted private material, creation and rotation metadata | JWT plugin only. Publish public keys only. Keep old verification keys through token overlap. |
| `adminControl` | One document with `_id: "role-status"`, integer `revision`, `createdAt`, and one-time `firstAdminUserId`/`firstAdminCompletedAt` after bootstrap | Created idempotently at API startup. Built-in unique `_id` is the singleton write lock shared by first-admin bootstrap and admin role/status transactions. No credentials or profile data. |

P05 uses [Better Auth additional fields](https://www.better-auth.com/docs/concepts/database) and the existing optional image field. The session hook reads the new user through Better Auth's transaction-aware adapter, so it can see the insert before commit. Registration uses the existing email uniqueness constraint and creates no additional indexes or collections. Only the verified public URL is stored for a photo. No binary data or upload credentials enter MongoDB. No automatic updates to earlier records. Review missing donor fields before using those records for future search.

Use `user` as the sole profile and authority source. P12 ensures the `active_donor_directory` compound index `(role,status,bloodGroup,districtId,upazilaId,name,_id)` for its exact three-filter query and stable name ordering; it does not include contact or authentication fields. P13 ensures `(status,createdAt desc,_id desc)` for filtered admin listing and `(createdAt desc,_id desc)` for the all-users view. Avoid duplicating email in business documents. Resolve current names and authorized emails by ID via projection or one batched lookup. Do not delete identity records through the management UI.

P13 admin role and status changes use a MongoDB transaction and serialize through `adminControl._id: "role-status"`. Each transaction updates its revision, revalidates the acting active admin, checks the target's current role/status and applies a conditional update. Active accounts can move to any different role; demoting an admin or blocking one requires at least one other active admin to remain. Blocking also deletes the target's Better Auth sessions before commit. The first-admin tool uses the same lock, requires zero existing admins and an unset completion marker, promotes one exact active donor and writes the marker atomically. MongoDB transactions require the deployment's replica-set/transaction support. Same-role updates and user hard deletion are not supported.

## Application collections

| Collection | Fields and owner | Indexes and validation |
|---|---|---|
| `donationRequests` | _id, requesterId → user, recipientName, districtId, locationType, upazilaId or cityCorporationId, hospital, contactNumber, address, bloodGroup, donationDate, donationTime, neededAt (UTC BSON date), message, status, assignedDonorId → user or null, assignedAt, resolvedAt, resolvedBy, statusHistory, version, createdAt, updatedAt | Index `(requesterId,createdAt desc,_id desc)`, `(status,createdAt desc,_id desc)`, `(assignedDonorId,createdAt desc,_id desc)` and public-filter index including location type and both area codes. Validate the future Asia/Dhaka local schedule and its corresponding UTC instant at creation or rescheduling. |
| `funding` | _id, payerId → user ObjectId, payerName, payerEmail, idempotencyKey, requestFingerprint, tranId, amountMinor (integer poisha), currency BDT, environment sandbox or live, initial state pending, checkoutStage, optional checkoutAt, checkoutUrl, sessionKey, sanitized checkoutFailureCategory, checkoutHttpStatus, checkoutIssueAt, createdAt, updatedAt | Unique tranId and unique (payerId,idempotencyKey) prevent duplicate reservations. (payerId,environment,createdAt desc,_id desc) supports stable private history. Created before listening when configured. |
| `siteContent` | One document with fixed _id `home`, title, body, updatedBy → user, createdAt, updatedAt, version | Built-in unique _id. Admin-only plain text. Needed only to let admins edit published content. Use reviewed default copy until first save. |

P09 stores `locationType` (`upazila` or `cityCorporation`) with exactly one matching string area code and `contactNumber` in the canonical local Bangladesh format. The phone number is personal data. Public/featured projections and public detail for guests or unrelated donors omit it; owner, assigned donor and admin private access may include it under the request authorization rules. Earlier requests without a contact number remain readable; no request backfill is performed. P09 adds `requesterName`, `requesterEmail`, `recipientName`, `districtId`, `locationType`, `upazilaId` or `cityCorporationId`, `hospital`, `contactNumber`, `address`, `bloodGroup`, `donationDate`, `donationTime`, `neededAt`, `message`, `status`, `visibility`, `assignedDonorId`, `assignedAt`, `resolvedAt`, `resolvedBy`, `statusHistory`, `deletedAt`, `version`, `createdAt` and `updatedAt` to `donationRequests`. `donationDate` and `donationTime` are retained as local schedule inputs for compatibility; `neededAt` is the canonical UTC BSON instant used for sorting, eligibility and timestamps. The client sends an ISO UTC instant derived in `Asia/Dhaka`; the server independently verifies it against the local date/time, while older clients without the instant remain supported. Existing stored `neededAt` values are not migrated or shifted. `status` is one of `pending`, `inprogress`, `done` or `canceled`. `statusHistory` is an append-only array of `{fromStatus,toStatus,changedAt,changedBy}` transitions, including initial creation (`fromStatus: null`). Cancellation retains the complete request and appends history; there is no ordinary application hard-delete route. No migration backfills past transitions in existing documents; the first successful post-change transition records its current prior status. Legacy `deletedAt` filtering remains for compatibility. P09 startup creates the requester compound index, status compound index, assigned-donor compound index and public-filter compound index. It does not delete or initialize any unrelated collection.

Only the majority-acknowledged insert winner calls the provider. Compare a keyed fingerprint over normalized checkout inputs, verified payer and configured merchant on duplicate insert. A changed payload or credential rotation conflicts safely. Send the verified profile name/email and user-supplied mobile number to the gateway; if the profile name is missing or exceeds the gateway limit, accept only a receipt-name fallback, never an email or payer override. Do not send or invent optional address, city, postcode or country fields. Store the session key and checkout URL only on a valid gateway response. Record initiation separately from payment state. A conditional update matching payer, transaction, pending state and starting stage records ready, rejected or unknown. For rejected/unknown initialization, persist only an allowlisted failure category, HTTP status when available and attempt timestamp; never store the raw gateway reason or response. Replay expires 15 minutes after checkoutAt (createdAt for legacy records) by application policy. Final state changes remove the checkout URL. Missing legacy metadata never authorizes another initiation. No automatic backfill. A fresh attempt after an explicit gateway FAILED response or authentication rejection without session evidence keeps the original record and uses a new key and transaction ID. Transport errors and malformed or incomplete responses stay pending and retain the same key until trusted evidence arrives.

The shared funding directory is role-projected by Express: donors and volunteers receive payerName, amountMinor, paidAt and paid state only; active admins additionally receive tranId in recent and paginated rows. All individual receipt reads still pass through the actor-scoped endpoint: donors/volunteers must match payerId and admins may read any record in the active environment. The directory never contains payer identity, contact, billing, session or gateway fields.

Use request schemas plus MongoDB collection validators for business field types, enums, required fields, nonnegative versions and cross-field invariants. Check references and district membership in services. Do not impose custom validators that break adapter upgrades. Additional location, roles, donors, payment totals, chart aggregates, chatbot history and notification collections are unnecessary. District codes are static strings. Compute dashboard counts and sums on read. Keep audit events in restricted structured logs without medical or payment details.

P09.5 dashboard analytics are computed read-only from `donationRequests` and `user`. They do not persist summaries, introduce collections, or count unverified funding.

## Writes and race conditions

| Action | Conditions checked in the write | Effect |
|---|---|---|
| Create | Active donor, valid body | Insert pending, requester from actor, unassigned, version 1 |
| Edit | Active donor or admin, _id, pending, expected version, requesterId = actor unless admin | Change allowed details and increment version |
| Cancel pending | Active donor owner or admin, _id, pending, expected version, requesterId = actor unless admin | Set canceled, resolvedAt, resolvedBy and updatedAt; append statusHistory and increment version atomically |
| Confirm | Active donor or admin, _id, pending, assignedDonorId null, requesterId differs from actor, expected version, future neededAt; a donor must have a valid saved phone | Set inprogress, assignedDonorId, assignedDonorName, assignedDonorEmail and assignedDonorPhoneNumber from the live actor, assignedAt and updatedAt, append history and increment version atomically |
| Resolve | Active member, _id, inprogress, expected version, actor is assigned donor, requester, admin or volunteer | Set done or canceled, resolvedAt and resolvedBy, keep assignment, append statusHistory and increment version |
| Settle | Stored transaction and expected amount, currency and environment, verified provider evidence, state eligible for settlement | Set paid, validation references and paidAt once. Duplicate evidence for same payment returns prior result. |

Authorize first. Use one conditional findOneAndUpdate per edit, claim, cancellation or resolution. A read followed by an unconditional update can double-assign or bypass ownership after a race. [MongoDB single-document atomicity](https://www.mongodb.com/docs/manual/core/write-operations-atomicity/) guarantees one matching winner. Return 409 on a visible stale version and 404 for missing or concealed records. Canceled requests are terminal and stay visible to their owner; public and featured queries remain pending-only. Test simultaneous confirmations and cancellation races. Paginate with a deterministic _id tie-breaker. Group optional charts by createdAt using local day, Monday week and month. Report request volume, never inferred successful donations.

## Master collections (P08.5)

Use `npm run seed:master-data --workspace=server` with the existing MongoDB pool and [versioned source](../server/data/README.md). Each document has a native _id, unique string code, integer sortOrder, isActive, createdAt and updatedAt. Collection-local codes are the public identifiers.

| Collection | Other fields | Additional indexes |
|---|---|---|
| bloodGroups | label such as A+ for code A_POSITIVE | Unique label |
| districts | name, nameBn | None |
| upazilas | name, nameBn, districtId referencing districts.code | (districtId, isActive, sortOrder) |
| cityCorporations | name, nameBn, districtId referencing districts.code | (districtId, isActive, sortOrder) |

Before any writes validate 8 blood groups, 64 districts, 495 upazilas and 12 separately modeled city corporations; check blood label format, unique IDs, bilingual labels, per-district name uniqueness and valid district parents. City corporations must not be presented as upazilas. Create indexes and compare seed fields by code. Bulk upsert only new or changed rows. Set createdAt and active state only on insertion. Preserve unrelated fields and inactive flags. Nothing is deleted. Treat code changes and label renames as explicit migrations.

The compatibility audit found every existing user stored a known blood label and matching string district and upazila codes. No user migration was needed. Blood-group validation accepts either an active label or an active code, resolves a code to the canonical label and stores the label. This preserves existing records and future code support without changing the public API shape or adding a migration. Do not substitute MongoDB IDs, infer division codes or automatically remap names. Audit each new environment before changing identifiers.

## P10 assignment snapshots

The existing `donationRequests` document stores `assignedDonorName`, `assignedDonorEmail`, and nullable `assignedDonorPhoneNumber` snapshots at confirmation. Values are MongoDB pipeline literals, including names beginning with a dollar sign. Donor confirmation derives the canonical phone from the freshly loaded active user; the empty request body cannot supply it. Donors without a valid profile phone receive 422; admins retain the existing claim permission, with a nullable snapshot when no phone is available. Authorization always uses stored ObjectIds. Older assignments without a phone snapshot resolve the current profile phone only in authorized requester/admin detail, using the stored donor ID; no data is backfilled. If that profile has no number, details show unavailable. New snapshots remain unchanged after later profile edits. No new collection or index is required. The existing assigned-donor history index supports the dashboard filter.

## P11 activity reads

No new storage or migration. Match nondeleted donationRequests by the current requesterId or assignedDonorId. Group counts independently. Sort each paginated history by createdAt or assignedAt descending respectively, then descending _id. The existing assignedDonorId index supports identity filtering but its createdAt suffix does not cover assignment ordering.

The timeline projects at most one event per lifecycle stage from statusHistory.changedAt. The latest valid date for each transition wins. Use createdAt, assignedAt and resolvedAt for missing dates only. Only the creator receives creation events. Resolution needs a terminal status. Skip undated events and never substitute updatedAt. Sort newest first, break ties by request ID and limit to six.

### P16 funding ledger

Each funding document is its own ledger entry. No counters, second collection or multi-document transaction. New attempts bind merchant via a digest of environment and store ID. Legacy attempts lack this field and still require matching evidence fetched with configured credentials. Conditional majority writes match pending state, transaction, payer, environment, currency and gross amount. Save available valId, bankTranId, gatewayDate (provider tran_date), updatedAt and lastCheckedAt. For paid rows, paidAt and verifiedAt record server confirmation time.

| From pending | Required evidence |
|---|---|
| paid | Matching VALID or corroborated VALIDATED, explicit low risk, no conflicting query risk |
| risk_hold | Matching VALID with high or unknown risk |
| failed | Matching FAILED or EXPIRED |
| canceled | Matching CANCELLED or CANCELED |
| unchanged | UNATTEMPTED, timeout, invalid, conflicting or incomplete evidence, or VALIDATED without corroboration |

All other states are closed to automated transitions. No automatic release of holds. Investigate unresolved payments with the merchant before considering another attempt. No staff override endpoint. Only paid BDT rows with a verification date in the selected environment count. Sandbox and live totals stay separate.

Partial unique indexes on (environment, valId) and (environment, bankTranId) apply to string references. The directory index uses (environment, state, paidAt descending, tranId descending). Startup does not drop the older _id tie-break index. Keep existing uniqueness and payer-history indexes. Audit existing references before deployment. Index creation requires a configured server and can fail on existing duplicates. Never delete records to force startup.

P16.1 adds the ascending (environment, state, createdAt, _id) queue index. Pending rows may record lastCheckedAt, reconciliationIssue (server-defined category) and reconciliationAction. Diagnostics match pending only, clear on settlement and cannot overwrite a concurrent credit. A failed storage operation can prevent recording the diagnostic itself. Use restricted logs in that case. No new collection, bulk writes or backfill. P15 saved sessionKey without the later merchant digest. A matching original session can still be queried. Without both a session and merchant binding the manual recovery path requires review.

P16.2 adds optional `reconciliationHttpStatus` and `gatewayResponseCategory` to pending-row diagnostics. Values are safe categories only; never persist raw SSLCommerz responses, session keys, store credentials, query URLs or customer billing data. Session-key transaction queries fall back to the same merchant transaction query by tran_id after failure or an unusable result. Only the existing conditional pending-to-terminal update changes accounting state; concurrent/repeated checks cannot create another ledger entry.

### Contributor reporting

Use the same verified environment filter and two grouping stages for staff metrics and the member directory. First group by payerId, then sum gross poisha, transaction counts and distinct non-null payers. Do not join current user profiles. The checkout name snapshot survives renamed, deleted or blocked accounts. Missing or contact-like names use Community contributor. A payment missing payerId still contributes to the amount and transaction count without adding a speculative person. One sorted aggregation with $facet returns totals, the paginated directory and the five most recent contributions. The public item serializer returns only payerName, amountMinor, paidAt and state; the database may sort by tranId, but it never serializes a transaction identifier or gateway metadata into shared directory items.
