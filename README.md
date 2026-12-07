# GestionPro

GestionPro is a B2B wholesale distribution management application. The Next.js browser app communicates with an independent Express REST API. The API validates input, enforces access, applies business rules, writes SQLite records through Prisma, and records audit events. A future mobile app can use the same versioned API.

## Implemented functionality

- JWT sign-in for administrators, staff and linked client accounts. Administrators can create client/staff access, assign it to an existing client when appropriate, edit account details, set an initial or replacement password, reset a password to a one-time temporary credential, and activate/deactivate access. Temporary credentials require a password change before other API access.
- Role/permission checks run in the API. Client API queries scope requests, deliveries, payments and account ledgers to the authenticated user's linked client. Client catalog responses omit purchase cost, average cost and stock. Client accounts cannot write prices, payments, balances, inventory, or confirmed financial records.
- Product catalogue, customer and supplier records; a single inventory; searchable sales requests; direct supplier bills; client and supplier ledgers; payments; expenses; reports; staff access and audit history.
- Client order requests do not reserve stock. Staff/admin review requests and can change lines and prices. Confirming delivery checks available stock, records the sale and cost snapshots, deducts stock and posts the client ledger entry in a transaction.
- Purchase bills are entered directly. Validating a bill adds inventory and supplier liability but does not change average cost. Administrators can explicitly update the average purchase cost for all products on a validated bill.
- Client and supplier payments are independent running-account entries, not invoice allocations. Reversals create compensating ledger/inventory entries where the workflow supports reversal. Posted records remain in history.
- Soft deletion and restoration for supported master/draft records, with audit events for important changes. Historical sales keep product, price and cost snapshots so later purchase-price changes do not rewrite past profit.
- TND is stored as integer millimes; quantities are stored as integer thousandths. API and form calculations use `BigInt`/integer arithmetic, including live sales and purchase line totals. Decimal inputs use a period.
- History APIs use server pagination (20 by default; 20, 50 or 100 per page), newest-first ordering for chronological records, and query/filter parameters. Product and partner autocomplete calls the API as the user types and debounces requests.
- Backend request logs are JSON lines on stdout/stderr with timestamp, severity, request ID, HTTP method/path/status/duration and available actor metadata. `LOG_LEVEL` controls verbosity. Request bodies, cookies, authorization headers, credentials and payment details are not logged. Unexpected API errors return a generic response; development logs include the stack.

## Roles and access

| Role | Implemented access |
| --- | --- |
| `ADMIN` | Full administration, catalog, clients/suppliers, stock, requests/deliveries, bills, expenses, reports, ledgers, users and audit history. |
| `STAFF` | Permission set seeded for dashboard, catalog, customer/supplier read, sales and inventory/purchasing work. Staff cannot access admin-only finance, user administration or reports. |
| `CLIENT` | Own dashboard, catalog sale prices, order requests, own request history, own confirmed deliveries, own payments/ledger and permitted account profile fields. |

Permissions are seeded by `apps/api/prisma/seed.ts`. The current interface does not include a permission-editor for changing the built-in staff permission set.

## Main workflows

### Sales

Client submits a request → staff/admin reviews and adjusts it → staff/admin confirms delivery. A request is not a stock reservation. Confirmation is transactional and fails if stock is insufficient. The delivery stores sale amount and purchase-cost snapshots and updates the client ledger.

### Purchasing

Staff/admin enters a supplier bill → bill can be edited as a draft → validation posts its stock and supplier-ledger effects. An explicit administrator action recalculates average costs for products included in that bill. Validated edits apply stock and supplier-ledger corrections; historical delivery snapshots are unchanged.

### Payments, expenses and profit

Client/supplier payments are independent entries in their party's running account. Reversing a payment creates a compensating entry. Expenses are recorded by category, can be edited/reversed according to state, and are included in date-range profit reports. Gross margin uses delivery-time cost snapshots. Current stock value uses the current average cost.

### Search and history

List endpoints accept `page`, `pageSize` and, where implemented, `q` and archive filters. The web UI preserves the active query when paging. Product and partner pickers use server-side search, loading and empty/error feedback, keyboard navigation, and clearable selections. Bill/order forms prevent duplicate product lines.

## Technology and repository layout

- **Web:** Next.js App Router, React, TypeScript, Tailwind CSS, React Hook Form, Zod, Recharts, lucide-react.
- **API:** Node.js, Express 5, TypeScript, REST `/api/v1`, JWT (`jose`), `bcryptjs`, Zod.
- **Data:** SQLite, Prisma ORM and SQL migrations. Money and quantity use integer storage units; multi-record sales, purchasing, payment and reversal workflows use Prisma transactions.
- **Shared:** reusable Zod schemas, types and search utilities.

```text
apps/
  api/       Express API, Prisma schema/migrations/seed, API tests
  web/       Next.js App Router application
packages/
  shared/    Shared TypeScript schemas and utilities
```

