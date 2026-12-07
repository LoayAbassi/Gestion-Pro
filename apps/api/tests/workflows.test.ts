import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { once } from "node:events";
import express from "express";
import { hash } from "bcryptjs";
import { moneyToMinor, multiplyQuantityByUnitPrice, quantityToMilli } from "../src/lib/values.js";
import { searchProducts } from "../../../packages/shared/src/catalog-search.ts";
import { moneyInput, quantityInput } from "../../../packages/shared/src/schemas.ts";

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
const { app, errorHandler } = await import("../src/app.js");
const { requestLogger } = await import("../src/lib/logger.js");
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
  assert.equal(moneyToMinor("129.950"), 129950n);
  assert.equal(moneyToMinor("12.345"), 12345n);
  assert.equal(moneyToMinor("12.3"), 12300n);
  assert.equal(quantityToMilli("2.375"), 2375n);
  assert.equal(quantityToMilli("-0.125"), -125n);
  assert.equal(multiplyQuantityByUnitPrice(2500n, 4250n), 10625n);
  assert.equal(multiplyQuantityByUnitPrice(2500n, 10000n), 25000n);
  assert.equal(multiplyQuantityByUnitPrice(1n, 500n), 1n, "positive half millimes round away from zero");
  assert.equal(multiplyQuantityByUnitPrice(-1n, 500n), -1n, "negative half millimes round away from zero");
  assert.equal(multiplyQuantityByUnitPrice(999999999999n, 999999999999999n), 999999999998999000000000n);
  assert.equal(moneyInput.safeParse("1.0001").success, false);
  assert.equal(quantityInput.safeParse("0.001").success, true);
  assert.equal(quantityInput.safeParse("0.000").success, false);
});

