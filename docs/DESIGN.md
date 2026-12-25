# Design report: Micro-Frontend University Student Portal

SWEG5107 Software Component Design, project P8.

## 1. Problem and quality goals

Separate teams must build the courses, grades and payments interfaces, and users must see one portal. The features are deliberately few. The quality goals that drive the design, in priority order, are:

1. **Independent delivery.** A team releases its part without rebuilding the others.
2. **Fault containment.** One broken part does not break the portal.
3. **Correct money handling.** No double charge, and nothing marked paid without proof.
4. **Replaceability.** Payment provider, broker and mailer can be swapped behind an interface.
5. **Testability.** Every required interface can be substituted in a test.

## 2. Components

![Component diagram](diagrams/component.svg)

| Component | Responsibility | Provides | Requires |
|---|---|---|---|
| Shell | Sign-in, navigation, loading modules, notification inbox. No academic or payment logic. | IPortalContext | IMicroFrontend, IDesignSystem, ISession, INotifications, IReports (usage) |
| Courses MFE | List courses, enrol, drop | IMicroFrontend | IPortalContext, IDesignSystem, IAcademic |
| Grades MFE | View or publish grades, insights | IMicroFrontend (two elements) | IPortalContext, IDesignSystem, IAcademic, IReports |
| Payments MFE | Fees, checkout, history | IMicroFrontend | IPortalContext, IDesignSystem, IPayments |
| Design system | Tokens, styles, `ds-alert`, `ds-export` | IDesignSystem | IReports URL format (export links) |
| Identity | Users, roles, sessions | ISession, IJwks, IContacts | none |
| Academic | Courses, enrolments, grades | IAcademic, IEnrolmentEvents, IGradeEvents | IJwks, IEventBus |
| Payments | Invoices, payment lifecycle | IPayments, IPaymentEvents | IJwks, IEventBus, IEnrolmentEvents, IPaymentProvider |
| Notifications | In-app and e-mail messages | INotifications | IJwks, IContacts, IEventBus, ISmtp, domain events |
| Reports | Filtered reports, PDF and Excel, usage summary | IReports | IJwks, IAcademic, IPayments |

In code, a service's required interfaces are the parameters of its factory function (for example `createPayments({ bus, verify, provider })`). Tests pass substitutes through the same parameters.

Contracts: `contracts/openapi/*.yaml` (REST), `contracts/asyncapi.yaml` (events), `contracts/ui-contract.d.ts` (shell to micro-frontend).

## 3. Composition and integration

| Style | Where | Why it fits |
|---|---|---|
| Hierarchical | Shell contains micro-frontends, which use design-system elements | A parent controls a child's life cycle through a small contract |
| Event-driven | Academic, Payments, Notifications | The producer does not need to know who reacts |
| Sequential | Report: fetch, shape, render. Payment: reserve, initialise, verify, settle | Each step needs the previous result |
| Additive | New module by manifest entry; new report by definition; new message by template | Extension without editing the host's logic |

| Integration pattern | Where |
|---|---|
| Mediated | Gateway between browser and services; Redis between producers and consumers |
| Direct | Reports calls Academic and Payments; Notifications calls Identity for an address |
| Loose coupling | Runtime manifest and custom elements; versioned events |

The direct calls are a deliberate exception. A report or an e-mail address is needed *now* and must be current, so copying that data through events would add a second source of truth for little gain. The cost is temporal coupling: reports return 502 while Academic is down, and e-mails are retried while Identity is down.

![Payment sequence](diagrams/payment-sequence.svg)

![Deployment](diagrams/deployment.svg)

## 4. Decisions and analysis

### D1. Custom elements loaded from a runtime manifest

| Option | For | Against |
|---|---|---|
| **Custom elements + native ES modules** (chosen) | Browser standard; any framework; no shared build; contract is small and testable | No automatic sharing of libraries; we write the loader |
| Webpack or Vite Module Federation | Shares dependencies at run time; widely used | Couples teams to compatible bundler plugins and shared-version rules |
| single-spa | Mature lifecycle and routing | Another framework to learn for four modules |
| iframes | Strongest isolation | Awkward sizing, navigation and focus; heavier |
| npm packages at build time | Simplest, type-safe | Every release rebuilds the shell, which defeats goal 1 |

