import { Router } from "express";
import { productSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requireAdmin } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { moneyToMinor, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";

const router = Router();

router.get("/products", async (request, response) => {
  const includeDeleted = request.query.includeDeleted === "true" && request.authUser?.roles.includes("ADMIN");
  const products = await prisma.product.findMany({ where: includeDeleted ? {} : { deletedAt: null }, orderBy: { name: "asc" } });
  response.json({ data: toJsonSafe(products) });
});

router.post("/products", requireAdmin, async (request, response) => {
  const parsed = productSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check product fields", details: parsed.error.flatten() } });
    return;
  }
  const product = await prisma.product.create({
    data: {
      sku: parsed.data.sku, name: parsed.data.name, description: parsed.data.description || null,
      unit: parsed.data.unit, salePriceMinor: moneyToMinor(parsed.data.salePrice), purchasePriceMinor: moneyToMinor(parsed.data.purchasePrice),
    },
  });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "CREATE", "Product", product.id, undefined, product);
  response.status(201).json({ data: toJsonSafe(product) });
});

router.patch("/products/:id", requireAdmin, async (request, response) => {
  const parsed = productSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check product fields", details: parsed.error.flatten() } });
    return;
  }
  const before = await prisma.product.findUnique({ where: { id: routeParam(request) } });
  if (!before || before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Product not found" } });
    return;
  }
  const after = await prisma.product.update({
    where: { id: before.id },
    data: { sku: parsed.data.sku, name: parsed.data.name, description: parsed.data.description || null, unit: parsed.data.unit, salePriceMinor: moneyToMinor(parsed.data.salePrice), purchasePriceMinor: moneyToMinor(parsed.data.purchasePrice) },
  });
  await writeAudit(prisma.auditEvent, getAuthUser(request).id, "UPDATE", "Product", after.id, before, after);
  response.json({ data: toJsonSafe(after) });
});

router.delete("/products/:id", requireAdmin, async (request, response) => {
  const actor = getAuthUser(request);
  const before = await prisma.product.findUnique({ where: { id: routeParam(request) } });
  if (!before || before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Product not found" } });
    return;
  }
  if (before.stockQuantityMilli !== 0n) {
    response.status(409).json({ error: { code: "PRODUCT_HAS_STOCK", message: "Adjust stock to zero before archiving this product" } });
    return;
  }
  const after = await prisma.product.update({ where: { id: before.id }, data: { deletedAt: new Date(), deletedById: actor.id } });
  await writeAudit(prisma.auditEvent, actor.id, "SOFT_DELETE", "Product", after.id, before, after);
  response.json({ data: toJsonSafe(after) });
});

router.post("/products/:id/restore", requireAdmin, async (request, response) => {
  const actor = getAuthUser(request);
  const before = await prisma.product.findUnique({ where: { id: routeParam(request) } });
  if (!before || !before.deletedAt) {
    response.status(404).json({ error: { code: "NOT_FOUND", message: "Deleted product not found" } });
    return;
  }
  const after = await prisma.product.update({ where: { id: before.id }, data: { deletedAt: null, deletedById: null } });
  await writeAudit(prisma.auditEvent, actor.id, "RESTORE", "Product", after.id, before, after);
  response.json({ data: toJsonSafe(after) });
});

export default router;
