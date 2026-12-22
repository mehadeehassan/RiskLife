# API specification

Planning contract. P03 implements the probes. P04 implements the identity foundation. P05 adds guarded donor signup and avatar upload. P06 uses the existing identity endpoints for login, dashboard checks and logout. P07 implements self-service profiles. P08 adds the read-only homepage feed. P12 implements the public donor directory. Remaining business routes are planned. All paths below are relative to `/api`. Better Auth owns its wire formats and error responses. The same-origin Next.js handler forwards auth GET and POST requests to Express. Responses are not shared-cacheable. Business routes use JSON unless specified. JWT means an active member with a verified bearer, a live session and current role. D = donor, A = admin, V = volunteer. Member means D/A/V. Staff means A/V. Public endpoints never expand their projection based on client parameters.

Business routes use 200 unless specified, 201 for creates, 204 for deletion and preflight. List responses contain `items, page, pageSize, total`. Default page 1 and size 10, maximum 50. Allow only documented filters and deterministic sorting, newest first except donor names by ID. Mutation bodies reject unknown fields. Use `If-Match` with the returned positive integer version (bare or double-quoted) for request edits, confirmation and resolution. Creation has no prior version. Return 428 if missing, 409 on stale state. Return `{error: string, code?: string, fields?: object}`. Use 400 malformed, 401 invalid identity, 403 forbidden, 404 missing/concealed, 409 conflict, 413 too large, 422 invalid fields, 429 throttled and 502/503 unavailable upstream. Never return internal traces.

The Next.js handlers forward both registration POSTs to Express with the browser Origin. Upload first only when a photo is selected. Include the resulting URL as image and retain cookies. Invalid fields or photo proof return 400, disallowed origin 403, oversized body 413, duplicate email 422 and request throttling 429. Missing ImgBB configuration returns 503 on upload only. Avatar failures use safe `error` text and a diagnostic `code` for service failures. Use X-Request-ID to correlate errors. HTTP 502 covers invalid provider replies, non-transient provider rejection, TLS or other transport failure. HTTP 503 covers missing configuration, DNS, upstream throttling or upstream 5xx. HTTP 504 distinguishes AVATAR_CONNECT_TIMEOUT from AVATAR_PROVIDER_TIMEOUT. AVATAR_FORWARD_FAILED indicates Next could not reach Express or timed out. Signup never returns a raw session or password.

## Identity, content and directory

| Method | Endpoint | Purpose | Authentication | Allowed roles | Request data | Expected response | Validation and ownership |
|---|---|---|---|---|---|---|---|
| GET | `/health` | Liveness | Public | All | None | `{"status":"ok"}` | No configuration data |
| GET | `/ready` | Database readiness | Public | All | None | 200 ready or 503 unavailable in the status field | Fresh ping, no internal details |
| OPTIONS | Browser routes | CORS preflight | Public | All | Origin, requested method/headers | 204 for allowed request | Exact allowlist before auth |
| GET | `/auth/me` | Verify current identity | JWT | Member | Bearer only | id, name, email, image, role, status, bloodGroup, districtId, upazilaId, nullable phoneNumber | 401 invalid, revoked or missing user. 403 blocked or invalid account state |
| POST | `/auth/sign-up/email` | Register | Public | Guest | name, email, password, bloodGroup, districtId, upazilaId, optional image | 201 `{success:true}` and Better Auth session cookie | Allowlisted JSON, proof for image, normalized unique email, server role/status. Confirmation stays in the UI. |
| POST | `/auth/sign-in/email` | Login | Public | Guest | email, password, rememberMe boolean | User and session cookie | Throttle, generic errors, reject blocked |
| GET | `/auth/get-session` | Restore | Cookie | Session holder | None | Session and user or null | No shared caching |
| GET | `/auth/token` | Issue JWT | Cookie | Member | None | `{token}` | Live active identity, no arbitrary subject |
| GET | `/auth/jwks` | Verify keys | Public | All | None | Public key set | No private keys |
| POST | `/auth/sign-out` | Logout | Cookie | Session holder | None | Success, clear cookie | Revoke current session, allow restricted logout. 503 if still valid |
| POST | `/uploads/avatar` | ImgBB proxy | Guest signup or JWT for profile | Guest or member | One multipart `image` | 201 `{url}` and 10-minute HttpOnly proof cookie | JPEG, PNG or WebP up to 2 MiB and 4096 px per side. Profile proof binds the authenticated owner. |
| PATCH | `/users/me` | Edit own profile via same-origin Next handler | JWT | Member | Nonempty JSON subset of name, bloodGroup, districtId + upazilaId together, image, phoneNumber | 200 with the same projection as GET /auth/me | Phone accepts supported Bangladesh formats and is stored as `01XXXXXXXXX`; invalid phone, fields, location or photo proof return 400. 401 missing or expired session. 403 blocked or changed authorization. No target ID or query parameters. |
| GET | `/users` | Manage users | JWT | A | page, pageSize, optional status | Paged safe user rows plus activeAdminCount | `status` is active or blocked; no-store, fixed projection |
| PATCH | `/users/:id/role` | Change role | JWT | A | `{role}` | Updated safe user row | Other active user; any distinct role; cannot demote the last active admin |
| PATCH | `/users/:id/status` | Block/unblock | JWT | A | `{status}` | Updated safe user row | Other user, active ↔ blocked; block transaction revokes all sessions |
| GET | `/donors` | Search | Public | All | bloodGroup, districtId, upazilaId; optional page and pageSize | Paged `{items,page,pageSize,total}`; each item contains only name, nullable image, bloodGroup, districtId and upazilaId | All three filters required and validated against active master data; exact active donors only; 30 requests/IP/minute per process. No IDs, email, phone, role, status or authentication fields. |
| GET | `/content/home` | Featured copy | Public | All | None | Title, body, version | Public fields only |
| PUT | `/content/home` | Publish feature | JWT | A | title, body, version | Saved feature | Bounded plain text, compare version, 0 for initial |