The assignment suggests Module Federation but allows any current technology. Its main advantage is dependency sharing, and we have nothing to share because the three modules intentionally use React, Vue and no framework. That demonstrates independence but is not free: a user downloads two runtimes (gzipped: courses 69.5 kB, grades 23.7 kB, payments 1.6 kB, shell 2.4 kB). A real organisation would usually standardise on one framework and revisit this decision.

### D2. Contract: `meta`, one element, one `context` object

The shell sets `element.context` before attaching the element. A module may use only what is in that object plus design-system tags. The shell rejects a module with a different `contractVersion`, times out slow loads, and offers a retry with a new URL because browsers cache failed imports. An error thrown later inside a module's event handler cannot take down another module's DOM, but a module that loops forever would still freeze the tab. Only iframes prevent that.

### D3. Cookie session, verified locally by each service

Identity signs a short EdDSA token and stores it in an `HttpOnly`, `SameSite=Strict` cookie. Services verify it with Identity's public key, so there is no call to Identity on each request and no shared signing secret. Micro-frontend code cannot read the token. Cookie-authenticated writes from another origin are also refused.

**Limit to state plainly:** all modules run in the shell's origin. A malicious module cannot steal the token but *can* act as the user while the page is open. Independent teams here are trusted teams. The manifest accepts only same-origin `/mfe/` paths, and the Content Security Policy blocks other scripts.

We wrote a small identity service instead of running Keycloak. Keycloak would be the better production choice (standard OpenID Connect, password reset, MFA). For this project it adds a large container and realm configuration around two roles. Because services depend only on a token verifier, moving to Keycloak changes configuration and claim mapping, not business code.

### D4. Events with a transactional outbox

Writing to the database and publishing to the broker are two systems, and a crash between them loses an event. Each producer therefore stores the event in the same transaction as the change, and a relay publishes it afterwards. The result is at-least-once delivery, so each consumer is idempotent: Payments records processed event ids, and Notifications has a unique `event_id`. A message that fails five times moves to `portal.events.dead`. While it is retried, later messages for that group wait (head-of-line blocking). This keeps order, which matters for enrol followed by drop.

Consistency is eventual: an invoice appears a fraction of a second after enrolment.

### D5. Payment safety

| Threat | Defence | Test |
|---|---|---|
| Double click or retried request | Idempotency key, plus a unique index allowing one pending payment per invoice | concurrent requests |
| Forged callback | HMAC signature, constant-time comparison | forged webhook |
| Trusting the callback or redirect | Server calls `verify` before settling | every settlement test |
| Wrong amount or currency | Compared with the invoice; left pending and logged | wrong amount |
| Repeated callback | Conditional update from `pending` only | three webhooks |
| Lost callback | Verification again when the payment is read | contract chain |
| Real money | Adapter refuses non-test Chapa keys | live key |

Money is stored as integers in santim. If a student drops a course while a payment is pending and it then succeeds, the invoice is marked paid. A real system would open a refund, which is out of scope.

### D6. Reusable Notification and Report components

Neither contains portal logic in its core. Notifications takes a map from event type to template. It expects `data.studentId` as the recipient field, which another project would rename. Reports takes a list of definitions (roles, filters, columns, a `build` function) and a data-source interface, and forwards the caller's token so the owning service still decides what that user may see. Grade values are kept out of e-mails because mail is not a confidential channel.

### D7. One database per service; SQLite

No service reads another's tables. SQLite (built into Node) avoids five database servers. It allows one writer and one instance per service, so scaling out needs PostgreSQL. SQL is confined to each service's `app.ts` and `mock.ts`. There is no separate repository layer, which we accept at this size.

### D8. A shared platform library for services

It removes duplicated security and messaging code, but it couples services at build time: a change can affect all five. It holds no domain types. Events are agreed through AsyncAPI, not shared classes. With truly separate teams it should be versioned and published as a package.

### D9. Design system served at run time from `/ds/v1/`

