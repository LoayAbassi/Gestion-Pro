import { Router } from "express";
import { createRequestSchema, reviewRequestSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin, requirePermission } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { moneyToMinor, multiplyQuantityByUnitPrice, newReference, quantityToMilli, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

const router = Router();

router.get("/requests", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const user = getAuthUser(request);
  const isEmployee = user.roles.includes("ADMIN") || user.roles.includes("STAFF");
  const includeDeleted = user.roles.includes("ADMIN") && request.query.includeDeleted === "true";
  const baseWhere = isEmployee ? (includeDeleted ? {} : { deletedAt: null }) : { customerId: user.customerId ?? "", deletedAt: null };
  const where = { ...baseWhere, ...(page.q ? { OR: [{ reference: { contains: page.q } }, { status: { contains: page.q } }, { customer: { name: { contains: page.q } } }] } : {}) };
  const [data, total] = await Promise.all([
    prisma.salesRequest.findMany({ where, include: { customer: true, lines: { include: { product: true } }, delivery: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.salesRequest.count({ where }),
  ]);
  const safeData = isEmployee ? data : data.map(toClientRequest);
  sendPaginated(response, toJsonSafe(safeData), total, page);
});

router.post("/requests", async (request, response) => {
  const user = getAuthUser(request);
  const parsed = createRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check order fields", details: parsed.error.flatten() } });
    return;
  }
  const isAdmin = user.roles.includes("ADMIN");
  const canManageSales = isAdmin || user.roles.includes("STAFF");
  const customerId = canManageSales ? parsed.data.customerId : user.customerId;
  if (!customerId) {
    response.status(400).json({ error: { code: "CUSTOMER_REQUIRED", message: "Your account is not linked to a customer" } });
    return;
  }
  if (new Set(parsed.data.lines.map((line) => line.productId)).size !== parsed.data.lines.length) {
    response.status(400).json({ error: { code: "DUPLICATE_PRODUCT", message: "Include each product only once" } });
    return;
  }
  const customer = await prisma.customer.findFirst({ where: { id: customerId, deletedAt: null } });
  if (!customer) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Customer not found" } });
    return;
  }
  const productIds = parsed.data.lines.map((line) => line.productId);
  const products = await prisma.product.findMany({ where: { id: { in: productIds }, deletedAt: null } });
  if (products.length !== productIds.length) {
    response.status(400).json({ error: { code: "INVALID_PRODUCT", message: "One or more products are unavailable" } });
    return;
  }
  const productById = new Map(products.map((product) => [product.id, product]));
  const created = await prisma.salesRequest.create({
    data: {
      reference: newReference("REQ"), customerId, createdById: user.id,
      status: "PENDING", adminNote: parsed.data.note || null,
      lines: { create: parsed.data.lines.map((line) => {
        const product = productById.get(line.productId)!;
        const quantityMilli = quantityToMilli(line.quantity);
        if (quantityMilli <= 0n) throw new Error("Quantity must be greater than zero");
        return { productId: product.id, quantityMilli, unitPriceMinor: canManageSales ? moneyToMinor(line.unitPrice) : product.salePriceMinor };
      }) },
    },
    include: { customer: true, lines: { include: { product: true } } },
  });
  await writeAudit(prisma.auditEvent, user.id, "CREATE", "SalesRequest", created.id, undefined, created, request.ip);
  response.status(201).json({ data: toJsonSafe(canManageSales ? created : toClientRequest(created)) });
});

router.patch("/requests/:id/review", requirePermission("sales:write"), async (request, response) => {
  const parsed = reviewRequestSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check reviewed order fields", details: parsed.error.flatten() } });
    return;
  }
  if (new Set(parsed.data.lines.map((line) => line.productId)).size !== parsed.data.lines.length) {
    response.status(400).json({ error: { code: "DUPLICATE_PRODUCT", message: "Include each product only once" } });
    return;
  }
  const actor = getAuthUser(request);
  const before = await prisma.salesRequest.findUnique({ where: { id: routeParam(request) }, include: { lines: true } });
  if (!before || before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Order request not found" } });
    return;
  }
  if (!["PENDING", "REVIEWED"].includes(before.status)) {
    response.status(409).json({ error: { code: "INVALID_STATE", message: "Only unconfirmed requests can be reviewed" } });
    return;
  }
  const ids = parsed.data.lines.map((line) => line.productId);
  const products = await prisma.product.findMany({ where: { id: { in: ids }, deletedAt: null } });
  if (products.length !== ids.length) {
    response.status(400).json({ error: { code: "INVALID_PRODUCT", message: "One or more products are unavailable" } });
    return;
  }
  const after = await prisma.$transaction(async (tx) => {
    await tx.salesRequestLine.deleteMany({ where: { requestId: before.id } });
    const updated = await tx.salesRequest.update({
      where: { id: before.id },
      data: {
        status: "REVIEWED", reviewedById: actor.id, reviewedAt: new Date(), version: { increment: 1 }, adminNote: parsed.data.note || null,
        lines: { create: parsed.data.lines.map((line) => ({ productId: line.productId, quantityMilli: quantityToMilli(line.quantity), unitPriceMinor: moneyToMinor(line.unitPrice) })) },
      }, include: { customer: true, lines: { include: { product: true } } },
    });
    await writeAudit(tx.auditEvent, actor.id, "REVIEW", "SalesRequest", before.id, before, updated, request.ip);
    return updated;
  });
  response.json({ data: toJsonSafe(after) });
});

