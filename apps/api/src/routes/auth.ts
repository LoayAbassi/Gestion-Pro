import "dotenv/config";
import { compare } from "bcryptjs";
import { SignJWT } from "jose";
import { Router } from "express";
import { loginSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { authenticate, getAuthUser } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";

const router = Router();
const secret = new TextEncoder().encode(process.env.JWT_SECRET ?? "local-only-change-this-jwt-secret");

router.post("/login", async (request, response) => {
  const parsed = loginSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Check the submitted fields", details: parsed.error.flatten() } });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({
    where: { email },
    include: { roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } } },
  });
  if (!user || user.deletedAt || !(await compare(parsed.data.password, user.passwordHash))) {
    response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Email or password is incorrect" } });
    return;
  }
  const token = await new SignJWT({ roles: user.roles.map(({ role }) => role.name) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer("gestionpro-api")
    .setAudience("gestionpro")
    .setIssuedAt()
    .setExpirationTime("8h")
    .sign(secret);
  await writeAudit(prisma.auditEvent, user.id, "LOGIN", "User", user.id, undefined, { email }, request.ip);
  response.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      customerId: user.customerId,
      roles: user.roles.map(({ role }) => role.name),
      permissions: [...new Set(user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)))],
    },
  });
});

router.use(authenticate);
router.get("/me", (request, response) => {
  response.json({ user: getAuthUser(request) });
});

export default router;