## Donation requests

The P08 featured feed and P09 public listing require explicit `visibility: "public"`, `status: "pending"` and `deletedAt: null`. Missing visibility is private. Public routes may serialize an opaque request `id` for navigation to the existing detail route; they never return MongoDB documents or raw `_id` fields. Only publicDescription can supply description. Never substitute the private message, address or requester. Recipient name is an explicitly public request field. P09 creates requests with reviewed fields and explicit public visibility.

`RequestFields` = recipientName, districtId, `locationType` and one matching area (`upazilaId` or `cityCorporationId`), hospital, required `contactNumber`, address, bloodGroup, donationDate (YYYY-MM-DD), donationTime (HH:mm), optional `neededAt` (canonical ISO UTC instant), message. Request contact input accepts supported Bangladesh formats and is stored in canonical `01XXXXXXXXX` form. The client interprets the selected date and time in `Asia/Dhaka`, converts them to UTC `neededAt`, and sends that ISO instant with the local input values. The server independently performs the same timezone-aware conversion and rejects a supplied instant that does not match; legacy clients omitting `neededAt` retain server-side conversion. `neededAt` is persisted as a UTC BSON date and returned as an ISO instant. Summary includes ID, recipient name, group, district, location type and area code, neededAt, status and version. Request contact is private: it is omitted from public listing/featured and anonymous or unrelated public detail responses, and is returned only to authorized participants/admin in private detail; only admins receive it in broad management responses.

