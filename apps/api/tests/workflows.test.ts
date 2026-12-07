import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { once } from "node:events";
import { hash } from "bcryptjs";
import { moneyToMinor, multiplyQuantityByUnitPrice, quantityToMilli } from "../src/lib/values.js";

const fileName = `workflow-test-${process.pid}-${Date.now()}.db`;
const absoluteDbPath = resolve(process.cwd(), "prisma", fileName);
writeFileSync(absoluteDbPath, new Uint8Array());
process.env.DATABASE_URL = `file:./${fileName}`;
process.env.JWT_SECRET = "test-only-secret-value-with-at-least-32-characters";

const migration = spawnSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--schema", "prisma/schema.prisma"], {
  cwd: process.cwd(),
  env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  encoding: "utf8",
});
if (migration.status !== 0) throw new Error(`Failed to prepare test database:\n${migration.stdout}\n${migration.stderr}`);

const { prisma } = await import("../src/db.js");
const { app } = await import("../src/app.js");
const server = app.listen(0);
await once(server, "listening");
const address = server.address();
if (!address || typeof address === "string") throw new Error("Test server did not bind to a TCP port");
const baseUrl = `http://127.0.0.1:${address.port}/api/v1`;

after(async () => {
  await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  await prisma.$disconnect();
  if (existsSync(absoluteDbPath)) unlinkSync(absoluteDbPath);
});

test("money and fractional quantity arithmetic stay exact", () => {
  assert.equal(moneyToMinor("129.95"), 12995n);
  assert.equal(quantityToMilli("2.375"), 2375n);
  assert.equal(multiplyQuantityByUnitPrice(2500n, 425n), 1063n);
  assert.equal(multiplyQuantityByUnitPrice(2500n, 1000n), 2500n);
});