router.post("/requests/:id/confirm", requirePermission("sales:write"), async (request, response) => {
  const actor = getAuthUser(request);
  try {
    const delivery = await prisma.$transaction(async (tx) => {
      const order = await tx.salesRequest.findUnique({ where: { id: routeParam(request) }, include: { customer: true, lines: { include: { product: true } } } });
      if (!order || order.deletedAt) throw new DomainError(404, "NOT_FOUND", "Order request not found");
      if (order.status !== "REVIEWED") throw new DomainError(409, "INVALID_STATE", "Review the request before confirming delivery");
      if (order.lines.length === 0) throw new DomainError(400, "EMPTY_ORDER", "The order has no lines");
      const totals = order.lines.map((line) => {
        const saleAmountMinor = multiplyQuantityByUnitPrice(line.quantityMilli, line.unitPriceMinor);
        const costAmountMinor = multiplyQuantityByUnitPrice(line.quantityMilli, line.product.averageCostMinor);
        return { line, saleAmountMinor, costAmountMinor };
      });
      const subtotalMinor = totals.reduce((sum, row) => sum + row.saleAmountMinor, 0n);
      const created = await tx.salesDelivery.create({
        data: {
          reference: newReference("DEL"), requestId: order.id, customerId: order.customerId, confirmedById: actor.id,
          subtotalMinor, currency: "TND",
          lines: { create: totals.map(({ line, saleAmountMinor, costAmountMinor }) => ({
            productId: line.productId, productNameSnapshot: line.product.name, skuSnapshot: line.product.sku,
            quantityMilli: line.quantityMilli, unitPriceMinor: line.unitPriceMinor, saleAmountMinor,
            averageCostMinor: line.product.averageCostMinor, costAmountMinor,
          })) },
        }, include: { lines: true, customer: true },
      });
      for (const { line } of totals) {
        const changed = await tx.product.updateMany({
          where: { id: line.productId, deletedAt: null, stockQuantityMilli: { gte: line.quantityMilli } },
          data: { stockQuantityMilli: { decrement: line.quantityMilli } },
        });
        if (changed.count !== 1) throw new DomainError(409, "INSUFFICIENT_STOCK", `Not enough stock for ${line.product.name}`);
        const product = await tx.product.findUniqueOrThrow({ where: { id: line.productId } });
        await tx.inventoryMovement.create({ data: {
          productId: product.id, movementType: "SALE_DELIVERY", quantityMilli: -line.quantityMilli,
          balanceAfterMilli: product.stockQuantityMilli, sourceType: "SalesDelivery", sourceId: created.id,
          createdById: actor.id,
        } });
      }
      const nextBalance = order.customer.ledgerBalanceMinor + subtotalMinor;
      await tx.customer.update({ where: { id: order.customerId }, data: { ledgerBalanceMinor: nextBalance } });
      await tx.clientLedgerEntry.create({ data: {
        customerId: order.customerId, entryType: "SALE", description: `Delivered order ${created.reference}`,
        amountMinor: subtotalMinor, runningBalanceMinor: nextBalance, sourceType: "SalesDelivery", sourceId: created.id,
      } });
      await tx.salesRequest.update({ where: { id: order.id }, data: { status: "CONFIRMED" } });
      await writeAudit(tx.auditEvent, actor.id, "CONFIRM_DELIVERY", "SalesDelivery", created.id, undefined, created, request.ip);
      await writeAudit(tx.auditEvent, actor.id, "CONFIRM", "SalesRequest", order.id, order, { status: "CONFIRMED", deliveryId: created.id }, request.ip);
      return created;
    });
    response.status(201).json({ data: toJsonSafe(delivery) });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.post("/deliveries/:id/reverse", requireAdmin, async (request, response) => {
  const reason = typeof request.body?.reason === "string" ? request.body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A reversal reason is required" } });
    return;
  }
  const actor = getAuthUser(request);
  try {
    const reversed = await prisma.$transaction(async (tx) => {
      const delivery = await tx.salesDelivery.findUnique({ where: { id: routeParam(request) }, include: { lines: true } });
      if (!delivery) throw new DomainError(404, "NOT_FOUND", "Delivery not found");
      if (delivery.status !== "CONFIRMED" || delivery.reversedAt) throw new DomainError(409, "INVALID_STATE", "Delivery has already been reversed");
      for (const line of delivery.lines) {
        const product = await tx.product.update({ where: { id: line.productId }, data: { stockQuantityMilli: { increment: line.quantityMilli } } });
        await tx.inventoryMovement.create({ data: {
          productId: line.productId, movementType: "DELIVERY_REVERSAL", quantityMilli: line.quantityMilli,
          balanceAfterMilli: product.stockQuantityMilli, sourceType: "SalesDelivery", sourceId: delivery.id,
          note: reason, createdById: actor.id,
        } });
      }
      const customer = await tx.customer.findUniqueOrThrow({ where: { id: delivery.customerId } });
      const nextBalance = customer.ledgerBalanceMinor - delivery.subtotalMinor;
      await tx.customer.update({ where: { id: customer.id }, data: { ledgerBalanceMinor: nextBalance } });
      const originalEntry = await tx.clientLedgerEntry.findFirst({ where: { sourceType: "SalesDelivery", sourceId: delivery.id } });
      await tx.clientLedgerEntry.create({ data: {
        customerId: customer.id, entryType: "REVERSAL", description: `Reversal ${delivery.reference}: ${reason}`,
        amountMinor: -delivery.subtotalMinor, runningBalanceMinor: nextBalance, sourceType: "SalesDeliveryReversal", sourceId: delivery.id,
        ...(originalEntry ? { reversalOfId: originalEntry.id } : {}),
      } });
      await tx.salesDelivery.update({ where: { id: delivery.id }, data: { status: "REVERSED", reversedAt: new Date(), reversedById: actor.id, reversalReason: reason } });
      await tx.salesRequest.update({ where: { id: delivery.requestId }, data: { status: "REVERSED" } });
      await writeAudit(tx.auditEvent, actor.id, "REVERSE", "SalesDelivery", delivery.id, delivery, { status: "REVERSED", reason }, request.ip);
      return { id: delivery.id, reference: delivery.reference, status: "REVERSED" };
    });
    response.json({ data: reversed });
  } catch (error) {
    if (error instanceof DomainError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.get("/deliveries", requirePermission("sales:read"), async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = page.q ? { OR: [{ reference: { contains: page.q } }, { status: { contains: page.q } }, { customer: { name: { contains: page.q } } }] } : {};
  const [data, total] = await Promise.all([
    prisma.salesDelivery.findMany({ where, include: { customer: true, lines: true, request: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.salesDelivery.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(data), total, page);
});

router.get("/my/deliveries", async (request, response) => {
  const user = getAuthUser(request);
  if (!user.customerId) { response.status(403).json({ error: { code: "CUSTOMER_REQUIRED", message: "This account is not linked to a client" } }); return; }
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { customerId: user.customerId, ...(page.q ? { OR: [{ reference: { contains: page.q } }, { status: { contains: page.q } }] } : {}) };
  const [deliveries, total] = await Promise.all([
    prisma.salesDelivery.findMany({ where, select: { id: true, reference: true, status: true, subtotalMinor: true, createdAt: true, lines: { select: { id: true, productNameSnapshot: true, skuSnapshot: true, quantityMilli: true, unitPriceMinor: true, saleAmountMinor: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.salesDelivery.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(deliveries), total, page);
});

router.delete("/requests/:id", async (request, response) => {
  const actor = getAuthUser(request);
  const order = await prisma.salesRequest.findUnique({ where: { id: routeParam(request) } });
  if (!order || (actor.customerId !== order.customerId && !actor.roles.includes("ADMIN"))) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Order request not found" } });
    return;
  }
  if (!actor.roles.includes("ADMIN") && order.status !== "PENDING") {
    response.status(409).json({ error: { code: "INVALID_STATE", message: "Only pending requests can be cancelled" } });
    return;
  }
  if (order.status !== "PENDING" && order.status !== "REVIEWED") {
    response.status(409).json({ error: { code: "INVALID_STATE", message: "Only pending requests can be removed" } });
    return;
  }
  const after = await prisma.salesRequest.update({ where: { id: order.id }, data: { deletedAt: new Date(), deletedById: actor.id, status: "CANCELLED" } });
  await writeAudit(prisma.auditEvent, actor.id, "SOFT_DELETE", "SalesRequest", order.id, order, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});

router.post("/requests/:id/restore", requireAdmin, async (request, response) => {
  const order = await prisma.salesRequest.findUnique({ where: { id: routeParam(request) } });
  if (!order || !order.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Deleted request not found" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.salesRequest.update({ where: { id: order.id }, data: { deletedAt: null, deletedById: null, status: "PENDING" } });
  await writeAudit(prisma.auditEvent, actor.id, "RESTORE", "SalesRequest", order.id, order, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});

class DomainError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

function toClientRequest<T extends { id: string; reference: string; status: string; customer?: { id: string; name: string }; customerId: string; createdAt: Date; adminNote?: string | null; lines: Array<{ product?: { id: string; sku: string; name: string; unit: string; salePriceMinor: bigint }; [key: string]: unknown }>; delivery?: { id: string; reference: string; status: string; subtotalMinor: bigint; createdAt: Date } | null; [key: string]: unknown }>(request: T) {
  const { adminNote: _adminNote, reviewedById: _reviewedById, reviewedAt: _reviewedAt, ...safeRequest } = request;
  return {
    ...safeRequest,
    ...(request.customer ? { customer: { id: request.customer.id, name: request.customer.name } } : {}),
    lines: request.lines.map(({ product, ...line }) => ({ ...line, ...(product ? { product: { id: product.id, sku: product.sku, name: product.name, unit: product.unit, salePriceMinor: product.salePriceMinor } } : {}) })),
    delivery: request.delivery ? { id: request.delivery.id, reference: request.delivery.reference, status: request.delivery.status, subtotalMinor: request.delivery.subtotalMinor, createdAt: request.delivery.createdAt } : null,
  };
}

export default router;
