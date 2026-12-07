import { Router } from "express";
import { hash } from "bcryptjs";
import { z } from "zod";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";

const router = Router();

router.get("/dashboard", async (request, response) => {
  const user = getAuthUser(request);
  if (user.roles.includes("ADMIN")) {
    const [products, customers, suppliers, pendingRequests, openRequests, deliveries, expenses, recentRequests, lowStock] = await Promise.all([
      prisma.product.count({ where: { deletedAt: null } }),
      prisma.customer.count({ where: { deletedAt: null } }),
      prisma.supplier.count({ where: { deletedAt: null } }),
      prisma.salesRequest.count({ where: { deletedAt: null, status: { in: ["PENDING", "REVIEWED"] } } }),
      prisma.salesRequest.findMany({ where: { deletedAt: null, status: { in: ["PENDING", "REVIEWED"] } }, include: { customer: true, lines: true }, orderBy: { createdAt: "desc" }, take: 5 }),
      prisma.salesDelivery.aggregate({ where: { status: "CONFIRMED" }, _sum: { subtotalMinor: true } }),
      prisma.expense.aggregate({ where: { status: "POSTED", deletedAt: null }, _sum: { amountMinor: true } }),
      prisma.salesRequest.findMany({ include: { customer: true }, orderBy: { createdAt: "desc" }, take: 6 }),
      prisma.product.findMany({ where: { deletedAt: null, stockQuantityMilli: { lte: 0n } }, orderBy: { name: "asc" }, take: 10 }),
    ]);
    response.json({ data: toJsonSafe({ products, customers, suppliers, pendingRequests, openRequests, salesMinor: deliveries._sum.subtotalMinor ?? 0n, expensesMinor: expenses._sum.amountMinor ?? 0n, recentRequests, outOfStock: lowStock }) });
    return;
  }
  if (!user.customerId) {
    response.status(403).json({ error: { code: "CUSTOMER_REQUIRED", message: "This user is not linked to a client account" } });
    return;
  }
  const [customer, requests] = await Promise.all([
    prisma.customer.findUnique({ where: { id: user.customerId } }),
    prisma.salesRequest.findMany({ where: { customerId: user.customerId, deletedAt: null }, include: { lines: true, delivery: true }, orderBy: { createdAt: "desc" }, take: 10 }),
  ]);
  response.json({ data: toJsonSafe({ customer, requests }) });
});

router.get("/reports/profit", requireAdmin, async (request, response) => {
  const from = typeof request.query.from === "string" ? new Date(request.query.from) : new Date(new Date().getFullYear(), 0, 1);
  const to = typeof request.query.to === "string" ? new Date(request.query.to) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    response.status(400).json({ error: { code: "INVALID_DATE_RANGE", message: "Provide a valid date range" } });
    return;
  }
  const deliveries = await prisma.salesDelivery.findMany({ where: { status: "CONFIRMED", createdAt: { gte: from, lte: to } }, include: { lines: true } });
  const monthly = new Map<string, { salesMinor: bigint; costMinor: bigint; profitMinor: bigint }>();
  for (const delivery of deliveries) {
    const key = `${delivery.createdAt.getFullYear()}-${String(delivery.createdAt.getMonth() + 1).padStart(2, "0")}`;
    const row = monthly.get(key) ?? { salesMinor: 0n, costMinor: 0n, profitMinor: 0n };
    for (const line of delivery.lines) {
      row.salesMinor += line.saleAmountMinor;
      row.costMinor += line.costAmountMinor;
      row.profitMinor += line.saleAmountMinor - line.costAmountMinor;
    }
    monthly.set(key, row);
  }
  const data = [...monthly.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([month, values]) => ({ month, ...values }));
  const totals = data.reduce((sum, row) => ({ salesMinor: sum.salesMinor + row.salesMinor, costMinor: sum.costMinor + row.costMinor, profitMinor: sum.profitMinor + row.profitMinor }), { salesMinor: 0n, costMinor: 0n, profitMinor: 0n });
  const expenses = await prisma.expense.aggregate({ where: { status: "POSTED", deletedAt: null, incurredAt: { gte: from, lte: to } }, _sum: { amountMinor: true } });
  response.json({ data: toJsonSafe({ from, to, monthly: data, totals, expensesMinor: expenses._sum.amountMinor ?? 0n }) });
});

router.get("/audit-events", requireAdmin, async (request, response) => {
  const requestedPage = Number(request.query.page ?? 1);
  const pageSize = 50;
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const [items, total] = await Promise.all([
    prisma.auditEvent.findMany({ include: { actor: { select: { name: true, email: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.auditEvent.count(),
  ]);
  response.json({ data: toJsonSafe(items), page, pageSize, total });
});

router.get("/users", requireAdmin, async (request, response) => {
  const where = request.query.includeDeleted === "true" ? {} : { deletedAt: null };
  const data = await prisma.user.findMany({ where, include: { customer: true, roles: { include: { role: true } } }, orderBy: { name: "asc" } });
  response.json({ data: toJsonSafe(data.map(({ passwordHash: _passwordHash, ...user }) => user)) });
});

router.post("/users", requireAdmin, async (request, response) => {
  const schema = z.object({ name: z.string().trim().min(1).max(120), email: z.email(), password: z.string().min(12).max(200), customerId: z.string().min(1) });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check user fields", details: parsed.error.flatten() } });
    return;
  }
  const customer = await prisma.customer.findFirst({ where: { id: parsed.data.customerId, deletedAt: null } });
  const role = await prisma.role.findUnique({ where: { name: "CLIENT" } });
  if (!customer || !role) {
    response.status(400).json({ error: { code: "INVALID_CUSTOMER", message: "Select an active client account" } });
    return;
  }
  const actor = getAuthUser(request);
  const user = await prisma.user.create({ data: {
    name: parsed.data.name, email: parsed.data.email.toLowerCase(), passwordHash: await hash(parsed.data.password, 12), customerId: customer.id,
    roles: { create: { roleId: role.id } },
  }, include: { customer: true, roles: { include: { role: true } } } });
  const { passwordHash: _passwordHash, ...safeUser } = user;
  await writeAudit(prisma.auditEvent, actor.id, "CREATE", "User", user.id, undefined, safeUser, request.ip);
  response.status(201).json({ data: toJsonSafe(safeUser) });
});

router.delete("/users/:id", requireAdmin, async (request, response) => {
  const user = await prisma.user.findUnique({ where: { id: routeParam(request) } });
  if (!user || user.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } });
    return;
  }
  const actor = getAuthUser(request);
  if (actor.id === user.id) {
    response.status(409).json({ error: { code: "SELF_DELETE", message: "You cannot delete your own account" } });
    return;
  }
  const after = await prisma.user.update({ where: { id: user.id }, data: { deletedAt: new Date(), deletedById: actor.id } });
  await writeAudit(prisma.auditEvent, actor.id, "SOFT_DELETE", "User", user.id, { id: user.id, name: user.name, email: user.email }, { id: after.id, deletedAt: after.deletedAt }, request.ip);
  response.json({ data: { id: after.id, deletedAt: after.deletedAt } });
});

router.post("/users/:id/restore", requireAdmin, async (request, response) => {
  const user = await prisma.user.findUnique({ where: { id: routeParam(request) } });
  if (!user?.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Deleted user not found" } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.user.update({ where: { id: user.id }, data: { deletedAt: null, deletedById: null } });
  await writeAudit(prisma.auditEvent, actor.id, "RESTORE", "User", user.id, { deletedAt: user.deletedAt }, { deletedAt: null }, request.ip);
  response.json({ data: { id: after.id, name: after.name, email: after.email } });
});

export default router;