All modules look the same without rebuilding. The risk is that a change reaches everyone at once, so breaking changes go to `/ds/v2/`. Elements use light DOM, so there is no style isolation between modules; the convention is that modules use only `ds-` classes and add no global CSS. Shadow DOM would enforce this at the cost of more complex theming.

## 5. Reuse

The criteria are functional fit, maturity and maintenance, licence, security record, integration cost, and ease of replacement. **Check these against the list in Chapter 5 of your course text and adjust the headings to match it.**

| Component | Role | Why selected | Main risk and containment |
|---|---|---|---|
| Redis Streams (ioredis) | Event bus | Consumer groups and replay in one small container; lighter than RabbitMQ or Kafka here | Licence terms have changed between Redis versions, so check the image you ship. Behind `EventBus` |
| Express 5 | HTTP | Very mature; MIT; handles async errors | Minimal, so validation is ours (Zod) |
| jose | JWT and JWKS | Standards-complete; no dependencies; MIT | Pinned algorithm list |
| Nodemailer | SMTP | De facto standard; MIT-0 | See audit note |
| PDFKit, ExcelJS | Export | Generate files without a headless browser or office suite | Standard PDF fonts cannot draw Ethiopic script; ExcelJS needs an override (below) |
| React, Vue | Module UI | Mature; MIT | Download size (D1) |
| nginx | Gateway, static files | Proven and small | Configuration is not type-checked, so it was run and exercised |
| Mailpit | Test mailbox | Real SMTP with no real delivery | Development only |
| Chapa (test mode) | Payment provider | Ethiopian gateway with ETB support | External and untested here. Behind `PaymentProvider` |

**Audit finding.** During development `npm audit` reported high-severity advisories in an older Nodemailer line and in packages pulled in by ExcelJS (`unzipper`, `uuid`). We upgraded Nodemailer and added `overrides` for the two transitive packages. The audit then reported no vulnerabilities, and an export round-trip test passes. Overrides are a maintenance debt: recheck them when ExcelJS releases.

## 6. Verification

| Layer | What it shows |
|---|---|
| Unit | GPA, payment rules, redelivery, report rendering, login, module loader |
| Contract (API) | Real responses match OpenAPI; real events match AsyncAPI; no undocumented routes |
| Contract (UI) | Each built bundle registers its element, renders from `context` and reports contract version 1 |
| Integration | Redis retry and dead-letter; grade to notification, e-mail and PDF; internal routes hidden; cross-site write refused |
| End to end (Chromium) | Enrol, pay, notify, export; a failing module is contained and recovers; role differences |

At the time of writing: 41 unit, contract and integration tests and 3 browser tests pass. Line coverage is 96.6% and branch coverage 82.8% over services, the platform library and the shell loader (micro-frontend views are not in that figure).

The topology was also run as separate processes behind the nginx gateway with real Redis and a test SMTP sink, including stopping the grades static server. **The Docker images and `docker-compose.yml` themselves have not been run**, because no Docker engine was available. The CI workflow builds and starts them; run `docker compose up --build` before submitting.

## 7. Limitations and next steps

- Identity creates its signing key at start-up, so a restart signs everyone out. Verifiers fetch the new key, possibly after a short cache delay. Mount a persistent key for production.
- The login throttle is in memory and per username, so someone could lock another user out for a minute.
- An abandoned checkout stays pending and is offered again. Expiry and a scheduled reconciliation job are needed.
- One term, no prerequisites or timetable clashes, no user administration.
- Only the registrar and student roles exist; there is no lecturer role.
- Adding a module needs a manifest entry and a gateway location, though no shell code. A module registry service would remove the gateway edit.
- No TLS, central logging, tracing or metrics. Set `SECURE_COOKIE=true` behind HTTPS.
- Image tags name a version line, not a digest.

## 8. Team ownership

| Member | Area | Name |
|---|---|---|
| 1 | Platform library, contracts, identity, documentation lead |  |
| 2 | Shell and design system |  |
| 3 | Courses MFE and Academic service |  |
| 4 | Grades MFE and Report component |  |
| 5 | Payments MFE and payment service |  |
| 6 | Notification component, deployment, system tests |  |

The Grades MFE (member 4) reads the Academic service (member 3) only through IAcademic, so a change to that contract needs both members' approval.
