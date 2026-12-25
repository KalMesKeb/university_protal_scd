# Team work plan

## Who does what

| Member | Part (branch) | Folders | Check before opening a pull request | Be ready to explain |
|---|---|---|---|---|
| 1 | `part-1-foundation` | `contracts/`, `shared/`, `services/identity/`, `docs/`, root files | `npm run typecheck`, `npm run lint:contracts`, `node --test tests/unit/auth.test.ts tests/integration/bus.test.ts` | Sessions, event bus, outbox (D3, D4) |
| 2 | `part-2-shell` | `frontend/shell/`, `frontend/design-system/` | `node tools/build.mjs shell`, `node tools/build.mjs design-system`, `node --test tests/unit/loader.test.ts` | Run-time loading and fault containment (D1, D2, D9) |
| 3 | `part-3-courses` | `frontend/courses-mfe/`, `services/academic/` | `node tools/build.mjs courses-mfe`, `node --test tests/unit/grading.test.ts` | Enrolment rules and the events they emit |
| 4 | `part-4-grades-reports` | `frontend/grades-mfe/`, `services/reports/` | `node tools/build.mjs grades-mfe`, `node --test tests/unit/reports.test.ts` | Report definitions, export, role scoping (D6) |
| 5 | `part-5-payments` | `frontend/payments-mfe/`, `services/payments/` | `node tools/build.mjs payments-mfe`, `node --test tests/unit/payments.test.ts` | Idempotency and settlement (D5) |
| 6 | `part-6a-notifications`, later `part-6b-integration` | `services/notifications/`, `deploy/`, `tests/contract/`, `tests/e2e/`, CI | 6a: `node --test tests/unit/notifications.test.ts`. 6b: all of `npm test`, `npm run test:e2e`, `docker compose up --build` | Redelivery, composition, deployment |

Also run `npm run typecheck` on every branch.

## Repository structure

```text
university-portal/
|-- .github/
|   |-- CODEOWNERS                  1
|   `-- workflows/ci.yml            6
|-- contracts/                      1 (changes need the affected owner too)
|   |-- openapi/*.yaml
|   |-- asyncapi.yaml
|   `-- ui-contract.d.ts
|-- shared/platform/                1
|-- frontend/
|   |-- shell/                      2
|   |-- design-system/              2
|   |-- courses-mfe/                3
|   |-- grades-mfe/                 4
|   `-- payments-mfe/               5
|-- services/
|   |-- identity/                   1
|   |-- academic/                   3
|   |-- reports/                    4
|   |-- payments/                   5
|   `-- notifications/              6
|-- tests/
|   |-- unit/                       each owner, one file per part
|   |-- integration/                bus: 1, portal: 6
|   |-- contract/                   6
|   `-- e2e/                        6
|-- deploy/                         6
|-- tools/                          build and lint: 1, local runner: 6
|-- docs/                           1 (everyone writes about their own part)
|-- docker-compose.yml              6
`-- package.json, tsconfig.json     1
```

## Bringing it together

1. Member 1 creates an empty GitHub repository, pushes `part-1-foundation` to `main`, and invites the others. It holds the contracts and every `package.json`, so `npm ci` works from the start.
2. Members 2 to 6 branch from `main` and add their part (6 adds 6a). These five pull requests do not depend on each other and can merge in any order.
3. When all five are merged, member 6 branches again and adds 6b. This is the first point where the whole portal runs.
4. Tag the result `v1.0.0` after CI is green and each member has run the demo in the README.

```bash
git clone <repository-url> && cd university-portal
git switch -c part-3-courses
cp -R ../team-parts/part-3-courses/. .     # the trailing /. includes hidden files
npm ci && npm run typecheck
git add -A && git commit -m "Add courses micro-frontend and academic service"
git push -u origin part-3-courses          # then open a pull request
```

## Rules that keep merges clean

- Edit only your own folders. Ask the owner for changes elsewhere.
- Agree a contract change first, in its own small pull request, then change code.
- Only member 1 changes `package-lock.json`. Ask before adding a dependency.
- Protect `main`: require a pull request and code-owner review.
- CI arrives with 6b. Before that, reviewers run the checks in the table.
