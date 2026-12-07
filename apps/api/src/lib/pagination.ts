import type { Request, Response } from "express";

export const PAGE_SIZES = [20, 50, 100] as const;
export type PageSize = typeof PAGE_SIZES[number];
export type PageParams = { page: number; pageSize: PageSize; skip: number; q: string };

export function parsePageParams(request: Request): PageParams | null {
  const pageValue = request.query.page;
  const sizeValue = request.query.pageSize;
  const qValue = request.query.q;
  const page = pageValue === undefined ? 1 : Number(pageValue);
  const pageSize = sizeValue === undefined ? 20 : Number(sizeValue);
  if (!Number.isSafeInteger(page) || page < 1 || !PAGE_SIZES.includes(pageSize as PageSize)) return null;
  if (qValue !== undefined && (typeof qValue !== "string" || qValue.length > 200)) return null;
  const skip = (page - 1) * pageSize;
  if (!Number.isSafeInteger(skip)) return null;
  return { page, pageSize: pageSize as PageSize, skip, q: typeof qValue === "string" ? qValue.trim() : "" };
}

export function sendPaginated<T>(response: Response, data: T[], total: number, params: PageParams, extra: Record<string, unknown> = {}) {
  const totalPages = Math.ceil(total / params.pageSize);
  response.json({ data, page: params.page, pageSize: params.pageSize, total, meta: { page: params.page, pageSize: params.pageSize, total, totalPages }, ...extra });
}

export function invalidPage(response: Response) {
  response.status(400).json({ error: { code: "INVALID_PAGINATION", message: "page must be positive, pageSize must be 20, 50 or 100, and q must be at most 200 characters" } });
}
