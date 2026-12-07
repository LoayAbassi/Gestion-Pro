import { Router } from "express";
import { partySchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin, requirePermission } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

const router = Router();

router.get("/customers", requirePermission("customers:read"), async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const includeDeleted = request.query.includeDeleted === "true";
  const where = { ...(includeDeleted ? {} : { deletedAt: null }), ...(page.q ? { OR: [{ id: page.q }, { name: { contains: page.q } }, { email: { contains: page.q } }, { phone: { contains: page.q } }] } : {}) };
  const [items, total] = await Promise.all([prisma.customer.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: page.skip, take: page.pageSize }), prisma.customer.count({ where })]);
  sendPaginated(response, toJsonSafe(items), total, page);
});
router.post("/customers", requirePermission("customers:write"), async (request, response) => createParty(request, response, "customer"));
router.patch("/customers/:id", requirePermission("customers:write"), async (request, response) => updateParty(request, response, "customer"));
router.delete("/customers/:id", requirePermission("customers:write"), async (request, response) => softDeleteParty(request, response, "customer"));
router.post("/customers/:id/restore", requirePermission("customers:write"), async (request, response) => restoreParty(request, response, "customer"));

router.get("/suppliers", requirePermission("suppliers:read"), async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const includeDeleted = request.query.includeDeleted === "true";
  const where = { ...(includeDeleted ? {} : { deletedAt: null }), ...(page.q ? { OR: [{ id: page.q }, { name: { contains: page.q } }, { email: { contains: page.q } }, { phone: { contains: page.q } }] } : {}) };
  const [items, total] = await Promise.all([prisma.supplier.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: page.skip, take: page.pageSize }), prisma.supplier.count({ where })]);
  sendPaginated(response, toJsonSafe(items), total, page);
});
router.post("/suppliers", requirePermission("suppliers:write"), async (request, response) => createParty(request, response, "supplier"));
router.patch("/suppliers/:id", requirePermission("suppliers:write"), async (request, response) => updateParty(request, response, "supplier"));
router.delete("/suppliers/:id", requirePermission("suppliers:write"), async (request, response) => softDeleteParty(request, response, "supplier"));
router.post("/suppliers/:id/restore", requirePermission("suppliers:write"), async (request, response) => restoreParty(request, response, "supplier"));

router.get("/customers/:id/ledger", async (request, response) => {
  const user = getAuthUser(request);
  if (!user.roles.includes("ADMIN") && user.customerId !== routeParam(request)) {
    response.status(403).json({ error: { code: "FORBIDDEN", message: "You can only view your own account" } });
    return;
  }
  const customer = await prisma.customer.findUnique({ where: { id: routeParam(request) } });
  if (!customer) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Customer not found" } });
    return;
  }
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { customerId: customer.id, ...(page.q ? { OR: [{ description: { contains: page.q } }, { entryType: { contains: page.q } }] } : {}) };
  const [entries, total] = await Promise.all([prisma.clientLedgerEntry.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }), prisma.clientLedgerEntry.count({ where })]);
  response.json({ data: toJsonSafe(entries), balanceMinor: customer.ledgerBalanceMinor.toString(), meta: { page: page.page, pageSize: page.pageSize, total, totalPages: Math.ceil(total / page.pageSize) } });
});

router.get("/suppliers/:id/ledger", requireAdmin, async (request, response) => {
  const supplier = await prisma.supplier.findUnique({ where: { id: routeParam(request) } });
  if (!supplier) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Supplier not found" } });
    return;
  }
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const where = { supplierId: supplier.id, ...(page.q ? { OR: [{ description: { contains: page.q } }, { entryType: { contains: page.q } }] } : {}) };
  const [entries, total] = await Promise.all([prisma.supplierLedgerEntry.findMany({ where, orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: page.skip, take: page.pageSize }), prisma.supplierLedgerEntry.count({ where })]);
  response.json({ data: toJsonSafe(entries), balanceMinor: supplier.ledgerBalanceMinor.toString(), meta: { page: page.page, pageSize: page.pageSize, total, totalPages: Math.ceil(total / page.pageSize) } });
});

async function createParty(request: import("express").Request, response: import("express").Response, kind: "customer" | "supplier") {
  const parsed = partySchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check party fields", details: parsed.error.flatten() } });
    return;
  }
  const data = { name: parsed.data.name, email: parsed.data.email || null, phone: parsed.data.phone || null, address: parsed.data.address || null };
  const party = kind === "customer" ? await prisma.customer.create({ data }) : await prisma.supplier.create({ data });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "CREATE", kind === "customer" ? "Customer" : "Supplier", party.id, undefined, party);
  response.status(201).json({ data: toJsonSafe(party) });
}

async function updateParty(request: import("express").Request, response: import("express").Response, kind: "customer" | "supplier") {
  const parsed = partySchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check party fields", details: parsed.error.flatten() } });
    return;
  }
  const id = routeParam(request);
  const before = kind === "customer" ? await prisma.customer.findUnique({ where: { id } }) : await prisma.supplier.findUnique({ where: { id } });
  if (!before || before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Party not found" } });
    return;
  }
  const data = { name: parsed.data.name, email: parsed.data.email || null, phone: parsed.data.phone || null, address: parsed.data.address || null };
  const after = kind === "customer" ? await prisma.customer.update({ where: { id }, data }) : await prisma.supplier.update({ where: { id }, data });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "UPDATE", kind === "customer" ? "Customer" : "Supplier", id, before, after);
  response.json({ data: toJsonSafe(after) });
}

async function softDeleteParty(request: import("express").Request, response: import("express").Response, kind: "customer" | "supplier") {
  const id = routeParam(request);
  const actorId = getAuthUser(request).id;
  const before = kind === "customer" ? await prisma.customer.findUnique({ where: { id } }) : await prisma.supplier.findUnique({ where: { id } });
  if (!before || before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Party not found" } });
    return;
  }
  const data = { deletedAt: new Date(), deletedById: actorId };
  const after = kind === "customer" ? await prisma.customer.update({ where: { id }, data }) : await prisma.supplier.update({ where: { id }, data });
  await writeAudit(prisma.auditEvent, actorId, "SOFT_DELETE", kind === "customer" ? "Customer" : "Supplier", id, before, after);
  response.json({ data: toJsonSafe(after) });
}

async function restoreParty(request: import("express").Request, response: import("express").Response, kind: "customer" | "supplier") {
  const id = routeParam(request);
  const actorId = getAuthUser(request).id;
  const before = kind === "customer" ? await prisma.customer.findUnique({ where: { id } }) : await prisma.supplier.findUnique({ where: { id } });
  if (!before || !before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Deleted party not found" } });
    return;
  }
  const after = kind === "customer" ? await prisma.customer.update({ where: { id }, data: { deletedAt: null, deletedById: null } }) : await prisma.supplier.update({ where: { id }, data: { deletedAt: null, deletedById: null } });
  await writeAudit(prisma.auditEvent, actorId, "RESTORE", kind === "customer" ? "Customer" : "Supplier", id, before, after);
  response.json({ data: toJsonSafe(after) });
}

export default router;
