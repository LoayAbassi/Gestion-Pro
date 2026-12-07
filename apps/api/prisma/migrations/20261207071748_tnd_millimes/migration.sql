-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Expense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "incurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "deletedAt" DATETIME,
    "deletedById" TEXT,
    "reversedAt" DATETIME,
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "ExpenseCategory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Expense" ("amountMinor", "categoryId", "createdAt", "createdById", "currency", "deletedAt", "deletedById", "description", "id", "incurredAt", "reference", "reversalReason", "reversedAt", "reversedById", "status", "updatedAt") SELECT "amountMinor", "categoryId", "createdAt", "createdById", "currency", "deletedAt", "deletedById", "description", "id", "incurredAt", "reference", "reversalReason", "reversedAt", "reversedById", "status", "updatedAt" FROM "Expense";
DROP TABLE "Expense";
ALTER TABLE "new_Expense" RENAME TO "Expense";
CREATE UNIQUE INDEX "Expense_reference_key" ON "Expense"("reference");
CREATE INDEX "Expense_categoryId_incurredAt_idx" ON "Expense"("categoryId", "incurredAt");
CREATE INDEX "Expense_status_incurredAt_idx" ON "Expense"("status", "incurredAt");
CREATE INDEX "Expense_deletedAt_idx" ON "Expense"("deletedAt");
CREATE TABLE "new_SalesDelivery" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "confirmedById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CONFIRMED',
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "subtotalMinor" BIGINT NOT NULL,
    "reversedAt" DATETIME,
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesDelivery_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "SalesRequest" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesDelivery_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SalesDelivery_confirmedById_fkey" FOREIGN KEY ("confirmedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_SalesDelivery" ("confirmedById", "createdAt", "currency", "customerId", "id", "reference", "requestId", "reversalReason", "reversedAt", "reversedById", "status", "subtotalMinor") SELECT "confirmedById", "createdAt", "currency", "customerId", "id", "reference", "requestId", "reversalReason", "reversedAt", "reversedById", "status", "subtotalMinor" FROM "SalesDelivery";
DROP TABLE "SalesDelivery";
ALTER TABLE "new_SalesDelivery" RENAME TO "SalesDelivery";
CREATE UNIQUE INDEX "SalesDelivery_reference_key" ON "SalesDelivery"("reference");
CREATE UNIQUE INDEX "SalesDelivery_requestId_key" ON "SalesDelivery"("requestId");
CREATE INDEX "SalesDelivery_customerId_createdAt_idx" ON "SalesDelivery"("customerId", "createdAt");
CREATE INDEX "SalesDelivery_status_idx" ON "SalesDelivery"("status");
CREATE TABLE "new_SupplierBill" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reference" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "supplierReference" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TND',
    "totalMinor" BIGINT NOT NULL DEFAULT 0,
    "validatedAt" DATETIME,
    "reversedAt" DATETIME,
    "reversedById" TEXT,
    "reversalReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    "deletedById" TEXT,
    CONSTRAINT "SupplierBill_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SupplierBill_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_SupplierBill" ("createdAt", "createdById", "currency", "deletedAt", "deletedById", "id", "reference", "reversalReason", "reversedAt", "reversedById", "status", "supplierId", "supplierReference", "totalMinor", "updatedAt", "validatedAt") SELECT "createdAt", "createdById", "currency", "deletedAt", "deletedById", "id", "reference", "reversalReason", "reversedAt", "reversedById", "status", "supplierId", "supplierReference", "totalMinor", "updatedAt", "validatedAt" FROM "SupplierBill";
DROP TABLE "SupplierBill";
ALTER TABLE "new_SupplierBill" RENAME TO "SupplierBill";
CREATE UNIQUE INDEX "SupplierBill_reference_key" ON "SupplierBill"("reference");
CREATE INDEX "SupplierBill_supplierId_status_idx" ON "SupplierBill"("supplierId", "status");
CREATE INDEX "SupplierBill_createdAt_idx" ON "SupplierBill"("createdAt");
CREATE INDEX "SupplierBill_deletedAt_idx" ON "SupplierBill"("deletedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- Preserve the displayed numeric values while changing the stored scale from centimes to millimes.
UPDATE "Customer" SET "openingBalanceMinor" = "openingBalanceMinor" * 10, "ledgerBalanceMinor" = "ledgerBalanceMinor" * 10;
UPDATE "Supplier" SET "openingBalanceMinor" = "openingBalanceMinor" * 10, "ledgerBalanceMinor" = "ledgerBalanceMinor" * 10;
UPDATE "Product" SET "salePriceMinor" = "salePriceMinor" * 10, "averageCostMinor" = "averageCostMinor" * 10;
UPDATE "SalesRequestLine" SET "unitPriceMinor" = "unitPriceMinor" * 10;
UPDATE "SalesDelivery" SET "subtotalMinor" = "subtotalMinor" * 10, "currency" = 'TND';
UPDATE "SalesDeliveryLine" SET "unitPriceMinor" = "unitPriceMinor" * 10, "saleAmountMinor" = "saleAmountMinor" * 10, "averageCostMinor" = "averageCostMinor" * 10, "costAmountMinor" = "costAmountMinor" * 10;
UPDATE "SupplierBill" SET "totalMinor" = "totalMinor" * 10, "currency" = 'TND';
UPDATE "SupplierBillLine" SET "unitCostMinor" = "unitCostMinor" * 10, "lineTotalMinor" = "lineTotalMinor" * 10;
UPDATE "ClientLedgerEntry" SET "amountMinor" = "amountMinor" * 10, "runningBalanceMinor" = "runningBalanceMinor" * 10;
UPDATE "SupplierLedgerEntry" SET "amountMinor" = "amountMinor" * 10, "runningBalanceMinor" = "runningBalanceMinor" * 10;
UPDATE "ClientPayment" SET "amountMinor" = "amountMinor" * 10;
UPDATE "SupplierPayment" SET "amountMinor" = "amountMinor" * 10;
UPDATE "AverageCostEvent" SET "oldCostMinor" = "oldCostMinor" * 10, "newCostMinor" = "newCostMinor" * 10, "totalCostMinor" = "totalCostMinor" * 10;
UPDATE "Expense" SET "amountMinor" = "amountMinor" * 10, "currency" = 'TND';
