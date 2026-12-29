# University Student Portal (SWEG5107, project P8)

A portal whose Courses, Grades and Payments interfaces are built and deployed separately and combined in the browser at run time.

## Run it

```bash
cp .env.example .env
docker compose up --build
```

Portal: http://localhost:8080. Captured e-mail: http://localhost:8025.

Without Docker (Node 22.18 or newer; one process, in-memory data):

```bash

npm ci
npm run dev
```

| User | Password | Role |
|---|---|---|
| `hana`, `dawit` | `demo-pass-123` | student |
| `registrar` | `demo-pass-123` | registrar |

## Test it

```bash
npm run typecheck
npm run lint:contracts
npm test                          # unit, contract, integration (uses redis-server if installed)
npx playwright install chromium   # once
npm run test:e2e
```

## Five-minute demonstration

1. Sign in as `hana`. Enrol in Research Methods (Courses, React).
2. Open Payments (plain Web Components). The fee exists because of the `course.enrolled` event. Pay it and approve in the sandbox.
3. Open Notifications, then http://localhost:8025 to see the e-mail. Download the payment report.
4. Run `docker compose stop grades-mfe`, reload, and open Grades. Only that module fails. Run `docker compose start grades-mfe` and press "Try again".
5. Sign in as `registrar`. Publish a grade (Vue), then open Insights for the grade distribution and portal usage.
6. Independent release: change `meta.version` in `frontend/grades-mfe/src/main.js`, run `docker compose up -d --build grades-mfe`, reload. No other container is rebuilt.

## Using Chapa test mode instead of the mock

Set `PAYMENT_PROVIDER=chapa`, a `CHASECK_TEST...` key and your webhook secret in `.env`. Live keys are rejected at start-up. Chapa cannot call a `localhost` webhook, so either use a tunnel and set `PUBLIC_URL`, or rely on the verification that runs when the payer returns. This adapter has been tested only against a stubbed HTTP client, so try it with your own test key before demonstrating it.

## Layout

| Path | Contents |
|---|---|
| `frontend/` | shell, design system, three micro-frontends |
| `services/` | identity, academic, payments, notifications, reports |
| `shared/platform/` | HTTP, auth, event bus and outbox library used by services |
| `contracts/` | OpenAPI, AsyncAPI, UI contract |
| `deploy/`, `docker-compose.yml` | images and gateway |
| `docs/DESIGN.md` | design decisions and analysis |
