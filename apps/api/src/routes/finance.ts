import { Router } from "express";
import { expenseSchema, paymentSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { moneyToMinor, newReference, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

const router = Router();

router.get("/my/payments", async (request, response) => {
  const user = getAuthUser(request);
  if (!user.customerId) { response.status(403).json({ error: { code: "CUSTOMER_REQUIRED", message: "This account is not linked to a client" } }); return; }
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { customerId: user.customerId, ...(page.q ? { OR: [{ method: { contains: page.q } }, { reference: { contains: page.q } }] } : {}) };
  const [data, total] = await Promise.all([
    prisma.clientPayment.findMany({ where, select: { id: true, amountMinor: true, method: true, reference: true, reversedAt: true, createdAt: true }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.clientPayment.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(data), total, page);
});

router.use(requireAdmin);

router.get("/clients/:id/payments", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { customerId: routeParam(request), ...(page.q ? { OR: [{ method: { contains: page.q } }, { reference: { contains: page.q } }, { note: { contains: page.q } }] } : {}) };
  const [data, total] = await Promise.all([prisma.clientPayment.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }), prisma.clientPayment.count({ where })]);
  sendPaginated(response, toJsonSafe(data), total, page);
});
router.post("/clients/:id/payments", async (request, response) => {
  const parsed = paymentSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check payment fields", details: parsed.error.flatten() } });
    return;
  }
  const customer = await prisma.customer.findFirst({ where: { id: routeParam(request), deletedAt: null } });
  if (!customer) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Customer not found" } });
    return;
  }
  const actor = getAuthUser(request);
  const amountMinor = moneyToMinor(parsed.data.amount);
  if (amountMinor <= 0n) {
    response.status(400).json({ error: { code: "INVALID_AMOUNT", message: "Payment must be greater than zero" } });
    return;
  }
  const payment = await prisma.$transaction(async (tx) => {
    const current = await tx.customer.findUniqueOrThrow({ where: { id: customer.id } });
    const nextBalance = current.ledgerBalanceMinor - amountMinor;
    const paymentId = newReference("PAY");
    const entry = await tx.clientLedgerEntry.create({ data: {
      customerId: customer.id, entryType: "PAYMENT", description: `Payment received (${parsed.data.method})`,
      amountMinor: -amountMinor, runningBalanceMinor: nextBalance, sourceType: "ClientPayment", sourceId: paymentId,
    } });
    await tx.customer.update({ where: { id: customer.id }, data: { ledgerBalanceMinor: nextBalance } });
    const created = await tx.clientPayment.create({ data: {
      id: paymentId, customerId: customer.id, ledgerEntryId: entry.id, amountMinor, method: parsed.data.method,
      reference: parsed.data.reference || null, note: parsed.data.note || null,
    } });
    await writeAudit(tx.auditEvent, actor.id, "RECORD_PAYMENT", "ClientPayment", created.id, undefined, created, request.ip);
    return created;
  });
  response.status(201).json({ data: toJsonSafe(payment) });
});

