import { Router } from "express";
import { supplierBillSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requirePermission } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { moneyToMinor, multiplyQuantityByUnitPrice, newReference, quantityToMilli, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

const router = Router();
router.use((request, response, next) => {
  if (!request.path.startsWith("/supplier-bills")) { next(); return; }
  requirePermission(request.method === "GET" ? "purchasing:read" : "purchasing:write")(request, response, next);
});

router.get("/supplier-bills", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const includeDeleted = request.query.includeDeleted === "true";
  const where = { ...(includeDeleted ? {} : { deletedAt: null }), ...(page.q ? { OR: [{ reference: { contains: page.q } }, { supplierReference: { contains: page.q } }, { status: { contains: page.q } }, { supplier: { name: { contains: page.q } } }] } : {}) };
  const [data, total] = await Promise.all([
    prisma.supplierBill.findMany({ where, include: { supplier: true, lines: { include: { product: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.supplierBill.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(data), total, page);
});

router.post("/supplier-bills", async (request, response) => {
  const parsed = supplierBillSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check purchase bill fields", details: parsed.error.flatten() } });
    return;
  }
  if (new Set(parsed.data.lines.map((line) => line.productId)).size !== parsed.data.lines.length) {
    response.status(400).json({ error: { code: "DUPLICATE_PRODUCT", message: "Include each product only once" } });
    return;
  }
  const supplier = await prisma.supplier.findFirst({ where: { id: parsed.data.supplierId, deletedAt: null } });
  const products = await prisma.product.findMany({ where: { id: { in: parsed.data.lines.map((line) => line.productId) }, deletedAt: null } });
  if (!supplier || products.length !== parsed.data.lines.length) {
    response.status(400).json({ error: { code: "INVALID_PARTY_OR_PRODUCT", message: "Choose an active supplier and active products" } });
    return;
  }
  const lines = parsed.data.lines.map((line) => {
    const quantityMilli = quantityToMilli(line.quantity);
    if (quantityMilli <= 0n) throw new Error("Purchase quantity must be greater than zero");
    const unitCostMinor = moneyToMinor(line.unitCost);
    return { productId: line.productId, quantityMilli, unitCostMinor, lineTotalMinor: multiplyQuantityByUnitPrice(quantityMilli, unitCostMinor) };
  });
  const totalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0n);
  const bill = await prisma.supplierBill.create({
    data: {
      reference: newReference("BILL"), supplierId: supplier.id, supplierReference: parsed.data.supplierReference || null,
      createdById: getAuthUser(request).id, totalMinor, lines: { create: lines },
    }, include: { supplier: true, lines: { include: { product: true } } },
  });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "CREATE", "SupplierBill", bill.id, undefined, bill, request.ip);
  response.status(201).json({ data: toJsonSafe(bill) });
});

router.post("/supplier-bills/:id/validate", async (request, response) => {
  const actor = getAuthUser(request);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const bill = await tx.supplierBill.findUnique({ where: { id: routeParam(request) }, include: { supplier: true, lines: true } });
      if (!bill || bill.deletedAt) throw new DomainError(404, "NOT_FOUND", "Supplier bill not found");
      if (bill.status !== "DRAFT") throw new DomainError(409, "INVALID_STATE", "Only draft bills can be validated");
      if (bill.lines.length === 0) throw new DomainError(400, "EMPTY_BILL", "The bill has no lines");
      for (const line of bill.lines) {
        const product = await tx.product.update({ where: { id: line.productId }, data: { stockQuantityMilli: { increment: line.quantityMilli } } });
        await tx.inventoryMovement.create({ data: {
          productId: product.id, movementType: "SUPPLIER_BILL", quantityMilli: line.quantityMilli,
          balanceAfterMilli: product.stockQuantityMilli, sourceType: "SupplierBill", sourceId: bill.id,
          createdById: actor.id,
        } });
      }
      const validated = await tx.supplierBill.update({ where: { id: bill.id }, data: { status: "VALIDATED", validatedAt: new Date() } });
      const nextBalance = bill.supplier.ledgerBalanceMinor + bill.totalMinor;
      await tx.supplier.update({ where: { id: bill.supplierId }, data: { ledgerBalanceMinor: nextBalance } });
      await tx.supplierLedgerEntry.create({ data: {
        supplierId: bill.supplierId, entryType: "BILL", description: `Purchase bill ${bill.reference}`,
        amountMinor: bill.totalMinor, runningBalanceMinor: nextBalance, sourceType: "SupplierBill", sourceId: bill.id,
      } });
      await writeAudit(tx.auditEvent, actor.id, "VALIDATE", "SupplierBill", bill.id, bill, validated, request.ip);
      return validated;
    });
    response.json({ data: toJsonSafe(result), averageCostUpdated: false });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.patch("/supplier-bills/:id", async (request, response) => {
  const parsed = supplierBillSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Vérifiez les champs de la facture", details: parsed.error.flatten() } });
    return;
  }
  if (new Set(parsed.data.lines.map((line) => line.productId)).size !== parsed.data.lines.length) {
    response.status(400).json({ error: { code: "DUPLICATE_PRODUCT", message: "Un produit ne peut apparaître qu'une fois" } });
    return;
  }
  const actor = getAuthUser(request);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const before = await tx.supplierBill.findUnique({ where: { id: routeParam(request) }, include: { supplier: true, lines: true } });
      if (!before || before.deletedAt) throw new DomainError(404, "NOT_FOUND", "Facture fournisseur introuvable");
      if (before.status !== "DRAFT" && before.status !== "VALIDATED") throw new DomainError(409, "POSTED_RECORD", "Une facture contrepassée ne peut plus être modifiée");
      const supplier = await tx.supplier.findFirst({ where: { id: parsed.data.supplierId, deletedAt: null } });
      const products = await tx.product.findMany({ where: { id: { in: parsed.data.lines.map((line) => line.productId) }, deletedAt: null } });
      if (!supplier || products.length !== parsed.data.lines.length) throw new DomainError(400, "INVALID_PARTY_OR_PRODUCT", "Choisissez un fournisseur et des produits actifs");
      const lines = parsed.data.lines.map((line) => {
        const quantityMilli = quantityToMilli(line.quantity);
        if (quantityMilli <= 0n) throw new DomainError(400, "INVALID_QUANTITY", "La quantité doit être supérieure à zéro");
        const unitCostMinor = moneyToMinor(line.unitCost);
        return { productId: line.productId, quantityMilli, unitCostMinor, lineTotalMinor: multiplyQuantityByUnitPrice(quantityMilli, unitCostMinor) };
      });
      const totalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0n);
      if (before.status === "VALIDATED") {
        const quantityDeltas = new Map<string, bigint>();
        for (const line of before.lines) quantityDeltas.set(line.productId, (quantityDeltas.get(line.productId) ?? 0n) - line.quantityMilli);
        for (const line of lines) quantityDeltas.set(line.productId, (quantityDeltas.get(line.productId) ?? 0n) + line.quantityMilli);
        for (const [productId, delta] of quantityDeltas) {
          if (delta === 0n) continue;
          const changed = delta < 0n
            ? await tx.product.updateMany({ where: { id: productId, stockQuantityMilli: { gte: -delta } }, data: { stockQuantityMilli: { decrement: -delta } } })
            : await tx.product.updateMany({ where: { id: productId }, data: { stockQuantityMilli: { increment: delta } } });
          if (changed.count !== 1) throw new DomainError(409, "STOCK_ALREADY_USED", "Le stock consomme ne permet pas de reduire cette facture");
          const product = await tx.product.findUniqueOrThrow({ where: { id: productId } });
          await tx.inventoryMovement.create({ data: {
            productId, movementType: "SUPPLIER_BILL_AMENDMENT", quantityMilli: delta,
            balanceAfterMilli: product.stockQuantityMilli, sourceType: "SupplierBillAmendment", sourceId: before.id,
            note: `Modification facture ${before.reference}`, createdById: actor.id,
          } });
        }

        if (before.supplierId === supplier.id) {
          const balanceDelta = totalMinor - before.totalMinor;
          if (balanceDelta !== 0n) {
            const nextBalance = before.supplier.ledgerBalanceMinor + balanceDelta;
            await tx.supplier.update({ where: { id: supplier.id }, data: { ledgerBalanceMinor: nextBalance } });
            await tx.supplierLedgerEntry.create({ data: {
              supplierId: supplier.id, entryType: "BILL_AMENDMENT", description: `Modification facture ${before.reference}`,
              amountMinor: balanceDelta, runningBalanceMinor: nextBalance, sourceType: "SupplierBillAmendment", sourceId: before.id,
            } });
          }
        } else {
          const oldBalance = before.supplier.ledgerBalanceMinor - before.totalMinor;
          await tx.supplier.update({ where: { id: before.supplierId }, data: { ledgerBalanceMinor: oldBalance } });
          await tx.supplierLedgerEntry.create({ data: {
            supplierId: before.supplierId, entryType: "BILL_AMENDMENT", description: `Retrait facture ${before.reference}`,
            amountMinor: -before.totalMinor, runningBalanceMinor: oldBalance, sourceType: "SupplierBillAmendment", sourceId: before.id,
          } });
          const newBalance = supplier.ledgerBalanceMinor + totalMinor;
          await tx.supplier.update({ where: { id: supplier.id }, data: { ledgerBalanceMinor: newBalance } });
          await tx.supplierLedgerEntry.create({ data: {
            supplierId: supplier.id, entryType: "BILL_AMENDMENT", description: `Affectation facture ${before.reference}`,
            amountMinor: totalMinor, runningBalanceMinor: newBalance, sourceType: "SupplierBillAmendment", sourceId: before.id,
          } });
        }
      }
      const updated = await tx.supplierBill.update({ where: { id: before.id }, data: {
        supplierId: supplier.id, supplierReference: parsed.data.supplierReference || null, totalMinor,
        lines: { deleteMany: {}, create: lines },
      }, include: { supplier: true, lines: { include: { product: true } } } });
      await writeAudit(tx.auditEvent, actor.id, "UPDATE", "SupplierBill", before.id, before, updated, request.ip);
      return updated;
    });
    response.json({ data: toJsonSafe(result) });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.post("/supplier-bills/:id/reverse", async (request, response) => {
  const reason = typeof request.body?.reason === "string" ? request.body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A reversal reason is required" } });
    return;
  }
  const actor = getAuthUser(request);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const bill = await tx.supplierBill.findUnique({ where: { id: routeParam(request) }, include: { lines: true, supplier: true } });
      if (!bill) throw new DomainError(404, "NOT_FOUND", "Supplier bill not found");
      if (bill.status !== "VALIDATED") throw new DomainError(409, "INVALID_STATE", "Only validated bills can be reversed");
      for (const line of bill.lines) {
        const changed = await tx.product.updateMany({ where: { id: line.productId, stockQuantityMilli: { gte: line.quantityMilli } }, data: { stockQuantityMilli: { decrement: line.quantityMilli } } });
        if (changed.count !== 1) throw new DomainError(409, "STOCK_ALREADY_USED", "Some stock from this bill has already been consumed; adjust inventory before reversing it");
        const product = await tx.product.findUniqueOrThrow({ where: { id: line.productId } });
        await tx.inventoryMovement.create({ data: {
          productId: product.id, movementType: "SUPPLIER_BILL_REVERSAL", quantityMilli: -line.quantityMilli,
          balanceAfterMilli: product.stockQuantityMilli, sourceType: "SupplierBillReversal", sourceId: bill.id,
          note: reason, createdById: actor.id,
        } });
      }
      const nextBalance = bill.supplier.ledgerBalanceMinor - bill.totalMinor;
      await tx.supplier.update({ where: { id: bill.supplierId }, data: { ledgerBalanceMinor: nextBalance } });
      const originalEntry = await tx.supplierLedgerEntry.findFirst({ where: { sourceType: "SupplierBill", sourceId: bill.id } });
      await tx.supplierLedgerEntry.create({ data: {
        supplierId: bill.supplierId, entryType: "REVERSAL", description: `Bill reversal ${bill.reference}: ${reason}`,
        amountMinor: -bill.totalMinor, runningBalanceMinor: nextBalance, sourceType: "SupplierBillReversal", sourceId: bill.id,
        ...(originalEntry ? { reversalOfId: originalEntry.id } : {}),
      } });
      const reversed = await tx.supplierBill.update({ where: { id: bill.id }, data: { status: "REVERSED", reversedAt: new Date(), reversedById: actor.id, reversalReason: reason } });
      await writeAudit(tx.auditEvent, actor.id, "REVERSE", "SupplierBill", bill.id, bill, reversed, request.ip);
      return reversed;
    });
    response.json({ data: toJsonSafe(result) });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.delete("/supplier-bills/:id", async (request, response) => {
  const bill = await prisma.supplierBill.findUnique({ where: { id: routeParam(request) } });
  if (!bill || bill.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Supplier bill not found" } });
    return;
  }
  if (bill.status !== "DRAFT") {
    response.status(409).json({ error: { code: "POSTED_RECORD", message: "Posted bills must be reversed, not deleted" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.supplierBill.update({ where: { id: bill.id }, data: { deletedAt: new Date(), deletedById: actor.id } });
  await writeAudit(prisma.auditEvent, actor.id, "SOFT_DELETE", "SupplierBill", bill.id, bill, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});

router.post("/supplier-bills/:id/restore", async (request, response) => {
  const bill = await prisma.supplierBill.findUnique({ where: { id: routeParam(request) } });
  if (!bill || !bill.deletedAt || bill.status !== "DRAFT") {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Deleted draft bill not found" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.supplierBill.update({ where: { id: bill.id }, data: { deletedAt: null, deletedById: null } });
  await writeAudit(prisma.auditEvent, actor.id, "RESTORE", "SupplierBill", bill.id, bill, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});

router.post("/products/:id/average-cost/update", async (request, response) => {
  const actor = getAuthUser(request);
  const product = await prisma.product.findFirst({ where: { id: routeParam(request), deletedAt: null } });
  if (!product) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Product not found" } });
    return;
  }
  const aggregate = await prisma.supplierBillLine.aggregate({
    where: { productId: product.id, bill: { status: "VALIDATED", deletedAt: null } },
    _sum: { quantityMilli: true, lineTotalMinor: true },
  });
  const totalQuantityMilli = aggregate._sum.quantityMilli ?? 0n;
  const totalCostMinor = aggregate._sum.lineTotalMinor ?? 0n;
  if (totalQuantityMilli <= 0n) {
    response.status(409).json({ error: { code: "NO_PURCHASE_HISTORY", message: "Validate a supplier bill for this product first" } });
    return;
  }
  const numerator = totalCostMinor * 1000n;
  const newCostMinor = (numerator + totalQuantityMilli / 2n) / totalQuantityMilli;
  const after = await prisma.$transaction(async (tx) => {
    const updated = await tx.product.update({ where: { id: product.id }, data: { averageCostMinor: newCostMinor, averageCostUpdatedAt: new Date() } });
    await tx.averageCostEvent.create({ data: {
      productId: product.id, oldCostMinor: product.averageCostMinor, newCostMinor,
      totalQuantityMilli, totalCostMinor, createdById: actor.id,
    } });
    await writeAudit(tx.auditEvent, actor.id, "UPDATE_AVERAGE_COST", "Product", product.id, { averageCostMinor: product.averageCostMinor }, { averageCostMinor: newCostMinor, totalQuantityMilli, totalCostMinor }, request.ip);
    return updated;
  });
  response.json({ data: toJsonSafe(after), basis: { quantityMilli: totalQuantityMilli.toString(), costMinor: totalCostMinor.toString() } });
});

router.post("/supplier-bills/:id/update-average-cost", async (request, response) => {
  const actor = getAuthUser(request);
  try {
    const result = await prisma.$transaction(async (tx) => {
      const bill = await tx.supplierBill.findUnique({ where: { id: routeParam(request) }, include: { lines: true } });
      if (!bill || bill.deletedAt) throw new DomainError(404, "NOT_FOUND", "Facture fournisseur introuvable");
      if (bill.status !== "VALIDATED") throw new DomainError(409, "INVALID_STATE", "Validez la facture avant de mettre à jour les coûts moyens");
      const updatedProducts: { id: string; name: string; oldCostMinor: string; newCostMinor: string }[] = [];
      for (const productId of [...new Set(bill.lines.map((line) => line.productId))]) {
        const product = await tx.product.findUnique({ where: { id: productId } });
        if (!product) continue;
        const aggregate = await tx.supplierBillLine.aggregate({ where: { productId, bill: { status: "VALIDATED", deletedAt: null } }, _sum: { quantityMilli: true, lineTotalMinor: true } });
        const totalQuantityMilli = aggregate._sum.quantityMilli ?? 0n;
        const totalCostMinor = aggregate._sum.lineTotalMinor ?? 0n;
        if (totalQuantityMilli <= 0n) continue;
        const newCostMinor = (totalCostMinor * 1000n + totalQuantityMilli / 2n) / totalQuantityMilli;
        if (newCostMinor === product.averageCostMinor) continue;
        await tx.product.update({ where: { id: productId }, data: { averageCostMinor: newCostMinor, averageCostUpdatedAt: new Date() } });
        await tx.averageCostEvent.create({ data: { productId, oldCostMinor: product.averageCostMinor, newCostMinor, totalQuantityMilli, totalCostMinor, createdById: actor.id } });
        await writeAudit(tx.auditEvent, actor.id, "UPDATE_AVERAGE_COST", "Product", productId, { averageCostMinor: product.averageCostMinor }, { averageCostMinor: newCostMinor, totalQuantityMilli, totalCostMinor, sourceBillId: bill.id }, request.ip);
        updatedProducts.push({ id: product.id, name: product.name, oldCostMinor: product.averageCostMinor.toString(), newCostMinor: newCostMinor.toString() });
      }
      await writeAudit(tx.auditEvent, actor.id, "UPDATE_AVERAGE_COSTS_FROM_BILL", "SupplierBill", bill.id, undefined, { updatedProducts }, request.ip);
      return updatedProducts;
    });
    response.json({ data: { updatedProducts: result, updatedCount: result.length } });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.get("/products/:id/average-cost/history", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { productId: routeParam(request) };
  const [data, total] = await Promise.all([
    prisma.averageCostEvent.findMany({ where, include: { createdBy: { select: { name: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.averageCostEvent.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(data), total, page);
});

class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export default router;