| Method | Endpoint | Purpose | Authentication | Allowed roles | Request data | Expected response | Validation and ownership |
|---|---|---|---|---|---|---|---|
| GET | `/donation-requests/featured` | Homepage (P08) | Public | All | No query parameters | `{items}` with opaque id, recipientName, bloodGroup, districtId, locationType, area code, ISO neededAt, pending status, optional hospital and description | At most six public pending rows, newest creation first. No requester identity, address, private message or contact number. 400 for query parameters. Empty array if none. |
| GET | `/donation-requests` | Public listing | Public | All | page, pageSize, optional bloodGroup, districtId, locationType, upazilaId or cityCorporationId | Paged public summaries | Force status pending, public visibility and no deleted record. Bounded page size, validated master-data filters and private field projection. District selection supports all requests in that district. |
| GET | `/donation-requests/my` | Own history | JWT | D | page, pageSize, optional status | Paged own summaries | Defaults to requester history. Optional `scope=assigned` selects the live donor’s assignments. Neither list contains private contacts. |
| GET | `/donation-requests/management` | Staff queue | JWT | A,V | page (1–10000), pageSize (1–50), optional status, q, bloodGroup, districtId | Paged nondeleted summaries across owners | Combine exact status, active group label/code and active district code with a literal case-insensitive recipient or hospital substring (q, 1–80 characters). Invalid or repeated filters return 400. Only admins receive requester name and request contact number. Both lists omit address, message and assigned donor contacts. Volunteers may only view, filter and resolve in-progress requests. |
| GET | `/donation-requests/:id` | View | Public or JWT | All / members | ID | Public pending summary or authorized private detail | Invalid ID returns 400. Pending public data stays public; participant, owner or staff detail requires live authorization. Requester-provided contactNumber is available to authorized participants/admin; assigned-donor phone is available only to requester/admin. Volunteers do not receive contacts. |
| POST | `/donation-requests` | Create | JWT | D | recipientName, districtId, locationType, matching area ID, hospital, contactNumber, address, bloodGroup, donationDate, donationTime, optional matching `neededAt`, message | 201 detail | Active donor becomes requester. Admin and volunteer creation is denied. Contact is validated and normalized on the server. Local schedule is interpreted as Asia/Dhaka and any supplied UTC instant must match. Unknown fields and requester/status fields are rejected. |
| PATCH | `/donation-requests/:id` | Edit | JWT | D,A | nonempty object of allowlisted request fields, If-Match version | Saved summary | Pending only. Owner or admin. Merged record revalidated. |
| POST | `/donation-requests/:id/confirm` | Accept donation | JWT | D,A | If-Match version, empty body | In-progress detail | Donors need a valid saved profile phone; the server derives assignment identity and phone from the live actor. Conditional pending/public/future/other-owner/expected-version atomic claim snapshots the donor contact. Self-claim returns 403; missing donor phone returns 422; stale or already claimed returns 409. |
| PATCH | `/donation-requests/:id/status` | Cancel or resolve | JWT | D,A,V | `{status}`, If-Match version | Updated detail | pending→canceled by owner or admin; inprogress→done/canceled by assigned donor, requester, admin or volunteer. Canceled is terminal. Changes are atomic and versioned; there is no application DELETE route. |

## Funding, statistics and education

| Method | Endpoint | Purpose | Authentication | Allowed roles | Request data | Expected response | Validation and ownership |
|---|---|---|---|---|---|---|---|
| POST | `/funding` | Begin checkout | JWT | Member | Idempotency-Key and billing JSON below | 201 receipt with checkoutUrl, 200 replay or 202 pending | Active member, 409 on changed input |
| POST | `/funding/ipn` | Server notification (P16) | Provider validation | Gateway | Form fields incl. tran_id, val_id, status, signature | 200 acknowledged or retryable 503 | Verify before credit, reject forged events, idempotent |
| POST | `/funding/return/:outcome` | Browser return | Untrusted form | Gateway via browser | success, fail or cancel path, form identifiers | 303 to /funding with outcome and optional tranId | Attempt validation before redirect. No credit from browser fields. |
| GET | `/funding` | Shared verified contributor directory (P16) | JWT | Member | Paging | Verified contributions, recent five and aggregate summary | Each item contains only payerName, amountMinor, paidAt and state=`paid`; no transaction IDs or private/gateway fields |
| GET | `/funding/checkout` | Recover existing checkout | JWT | Member | Idempotency-Key header | Owner-only replay or recovery code below | Scoped to payer and current environment, never initiates, 404 when missing |
| GET | `/funding/my` | My attempts | JWT | Member | page 1–99999, pageSize 1–50 | Paged receipts, newest first | Always scoped to current payer |
| GET | `/funding/reconciliation` | Unresolved queue | JWT | Admin | page, pageSize | Pending rows oldest first | No rejected initiations or gateway identifiers |
| POST | `/funding/reconciliation/:tranId` | Gateway recheck | JWT | Admin | Empty request | Same as owner recheck | No status input or override |
| POST | `/funding/:tranId/reconcile` | Check existing payment | JWT | Payer | Empty body, no query | 200 checked, re-read receipt | Never initiates. Shares checkout rate limit. |
| GET | `/funding/:tranId` | Receipt state | JWT | D,V own receipt; A any record in current environment | Transaction ID | Authorized receipt | Donor/volunteer query by payer and transaction; admin may query any matching transaction; unauthorized or missing records return 404 |
| GET | `/dashboard/metrics` | Dashboard analytics | JWT | D,A,V | None | Role-scoped request status totals, 30 Dhaka-day request buckets; staff also receive activeDonors, donors receive assignedDonationCounts, totalAssigned and recentActivity | No-store; donor request counts are limited to their own requests; staff see aggregate totals only. Staff receive totalPaidMinor, uniqueContributors and fundingEnvironment. |
| GET | `/dashboard/request-trends` | Optional graph | JWT | A | period=day/week/month, from, to | Ordered bucket/count pairs | Bounded range, local calendar, fill gaps |
| POST | `/chat` | Donation education | Public | All | message | Answer and clinician notice | Rate and size limits, no records or model selection |

