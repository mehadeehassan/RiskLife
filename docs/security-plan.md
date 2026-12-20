# Security and integration verification

Proposed controls and negative tests. Use the [route table](api-specification.md) as the allowlist and [MongoDB predicates](database-design.md) as write conditions. Follow [OWASP REST guidance](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html). No live services are configured here.

## Identity and access

1. In P04 recheck the exact installed versions against [Express integration](https://better-auth.com/docs/integrations/express), [JWT plugin](https://better-auth.com/docs/plugins/jwt), [sessions](https://better-auth.com/docs/concepts/session-management), [options](https://better-auth.com/docs/reference/options) and [Mongo adapter](https://better-auth.com/docs/adapters/mongo). Mount the Express 5 Node handler at `/api/auth/*splat` before JSON parsing. Test cookie, token, claims, ID conversion, revocation, key rotation and direct HTTP bypass attempts before enabling public registration.
2. Let Better Auth hash and verify passwords, enforce length limits, expire sessions and handle cookie integrity. Use HTTPS, HttpOnly, Secure in production, host-only cookies and SameSite=Lax with same-site client/API hosts. Prefer same-site deployment to avoid third-party cookie failure. Enable credentialed requests only where cookies are needed. Set trusted origins to CLIENT_ORIGIN, keep origin and CSRF protections, check cookie-authenticated writes. Do not log credentials or send tokens through URLs.
3. Use the JWT plugin with asymmetric signing and encrypted private keys. Override default payload to avoid profile/contact leakage. Require subject user ID, sid bound to session ID (never session token), issuer `BETTER_AUTH_URL` (origin without trailing slash), audience that same origin plus `/api`, issued-at and expiry. Target five minutes. Disable unnecessary JWT response headers. Keep bearer in memory. Use a separate credentialed upload request for the short-lived avatar proof cookie. Send credentials on signup and on profile writes that consume proof, retaining the bearer requirement for profile writes. Explicitly request a token with the session cookie.
4. On every private business route parse exactly one bearer, verify signature with a maintained verifier against `BETTER_AUTH_URL` plus `/api/auth/jwks`, pin algorithm and issuer/audience, require expected claims and time bounds, allow minimal clock tolerance. Cache keys with bounded refresh on unknown kid, never follow token-supplied URLs. Deny unverifiable tokens. Confirm live unexpired session belongs to subject and read current user, status and role. Reject cookie alone. On logout revoke the session. On block revoke all sessions, prevent new login/token issuance and deny private actions even if an old JWT remains. On unblock require fresh authentication.
5. Set role/status input false and defaults server-side. Reject injected privilege fields and guard unused provider update, email-change and signup paths against bypass. Restrict auth routes to the documented flows. For the first admin, an authorized operator verifies the intended registered owner out of band and promotes that exact active ID in Atlas once, records the event and revokes old sessions. No public bootstrap endpoint. Subsequent promotions by another admin only. No demotion flow or self-block. Protect the last active admin against concurrent blocks with a serialized administrative operation.
6. Derive ownership from the verified subject. Staff reads never imply write access. Reject volunteer create, edit, delete and claim calls even by direct HTTP. With two concurrent claims one must win and the other receive 409. Recheck current state, version, actor and allowed target in the same conditional mutation. Test unrelated users, self-claim, replay, terminal changes, promoted participants and a blocked assignee (staff can resolve).

## Inputs and privacy

- Enforce exact CORS origin, Vary Origin, allowed methods and necessary headers including Authorization, Content-Type, If-Match and Idempotency-Key. Answer OPTIONS before JWT. A disallowed origin gets no allow-origin header. Provider POSTs require independent verification and no browser cookie.
- Allowlist scalar fields, validate body type, enums, lengths, dates, page bounds and location pairing. Reject nested query operators, dotted keys, unexpected fields and invalid IDs. Build filters, projections, sort keys and update operators in server code. Never pass raw objects into MongoDB. Escape rendered text, disallow raw HTML, use a restrictive CSP and restrict remote image hosts.
- Suggested starting limits per minute per IP and account where available: 5 login/signup attempts, 3 avatar uploads or payment initiations, 5 chat messages and 30 searches. Return 429 with retry timing. Configure trusted proxy hops, shared enforcement for replicas, separate provider protection and monitoring. Limit JSON to 32 KiB except narrowly configured provider routes. Record request IDs, decisions and actor IDs in restricted logs. Suppress tokens, addresses, chat text, provider payloads and validation URLs. Use safe errors and private no-store responses.
- For [ImgBB](https://api.imgbb.com/) accept one JPEG, PNG or WebP up to 2 MiB and 4096 px per side. Check signature and decoded dimensions, strip metadata, re-encode and reject SVG, remote URLs and malformed files. Server uploads via HTTPS with secret key, checks returned host and URL. Issue a short-lived signed HttpOnly cookie binding the URL to the signup browser or profile actor. Check it in the registration hook or profile service, then clear it. Handle timeouts without silently losing form data. Disclose public avatar hosting and orphan upload risk.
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
