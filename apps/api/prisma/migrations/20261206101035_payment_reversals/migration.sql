-- AlterTable
ALTER TABLE "ClientPayment" ADD COLUMN "reversalReason" TEXT;
ALTER TABLE "ClientPayment" ADD COLUMN "reversedAt" DATETIME;
ALTER TABLE "ClientPayment" ADD COLUMN "reversedById" TEXT;

-- AlterTable
ALTER TABLE "SupplierPayment" ADD COLUMN "reversalReason" TEXT;
ALTER TABLE "SupplierPayment" ADD COLUMN "reversedAt" DATETIME;
ALTER TABLE "SupplierPayment" ADD COLUMN "reversedById" TEXT;