### P15 hosted checkout

Send a new random UUID in `Idempotency-Key` (16–100 ASCII letters, digits, hyphens or underscores). POST JSON to `/api/funding` with exactly `amount` (decimal string from 10 to 500000 BDT, up to two decimal places), `currency` ("BDT") and `phone` (Bangladesh mobile). The server derives payer identity and email from the authenticated account. An optional `name` (1–50 characters) is accepted only when the profile name is absent or unusable for the gateway; it never overrides a valid profile name. The gateway receives only customer name, email and phone; optional address, city, postcode and country fields are omitted rather than fabricated. Rate limit 20 submissions per active account per minute per process.

A receipt contains `tranId`, `amountMinor` (poisha), `currency`, `state`, `createdAt` and `updatedAt`. A rejected initiation also exposes `checkoutStage: "rejected"`. The initial payment state is always pending. A reused POST key with different normalized inputs returns 409. Only the reservation winner calls the gateway.

| Outcome | Client handling |
|---|---|
| 201 new session or 200 replay with checkoutUrl | Open only the configured gateway origin after explicit action. Check again on resume. |
| 202 CHECKOUT_EXPIRED | The 15-minute application replay window ended. Keep the record and key. Do not open the old URL or replace the session. |
| 202 CHECKOUT_UNCONFIRMED | A request is in flight, ambiguous or missing session evidence. Check again using GET. Seek operator review if unresolved. |
| 422 CHECKOUT_REJECTED | Explicit gateway initiation rejection without session evidence. The old key is closed to initiation. Only an explicit new attempt may use a fresh key and transaction reference. Ordinary 422 validation errors are different. |
| 502 invalid or uncertain response, 504 timeout | Keep the key. Query the existing attempt. No automatic gateway retry. |
| 404 on checkout recovery | Re-enter the original amount and mobile number (and the same fallback name when required) to retry the same POST with the original key. No automatic key rotation. |
| 503 unavailable | Check gateway configuration before retrying. |

GET /funding/checkout and repeated POSTs never issue a second gateway session for the same payer/key. Neither endpoint verifies payment. History and individual receipt responses exclude gateway URLs, session keys, contact details and fingerprints.

The public form POST accepts `success`, `fail` and `cancel` paths. Only a well-formed 30-character lowercase hex `tran_id` can accompany the fixed redirect. The protected UI reads the payer's actual record. Browser return text is untrusted. [Sandbox setup](environment-variables.md) and [verification controls](security-plan.md).

For browser coverage, use a temporary workspace copy without local environment files or build output and with dependencies inside the copy. Run `NEXT_PUBLIC_API_URL=http://127.0.0.1:43985/api npm run build --workspace=client`, then `node --test client/tests/funding.isolated.mjs`. Leave ports 33985 and 43985 free. This uses a fixture identity and intercepted checkout navigation, never the provider.

## Public master data (P08.5)

| GET path relative to /api | JSON response keys |
|---|---|
| /master-data | bloodGroups, districts, upazilas, cityCorporations |
| /master-data/blood-groups | bloodGroups |
| /master-data/districts | districts |
| /master-data/upazilas | upazilas |
| /master-data/upazilas?districtId=47 | upazilas belonging to the active district with code 47 |
| /master-data/city-corporations | cityCorporations |
| /master-data/city-corporations?districtId=47 | city corporations belonging to the active district with code 47 |

Each key contains an array sorted by sortOrder then code. Blood groups return code and label. Places return code, name and nameBn; upazilas and city corporations also return districtId. Only active rows and active parents qualify. No authentication or mutation endpoints. Successful responses allow five minutes of public caching. Unknown, repeated, malformed or inactive district filters and unrelated query keys yield 400. Database failures use the existing sanitized error handler.

