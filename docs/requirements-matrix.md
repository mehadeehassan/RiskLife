# RiskLife requirements matrix

The source is [Assignment-10_CAT_0002, B14, pinned public transcription](https://github.com/tahxin/OneDrop/blob/8ba9e2ebe7915ddb039106ecb7af9cbb2f512548/Assignment-10_CAT_0002.md). Read from objective through submission. No issuer file was supplied in the repository, so confirm edition and any separate video instructions before submission. The approved RiskLife stack and explicit permissions take precedence over alternatives in the brief. The unrelated survey wording is treated as generic process guidance.

Each ID has one owner in the [roadmap](development-roadmap.md). P01 is this plan. All features below are proposed. Core includes grading gates, Challenge is scheduled as required, Optional can be deferred, and Decision identifies a RiskLife interpretation.

| ID | Requirement | User Role | Frontend | Backend | Priority | Planned Prompt |
|---|---|---|---|---|---|---|
| R01 | §1 connect donors and requesters. Budget 15–20 minutes for initial scope, then build incrementally with explicit contracts | Team | Next App Router, TypeScript, Tailwind, shadcn/ui | Modular Express TypeScript, native MongoDB | Core | P01 |
| R02 | UI research and original recruiter-ready identity, avoid course clones | All | Contrast, alignment, typography, spacing, same headings, logo and buttons | — | Core | P02 |
| R03 | Responsive phone, tablet and desktop layouts | All | Equal grid cards, consistent image crops, readable text, accessible states | — | Core | P02 |
| R04 | §3, §9 all eight groups and dependent Bangladesh district/upazila selectors | All | Shared choices from linked resource | Validate IDs and membership | Core | P02 |
| R05 | §1 protect configuration and database credentials | Team | Only public API URL | Atlas URI, validation, pool, indexes, startup and shutdown | Core | P03 |
| R06 | §3 Better Auth email/password identity and sessions via MongoDB adapter | Members | Auth client contract | One user, default donor and active, protected attributes | Core | P04 |
| R07 | §10 JWT verification and role protection for private APIs | Members | Obtain and renew short bearer | Verify claims, live session, current role and block state | Challenge | P04 |
| R08 | §3 public signup, email, name, avatar, group, district, upazila, password and confirmation | Guest | Register, link to login | Validate and persist. No required verification, recovery or social flow | Core | P05 |
| R09 | §3 ImgBB avatar | Guest, member | Preview and upload | Inspect image, upload with server key | Core | P05 |
| R10 | §3 login, logout and return navigation | Guest, member | Login links to signup, email/password form, sign out | Session creation and revocation via R06 | Core | P06 |
| R11 | §4 protect private pages and preserve valid login on reload | Members | Full-width dashboard, responsive sidebar, no public top navbar, role links, profile access | Identity endpoint, deny by default | Core | P06 |
| R12 | §4 profile at `/dashboard/profile` | Members | Name, email, avatar, location, group and optional mobile number. Read-only → Edit → Save → locked, email always locked | Self-only updates; normalize optional Bangladesh mobile number | Core | P07 |
| R13 | §5 public home and navigation | All | Logo and requests, guest login or member funding and avatar menu with dashboard and logout | Session-aware state | Core | P08 |
| R14 | §5 hero heading, Join as a donor and Search Donors, original feature section | All | Link to registration and search, explain matching | Published feature | Core | P08 |
| R15 | §5 contact form and phone, useful themed footer, current X mark for social link | All | Validated contact fields, visible phone and real links | Store contactMessages with shared limiter; no public read endpoint | Core | P08 |
| R16 | §1–2 admin content management, scope unspecified | Admin | Edit featured title and copy | Persist a single public feature | Decision | P08 |
| R17 | §4.1 `/dashboard/create-donation-request` | Active donor or admin | Read-only requester name/email, recipient name, district and either upazila or city corporation, hospital, required contact number, full address, group, date, time, reason, submit. No status input | Derive active-session requester and pending, validate and normalize phone/location server-side, reject blocked users and volunteers | Core | P09 |
| R18 | §4.1 edit on separate page with update/cancel/delete actions | Active donor owner or admin | Shared edit, cancellation and accessible soft-delete confirmation UI | Scoped versioned edits, soft cancellation and atomic soft deletion | Core | P09 |
| R19 | §6 public pending requests only | All | Recipient, location, group, date, time, View | Limited pending projection | Core | P10 |
| R20 | §7 private details with all creation fields, guest to login then return | Members | Full detail page | Enforce visibility by state | Core | P10 |
| R21 | §7 Donate opens modal with locked donor name/email/mobile and Confirm | Donor, admin | Mobile number is optional; show "Not provided" and an optional profile link | Atomic pending → inprogress, bind authenticated donor and snapshot profile phone or null | Core | P10 |
| R22 | §4.1 resolve inprogress to done or canceled only | Assigned donor, requester, staff | Done and Cancel only during inprogress, hide after either | Authorize transition, prevent replay | Core | P10 |
| R23 | §4.1 donor home `/dashboard` | Donor | Named welcome, up to three newest own requests, hide section if empty, View all link | Requester scope and limit | Core | P11 |
| R24 | §4.1 recent and full tables share columns and controls | Donor | Recipient, district/upazila only, date/time, group, status, assigned name/email only in progress, view/edit/cancel and eligible transitions | Authorized row data | Core | P11 |
| R25 | §4.1 `/dashboard/my-donation-requests` | Donor | All owned rows, four status filters, separate assigned view | Scope by actor, never arbitrary user | Core | P11 |
| R26 | §4.1 pagination challenge | Donor | Accessible paging, reset on filter change | Bounded list and count | Challenge | P11 |
| R27 | §9 public donor search | All | No initial donor fetch; require explicit submit of group, district and dependent upazila; show accessible loading, error, empty and paged results | Exact active-donor matches, server-validated active location pair, public name/image/group/area only; no contact or auth fields | Challenge | P12 |
| R28 | §2 bootstrap first admin in database | Operator | No signup override | Controlled one-time promotion and verification | Core | P13 |
| R29 | §4.2 `/dashboard/all-users` | Admin | Paged table, avatar, email, name, role, status badge, active/blocked filter, eligible inline row actions | Admin-only query | Core | P13 |
| R30 | §4.2 block active and unblock blocked accounts | Admin | State-specific actions | Invalidate sessions, enforce immediately | Core | P13 |
| R31 | §4.2 change roles between donor, volunteer and admin | Admin | Offer only valid role changes, never the current role | Allow all six distinct transitions; deny self-targets and changes that would remove the last active admin | Core | P13 |
| R32 | §4.2 `/dashboard/all-blood-donation-request` | Admin | Same table, pagination and filters across owners, all authorized controls | All-record management | Core | P14 |
| R33 | §4.3 same queue with view, filter and resolution only | Volunteer | View, filter and valid status actions only | Deny creation, claim, edits, deletion and user management | Core | P14 |
| R34 | §8 private funding, Give Fund at top | Members | Amount and checkout form | SSLCommerz hosted initiation in BDT | Core | P15 |
| R35 | §8 verify payments | Gateway, payer | Pending, confirmed and unsuccessful return states | Validate IPN and callbacks server-side, reconcile once | Core | P16 |
| R36 | §8 show all confirmed funds | Members | Table of contributor name, amount and date | Redacted shared ledger, private receipt | Core | P16 |
| R37 | §4.2–4.3 identical staff home, dashboard visualization | Admin, volunteer | Named welcome, three original icon/value/title cards and status graph | Donor count, total requests, status counts | Core | P17 |
| R38 | §8 dashboard funding total | Admin, volunteer | Verified BDT card value | Sum verified gross payments once | Challenge | P17 |
| R39 | §11 AI donation education | All | Plain answers on eligibility, preparation, process and aftercare, visible clinician notice and privacy reminder | Bounded Gemini Interactions call with safety fallback | Challenge | P18 |
| R40 | Optional motion | All | Subtle, reduced-motion aware | — | Optional | P19 |
| R41 | Optional PDF of donor search results | Searcher | Print filtered results to PDF | Same public projection | Optional | P19 |
| R42 | Optional daily, weekly and monthly request charts | Admin | Admin home period switch | Group requests by creation date | Optional | P19 |
| R43 | Deployment and regression gate | Team | Live landing, all routes reload, private refresh remains signed in | Production health, correct origins, no unexpected 404 or 504 | Core | P20 |
| R44 | Grading and process evidence across phases | Team | At least 20 meaningful client commits | At least 12 meaningful server commits, descriptive history | Core | P20 |
| R45 | README maintained throughout, final submission | Team | Name, purpose, live URL, features, packages, client link | Server link and private evaluator admin credentials | Core | P20 |

R44–R45 are audited at release. Start accumulating genuine changes and maintaining the README immediately. The brief suggests ChatGPT for early fixtures. Use synthetic, reviewed samples in development only. The resource lists and explanation video are aids, not extra product pages.

P09 implementation adds R17 and R18 through `/dashboard/create-donation-request`, `/dashboard/my-donation-requests`, `/dashboard/requests/:id/edit`, public `/donation-requests`, request detail, conditional claim and role-aware status resolution. Cancellation is a terminal soft status, not deletion. P10 discovery/lifecycle details outside P09 remain pending.
