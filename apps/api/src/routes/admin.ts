import { Router } from "express";
import { hash } from "bcryptjs";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { multiplyQuantityByUnitPrice, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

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
  if (user.roles.includes("STAFF")) {
    const [products, customers, pendingRequests, sales, openRequests, recentRequests, outOfStock] = await Promise.all([
      prisma.product.count({ where: { deletedAt: null } }),
      prisma.customer.count({ where: { deletedAt: null } }),
      prisma.salesRequest.count({ where: { deletedAt: null, status: { in: ["PENDING", "REVIEWED"] } } }),
      prisma.salesDelivery.aggregate({ where: { status: "CONFIRMED" }, _sum: { subtotalMinor: true } }),
      prisma.salesRequest.findMany({ where: { deletedAt: null, status: { in: ["PENDING", "REVIEWED"] } }, include: { customer: true, lines: true }, orderBy: { createdAt: "desc" }, take: 5 }),
      prisma.salesRequest.findMany({ include: { customer: true }, orderBy: { createdAt: "desc" }, take: 6 }),
      prisma.product.findMany({ where: { deletedAt: null, stockQuantityMilli: { lte: 0n } }, orderBy: { name: "asc" }, take: 10 }),
    ]);
    response.json({ data: toJsonSafe({ products, customers, pendingRequests, salesMinor: sales._sum.subtotalMinor ?? 0n, openRequests, recentRequests, outOfStock }) });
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
  const fromValue = typeof request.query.from === "string" ? request.query.from : `${new Date().getUTCFullYear()}-01-01`;
  const toValue = typeof request.query.to === "string" ? request.query.to : new Date().toISOString().slice(0, 10);
  const from = new Date(fromValue.length === 10 ? `${fromValue}T00:00:00.000Z` : fromValue);
  const to = new Date(toValue.length === 10 ? `${toValue}T23:59:59.999Z` : toValue);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
    response.status(400).json({ error: { code: "INVALID_DATE_RANGE", message: "Provide a valid date range" } });
    return;
  }
  const deliveries = await prisma.salesDelivery.findMany({ where: { status: "CONFIRMED", createdAt: { gte: from, lte: to } }, include: { lines: true } });
  const monthly = new Map<string, { salesMinor: bigint; costMinor: bigint; profitMinor: bigint }>();
  for (const delivery of deliveries) {
    const key = `${delivery.createdAt.getUTCFullYear()}-${String(delivery.createdAt.getUTCMonth() + 1).padStart(2, "0")}`;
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
  const [expenses, products] = await Promise.all([
    prisma.expense.aggregate({ where: { status: "POSTED", deletedAt: null, incurredAt: { gte: from, lte: to } }, _sum: { amountMinor: true } }),
    prisma.product.findMany({ where: { deletedAt: null }, select: { stockQuantityMilli: true, averageCostMinor: true } }),
  ]);
  const expensesMinor = expenses._sum.amountMinor ?? 0n;
  const inventoryValueMinor = products.reduce((sum, product) => sum + multiplyQuantityByUnitPrice(product.stockQuantityMilli, product.averageCostMinor), 0n);
  response.json({ data: toJsonSafe({
    from, to, monthly: data, totals, expensesMinor,
    netProfitMinor: totals.profitMinor - expensesMinor,
    inventoryValueMinor,
    deliveryCount: deliveries.length,
  }) });
});