## Configuration

Copy `apps/api/.env.example` to `apps/api/.env` for local development:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | SQLite URL, for example `file:./dev.db`. |
| `JWT_SECRET` | Private random secret; production requires a strong secret. |
| `PORT` | API port, defaults to `4000`. |
| `WEB_ORIGIN` | Allowed web origin; set the exact HTTPS origin in production. |
| `ADMIN_INITIAL_NAME`, `ADMIN_INITIAL_EMAIL`, `ADMIN_INITIAL_PASSWORD` | Seed administrator identity. Choose a unique strong password. |
| `LOG_LEVEL` | `debug`, `info`, `warn` or `error`; defaults to debug in development and info in production. |
| `NEXT_PUBLIC_API_URL` | Optional web API base URL, defaults to `http://localhost:4000/api/v1`. In production set the deployed HTTPS API `/api/v1` URL. |

Do not commit `.env`, access credentials or the SQLite database.

## Install and run locally

Requirements: Node.js 20.9+ and pnpm 10.

```powershell
corepack enable
pnpm install
Copy-Item apps/api/.env.example apps/api/.env
```

Set a private `JWT_SECRET` and a strong local initial admin password in `apps/api/.env`. Then:

```powershell
pnpm db:migrate
pnpm db:seed
pnpm dev:api
```

In another terminal:

```powershell
pnpm dev:web
```

Open <http://localhost:3000>. API health is <http://localhost:4000/api/v1/health>.

## Database migrations

The Prisma schema is `apps/api/prisma/schema.prisma`; checked-in SQL migrations are in `apps/api/prisma/migrations`. `pnpm db:migrate` applies development migrations; `pnpm db:seed` creates/updates the configured administrator and permission roles. The seed does not reset business data. Back up the SQLite file before applying production migrations. A production release should apply migrations once, before deploying the matching API version.

## API overview

All application endpoints are prefixed by `/api/v1`. The app does not call Prisma or database code from the browser.

| Resource | Important routes |
| --- | --- |
| Authentication | `POST /auth/login`, `POST /auth/change-password`, `GET/PATCH /auth/me` |
| Catalogue | `GET/POST /products`, `PATCH/DELETE /products/:id`, `POST /products/:id/restore` |
| Parties and ledgers | `GET/POST /customers`, `GET/POST /suppliers`, `GET /customers/:id/ledger`, `GET /suppliers/:id/ledger` |
| Sales | `GET/POST /sales/requests`, `PATCH /sales/requests/:id/review`, `POST /sales/requests/:id/confirm`, `GET /sales/deliveries`, `GET /sales/my/deliveries` |
| Purchasing | `GET/POST /supplier-bills`, `PATCH /supplier-bills/:id`, `POST /supplier-bills/:id/validate`, `POST /supplier-bills/:id/update-average-cost` |
| Inventory | `GET /inventory/balance`, `GET /inventory/movements`, `POST /inventory/adjustments` |
| Finance | `GET /my/payments`, client/supplier payment and reversal routes, expenses and expense categories, `GET /reports/profit` |
| Admin | `GET /dashboard`, `GET/POST /users`, `PATCH /users/:id`, `PATCH /users/:id/access`, `POST /users/:id/reset-password`, `GET /audit-events` |

Protected endpoints use `Authorization: Bearer <JWT>`. List endpoints generally accept `page` (1-based), `pageSize` (20/50/100) and `q`; the response includes `data` and pagination metadata. Exact endpoint permissions and request schemas are defined in `apps/api/src/routes` and `packages/shared`.

## Checks and builds

```powershell
pnpm typecheck
pnpm test
pnpm build
```

API workflow tests use a temporary SQLite database and cover integer arithmetic, bills, cost updates, delivery/stock, ledgers, reversals, password handling, client isolation and request/error logging. There is no configured ESLint script in the current repository; TypeScript checks and production builds are the available static checks.

## Production deployment and current limitations

Use a persistent, protected volume for SQLite and run one API writer. Do not deploy SQLite on ephemeral storage or run concurrent independent writers. Configure HTTPS, secret storage, a durable database backup/restore process, log retention, `WEB_ORIGIN`, and `NEXT_PUBLIC_API_URL`. Use the migration command as a controlled release step, not at every web/API start. If hosting cannot guarantee durable storage and a single SQLite writer, migrate to a server database before deployment.

The app has not been certified for production operations. The current role permissions are seeded defaults rather than configurable through the UI; there is no refresh-token/session-revocation system, automated password delivery, multi-warehouse support, or automated backup service. Autocomplete uses paginated API search; search behavior follows SQLite text matching. UI translations are not yet comprehensive, and some screens may contain French/English copy. Confirm these requirements and deployment-specific security/backup procedures before production use.