Registration and profile updates retain the label in bloodGroup and string location codes in districtId and upazilaId. Submitted values must match active database records. Supply both location fields together on a change. Filter the existing public featured list in the browser without expanding its private projection or six-row limit.

Blood group fields remain label-valued for backward compatibility: existing `A+`-style records remain valid. Registration and profile mutations also accept an active master-data `code` such as `A_POSITIVE`, resolve it through MongoDB and persist its canonical label. Arbitrary labels and codes are rejected.

## P10 participant access

- GET `/api/donation-requests/:id` returns a server-derived `canClaim` flag. Public pending summaries omit private fields. Private reads require a live session. Missing credentials on nonpublic detail return 401, unrelated donors receive 403 and missing requests return 404.
- The requester and admin can read `assignedDonorName`, `assignedDonorEmail` and `assignedDonorPhoneNumber` after assignment. The assigned donor can read `requesterName`, `requesterEmail` and the request’s optional `contactNumber`. The UI shows Unavailable when data is missing. Staff queue access alone does not grant volunteer contact access.
- POST `/api/donation-requests/:id/confirm` accepts an empty JSON object and the current version in If-Match. Use the same bearer verified by GET `/api/auth/me` for the read-only dialog. Donors must have a valid mobile number saved through `/api/users/me`; the server re-reads it from the live actor and persists it with the atomic assignment. A 200 response returns the updated summary with optional request phone. Reload detail after success or 409 `CLAIM_CONFLICT`. There is no separate contact lookup by user ID.
- New assignments retain assignment-time phone snapshots; later profile edits do not change them. For legacy assignments with no snapshot, authorized requester/admin detail resolves the current profile phone using the stored assigned donor ID only. This fallback is read-only, does not backfill, and returns unavailable if the profile has no number.

## P11 donor history

- GET `/api/dashboard/metrics` takes no query parameters. Donors receive separate `totalRequests` and `requestCounts` for created requests, plus `totalAssigned` and `assignedDonationCounts` for accepted donations. The latter total includes inprogress, done and canceled. Missing buckets are zero. The 30-day series counts creations only.
- Donor-only `recentActivity` contains up to six newest events. Each has request `id`, `recipientName`, `scope` (created or assigned), transition `status` and ISO timestamp `at`. For created requests pending means creation. For assignments inprogress means acceptance. No actor identifiers, emails or phone numbers are included.
- GET `/api/donation-requests/my` accepts optional `scope=assigned`, `page` (1–10000), `pageSize` (1–50, default 10) and one of the four stored `status` values. Omit scope for created history and status for all. Unsupported keys including limit, duplicate keys and invalid values return 400. Results include items, page, pageSize and total after filtering. Assigned rows also carry requesterName and nullable assignedAt. Use authorized detail for email and phone.

## P12 public donor directory

`GET /api/donors?bloodGroup=A%2B&districtId=1&upazilaId=1` is public and does not require a bearer. All three filters are required; the active blood group is canonicalized, and the active upazila must belong to the active district. Optional `page` (1–10000, default 1) and `pageSize` (1–50, default 10) support deterministic name/ID ordering. Unknown, repeated, malformed, missing or invalid values return 400. Response items contain only `name`, nullable `image`, `bloodGroup`, `districtId` and `upazilaId`; the response is `Cache-Control: no-store`. The query is fixed to `role: "donor"` and `status: "active"` and uses an explicit inclusion projection. It never returns user IDs, email, phone number, role, status, or authentication fields. The UI loads reference data on page entry but fetches no donors until explicit form submission; changing filters clears stale results and does not search automatically.

## P13 admin account controls

`GET /api/users?page=1&pageSize=10&status=active` requires an active admin JWT and returns `{items,page,pageSize,total,activeAdminCount}`. `status` is optional and accepts only `active` or `blocked`. Each item contains only `{id,name,email,image,role,status}`; `activeAdminCount` is the current number of active admin accounts and lets the UI hide last-admin actions. The response is no-store. Paging defaults to 1/10 and caps at 10/50. Unknown or repeated parameters and malformed paging values return 400.