router.get("/audit-events", requireAdmin, async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = page.q ? { OR: [{ action: { contains: page.q } }, { entityType: { contains: page.q } }, { entityId: { contains: page.q } }, { actor: { name: { contains: page.q } } }, { actor: { email: { contains: page.q } } }] } : {};
  const [items, total] = await Promise.all([
    prisma.auditEvent.findMany({ where, include: { actor: { select: { name: true, email: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }),
    prisma.auditEvent.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(items), total, page);
});

router.get("/users", requireAdmin, async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { roles: { some: { role: { name: { in: ["CLIENT", "STAFF"] } } } }, ...(request.query.includeDeleted === "true" ? {} : { deletedAt: null }), ...(page.q ? { OR: [{ name: { contains: page.q } }, { email: { contains: page.q } }, { customer: { name: { contains: page.q } } }] } : {}) };
  const [data, total] = await Promise.all([
    prisma.user.findMany({ where, include: { customer: true, roles: { include: { role: true } } }, orderBy: [{ name: "asc" }, { id: "asc" }], skip: page.skip, take: page.pageSize }),
    prisma.user.count({ where }),
  ]);
  sendPaginated(response, toJsonSafe(data.map(({ passwordHash: _passwordHash, ...user }) => user)), total, page);
});

router.post("/users", requireAdmin, async (request, response) => {
  const schema = z.object({ name: z.string().trim().min(1).max(120), email: z.email(), address: z.string().trim().max(500).optional().or(z.literal("")), password: z.string().min(12).max(200), confirmPassword: z.string().min(1).max(200), customerId: z.string().optional(), role: z.enum(["CLIENT", "STAFF"]).default("CLIENT") })
    .superRefine((value, context) => {
      if (value.password !== value.confirmPassword) context.addIssue({ code: "custom", path: ["confirmPassword"], message: "Les mots de passe ne correspondent pas" });
      if (value.role === "CLIENT" && !value.customerId) context.addIssue({ code: "custom", path: ["customerId"], message: "Choisissez un client existant" });
      if (value.role === "STAFF" && value.customerId) context.addIssue({ code: "custom", path: ["customerId"], message: "Un employe ne peut pas etre lie a un client" });
    });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check user fields", details: parsed.error.flatten() } });
    return;
  }
  const [customer, role, duplicate] = await Promise.all([
    parsed.data.role === "CLIENT" && parsed.data.customerId ? prisma.customer.findFirst({ where: { id: parsed.data.customerId, deletedAt: null } }) : null,
    prisma.role.findUnique({ where: { name: parsed.data.role } }),
    prisma.user.findUnique({ where: { email: parsed.data.email.trim().toLowerCase() }, select: { id: true } }),
  ]);
  const alreadyLinked = customer ? await prisma.user.findUnique({ where: { customerId: customer.id }, select: { id: true } }) : null;
  if (duplicate || alreadyLinked) {
    response.status(409).json({ error: { code: duplicate ? "EMAIL_IN_USE" : "CLIENT_ACCOUNT_EXISTS", message: duplicate ? "Cette adresse e-mail est deja utilisee" : "Ce client a deja un compte de connexion" } });
    return;
  }
  if ((parsed.data.role === "CLIENT" && !customer) || !role) {
    response.status(400).json({ error: { code: "INVALID_CUSTOMER_OR_ROLE", message: "Choisissez un client actif et un role valide" } });
    return;
  }
  const actor = getAuthUser(request);
  const user = await prisma.user.create({ data: {
    name: parsed.data.name, email: parsed.data.email.trim().toLowerCase(), address: parsed.data.address || null, passwordHash: await hash(parsed.data.password, 12), customerId: customer?.id ?? null, mustChangePassword: true,
    roles: { create: { roleId: role.id } },
  }, include: { customer: true, roles: { include: { role: true } } } });
  const { passwordHash: _passwordHash, ...safeUser } = user;
  await writeAudit(prisma.auditEvent, actor.id, "CREATE", "User", user.id, undefined, safeUser, request.ip);
  response.status(201).json({ data: toJsonSafe(safeUser) });
});

router.patch("/users/:id", requireAdmin, async (request, response) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(120), email: z.email(), address: z.string().trim().max(500).optional().or(z.literal("")), customerId: z.string().optional(), role: z.enum(["CLIENT", "STAFF"]).optional(),
    password: z.string().min(12).max(200).optional().or(z.literal("")),
    confirmPassword: z.string().max(200).optional().or(z.literal("")),
  }).superRefine((value, context) => {
    if (value.password && value.password !== value.confirmPassword) {
      context.addIssue({ code: "custom", path: ["confirmPassword"], message: "Les mots de passe ne correspondent pas" });
    }
    if (!value.password && value.confirmPassword) {
      context.addIssue({ code: "custom", path: ["confirmPassword"], message: "Saisissez d'abord un nouveau mot de passe" });
    }
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    const passwordMismatch = parsed.error.issues.some((issue) => issue.path.includes("confirmPassword"));
    response.status(400).json({ error: { code: passwordMismatch ? "PASSWORD_MISMATCH" : "VALIDATION_ERROR", message: passwordMismatch ? "Les mots de passe ne correspondent pas" : "Verifiez les informations du compte", details: parsed.error.flatten() } });
    return;
  }
  const before = await prisma.user.findFirst({ where: { id: routeParam(request), deletedAt: null }, include: { roles: { include: { role: true } } } });
  if (!before) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Compte utilisateur introuvable" } });
    return;
  }
  const roleName = parsed.data.role ?? before.roles.find(({ role }) => ["CLIENT", "STAFF"].includes(role.name))?.role.name;
  if (!roleName || !["CLIENT", "STAFF"].includes(roleName)) {
    response.status(400).json({ error: { code: "INVALID_ROLE", message: "Role must be CLIENT or STAFF" } });
    return;
  }
  const customer = roleName === "CLIENT" && parsed.data.customerId ? await prisma.customer.findFirst({ where: { id: parsed.data.customerId, deletedAt: null } }) : null;
  const hasClientIdForStaff = roleName === "STAFF" && Boolean(parsed.data.customerId);
  const duplicate = await prisma.user.findFirst({ where: { email: parsed.data.email.toLowerCase(), id: { not: before.id } } });
  const linked = customer ? await prisma.user.findFirst({ where: { customerId: customer.id, id: { not: before.id } } }) : null;
  if ((roleName === "CLIENT" && !customer) || duplicate || linked || hasClientIdForStaff) {
    const code = duplicate ? "EMAIL_IN_USE" : linked ? "CLIENT_ACCOUNT_EXISTS" : hasClientIdForStaff ? "INVALID_CUSTOMER" : "INVALID_CUSTOMER";
    response.status(duplicate || linked ? 409 : 400).json({ error: { code, message: duplicate ? "Cette adresse e-mail est deja utilisee" : linked ? "Ce client a deja un compte de connexion" : "Choisissez un compte client actif pour un role client" } });
    return;
  }
  const role = await prisma.role.findUnique({ where: { name: roleName } });
  if (!role) { response.status(400).json({ error: { code: "INVALID_ROLE", message: "Role not configured" } }); return; }
  const after = await prisma.user.update({ where: { id: before.id }, data: {
    name: parsed.data.name, email: parsed.data.email.trim().toLowerCase(), address: parsed.data.address || null, customerId: customer?.id ?? null,
    ...(parsed.data.password ? { passwordHash: await hash(parsed.data.password, 12), mustChangePassword: true } : {}),
    roles: { deleteMany: {}, create: { roleId: role.id } },
  }, include: { customer: true, roles: { include: { role: true } } } });
  const { passwordHash: _passwordHash, roles: _oldRoles, ...safeBefore } = before;
  const { passwordHash: _newPasswordHash, ...safeAfter } = after;
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "UPDATE", "User", after.id, safeBefore, safeAfter, request.ip);
  response.json({ data: toJsonSafe(safeAfter) });
});

