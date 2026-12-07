import { z } from "zod";

export const moneyInput = z.string().trim().regex(/^\d{1,12}(?:\.\d{1,3})?$/, "Saisissez un montant avec au plus trois décimales");
export const quantityInput = z.string().trim()
  .regex(/^\d{1,9}(?:\.\d{1,3})?$/, "Enter a quantity with up to three decimal places")
  .refine((value) => BigInt(value.replace(".", "")) > 0n, "Quantity must be greater than zero");
const optionalText = z.string().trim().max(500).optional().or(z.literal(""));

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(8).max(200),
});

export const productSchema = z.object({
  sku: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1).max(160),
  description: optionalText,
  unit: z.string().trim().min(1).max(24).default("unit"),
  salePrice: moneyInput,
  purchasePrice: moneyInput.default("0"),
});

export const partySchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.union([z.email(), z.literal("")]).optional(),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  address: z.string().trim().max(500).optional().or(z.literal("")),
});

export const requestLineSchema = z.object({
  productId: z.string().min(1),
  quantity: quantityInput,
  unitPrice: moneyInput,
});

export const createRequestSchema = z.object({
  customerId: z.string().min(1).optional(),
  lines: z.array(requestLineSchema).min(1).max(200),
  note: z.string().trim().max(1000).optional().or(z.literal("")),
});

export const reviewRequestSchema = z.object({
  lines: z.array(requestLineSchema).min(1).max(200),
  note: z.string().trim().max(1000).optional().or(z.literal("")),
});

export const paymentSchema = z.object({
  amount: moneyInput,
  method: z.enum(["CASH", "BANK_TRANSFER", "CARD", "CHEQUE", "OTHER"]),
  reference: z.string().trim().max(120).optional().or(z.literal("")),
  note: z.string().trim().max(500).optional().or(z.literal("")),
});

export const supplierBillSchema = z.object({
  supplierId: z.string().min(1),
  supplierReference: z.string().trim().max(120).optional().or(z.literal("")),
  lines: z.array(z.object({
    productId: z.string().min(1),
    quantity: quantityInput,
    unitCost: moneyInput,
  })).min(1).max(200),
});

export const expenseSchema = z.object({
  categoryId: z.string().min(1),
  description: z.string().trim().min(1).max(500),
  amount: moneyInput,
  incurredAt: z.iso.datetime().optional(),
});

export const inventoryAdjustmentSchema = z.object({
  productId: z.string().min(1),
  quantityDelta: z.string().trim().regex(/^-?\d{1,9}(?:\.\d{1,3})?$/),
  reason: z.string().trim().min(3).max(500),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type ProductInput = z.infer<typeof productSchema>;
export type PartyInput = z.infer<typeof partySchema>;
export type CreateRequestInput = z.infer<typeof createRequestSchema>;
export type ReviewRequestInput = z.infer<typeof reviewRequestSchema>;
export type PaymentInput = z.infer<typeof paymentSchema>;
export type SupplierBillInput = z.infer<typeof supplierBillSchema>;
export type ExpenseInput = z.infer<typeof expenseSchema>;
