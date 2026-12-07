-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Product" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'unit',
    "salePriceMinor" BIGINT NOT NULL DEFAULT 0,
    "purchasePriceMinor" BIGINT NOT NULL DEFAULT 0,
    "averageCostMinor" BIGINT NOT NULL DEFAULT 0,
    "averageCostUpdatedAt" DATETIME,
    "stockQuantityMilli" BIGINT NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "deletedAt" DATETIME,
    "deletedById" TEXT
);
INSERT INTO "new_Product" ("averageCostMinor", "averageCostUpdatedAt", "createdAt", "deletedAt", "deletedById", "description", "id", "name", "salePriceMinor", "sku", "stockQuantityMilli", "unit", "updatedAt") SELECT "averageCostMinor", "averageCostUpdatedAt", "createdAt", "deletedAt", "deletedById", "description", "id", "name", "salePriceMinor", "sku", "stockQuantityMilli", "unit", "updatedAt" FROM "Product";
DROP TABLE "Product";
ALTER TABLE "new_Product" RENAME TO "Product";
CREATE UNIQUE INDEX "Product_sku_key" ON "Product"("sku");
CREATE INDEX "Product_name_idx" ON "Product"("name");
CREATE INDEX "Product_deletedAt_idx" ON "Product"("deletedAt");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- Seed the editable default purchase price from the most recent validated bill line.
UPDATE "Product"
SET "purchasePriceMinor" = COALESCE((
    SELECT "SupplierBillLine"."unitCostMinor"
    FROM "SupplierBillLine"
    JOIN "SupplierBill" ON "SupplierBill"."id" = "SupplierBillLine"."billId"
    WHERE "SupplierBillLine"."productId" = "Product"."id"
      AND "SupplierBill"."status" = 'VALIDATED'
      AND "SupplierBill"."deletedAt" IS NULL
    ORDER BY "SupplierBill"."validatedAt" DESC, "SupplierBill"."createdAt" DESC
    LIMIT 1
), 0);
