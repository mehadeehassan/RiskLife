# Security and integration verification

Proposed controls and negative tests. Use the [route table](api-specification.md) as the allowlist and [MongoDB predicates](database-design.md) as write conditions. Follow [OWASP REST guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html). P04 implements identity controls. Later modules remain planned.

## Identity and access

1. P04 uses Better Auth 1.7.31 with the [Express handler](https://www.better-auth.com/docs/integrations/express), [MongoDB adapter](https://www.better-auth.com/docs/adapters/mongo), [JWT plugin](https://www.better-auth.com/docs/plugins/jwt) and database-backed [sessions](https://www.better-auth.com/docs/concepts/session-management). Only sign-in/email, sign-out, get-session, token and jwks reach the provider before JSON parsing. Express handles me separately. P05 routes signup through a separate validated call to the same provider. Generic updates and email changes stay closed.
2. Let Better Auth hash and verify passwords, enforce length limits, expire sessions and handle cookie integrity. Use HTTPS, HttpOnly, Secure in production, host-only cookies and SameSite=Lax with same-site client/API hosts. Prefer same-site deployment to avoid third-party cookie failure. Enable credentialed requests only where cookies are needed. Set trusted origins to CLIENT_ORIGIN, keep origin and CSRF protections, check cookie-authenticated writes. Do not log credentials or send tokens through URLs.
3. The plugin signs five-minute EdDSA tokens with Ed25519 keys. Private keys remain encrypted. Rotation is configured at 30 days with a 600-second overlap. Keep the secret stable and plan key recovery before changing it. Cookie caching and implicit JWT response headers are disabled. The plugin supplies sub and iat. Its definePayload callback adds sid from the current session ID, excluding the session token and user details. Inactive users cannot open a session or obtain a JWT.
4. Express authenticate checks one bearer via jose against the fixed `BETTER_AUTH_URL/api/auth/jwks` key set (five-minute cache, five-second refresh cooldown). Require kid, pinned algorithm, issuer equal to the configured origin, audience equal to that origin plus `/api`, iat, exp and ObjectId sub and sid. Verify unexpired session ownership and current user on every request. Sign-out invalidates subsequent checks immediately after session deletion. Already authorized in-flight operations may finish. Missing identity or session yields 401. Blocked or invalid account state yields 403. authorize accepts explicit roles from the live actor only. A future admin block operation must also revoke all sessions so unblocking cannot restore an old session. For deployment enforce trusted proxy handling and shared rate limits across replicas.
5. Set role/status input false and defaults server-side. Reject injected privilege fields and guard unused provider update, email-change and signup paths against bypass. Restrict auth routes to the documented flows. For the first admin, an authorized operator verifies the intended registered owner out of band and promotes that exact active ID in Atlas once, records the event and revokes old sessions. No public bootstrap endpoint. Subsequent promotions by another admin only. No demotion flow or self-block. Protect the last active admin against concurrent blocks with a serialized administrative operation.
6. Derive ownership from the verified subject. Staff reads never imply write access. Reject volunteer create, edit, delete and claim calls even by direct HTTP. With two concurrent claims one must win and the other receive 409. Recheck current state, version, actor and allowed target in the same conditional mutation. Test unrelated users, self-claim, replay, terminal changes, promoted participants and a blocked assignee (staff can resolve).

### Dashboard boundary (P06)

Use the server session check at the layout and page boundaries and continue authenticating every private API call in Express. The path header carries navigation context only. Reject external URLs, path traversal, unsupported routes and control characters. Private responses and bearer requests are uncached. No browser token storage is used. An already rendered view may remain visible until focus or the next one-minute check. Backend session checks apply on every protected request.

Better Auth 1.7.31 can return success after a session deletion error. Express rechecks the original cookie through getSession with refresh and cookie caching disabled before forwarding the provider's cookie-clearing response. If a live session remains, return 503 and let the user retry. The browser announces logout only after confirmation. Missing, revoked and expired sessions are denied. An invalidated session may look anonymous when the browser has already removed the cookie.

### Self-service profile (P07)

All three active roles use the verified subject for `PATCH /api/users/me`. Reject any extra field including email, IDs, credentials, timestamps, role or status. Validate a nonblank name of at most 100 characters without control characters, trim it, check blood group membership, validate both location IDs against the same upazila record, and normalize any supplied Bangladesh `phoneNumber` to `01XXXXXXXXX`. Apply only supplied edits and a server timestamp with a single MongoDB `$set` conditioned on user ID, active status and current role. Better Auth marks phoneNumber as optional and non-input; registration cannot set it.

Send the bearer on photo upload for profile edits. Invalid bearers fail authentication. Guest signup proofs cannot authorize edits. Authenticated images use the same decoder and limits below with a centered 512 × 512 WebP crop. The profile HMAC binds purpose, actor ID, URL and expiry. Its separate cookie path is `/api/users/me`. Clear on save. A copied proof can be reused only for that actor and image within its lifetime. Canceling before save discards the preview locally. Failed saves and replacements can leave public images on ImgBB.

### Public reads and upload diagnostics (P08)

The featured query fixes filter, projection, order and limit in Express. It accepts no client filters or identity. Omit invalid location, date and blood group records. Exclude obvious contact patterns from bounded public text as a secondary check. Future publishing must review hospital and publicDescription for personal data. Raw messages and private identity fields never enter the projection.

Express generates a correlation UUID and logs failures using controlled stage, category, message, elapsed milliseconds, status and upstream HTTP status when available. Next passes the ID through or generates one on forwarding failure. Never log provider bodies, request headers, underlying exception messages or secrets. Keep the 12-second provider deadline and 20-second forwarding deadline. No automatic retries because a lost response can follow a successful upload. Failure issues no new proof and the browser leaves the existing profile unchanged.

### Donation request controls (P09)

Creation derives requester identity and email from the live active actor, forces pending status and rejects requester/status fields. Blood group, district and the selected upazila or city corporation are revalidated against MongoDB master data, including matching district membership and active state. A metropolitan location is stored as a city corporation, never as an upazila. Contact number is required, server-validated as a Bangladesh mobile number and normalized to `01XXXXXXXXX`. Dates combine a local Bangladesh date and time with fixed UTC+06:00 and must remain in the future.

Public listings, featured results and public details for guests or unrelated donors project only recipient, location, blood group, hospital, schedule and reference fields; they never include `contactNumber`. A public opaque request ID supports navigation to the existing detail route; it grants no access. Private address, message and requester identity are omitted from public projections. Only the owner, assigned donor, requester or an admin can receive request contact numbers. Volunteers can read and resolve in-progress records but their queue and detail responses omit contact numbers. Pending and private writes require an expected version through `If-Match`. Active donors only create P09 requests. Owners and admins can edit pending records. The owner or an admin may cancel a pending request; cancellation atomically retains all request information, records `resolvedAt`/`resolvedBy`, increments `version` and appends `statusHistory`. The application exposes no permanent-delete route. Canceled requests remain in owner history and are excluded from public and featured listings. Admins and volunteers can read the staff queue. Neither can create requests. Admins can edit pending requests, volunteers cannot claim or cancel pending requests. A pending public request is claimed with one conditional MongoDB update that checks pending status, public visibility, no assignment, future schedule and requester inequality. One assignment wins and replay or stale claims return 409.

Only an assigned donor, requester, admin or volunteer can resolve an in-progress request to done or canceled; this preserves the existing in-progress cancellation permissions. Pending→done is rejected, and canceled is terminal. The owner or admin may cancel pending; admin may cancel pending or in-progress; volunteer cannot cancel pending. Status updates atomically check the expected version, current status and actor ownership/participation as applicable. Edits and status changes repeat authorization in Express and do not rely on hidden frontend controls.

## Inputs and privacy

- Enforce exact CORS origin, Vary Origin, allowed methods and necessary headers including Authorization, Content-Type, If-Match and Idempotency-Key. Answer OPTIONS before JWT. A disallowed origin gets no allow-origin header. Provider POSTs require independent verification and no browser cookie.
- Allowlist scalar fields, validate body type, enums, lengths, dates, page bounds and location pairing. Reject nested query operators, dotted keys, unexpected fields and invalid IDs. Build filters, projections, sort keys and update operators in server code. Never pass raw objects into MongoDB. Escape rendered text, disallow raw HTML, use a restrictive CSP and restrict remote image hosts.
- Suggested starting limits per minute per IP and account where available: 5 login/signup attempts, 3 avatar uploads or payment initiations, 5 chat messages and 30 searches. Return 429 with retry timing. Configure trusted proxy hops, shared enforcement for replicas, separate provider protection and monitoring. Limit JSON to 32 KiB except narrowly configured provider routes. Record request IDs, decisions and actor IDs in restricted logs. Suppress tokens, addresses, chat text, provider payloads and validation URLs. Use safe errors and private no-store responses.
- P05 uses [Better Auth email signup](https://www.better-auth.com/docs/authentication/email-password) via signUp.email and server signUpEmail. Require the configured browser origin, JSON up to 32 KiB, nonblank name up to 100 characters, valid normalized email up to 254, nonblank password of 8–128 characters, a supported blood group and a matching district/upazila pair. Reject unknown fields including role and status. Preserve donor/active defaults and session cookies. The explicit 422 duplicate response reveals account existence. Apply rate limits and monitor abuse.
- Accept one JPEG, PNG or WebP file up to 2 MiB and 4096 pixels per side. Check MIME, signature and decoded dimensions. Sharp strips metadata, rotates and re-encodes to WebP at 512 × 512 pixels. POST to [ImgBB](https://api.imgbb.com/) with a server-only key, no redirects and a 12-second timeout. Only accept HTTPS image URLs on i.ibb.co. Bind the exact URL and expiry to a signed HttpOnly SameSite Strict signup cookie for ten minutes. Clear on success. The client may reuse a recent upload for nine minutes on retry. Public uploads can outlive a failed registration. No deletion or automatic rollback is provided.
- Express currently limits signup to five attempts and uploads to three per minute per connecting IP in each process. Users behind one Next.js proxy may share a quota. Before scaling, enforce client-specific limits at trusted ingress with shared storage. Never trust arbitrary forwarding headers.
- Confirm consent and permitted public fields before launch. Reveal only specified summaries. Keep precise addresses and emails out of public listings, PDFs and AI prompts. Obtain explicit notice for member-visible contributor names. Review retention and erasure with the operator before taking real data.

## SSLCommerz settlement

```mermaid
sequenceDiagram
  participant U as Member browser
  participant E as Express
  participant D as MongoDB
  participant S as SSLCommerz
  U->>E: JWT, amount, checkout fields and retry key
  E->>D: Reserve payer, unique transaction, amount and currency
  E->>S: Initiate hosted session
  S-->>E: Checkout URL
  E-->>U: Validated HTTPS destination
  U->>S: Pay on hosted page
  S->>E: IPN or browser return in either order
  E->>S: Validate using merchant credentials and val_id
  S-->>E: Canonical payment details
  alt Valid matching low risk payment
    E->>D: Conditional paid update once
  else Unverified or mismatched
    E->>D: Leave pending or flag for review
  end
  U->>E: Authenticated receipt lookup
  E-->>U: Stored owner result
```

- P15–P16 must reconfirm [merchant v4 contract](https://developer.sslcommerz.com/doc/v4/) and test in sandbox. Use separate sandbox and live accounts, allowlisted sandbox.sslcommerz.com or securepay.sslcommerz.com, HTTPS and fixed server callback URLs. Register IPN in the merchant panel. POST `/gwprocess/v4/api.php` with unique transaction ID up to 30 characters, BDT amount within merchant limits, donation product, no shipping and required real customer fields. Allow only the expected hosted checkout origin. Never send merchant credentials to the browser.
- Reserve the attempt before contacting the gateway. Deduplicate by payer and retry key, compare original amount and request fingerprint. Return the prior attempt on retry. On uncertain initiation query provider status before retrying. Session success means pending only.
- Accept bounded form POSTs. Treat redirect paths, query strings and submitted statuses as untrusted. Check provider signature per current contract where supplied or mandated, reject malformed notifications, locate the original transaction and independently validate val_id through the configured server validation endpoint `/validator/api/validationserverAPI.php`. Require VALID or VALIDATED, matching transaction and validation IDs, correct merchant environment, exact gross amount in poisha and BDT, check original currency fields if present. Never compare net proceeds. High or unknown risk, mismatches or reused bank references go to review without credit.
- Only verified evidence may settle initiated or pending records. For previously failed, canceled or review records require fresh provider reconciliation and explicit review before settlement. Unverified fail/cancel redirects cannot change accounting. Only confirmed negative provider status can close an unpaid attempt. Success/failure callbacks cannot downgrade paid. Identical repeats acknowledge without another write. Totals derive from paid documents. No separate increment. On timeout leave unresolved and retry with bounded backoff via provider retries and an operator reconciliation procedure. Alert on aged attempts.
- Redirect only to the configured client result URL with an opaque transaction reference. Restore session and query by payer. Never expose another receipt, raw callback or payment credentials. Test tampering, callback order, missing browser return, forged signatures, duplicate parallel IPNs, wrong amount/currency, sandbox crossover and temporary validation failure.

## Educational chat

Use the server-side [OpenAI Responses API](https://platform.openai.com/docs/api-reference/responses/create) with a reviewed model, fixed instructions, no tools, no database access and storage disabled where supported. One message up to 1000 characters, cap output at 300 tokens, 12 second timeout and daily project budget alerts plus an application usage ceiling. Minimize personal data before sending. Treat prompts and model output as untrusted plain text. Restrict to basic donation education, avoid personalized eligibility decisions, diagnosis, emergency triage or prescriptions. Always append a clinician referral outside the model. Refuse unrelated or unsafe requests. For urgent concerns direct users to local emergency care. On timeout, quota or unsuitable output show a safe fallback and retry option without inventing advice. Test prompt injection, data requests, long input and outages.

## Master data controls (P08.5)

Expose only active, sorted reference fields via GET. Reject extra query keys, duplicate values and invalid district codes. Upazilas require an active parent. No donor, volunteer or admin mutation endpoint exists. Restrict provisioning to authorized database operators. Any future editor needs explicit administrative authorization.

Check scalar input types before building native MongoDB filters. On signup and profile edits, query the active blood label, district code and matching child code with districtId. Do not trust the five-minute browser cache for writes. Reject invalid selections before any user mutation. Database failures must not enable fallback to seed files. Do not log profile values during compatibility checks.

## P10 contact boundaries

Check the live actor against the stored requester and assigned donor IDs for every private read, including nonpublic pending records. An admin has explicit access. A volunteer role alone grants neither party’s contact identity. Never serialize assignment emails or donor phone numbers into list, featured or management responses. Private detail uses no-store. Request contactNumber is supplied by the requester and is never attributed to the donor. A donor’s other requests are not a phone directory.

Use the verified bearer for the read-only confirmation dialog and the conditional write. Donors without a valid profile mobile number are directed to `/dashboard/profile` and cannot confirm. The endpoint accepts an empty body and rejects submitted identity fields; the server derives the current profile phone again and snapshots it atomically with donor ID, name, email and assignment time. The requester and admin receive the donor phone in authorized detail; the assigned donor sees the requester's approved contact. Existing assignments without a phone snapshot resolve the current profile phone only for authorized detail and are not backfilled. New snapshots do not change after profile edits. The server checks the expected version and appends only one winning transition. Cancellation of the dialog performs no write. A conflict re-reads detail under the current permissions.

## P11 activity privacy

Both metrics and history use the active account from the live bearer guard. Only donors can use /my. The scope flag changes which stored ID is compared to that account. No caller can choose an account ID. Apply ownership before grouping, sorting, pagination and counting. Only the assigned donor’s private history includes the requester display name. Neither list returns email, phone, address or raw history. The donor timeline omits changedBy and is absent from staff metrics. Continue using P10 detail authorization for contact access. Private reads are no-store.

## P12 public donor directory

The public GET `/api/donors` accepts only the documented bloodGroup, districtId, upazilaId and bounded paging parameters. Limit searches to 30 per IP per minute per process; use shared enforcement at trusted ingress before scaling replicas. Require all three search filters and revalidate the active blood group, district and matching active upazila in MongoDB; never trust client roles or status. The query itself fixes `role: "donor"` and `status: "active"`. Use an explicit inclusion projection and serialize only donor name, nullable avatar URL, blood group and area codes. Do not expose `_id`, email, phone, role, status or Better Auth data. Responses are no-store. No donor query runs until explicit user submission, and filter changes do not trigger it. Reject repeated, unknown, malformed, missing and invalid query values with a safe 400 response; database errors use the central sanitized handler.