test("HTTP logging records success, client errors, and sanitized unexpected errors", async () => {
  const testApp = express();
  testApp.use(requestLogger);
  testApp.get("/ok", (_request, response) => response.json({ status: "ok" }));
  testApp.get("/boom", () => { throw new Error("sensitive internal detail"); });
  testApp.use(errorHandler);
  const originalLog = console.log;
  const originalWarn = console.warn;
  const originalError = console.error;
  const logs: string[] = [];
  console.log = (value?: unknown) => { if (typeof value === "string") logs.push(value); };
  console.warn = (value?: unknown) => { if (typeof value === "string") logs.push(value); };
  console.error = (value?: unknown) => { if (typeof value === "string") logs.push(value); };
  const testServer = testApp.listen(0);
  await once(testServer, "listening");
  const address = testServer.address();
  assert.ok(address && typeof address !== "string");
  const testBase = `http://127.0.0.1:${address.port}`;
  try {
    const success = await fetch(`${testBase}/ok`);
    assert.equal(success.status, 200);
    assert.ok(success.headers.get("x-request-id"));
    const missing = await fetch(`${testBase}/missing`);
    assert.equal(missing.status, 404);
    const failure = await fetch(`${testBase}/boom`);
    assert.equal(failure.status, 500);
    const body = await failure.json() as { error: { message: string } };
    assert.equal(body.error.message.includes("sensitive internal detail"), false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const records = logs.map((line) => JSON.parse(line) as { event?: string; status?: number; path?: string });
    assert.ok(records.some((entry) => entry.event === "http_request" && entry.path === "/ok" && entry.status === 200));
    assert.ok(records.some((entry) => entry.event === "http_request" && entry.path === "/missing" && entry.status === 404));
    assert.ok(records.some((entry) => entry.event === "unhandled_api_error" && entry.path === "/boom"));
  } finally {
    console.log = originalLog;
    console.warn = originalWarn;
    console.error = originalError;
    await new Promise<void>((resolveClose, reject) => testServer.close((error) => error ? reject(error) : resolveClose()));
  }
});

test("product search finds partial words, ignores accents/case, and limits selectable products", () => {
  const products = [
    { id: "1", sku: "TH-140", name: "Thon Sidi Ali 140g", deletedAt: null },
    { id: "2", sku: "CF-250", name: "Café moulu 250g", deletedAt: null },
    { id: "3", sku: "OLD", name: "Thon Ali archive", deletedAt: "2026-01-01" },
    { id: "4", sku: "ALI-02", name: "Conserve de thon", deletedAt: null },
  ];
  assert.deepEqual(searchProducts(products, " ali ").map(({ id }) => id), ["1", "4"]);
  assert.deepEqual(searchProducts(products, "CAFE").map(({ id }) => id), ["2"]);
  assert.deepEqual(searchProducts(products, "thon", ["1"]).map(({ id }) => id), ["4"]);
  assert.deepEqual(searchProducts(products, ""), []);
  assert.deepEqual(searchProducts(products, "ali", [], 1).map(({ id }) => id), ["1"]);
});

test("bill, cost update, sales confirmation, ledger payment, and reversal preserve business rules", async () => {
  const role = await prisma.role.create({ data: { name: "ADMIN" } });
  await prisma.role.create({ data: { name: "CLIENT" } });
  const user = await prisma.user.create({ data: {
    name: "Test Admin", email: "admin@test.local", passwordHash: await hash("TestPassword123!", 4),
  } });
  await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });

  const login = await call("/auth/login", { email: "admin@test.local", password: "TestPassword123!" });
  assert.equal(login.status, 200);
  let token = login.body.token as string;

  const badProfilePassword = await call("/auth/me", { name: "Updated Admin", email: "admin@test.local", address: "Rue Test", currentPassword: "wrong-password", newPassword: "NewTestPassword123!", confirmNewPassword: "NewTestPassword123!" }, token, "PATCH");
  assert.equal(badProfilePassword.status, 400);
  const mismatchedProfilePassword = await call("/auth/me", { name: "Updated Admin", email: "admin@test.local", address: "Rue Test", currentPassword: "TestPassword123!", newPassword: "NewTestPassword123!", confirmNewPassword: "DifferentPassword123!" }, token, "PATCH");
  assert.equal(mismatchedProfilePassword.status, 400);
  const profileUpdate = await call("/auth/me", { name: "Updated Admin", email: "admin@test.local", address: "Rue Test", currentPassword: "TestPassword123!", newPassword: "NewTestPassword123!", confirmNewPassword: "NewTestPassword123!" }, token, "PATCH");
  assert.equal(profileUpdate.status, 200);
  assert.equal(profileUpdate.body.user.address, "Rue Test");
  assert.equal((await call("/auth/login", { email: "admin@test.local", password: "TestPassword123!" })).status, 401);
  const updatedLogin = await call("/auth/login", { email: "admin@test.local", password: "NewTestPassword123!" });
  assert.equal(updatedLogin.status, 200);
  token = updatedLogin.body.token as string;

  const customer = await call("/customers", { name: "Test Client", email: "client@test.local" }, token);
  const supplier = await call("/suppliers", { name: "Test Supplier" }, token);
  const product = await call("/products", { sku: `SKU-${Date.now()}`, name: "Test Product", unit: "box", salePrice: "10.000", purchasePrice: "4.250" }, token);
  const productTwo = await call("/products", { sku: `SKU2-${Date.now()}`, name: "Second Test Product", unit: "unit", salePrice: "3.000", purchasePrice: "2.500" }, token);
  assert.equal(customer.status, 201);
  assert.equal(supplier.status, 201);
  assert.equal(product.status, 201);
  assert.equal(productTwo.status, 201);
  assert.equal(product.body.data.purchasePriceMinor, "4250");
  for (let index = 0; index < 19; index += 1) {
    await prisma.product.create({ data: {
      sku: `PAGE-${process.pid}-${index}`, name: `Zulu Pagination Product ${String(index).padStart(2, "0")}`,
      unit: "unit", salePriceMinor: 1000n, purchasePriceMinor: 500n,
    } });
  }
  const productPageOne = await call("/products?page=1&pageSize=20", undefined, token);
  const productPageTwo = await call("/products?page=2&pageSize=20", undefined, token);
  assert.equal(productPageOne.body.meta.total, 21);
  assert.equal(productPageOne.body.meta.totalPages, 2);
  assert.equal(productPageOne.body.data.length, 20);
  assert.equal(productPageTwo.body.data.length, 1);
  assert.equal(new Set([...productPageOne.body.data, ...productPageTwo.body.data].map((row: { id: string }) => row.id)).size, 21, "stable page ordering must not duplicate records across pages");
  const archivedPageFixture = productPageTwo.body.data[0] as { id: string; name: string };
  assert.equal((await call(`/products/${archivedPageFixture.id}`, undefined, token, "DELETE")).status, 200);
  const activeSearch = await call(`/products?page=1&pageSize=20&q=${encodeURIComponent(archivedPageFixture.name)}`, undefined, token);
  const archivedSearch = await call(`/products?page=1&pageSize=20&includeDeleted=true&q=${encodeURIComponent(archivedPageFixture.name)}`, undefined, token);
  assert.equal(activeSearch.body.meta.total, 0);
  assert.equal(archivedSearch.body.meta.total, 1, "search filters must continue to include archived records when requested");
  assert.equal((await call(`/products/${archivedPageFixture.id}/restore`, {}, token)).status, 200);
  const searchedProducts = await call("/products?page=1&pageSize=20&q=est%20Pro", undefined, token);
  assert.equal(searchedProducts.body.meta.total, 2, "partial server-side search returns only matching rows");
  assert.ok(searchedProducts.body.data.some((row: { name: string }) => row.name === "Second Test Product"));
  assert.equal((await call("/products?page=1&pageSize=10", undefined, token)).status, 400, "unsupported page sizes are rejected");
  const purchasePriceEdit = await call(`/products/${product.body.data.id}`, { sku: product.body.data.sku, name: product.body.data.name, unit: product.body.data.unit, salePrice: "10.000", purchasePrice: "4.251" }, token, "PATCH");
  assert.equal(purchasePriceEdit.status, 200);
  assert.equal(purchasePriceEdit.body.data.purchasePriceMinor, "4251");
  const inventoryBalance = await call("/inventory/balance", undefined, token);
  assert.equal(inventoryBalance.body.data.find((item: { id: string }) => item.id === product.body.data.id).stockQuantityMilli, "0");

  const portalEmail = `portal-${Date.now()}@test.local`;
  const portalUser = await call("/users", { name: "Portal User", email: portalEmail, address: "1 Test Street", password: "PortalPassword123!", confirmPassword: "PortalPassword123!", customerId: customer.body.data.id }, token);
  assert.equal(portalUser.status, 201);
  assert.equal(portalUser.body.data.address, "1 Test Street");
  const mismatchedUser = await call(`/users/${portalUser.body.data.id}`, { name: "Updated Portal User", email: portalUser.body.data.email, address: "2 Test Street", customerId: customer.body.data.id, password: "PortalPassword456!", confirmPassword: "DifferentPassword456!" }, token, "PATCH");
  assert.equal(mismatchedUser.status, 400);
  const editedUser = await call(`/users/${portalUser.body.data.id}`, { name: "Updated Portal User", email: portalUser.body.data.email, address: "2 Test Street", customerId: customer.body.data.id, password: "PortalPassword456!", confirmPassword: "PortalPassword456!" }, token, "PATCH");
  assert.equal(editedUser.status, 200);
  assert.equal(editedUser.body.data.name, "Updated Portal User");
  assert.equal(editedUser.body.data.address, "2 Test Street");
  assert.equal((await call("/auth/login", { email: portalEmail, password: "PortalPassword123!" })).status, 401);
  const forcedLogin = await call("/auth/login", { email: portalEmail, password: "PortalPassword456!" });
  assert.equal(forcedLogin.status, 200);
  assert.equal(forcedLogin.body.user.mustChangePassword, true);
  assert.equal((await call("/products", undefined, forcedLogin.body.token)).status, 403, "temporary-password accounts cannot use business APIs");
  const completedPassword = await call("/auth/change-password", { password: "PortalPassword789!", confirmPassword: "PortalPassword789!" }, forcedLogin.body.token);
  assert.equal(completedPassword.status, 200);
  const clientLogin = await call("/auth/login", { email: portalEmail, password: "PortalPassword789!" });
  assert.equal(clientLogin.status, 200);
  const clientRequests = await call("/sales/requests?page=1&pageSize=20", undefined, clientLogin.body.token);
  assert.equal(clientRequests.status, 200);
  const secondCustomer = await call("/customers", { name: "Other Client" }, token);
  assert.equal((await call(`/customers/${secondCustomer.body.data.id}/ledger`, undefined, clientLogin.body.token)).status, 403, "client accounts cannot read other client ledgers");
  assert.equal((await call(`/customers/${customer.body.data.id}/ledger`, undefined, clientLogin.body.token)).status, 200, "client accounts can read their own ledger");
  assert.equal((await call("/sales/my/deliveries?page=1&pageSize=20", undefined, clientLogin.body.token)).status, 200);
  assert.equal((await call("/my/payments?page=1&pageSize=20", undefined, clientLogin.body.token)).status, 200);

  const bill = await call("/supplier-bills", {
    supplierId: customerless(supplier.body.data.id),
    lines: [
      { productId: product.body.data.id, quantity: "10.000", unitCost: "4.250" },
      { productId: productTwo.body.data.id, quantity: "1.000", unitCost: "2.500" },
    ],
  }, token);
  assert.equal(bill.status, 201);
  const editedBill = await call(`/supplier-bills/${bill.body.data.id}`, {
    supplierId: supplier.body.data.id, supplierReference: "SUP-EDITED",
    lines: [
      { productId: product.body.data.id, quantity: "10.000", unitCost: "4.250" },
      { productId: productTwo.body.data.id, quantity: "1.000", unitCost: "2.500" },
    ],
  }, token, "PATCH");
  assert.equal(editedBill.status, 200, "draft supplier bills can be edited before posting");
  const validated = await call(`/supplier-bills/${bill.body.data.id}/validate`, {}, token);
  assert.equal(validated.status, 200);
  assert.equal(validated.body.averageCostUpdated, false);

  const supplierPayment = await call(`/suppliers/${supplier.body.data.id}/payments`, { amount: "10.000", method: "BANK_TRANSFER" }, token);
  assert.equal(supplierPayment.status, 201);
  const supplierPaymentReversed = await call(`/suppliers/${supplier.body.data.id}/payments/${supplierPayment.body.data.id}/reverse`, { reason: "Wrong supplier account" }, token);
  assert.equal(supplierPaymentReversed.status, 200);
  const supplierLedger = await call(`/suppliers/${supplier.body.data.id}/ledger`, undefined, token);
  assert.equal(supplierLedger.body.balanceMinor, "45000");

  let products = await call("/products", undefined, token);
  let storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "10000");
  assert.equal(storedProduct.averageCostMinor, "0");

  const costUpdate = await call(`/supplier-bills/${bill.body.data.id}/update-average-cost`, {}, token);
  assert.equal(costUpdate.status, 200);
  assert.equal(costUpdate.body.data.updatedCount, 2, "one bill action updates every changed product cost on that bill");
  const repeatedCostUpdate = await call(`/supplier-bills/${bill.body.data.id}/update-average-cost`, {}, token);
  assert.equal(repeatedCostUpdate.status, 200);
  assert.equal(repeatedCostUpdate.body.data.updatedCount, 0, "repeating the action does not create no-op cost changes");
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.averageCostMinor, "4250");

  const adjustment = await call("/inventory/adjustments", { productId: product.body.data.id, quantityDelta: "-1.000", reason: "Count correction" }, token);
  assert.equal(adjustment.status, 201);
  const adjustmentReversed = await call(`/inventory/movements/${adjustment.body.data.id}/reverse`, { reason: "Count was rechecked" }, token);
  assert.equal(adjustmentReversed.status, 200);

  const request = await call("/sales/requests", {
    customerId: customer.body.data.id,
    lines: [{ productId: product.body.data.id, quantity: "2.500", unitPrice: "10.000" }],
  }, token);
  assert.equal(request.status, 201);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "10000", "client requests must not reserve stock");

  const prematureDelivery = await call(`/sales/requests/${request.body.data.id}/confirm`, {}, token);
  assert.equal(prematureDelivery.status, 409, "an administrator must review a request first");
  const reviewed = await call(`/sales/requests/${request.body.data.id}/review`, {
    lines: [{ productId: product.body.data.id, quantity: "2.500", unitPrice: "10.000" }],
    note: "Checked and approved",
  }, token, "PATCH");
  assert.equal(reviewed.status, 200);

  const confirmed = await call(`/sales/requests/${request.body.data.id}/confirm`, {}, token);
  assert.equal(confirmed.status, 201);
  const deliveryId = confirmed.body.data.id as string;
  assert.equal(confirmed.body.data.lines[0].averageCostMinor, "4250");
  assert.equal(confirmed.body.data.lines[0].costAmountMinor, "10625", "cost is rounded half-up in millimes");
  const duplicateConfirm = await call(`/sales/requests/${request.body.data.id}/confirm`, {}, token);
  assert.equal(duplicateConfirm.status, 409);

  const amendedBill = await call(`/supplier-bills/${bill.body.data.id}`, {
    supplierId: supplier.body.data.id, supplierReference: "SUP-AMENDED",
    lines: [
      { productId: product.body.data.id, quantity: "9.500", unitCost: "4.500" },
      { productId: productTwo.body.data.id, quantity: "1.000", unitCost: "2.500" },
    ],
  }, token, "PATCH");
  assert.equal(amendedBill.status, 200, "validated bills can be corrected with accounting and stock movements");
  assert.equal(amendedBill.body.data.totalMinor, "45250");
  assert.equal(amendedBill.body.data.status, "VALIDATED");
  assert.equal(confirmed.body.data.lines[0].averageCostMinor, "4250", "bill amendments must not rewrite historical sales cost snapshots");
  const invalidAmendment = await call(`/supplier-bills/${bill.body.data.id}`, {
    supplierId: supplier.body.data.id,
    lines: [
      { productId: product.body.data.id, quantity: "1.000", unitCost: "4.500" },
      { productId: productTwo.body.data.id, quantity: "1.000", unitCost: "2.500" },
    ],
  }, token, "PATCH");
  assert.equal(invalidAmendment.status, 409, "bill edits cannot reduce stock below quantities already consumed");
  assert.equal(invalidAmendment.body.error.code, "STOCK_ALREADY_USED");
  const amendedCostUpdate = await call(`/supplier-bills/${bill.body.data.id}/update-average-cost`, {}, token);
  assert.equal(amendedCostUpdate.status, 200);
  assert.equal(amendedCostUpdate.body.data.updatedCount, 1);
  let amendedLedger = await call(`/suppliers/${supplier.body.data.id}/ledger`, undefined, token);
  assert.equal(amendedLedger.body.balanceMinor, "45250");

  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "7000");

  const shortageRequest = await call("/sales/requests", {
    customerId: customer.body.data.id,
    lines: [{ productId: product.body.data.id, quantity: "9.000", unitPrice: "10.000" }],
  }, token);
  const shortageReview = await call(`/sales/requests/${shortageRequest.body.data.id}/review`, {
    lines: [{ productId: product.body.data.id, quantity: "9.000", unitPrice: "10.000" }],
  }, token, "PATCH");
  assert.equal(shortageReview.status, 200);
  const shortageDelivery = await call(`/sales/requests/${shortageRequest.body.data.id}/confirm`, {}, token);
  assert.equal(shortageDelivery.status, 409);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "7000", "failed delivery must roll back without stock changes");

  const payment = await call(`/clients/${customer.body.data.id}/payments`, { amount: "5.000", method: "CASH" }, token);
  assert.equal(payment.status, 201);
  assert.equal("invoiceId" in payment.body.data, false, "client payments are not allocated to invoices");
  let ledger = await call(`/customers/${customer.body.data.id}/ledger`, undefined, token);
  assert.equal(ledger.body.balanceMinor, "20000");
  assert.equal(ledger.body.data.length, 2);
  const paymentReversed = await call(`/clients/${customer.body.data.id}/payments/${payment.body.data.id}/reverse`, { reason: "Duplicate payment entry" }, token);
  assert.equal(paymentReversed.status, 200);
  const duplicatePaymentReverse = await call(`/clients/${customer.body.data.id}/payments/${payment.body.data.id}/reverse`, { reason: "Duplicate payment entry" }, token);
  assert.equal(duplicatePaymentReverse.status, 409);
  ledger = await call(`/customers/${customer.body.data.id}/ledger`, undefined, token);
  assert.equal(ledger.body.balanceMinor, "25000");

  const reversed = await call(`/sales/deliveries/${deliveryId}/reverse`, { reason: "Test reversal" }, token);
  assert.equal(reversed.status, 200);
  const duplicateReverse = await call(`/sales/deliveries/${deliveryId}/reverse`, { reason: "Duplicate reversal" }, token);
  assert.equal(duplicateReverse.status, 409);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "9500");
  ledger = await call(`/customers/${customer.body.data.id}/ledger`, undefined, token);
  assert.equal(ledger.body.balanceMinor, "0");

  const billReversed = await call(`/supplier-bills/${bill.body.data.id}/reverse`, { reason: "Correction test complete" }, token);
  assert.equal(billReversed.status, 200);
  products = await call("/products", undefined, token);
  storedProduct = products.body.data.find((item: { id: string }) => item.id === product.body.data.id);
  assert.equal(storedProduct.stockQuantityMilli, "0");
  amendedLedger = await call(`/suppliers/${supplier.body.data.id}/ledger`, undefined, token);
  assert.equal(amendedLedger.body.balanceMinor, "0");

  const audit = await call("/audit-events", undefined, token);
  assert.ok(audit.body.total >= 12);

  const category = await call("/expense-categories", { name: `Logistique-${Date.now()}` }, token);
  assert.equal(category.status, 201);
  const changedCategory = await call(`/expense-categories/${category.body.data.id}`, { name: `${category.body.data.name}-updated` }, token, "PATCH");
  assert.equal(changedCategory.status, 200);
  const expense = await call("/expenses", { categoryId: category.body.data.id, description: "Transport", amount: "12.345", incurredAt: new Date().toISOString() }, token);
  assert.equal(expense.status, 201);
  const updatedExpense = await call(`/expenses/${expense.body.data.id}`, { categoryId: category.body.data.id, description: "Transport mis a jour", amount: "13.579", incurredAt: new Date().toISOString() }, token, "PATCH");
  assert.equal(updatedExpense.status, 200);
  assert.equal(updatedExpense.body.data.amountMinor, "13579");
  const date = new Date().toISOString().slice(0, 10);
  const report = await call(`/reports/profit?from=${date}&to=${date}`, undefined, token);
  assert.equal(report.status, 200);
  assert.equal(report.body.data.expensesMinor, "13579", "date-only report end bounds include the entire day");
  assert.ok("inventoryValueMinor" in report.body.data);
  const reversedExpense = await call(`/expenses/${expense.body.data.id}/reverse`, { reason: "Montant a corriger" }, token);
  assert.equal(reversedExpense.status, 200);
  const archivedExpense = await call(`/expenses/${expense.body.data.id}`, undefined, token, "DELETE");
  assert.equal(archivedExpense.status, 200);
  const restoredExpense = await call(`/expenses/${expense.body.data.id}/restore`, {}, token);
  assert.equal(restoredExpense.status, 200);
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