router.post("/clients/:id/payments/:paymentId/reverse", async (request, response) => {
  const reason = parseReversalReason(request.body?.reason);
  if (!reason) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A reversal reason is required" } });
    return;
  }
  const actor = getAuthUser(request);
  const customerId = routeParam(request);
  const paymentId = routeParam(request, "paymentId");
  try {
    const payment = await prisma.$transaction(async (tx) => {
      const record = await tx.clientPayment.findFirst({ where: { id: paymentId, customerId } });
      if (!record) throw new FinanceError(404, "NOT_FOUND", "Payment not found");
      if (record.reversedAt) throw new FinanceError(409, "INVALID_STATE", "Payment has already been reversed");
      const customer = await tx.customer.update({ where: { id: customerId }, data: { ledgerBalanceMinor: { increment: record.amountMinor } } });
      const originalEntry = await tx.clientLedgerEntry.findUniqueOrThrow({ where: { id: record.ledgerEntryId } });
      await tx.clientLedgerEntry.create({ data: {
        customerId, entryType: "PAYMENT_REVERSAL", description: `Payment reversal ${record.id}: ${reason}`,
        amountMinor: record.amountMinor, runningBalanceMinor: customer.ledgerBalanceMinor,
        sourceType: "ClientPaymentReversal", sourceId: record.id, reversalOfId: originalEntry.id,
      } });
      const updated = await tx.clientPayment.update({ where: { id: record.id }, data: { reversedAt: new Date(), reversedById: actor.id, reversalReason: reason } });
      await writeAudit(tx.auditEvent, actor.id, "REVERSE_PAYMENT", "ClientPayment", record.id, record, updated, request.ip);
      return updated;
    });
    response.json({ data: toJsonSafe(payment) });
  } catch (error) {
    if (error instanceof FinanceError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.get("/suppliers/:id/payments", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { supplierId: routeParam(request), ...(page.q ? { OR: [{ method: { contains: page.q } }, { reference: { contains: page.q } }, { note: { contains: page.q } }] } : {}) };
  const [data, total] = await Promise.all([prisma.supplierPayment.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }), prisma.supplierPayment.count({ where })]);
  sendPaginated(response, toJsonSafe(data), total, page);
});
router.post("/suppliers/:id/payments", async (request, response) => {
  const parsed = paymentSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check payment fields", details: parsed.error.flatten() } });
    return;
  }
  const supplier = await prisma.supplier.findFirst({ where: { id: routeParam(request), deletedAt: null } });
  if (!supplier) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Supplier not found" } });
    return;
  }
  const actor = getAuthUser(request);
  const amountMinor = moneyToMinor(parsed.data.amount);
  if (amountMinor <= 0n) {
    response.status(400).json({ error: { code: "INVALID_AMOUNT", message: "Payment must be greater than zero" } });
    return;
  }
  const payment = await prisma.$transaction(async (tx) => {
    const current = await tx.supplier.findUniqueOrThrow({ where: { id: supplier.id } });
    const nextBalance = current.ledgerBalanceMinor - amountMinor;
    const paymentId = newReference("PAY");
    const entry = await tx.supplierLedgerEntry.create({ data: {
      supplierId: supplier.id, entryType: "PAYMENT", description: `Payment made (${parsed.data.method})`,
      amountMinor: -amountMinor, runningBalanceMinor: nextBalance, sourceType: "SupplierPayment", sourceId: paymentId,
    } });
    await tx.supplier.update({ where: { id: supplier.id }, data: { ledgerBalanceMinor: nextBalance } });
    const created = await tx.supplierPayment.create({ data: {
      id: paymentId, supplierId: supplier.id, ledgerEntryId: entry.id, amountMinor, method: parsed.data.method,
      reference: parsed.data.reference || null, note: parsed.data.note || null,
    } });
    await writeAudit(tx.auditEvent, actor.id, "RECORD_PAYMENT", "SupplierPayment", created.id, undefined, created, request.ip);
    return created;
  });
  response.status(201).json({ data: toJsonSafe(payment) });
});

