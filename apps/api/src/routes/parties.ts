import { Router } from "express";
import { partySchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";

const router = Router();

router.get("/customers", requireAdmin, async (request, response) => {
  const includeDeleted = request.query.includeDeleted === "true";
  response.json({ data: toJsonSafe(await prisma.customer.findMany({ where: includeDeleted ? {} : { deletedAt: null }, orderBy: { name: "asc" } })) });
});
router.post("/customers", requireAdmin, async (request, response) => createParty(request, response, "customer"));
router.patch("/customers/:id", requireAdmin, async (request, response) => updateParty(request, response, "customer"));
router.delete("/customers/:id", requireAdmin, async (request, response) => softDeleteParty(request, response, "customer"));
router.post("/customers/:id/restore", requireAdmin, async (request, response) => restoreParty(request, response, "customer"));

router.get("/suppliers", requireAdmin, async (request, response) => {
  const includeDeleted = request.query.includeDeleted === "true";
  response.json({ data: toJsonSafe(await prisma.supplier.findMany({ where: includeDeleted ? {} : { deletedAt: null }, orderBy: { name: "asc" } })) });
});
router.post("/suppliers", requireAdmin, async (request, response) => createParty(request, response, "supplier"));
router.patch("/suppliers/:id", requireAdmin, async (request, response) => updateParty(request, response, "supplier"));
router.delete("/suppliers/:id", requireAdmin, async (request, response) => softDeleteParty(request, response, "supplier"));
router.post("/suppliers/:id/restore", requireAdmin, async (request, response) => restoreParty(request, response, "supplier"));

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
  const entries = await prisma.clientLedgerEntry.findMany({ where: { customerId: customer.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  response.json({ data: toJsonSafe(entries), balanceMinor: customer.ledgerBalanceMinor.toString() });
});

router.get("/suppliers/:id/ledger", requireAdmin, async (request, response) => {
  const supplier = await prisma.supplier.findUnique({ where: { id: routeParam(request) } });
  if (!supplier) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Supplier not found" } });
    return;
  }
  const entries = await prisma.supplierLedgerEntry.findMany({ where: { supplierId: supplier.id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  response.json({ data: toJsonSafe(entries), balanceMinor: supplier.ledgerBalanceMinor.toString() });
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
