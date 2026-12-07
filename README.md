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

## Deployment checklist

The repository is not production-deployable as-is without choosing persistent hosting for SQLite. Before deployment, use a private `JWT_SECRET` with at least 32 characters, set `WEB_ORIGIN` to the exact HTTPS web origin and `NEXT_PUBLIC_API_URL` to the HTTPS `/api/v1` API base, and set a unique initial administrator password. Production startup rejects a missing/localhost `WEB_ORIGIN` and a missing/short JWT secret. Do not expose SQLite on ephemeral storage: mount a persistent volume, restrict access to the database file, and establish tested backups and restore procedures. Run migrations as a controlled release step before starting new API instances.

The API currently uses SQLite, so deploy a single API writer against a durable volume. If the hosting platform cannot guarantee persistent local volumes and exclusive SQLite writes, migrate to a server database before production. Also configure HTTPS, platform secret storage, log retention/alerting, and scheduled backups in the hosting environment.

## Implemented workflows

- Product, client, supplier, portal-user, request, bill, expense-category and expense views.
- Client requests do not reserve stock. An administrator reviews each request, then confirms delivery; confirmation checks and deducts stock in a transaction.
- Supplier bills add stock and supplier liability only when validated. Validation never updates average purchase cost. An administrator can recalculate the costs for all products on a bill with one explicit action.
- Administrators can edit drafts and validated bills. Validated edits post inventory deltas and supplier-ledger corrections in a transaction; an edit that would take stock below zero is rejected.
- Client and supplier payments update independent party ledgers and are not allocated to individual bills or sales. Payments, deliveries, bills, expenses and manual stock adjustments can be reversed with a reason where supported.
- Quantities use integer thousandths and money uses integer minor units. API inputs are decimal strings; arithmetic and rounding use `BigInt`.
- Sales lines retain product, price and average-cost snapshots. Historical profit therefore remains tied to the cost used when the delivery was confirmed.
- Master and draft records support soft deletion/restoration. Posted records remain in history and use compensating reversals.
- Administrators can manage client portal names, login emails, addresses, and password resets. Every signed-in user can update their own name, email, address, and password from **Mon profil** after confirming their current password. Reseeding updates the configured administrator password without deleting business records.
- Bill and order forms require explicit supplier/client selections instead of silently selecting the first option. New bill lines start empty; search products by any case-insensitive, accent-insensitive portion of the name or SKU, then add each product once.

## Development checks

```powershell
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` creates and removes an isolated SQLite database while exercising millime arithmetic, draft and validated bill edits, bill-level average-cost updates, request review, delivery stock checks, ledger payments, expenses, and reversals.

## Business defaults

- One warehouse is used.
- Validating a supplier bill records its products as received, adds stock, and posts the supplier liability.
- Administrators can explicitly use "Mettre a jour les couts moyens" on a validated bill. It recalculates weighted average costs from validated, unreversed supplier-bill lines for every product on that bill; it does not use an opening-cost layer.
- A client account balance is positive for receivables; a supplier account balance is positive for payables. Payments reduce either balance.
- Currency is Tunisian dinar (TND), stored in millimes (three decimal places). The TND migration scales every existing monetary value by ten to preserve its displayed numeric amount; this is a scale conversion, not an exchange-rate conversion.

These defaults are implemented centrally in the API and can be adjusted if operating policy changes.
