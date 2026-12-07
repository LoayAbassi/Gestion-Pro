import "dotenv/config";
import type { NextFunction, Request, Response } from "express";
import { jwtVerify } from "jose";
import { prisma } from "../db.js";
import { getJwtSecret } from "../lib/jwt-secret.js";

export type AuthenticatedUser = {
  id: string;
  email: string;
  name: string;
  address: string | null;
  customerId: string | null;
  roles: string[];
  permissions: string[];
};

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

const secret = getJwtSecret();

export async function authenticate(request: Request, response: Response, next: NextFunction) {
  const header = request.header("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (!token) {
    response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Sign in to continue" } });
    return;
  }

  try {
    const { payload } = await jwtVerify(token, secret, { issuer: "gestionpro-api", audience: "gestionpro" });
    if (typeof payload.sub !== "string") throw new Error("Missing subject");
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
    });
    if (!user || user.deletedAt) {
      response.status(401).json({ error: { code: "UNAUTHENTICATED", message: "Account unavailable" } });
      return;
    }
    request.authUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      address: user.address,
      customerId: user.customerId,
      roles: user.roles.map(({ role }) => role.name),
      permissions: [...new Set(user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)))],
    };
    next();
  } catch {
    response.status(401).json({ error: { code: "INVALID_TOKEN", message: "Session is invalid or expired" } });
  }
}

export function requirePermission(permission: string) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.authUser?.permissions.includes(permission)) {
      response.status(403).json({ error: { code: "FORBIDDEN", message: "You do not have permission to perform this action" } });
      return;
    }
    next();
  };
}

export function requireAdmin(request: Request, response: Response, next: NextFunction) {
  if (!request.authUser?.roles.includes("ADMIN")) {
    response.status(403).json({ error: { code: "FORBIDDEN", message: "Administrator access is required" } });
    return;
  }
  next();
}

export function getAuthUser(request: Request): AuthenticatedUser {
  if (!request.authUser) throw new Error("Authentication middleware was not applied");
  return request.authUser;
}