test("bill, cost update, sales confirmation, ledger payment, and reversal preserve business rules", async () => {
  const role = await prisma.role.create({ data: { name: "ADMIN" } });
  const user = await prisma.user.create({ data: {
    name: "Test Admin", email: "admin@test.local", passwordHash: await hash("TestPassword123!", 4),
  } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });

  const login = await call("/auth/login", { email: "admin@test.local", password: "TestPassword123!" });
  assert.equal(login.status, 200);
  const token = login.body.token as string;

  const customer = await call("/customers", { name: "Test Client", email: "client@test.local" }, token);
  const supplier = await call("/suppliers", { name: "Test Supplier" }, token);
  const product = await call("/products", { sku: `SKU-${Date.now()}`, name: "Test Product", unit: "box", salePrice: "10.00" }, token);
  assert.equal(customer.status, 201);
  assert.equal(supplier.status, 201);
  assert.equal(product.status, 201);

  const bill = await call("/supplier-bills", {
    supplierId: customerless(supplier.body.data.id),
    lines: [{ productId: product.body.data.id, quantity: "10.000", unitCost: "4.25" }],
  }, token);
  assert.equal(bill.status, 201);
  const validated = await call(`/supplier-bills/${bill.body.data.id}/validate`, {}, token);
  assert.equal(validated.status, 200);
  assert.equal(validated.body.averageCostUpdated, false);

  const supplierPayment = await call(`/suppliers/${supplier.body.data.id}/payments`, { amount: "10.00", method: "BANK_TRANSFER" }, token);
  assert.equal(supplierPayment.status, 201);
  const supplierPaymentReversed = await call(`/suppliers/${supplier.body.data.id}/payments/${supplierPayment.body.data.id}/reverse`, { reason: "Wrong supplier account" }, token);
  assert.equal(supplierPaymentReversed.status, 200);
  const supplierLedger = await call(`/suppliers/${supplier.body.data.id}/ledger`, undefined, token);
  assert.equal(supplierLedger.body.balanceMinor, "4250");

  let products = await call("/products", undefined, token);
  let storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "10000");
  assert.equal(storedProduct.averageCostMinor, "0");

  const costUpdate = await call(`/products/${product.body.data.id}/average-cost/update`, {}, token);
  assert.equal(costUpdate.status, 200);
  assert.equal(costUpdate.body.data.averageCostMinor, "425");

  const adjustment = await call("/inventory/adjustments", { productId: product.body.data.id, quantityDelta: "-1.000", reason: "Count correction" }, token);
  assert.equal(adjustment.status, 201);
  const adjustmentReversed = await call(`/inventory/movements/${adjustment.body.data.id}/reverse`, { reason: "Count was rechecked" }, token);
  assert.equal(adjustmentReversed.status, 200);

  const request = await call("/sales/requests", {
    customerId: customer.body.data.id,
    lines: [{ productId: product.body.data.id, quantity: "2.500", unitPrice: "10.00" }],
  }, token);
  assert.equal(request.status, 201);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "10000", "client requests must not reserve stock");

  const prematureDelivery = await call(`/sales/requests/${request.body.data.id}/confirm`, {}, token);
  assert.equal(prematureDelivery.status, 409, "an administrator must review a request first");
  const reviewed = await call(`/sales/requests/${request.body.data.id}/review`, {
    lines: [{ productId: product.body.data.id, quantity: "2.500", unitPrice: "10.00" }],
    note: "Checked and approved",
  }, token, "PATCH");
  assert.equal(reviewed.status, 200);

  const confirmed = await call(`/sales/requests/${request.body.data.id}/confirm`, {}, token);
  assert.equal(confirmed.status, 201);
  const deliveryId = confirmed.body.data.id as string;
  assert.equal(confirmed.body.data.lines[0].averageCostMinor, "425");
  assert.equal(confirmed.body.data.lines[0].costAmountMinor, "1063", "cost is rounded half-up in minor units");
  const duplicateConfirm = await call(`/sales/requests/${request.body.data.id}/confirm`, {}, token);
  assert.equal(duplicateConfirm.status, 409);

  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "7500");

  const shortageRequest = await call("/sales/requests", {
    customerId: customer.body.data.id,
    lines: [{ productId: product.body.data.id, quantity: "9.000", unitPrice: "10.00" }],
  }, token);
  const shortageReview = await call(`/sales/requests/${shortageRequest.body.data.id}/review`, {
    lines: [{ productId: product.body.data.id, quantity: "9.000", unitPrice: "10.00" }],
  }, token, "PATCH");
  assert.equal(shortageReview.status, 200);
  const shortageDelivery = await call(`/sales/requests/${shortageRequest.body.data.id}/confirm`, {}, token);
  assert.equal(shortageDelivery.status, 409);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "7500", "failed delivery must roll back without stock changes");

  const payment = await call(`/clients/${customer.body.data.id}/payments`, { amount: "5.00", method: "CASH" }, token);
  assert.equal(payment.status, 201);
  assert.equal("invoiceId" in payment.body.data, false, "client payments are not allocated to invoices");
  let ledger = await call(`/customers/${customer.body.data.id}/ledger`, undefined, token);
  assert.equal(ledger.body.balanceMinor, "2000");
  assert.equal(ledger.body.data.length, 2);
  const paymentReversed = await call(`/clients/${customer.body.data.id}/payments/${payment.body.data.id}/reverse`, { reason: "Duplicate payment entry" }, token);
  assert.equal(paymentReversed.status, 200);
  const duplicatePaymentReverse = await call(`/clients/${customer.body.data.id}/payments/${payment.body.data.id}/reverse`, { reason: "Duplicate payment entry" }, token);
  assert.equal(duplicatePaymentReverse.status, 409);
  ledger = await call(`/customers/${customer.body.data.id}/ledger`, undefined, token);
  assert.equal(ledger.body.balanceMinor, "2500");

  const reversed = await call(`/sales/deliveries/${deliveryId}/reverse`, { reason: "Test reversal" }, token);
  assert.equal(reversed.status, 200);
  const duplicateReverse = await call(`/sales/deliveries/${deliveryId}/reverse`, { reason: "Duplicate reversal" }, token);
  assert.equal(duplicateReverse.status, 409);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "10000");
  ledger = await call(`/customers/${customer.body.data.id}/ledger`, undefined, token);
  assert.equal(ledger.body.balanceMinor, "0");

  const audit = await call("/audit-events", undefined, token);
  assert.ok(audit.body.total >= 10);
});

async function call(path: string, body?: unknown, token?: string, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json as Record<string, any> };
}

function customerless(id: string) { return id; }
