# End-to-end tests (Playwright)

Three **fictional** scenarios live in `fixtures/scenarios.ts` and are seeded by
`seed/` into the database in `DATABASE_URL`:

| Key | Company | Exercises |
| --- | --- | --- |
| `us-startup` | Lumen Fieldworks, Inc. (US-DE) | founders, option pool, two post-money SAFEs, seed round |
| `br-ltda` | Cerrado Sintético Tecnologia Ltda. (BR) | quotas, investimento-anjo contract (LC 155/2016) |
| `group-parent` / `group-subsidiary` | Quillon Systems, Inc. → Quillon Brasil Software Ltda. | US-DE parent with 10,000,000 authorized shares at $0.00001 par, 100%-owned BRL subsidiary |

All names and e-mails are made up and use the reserved `.example` TLD. The
seed never deletes data (the ledger is append-only): it seeds each scenario
whose company is missing and leaves existing ones alone, so a database
seeded by an older version of the scenarios keeps the old data. Use a
dedicated database and reset it for a clean slate, always with an explicit
E2E `DATABASE_URL` so a copy-paste can't wipe your dev database:

```bash
DATABASE_URL=postgres://captable:password@localhost:54321/captable_e2e \
  pnpm exec prisma migrate reset --force --skip-seed
```

**Safety guard.** The seed creates admin users whose password is public in
this repository, so it refuses to run unless the database host is local
(`localhost`, `127.0.0.1`, `::1`) or the database name contains `e2e` or
`test`. Set `E2E_ALLOW_SEED=1` only for a disposable database (the CI job
does). `NODE_ENV=production` always refuses.

## Running locally

```bash
# 1. A migrated, dedicated Postgres (never point this at real data)
export DATABASE_URL=postgres://captable:password@localhost:54321/captable_e2e
pnpm exec prisma migrate deploy

# 2. Browser (once)
pnpm exec playwright install chromium

# 3. Run (seeds, starts `next dev` or reuses a server on :3000)
pnpm e2e
```

Useful variables: `E2E_PORT`, `E2E_BASE_URL` (test an already running app,
no web server started), `E2E_SKIP_SEED=1`, `E2E_PASSWORD`, `E2E_SKIP_BUILD=1`
(CI: reuse an existing build), `E2E_ALLOW_SEED=1` (see the guard below).

Scenario admins log in as `admin@<scenario-key>.example`. Seed manually with
`pnpm e2e:seed` to explore a scenario in the browser.

## Layout

- `fixtures/` – schema-agnostic scenario data (decimal strings + ISO-4217, share counts as integer strings)
- `seed/` – validation, the target guard (`guard.ts`) and pure helpers (`plan.ts`), all unit-tested by Vitest, and the Prisma writer (`index.ts`). The writer follows `src/lib/captable/CONTRACT.md`: Decimal strings + currency, `CompanySettings`, the group link (`parentCompanyId`/`ownershipPct`), a CLOSED `FundingRound`, and a POSTED ledger ISSUANCE row for every share, option, SAFE, note and round investment
- `auth.setup.ts` – logs in each scenario admin once and stores the session
- `specs/*.e2e.ts` – the suites (named `.e2e.ts` so Vitest does not pick them up)