router.post("/suppliers/:id/payments/:paymentId/reverse", async (request, response) => {
  const reason = parseReversalReason(request.body?.reason);
  if (!reason) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A reversal reason is required" } });
    return;
  }
  const actor = getAuthUser(request);
  const supplierId = routeParam(request);
  const paymentId = routeParam(request, "paymentId");
  try {
    const payment = await prisma.$transaction(async (tx) => {
      const record = await tx.supplierPayment.findFirst({ where: { id: paymentId, supplierId } });
      if (!record) throw new FinanceError(404, "NOT_FOUND", "Payment not found");
      if (record.reversedAt) throw new FinanceError(409, "INVALID_STATE", "Payment has already been reversed");
      const supplier = await tx.supplier.update({ where: { id: supplierId }, data: { ledgerBalanceMinor: { increment: record.amountMinor } } });
      const originalEntry = await tx.supplierLedgerEntry.findUniqueOrThrow({ where: { id: record.ledgerEntryId } });
      await tx.supplierLedgerEntry.create({ data: {
        supplierId, entryType: "PAYMENT_REVERSAL", description: `Payment reversal ${record.id}: ${reason}`,
        amountMinor: record.amountMinor, runningBalanceMinor: supplier.ledgerBalanceMinor,
        sourceType: "SupplierPaymentReversal", sourceId: record.id, reversalOfId: originalEntry.id,
      } });
      const updated = await tx.supplierPayment.update({ where: { id: record.id }, data: { reversedAt: new Date(), reversedById: actor.id, reversalReason: reason } });
      await writeAudit(tx.auditEvent, actor.id, "REVERSE_PAYMENT", "SupplierPayment", record.id, record, updated, request.ip);
      return updated;
    });
    response.json({ data: toJsonSafe(payment) });
  } catch (error) {
    if (error instanceof FinanceError) {
      response.status(error.status).json({ error: { code: error.code, message: error.message } });
      return;
    }
    throw error;
  }
});

router.get("/expense-categories", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { ...(request.query.includeDeleted === "true" ? {} : { deletedAt: null }), ...(page.q ? { name: { contains: page.q } } : {}) };
  const [data, total] = await Promise.all([prisma.expenseCategory.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: page.skip, take: page.pageSize }), prisma.expenseCategory.count({ where })]);
  sendPaginated(response, data, total, page);
});
router.post("/expense-categories", async (request, response) => {
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
  if (!name || name.length > 80) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Category name is required" } });
    return;
  }
  const category = await prisma.expenseCategory.create({ data: { name } });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "CREATE", "ExpenseCategory", category.id, undefined, category, request.ip);
  response.status(201).json({ data: category });
});
router.patch("/expense-categories/:id", async (request, response) => {
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
  if (!name || name.length > 80) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Le nom de la categorie est obligatoire" } });
    return;
  }
  const before = await prisma.expenseCategory.findFirst({ where: { id: routeParam(request), deletedAt: null } });
  if (!before) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Categorie introuvable" } });
    return;
  }
  const after = await prisma.expenseCategory.update({ where: { id: before.id }, data: { name } });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "UPDATE", "ExpenseCategory", after.id, before, after, request.ip);
  response.json({ data: after });
});
router.delete("/expense-categories/:id", async (request, response) => {
  const category = await prisma.expenseCategory.findUnique({ where: { id: routeParam(request) } });
  if (!category || category.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Category not found" } });
    return;
  }
  const after = await prisma.expenseCategory.update({ where: { id: category.id }, data: { deletedAt: new Date() } });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "SOFT_DELETE", "ExpenseCategory", category.id, category, after, request.ip);
  response.json({ data: after });
});
router.post("/expense-categories/:id/restore", async (request, response) => {
  const category = await prisma.expenseCategory.findUnique({ where: { id: routeParam(request) } });
  if (!category?.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Deleted category not found" } });
    return;
  }
  const after = await prisma.expenseCategory.update({ where: { id: category.id }, data: { deletedAt: null } });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "RESTORE", "ExpenseCategory", category.id, category, after, request.ip);
  response.json({ data: after });
});

