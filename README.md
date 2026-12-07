# GestionPro

GestionPro is a B2B wholesale distribution workspace built as a pnpm monorepo. The Next.js app talks to the independent Express REST API; the API owns validation, permissions, business rules, SQLite persistence, audit history, and financial/inventory transactions.

## Local setup

Requirements: Node.js 20.9 or newer and pnpm (Corepack is included with Node.js).

```powershell
corepack enable
pnpm install
if (!(Test-Path apps/api/.env)) { Copy-Item apps/api/.env.example apps/api/.env }
```

Edit `apps/api/.env` and set a private `JWT_SECRET` and an administrator password of at least 12 characters. Then initialize the local database and administrator account:

```powershell
pnpm db:migrate
pnpm db:seed
```

Start the services in separate terminals:

```powershell
pnpm dev:api
pnpm dev:web
```

- Web app: <http://localhost:3000>
- API health check: <http://localhost:4000/api/v1/health>
- API base path: `/api/v1`

The seed administrator email and password are read from `apps/api/.env`. The local `.env` and SQLite database are ignored by Git.

## Implemented workflows

- Product, client, supplier, portal-user, request, bill, expense-category and expense views.
- Client requests do not reserve stock. An administrator reviews each request, then confirms delivery; confirmation checks and deducts stock in a transaction.
- Supplier bills add stock and supplier liability only when validated. Validation never updates average purchase cost. Administrators use the explicit product cost action to recalculate it.
- Client and supplier payments update independent party ledgers and are not allocated to individual bills or sales. Payments, deliveries, bills, expenses and manual stock adjustments can be reversed with a reason where supported.
- Quantities use integer thousandths and money uses integer minor units. API inputs are decimal strings; arithmetic and rounding use `BigInt`.
- Sales lines retain product, price and average-cost snapshots. Historical profit therefore remains tied to the cost used when the delivery was confirmed.
- Master and draft records support soft deletion/restoration. Posted records remain in history and use compensating reversals.

## Development checks

```powershell
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` creates and removes an isolated SQLite database while exercising decimal arithmetic, bill validation, manual average-cost updates, request review, delivery stock checks, ledger payments, and reversals.

## Business defaults

- One warehouse is used.
- Validating a supplier bill records its products as received, adds stock, and posts the supplier liability.
- Administrators can explicitly use the "Update Average Cost" action. It recalculates a weighted average from validated, unreversed supplier-bill lines; it does not use an opening-cost layer.
- A client account balance is positive for receivables; a supplier account balance is positive for payables. Payments reduce either balance.
- Currency is EUR in the initial workflows. Quantities support three decimal places and money supports two.

These defaults are implemented centrally in the API and can be adjusted if operating policy changes.