router.patch("/users/:id/access", requireAdmin, async (request, response) => {
  const parsed = z.object({ isActive: z.boolean() }).safeParse(request.body);
  if (!parsed.success) { response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "isActive must be true or false" } }); return; }
  const actor = getAuthUser(request);
  const id = routeParam(request);
  if (id === actor.id && !parsed.data.isActive) { response.status(409).json({ error: { code: "SELF_DEACTIVATION", message: "You cannot deactivate your own account" } }); return; }
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (!user) { response.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } }); return; }
  const updated = await prisma.user.update({ where: { id }, data: { isActive: parsed.data.isActive } });
  await writeAudit(prisma.auditEvent, actor.id, parsed.data.isActive ? "ACTIVATE_USER" : "DEACTIVATE_USER", "User", id, { isActive: user.isActive }, { isActive: updated.isActive }, request.ip);
  response.json({ data: { id, isActive: updated.isActive } });
});

router.post("/users/:id/reset-password", requireAdmin, async (request, response) => {
  const actor = getAuthUser(request);
  const id = routeParam(request);
  const user = await prisma.user.findFirst({ where: { id, deletedAt: null } });
  if (!user) { response.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } }); return; }
  const temporaryPassword = randomBytes(18).toString("base64url");
  await prisma.user.update({ where: { id }, data: { passwordHash: await hash(temporaryPassword, 12), mustChangePassword: true } });
  await writeAudit(prisma.auditEvent, actor.id, "RESET_USER_PASSWORD", "User", id, undefined, { passwordReset: true, mustChangePassword: true }, request.ip);
  response.json({ data: { userId: id, temporaryPassword } });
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
