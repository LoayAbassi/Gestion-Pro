import type { Request } from "express";

export function routeParam(request: Request, key = "id"): string {
  const value = request.params[key];
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}