router.get("/expenses", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { ...(request.query.includeDeleted === "true" ? {} : { deletedAt: null }), ...(page.q ? { OR: [{ reference: { contains: page.q } }, { description: { contains: page.q } }, { category: { name: { contains: page.q } } }] } : {}) };
  const [data, total] = await Promise.all([prisma.expense.findMany({ where, include: { category: true }, orderBy: [{ incurredAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }), prisma.expense.count({ where })]);
  sendPaginated(response, toJsonSafe(data), total, page);
});
router.post("/expenses", async (request, response) => {
  const parsed = expenseSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check expense fields", details: parsed.error.flatten() } });
    return;
  }
  const category = await prisma.expenseCategory.findFirst({ where: { id: parsed.data.categoryId, deletedAt: null } });
  if (!category) {
    response.status(400).json({ error: { code: "INVALID_CATEGORY", message: "Choose an active expense category" } });
    return;
  }
  const expense = await prisma.expense.create({ data: {
    reference: newReference("EXP"), categoryId: category.id, description: parsed.data.description,
    amountMinor: moneyToMinor(parsed.data.amount), incurredAt: parsed.data.incurredAt ? new Date(parsed.data.incurredAt) : new Date(),
    createdById: getAuthUser(request).id,
  }, include: { category: true } });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "POST_EXPENSE", "Expense", expense.id, undefined, expense, request.ip);
  response.status(201).json({ data: toJsonSafe(expense) });
});
router.patch("/expenses/:id", async (request, response) => {
  const parsed = expenseSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Verifiez les champs de la charge", details: parsed.error.flatten() } });
    return;
  }
  const before = await prisma.expense.findFirst({ where: { id: routeParam(request), deletedAt: null }, include: { category: true } });
  if (!before) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Charge introuvable" } });
    return;
  }
  if (before.status !== "POSTED") {
    response.status(409).json({ error: { code: "INVALID_STATE", message: "Une charge contrepassée ne peut plus etre modifiee" } });
    return;
  }
  const category = await prisma.expenseCategory.findFirst({ where: { id: parsed.data.categoryId, deletedAt: null } });
  if (!category) {
    response.status(400).json({ error: { code: "INVALID_CATEGORY", message: "Choisissez une categorie active" } });
    return;
  }
  const after = await prisma.expense.update({ where: { id: before.id }, data: {
    categoryId: category.id, description: parsed.data.description, amountMinor: moneyToMinor(parsed.data.amount),
    incurredAt: parsed.data.incurredAt ? new Date(parsed.data.incurredAt) : before.incurredAt,
  }, include: { category: true } });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "UPDATE", "Expense", after.id, before, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});
router.post("/expenses/:id/reverse", async (request, response) => {
  const reason = typeof request.body?.reason === "string" ? request.body.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "A reversal reason is required" } });
    return;
  }
  const expense = await prisma.expense.findUnique({ where: { id: routeParam(request) } });
  if (!expense) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Expense not found" } });
    return;
  }
  if (expense.status !== "POSTED") {
    response.status(409).json({ error: { code: "INVALID_STATE", message: "Expense has already been reversed" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.expense.update({ where: { id: expense.id }, data: { status: "REVERSED", reversedAt: new Date(), reversedById: actor.id, reversalReason: reason } });
  await writeAudit(prisma.auditEvent, actor.id, "REVERSE", "Expense", expense.id, expense, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});
router.delete("/expenses/:id", async (request, response) => {
  const before = await prisma.expense.findUnique({ where: { id: routeParam(request) } });
  if (!before || before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Charge introuvable" } });
    return;
  }
  if (before.status !== "REVERSED") {
    response.status(409).json({ error: { code: "POSTED_RECORD", message: "Contrepassez la charge avant de l'archiver" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.expense.update({ where: { id: before.id }, data: { deletedAt: new Date(), deletedById: actor.id } });
  await writeAudit(prisma.auditEvent, actor.id, "SOFT_DELETE", "Expense", after.id, before, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});
router.post("/expenses/:id/restore", async (request, response) => {
  const before = await prisma.expense.findUnique({ where: { id: routeParam(request) } });
  if (!before?.deletedAt || before.status !== "REVERSED") {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Archive de charge introuvable" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.expense.update({ where: { id: before.id }, data: { deletedAt: null, deletedById: null } });
  await writeAudit(prisma.auditEvent, actor.id, "RESTORE", "Expense", after.id, before, after, request.ip);
  response.json({ data: toJsonSafe(after) });
});

export default router;

function parseReversalReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const reason = value.trim();
  return reason.length >= 3 && reason.length <= 500 ? reason : null;
}

class FinanceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