`PATCH /api/users/:id/role` accepts exactly `{role:"donor"|"volunteer"|"admin"}`. The target must be another active user, and the requested role must differ from the current role. All six distinct transitions among donor, volunteer and admin are supported. An active admin may be changed to donor or volunteer only when at least one other active admin remains. Self-targets are forbidden. `PATCH /api/users/:id/status` accepts exactly `{status:"blocked"}` or `{status:"active"}`. The last active admin cannot be blocked. Both mutation responses return the updated safe user fields plus the transactionally current `activeAdminCount` so the UI can update the affected row and last-admin controls without reloading. Invalid transitions return 409, missing IDs return 400 and missing users return 404. Donors and volunteers receive 403; missing or invalid sessions receive 401.

Both mutation routes recheck the active admin from MongoDB inside a transaction that writes the singleton `adminControl` lock. Role/status writes use conditional predicates; blocking deletes every target session in the same transaction, immediately invalidating existing bearer tokens. Unblocking creates no session; the member must sign in again. Concurrent administrator role changes and blocking serialize, and the final active admin cannot be demoted or blocked. The bootstrap runbook promotes the first admin out of band; there is no public bootstrap endpoint.

### P16 reconciliation and verified funding

`POST /api/funding/ipn` and the three return paths accept URL-encoded forms up to 16 KiB and 100 parameters without cookies or a bearer token. Use the existing lowercase 30-hex tran_id and provider val_id. Check verify_sign and verify_key when present. Owner and admin rechecks share the same service: query `merchantTransIDvalidationAPI.php` by the stored sessionkey first, then retry that official query by tran_id if the session lookup errors or yields no usable transaction. Validate HTTP status, JSON content type, response shape and `APIConnect`; use the environment-selected merchant credentials and request `format=json`. VALID/VALIDATED evidence is independently checked through `validationserverAPI.php`. Only canonical server evidence can change a record. Returns redirect even on unresolved validation.

IPN returns 200 for processed or matching repeated notifications, 400 for invalid fields, 404 for unknown transactions, 409 for conflicts, 413 for oversized forms and 503 with Retry-After 30 for temporary or unresolved verification. Acknowledgement does not imply payment. Owner reconciliation returns 404 for another payer. Never send validation IDs from the funding UI.

`GET /api/funding/my` includes environment and returns only the authenticated payer's receipt rows. Private receipts include the RiskLife `tranId`, amount, currency, state and timestamps, never gateway credentials or session data. Donor and volunteer requests for another payer's receipt return privacy-preserving 404. Admins may retrieve an authorized receipt by known `tranId` in the current environment; this response still excludes email, phone, session keys and gateway metadata.

`GET /api/funding` is the shared verified contributor directory. It returns environment, page, pageSize, total (transaction count), uniqueContributors, totalPaidMinor, items and recent (latest five independent of page). Each directory item contains exactly `payerName`, `amountMinor`, `paidAt` and `state: "paid"`; no contributor transaction IDs, email, phone, billing, session or gateway fields. Sort internally by paidAt then tranId, both descending, without serializing the identifier. Default page size 10. Only active members may read the directory. Owner-only `/checkout` and `/funding/:tranId/reconcile` remain payer-scoped; the admin recheck and unresolved queue are separate admin-only endpoints. Staff metrics return aggregate funding totals only. See [state transitions](database-design.md#p16-funding-ledger).

### P16.1 historical recovery

Use the existing owner endpoint or the separate admin recheck. Both accept only a 30-character lowercase hex reference, no body or query, and share the initiation rate limit. HTTP 200 returns `{checked:true,state,code,message}` with the result (`verified`, `failed`, `canceled`, `pending`, or `manual_review`). HTTP 409 means evidence conflicts or requires review; HTTP 503 distinguishes gateway unavailability, gateway credential/configuration trouble, and temporary storage failure using safe codes and messages. HTTP 400 rejects invalid input and 404 conceals unknown or unowned references. No new checkout is initiated and no raw response, credentials or stack trace is returned.

GET /api/funding/reconciliation returns environment, page, pageSize, total and items with tranId, payerName, amountMinor, createdAt, state, optional lastCheckedAt, reconciliationIssue, reconciliationAction (waiting, retry or review), reconciliationHttpStatus and sanitized gatewayResponseCategory. Diagnostics contain no raw payload or customer billing data. Same bounds as personal history. Only active admins may inspect or recheck this queue. Volunteers keep the redacted verified directory and staff aggregate. Donors and volunteers cannot read another payer's private receipt. See the [diagnostic procedure](system-architecture.md#investigating-a-pending-payment).
