import { Router } from "express";
import { inventoryAdjustmentSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requirePermission } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { newReference, quantityToMilli, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

const router = Router();
router.use((request, response, next) => requirePermission(request.method === "GET" ? "inventory:read" : "inventory:write")(request, response, next));

router.get("/balance", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { deletedAt: null, ...(page.q ? { OR: [{ name: { contains: page.q } }, { sku: { contains: page.q } }] } : {}) };
  const [products, total, stockSummary] = await Promise.all([
    prisma.product.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: page.skip, take: page.pageSize }),
    prisma.product.count({ where }),
    prisma.product.aggregate({ where: { deletedAt: null }, _sum: { stockQuantityMilli: true } }),
  ]);
  sendPaginated(response, toJsonSafe(products.map((product) => ({ id: product.id, sku: product.sku, name: product.name, unit: product.unit, stockQuantityMilli: product.stockQuantityMilli, purchasePriceMinor: product.purchasePriceMinor, averageCostMinor: product.averageCostMinor }))), total, page, { summary: { stockQuantityMilli: (stockSummary._sum.stockQuantityMilli ?? 0n).toString() } });
});

router.get("/movements", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const productId = typeof request.query.productId === "string" ? request.query.productId : undefined;
  const where = { ...(productId ? { productId } : {}), ...(page.q ? { OR: [{ movementType: { contains: page.q } }, { note: { contains: page.q } }, { product: { name: { contains: page.q } } }, { product: { sku: { contains: page.q } } }] } : {}) };
  const [data, total] = await Promise.all([
    prisma.inventoryMovement.findMany({ where, include: { product: { select: { sku: true, name: true, unit: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.inventoryMovement.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(data), total, page);
});

router.post("/adjustments", async (request, response) => {
  const parsed = inventoryAdjustmentSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check adjustment fields", details: parsed.error.flatten() } });
    return;
  }
  const delta = quantityToMilli(parsed.data.quantityDelta);
  if (delta === 0n) {
    response.status(400).json({ error: { code: "ZERO_ADJUSTMENT", message: "Adjustment quantity cannot be zero" } });
    return;
  }
  const actor = getAuthUser(request);
  try {
    const movement = await prisma.$transaction(async (tx) => {
      const product = await tx.product.findFirst({ where: { id: parsed.data.productId, deletedAt: null } });
      if (!product) throw new DomainError(404, "NOT_FOUND", "Product not found");
      const changed = await tx.product.updateMany({
        where: { id: product.id, ...(delta < 0n ? { stockQuantityMilli: { gte: -delta } } : {}) },
        data: { stockQuantityMilli: { increment: delta } },
      });
      if (changed.count !== 1) throw new DomainError(409, "INSUFFICIENT_STOCK", "Adjustment would make stock negative");
      const updated = await tx.product.findUniqueOrThrow({ where: { id: product.id } });
      const created = await tx.inventoryMovement.create({ data: {
        productId: product.id, movementType: "STOCK_ADJUSTMENT", quantityMilli: delta,
        balanceAfterMilli: updated.stockQuantityMilli, sourceType: "InventoryAdjustment", sourceId: newReference("ADJ"),
        note: parsed.data.reason, createdById: actor.id,
      } });
      await writeAudit(tx.auditEvent, actor.id, "ADJUST_STOCK", "InventoryMovement", created.id, product, { ...created, product: updated }, request.ip);
      return created;
    });
    response.status(201).json({ data: toJsonSafe(movement) });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.post("/movements/:id/reverse", async (request, response) => {
  const reason = typeof request.body?.reason === "string" ? request.body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A reversal reason is required" } });
    return;
  }
  const actor = getAuthUser(request);
  try {
    const reversal = await prisma.$transaction(async (tx) => {
      const movement = await tx.inventoryMovement.findUnique({ where: { id: routeParam(request) } });
      if (!movement || movement.movementType !== "STOCK_ADJUSTMENT") throw new DomainError(404, "NOT_FOUND", "Reversible stock adjustment not found");
      const prior = await tx.inventoryMovement.findUnique({ where: { reversalOfId: movement.id } });
      if (prior) throw new DomainError(409, "INVALID_STATE", "Adjustment has already been reversed");
      const delta = -movement.quantityMilli;
      const changed = await tx.product.updateMany({
        where: { id: movement.productId, ...(delta < 0n ? { stockQuantityMilli: { gte: -delta } } : {}) },
        data: { stockQuantityMilli: { increment: delta } },
      });
      if (changed.count !== 1) throw new DomainError(409, "INSUFFICIENT_STOCK", "Stock from this adjustment has already been consumed");
      const product = await tx.product.findUniqueOrThrow({ where: { id: movement.productId } });
      const created = await tx.inventoryMovement.create({ data: {
        productId: movement.productId, movementType: "STOCK_ADJUSTMENT_REVERSAL", quantityMilli: delta,
        balanceAfterMilli: product.stockQuantityMilli, sourceType: "InventoryMovementReversal", sourceId: movement.id,
        reversalOfId: movement.id, note: reason, createdById: actor.id,
      } });
      await writeAudit(tx.auditEvent, actor.id, "REVERSE_STOCK_ADJUSTMENT", "InventoryMovement", movement.id, movement, created, request.ip);
      return created;
    });
    response.json({ data: toJsonSafe(reversal) });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export default router;
