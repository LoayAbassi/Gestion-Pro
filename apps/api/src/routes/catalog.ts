import { Router } from "express";
import { productSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { getAuthUser, requirePermission } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { moneyToMinor, toJsonSafe } from "../lib/values.js";
import { routeParam } from "../lib/route-param.js";
import { invalidPage, parsePageParams, sendPaginated } from "../lib/pagination.js";

const router = Router();

router.get("/products", async (request, response) => {
  const page = parsePageParams(request);
  if (!page) { invalidPage(response); return; }
  const includeDeleted = request.query.includeDeleted === "true" && request.authUser?.roles.includes("ADMIN");
  const where = { ...(includeDeleted ? {} : { deletedAt: null }), ...(page.q ? { OR: [{ id: page.q }, { name: { contains: page.q } }, { sku: { contains: page.q } }, { description: { contains: page.q } }] } : {}) };
  const [products, total] = await Promise.all([
    prisma.product.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: page.skip, take: page.pageSize }),
    prisma.product.count({ where }),
  ]);
  if (!request.authUser?.roles.includes("ADMIN") && !request.authUser?.roles.includes("STAFF")) {
    const publicProducts = products.map(({ id, sku, name, description, unit, salePriceMinor, deletedAt }) => ({ id, sku, name, description, unit, salePriceMinor, deletedAt }));
    sendPaginated(response, toJsonSafe(publicProducts), total, page);
    return;
  }
  sendPaginated(response, toJsonSafe(products), total, page);
});

router.post("/products", requirePermission("products:write"), async (request, response) => {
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

router.patch("/products/:id", requirePermission("products:write"), async (request, response) => {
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

router.delete("/products/:id", requirePermission("products:write"), async (request, response) => {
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

router.post("/products/:id/restore", requirePermission("products:write"), async (request, response) => {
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
