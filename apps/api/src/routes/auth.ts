import "dotenv/config";
import { compare, hash } from "bcryptjs";
import { SignJWT } from "jose";
import { Router } from "express";
import { z } from "zod";
import { loginSchema } from "@gestionpro/shared";
import { prisma } from "../db.js";
import { authenticate, getAuthUser } from "../middleware/auth.js";
import { writeAudit } from "../lib/audit.js";
import { getJwtSecret } from "../lib/jwt-secret.js";

const router = Router();
const secret = getJwtSecret();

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
  if (!user || user.deletedAt || !user.isActive || !(await compare(parsed.data.password, user.passwordHash))) {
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
      address: user.address,
      email: user.email,
      customerId: user.customerId,
      roles: user.roles.map(({ role }) => role.name),
      permissions: [...new Set(user.roles.flatMap(({ role }) => role.permissions.map(({ permission }) => permission.key)))],
      mustChangePassword: user.mustChangePassword,
    },
  });
});

router.use(authenticate);
router.post("/change-password", async (request, response) => {
  const schema = z.object({ password: z.string().min(12).max(200), confirmPassword: z.string().min(1).max(200) })
    .refine((value) => value.password === value.confirmPassword, { path: ["confirmPassword"], message: "Passwords do not match" });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: { code: "VALIDATION_ERROR", message: "Use a password of at least 12 characters and confirm it", details: parsed.error.flatten() } });
    return;
  }
  const actor = getAuthUser(request);
  const after = await prisma.user.update({ where: { id: actor.id }, data: { passwordHash: await hash(parsed.data.password, 12), mustChangePassword: false } });
  await writeAudit(prisma.auditEvent, actor.id, "CHANGE_INITIAL_PASSWORD", "User", actor.id, undefined, { passwordChanged: true }, request.ip);
  response.json({ user: { ...actor, name: after.name, email: after.email, address: after.address, mustChangePassword: false } });
});
router.use((request, response, next) => {
  if (request.authUser?.mustChangePassword) {
    response.status(403).json({ error: { code: "PASSWORD_CHANGE_REQUIRED", message: "Change your temporary password before continuing" } });
    return;
  }
  next();
});
router.get("/me", (request, response) => {
  response.json({ user: getAuthUser(request) });
});

router.patch("/me", async (request, response) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(120),
    email: z.email(),
    address: z.string().trim().max(500).optional().or(z.literal("")),
    currentPassword: z.string().min(1).max(200),
    newPassword: z.string().min(12).max(200).optional().or(z.literal("")),
    confirmNewPassword: z.string().max(200).optional().or(z.literal("")),
  }).superRefine((value, context) => {
    if (value.newPassword && value.newPassword !== value.confirmNewPassword) {
      context.addIssue({ code: "custom", path: ["confirmNewPassword"], message: "Les nouveaux mots de passe ne correspondent pas" });
    }
    if (!value.newPassword && value.confirmNewPassword) {
      context.addIssue({ code: "custom", path: ["confirmNewPassword"], message: "Saisissez d'abord le nouveau mot de passe" });
    }
  });
  const parsed = schema.safeParse(request.body);
  if (!parsed.success) {
    const passwordMismatch = parsed.error.issues.some((issue) => issue.path.includes("confirmNewPassword"));
    response.status(400).json({ error: { code: passwordMismatch ? "PASSWORD_MISMATCH" : "VALIDATION_ERROR", message: passwordMismatch ? "Les nouveaux mots de passe ne correspondent pas" : "Verifiez les informations du profil", details: parsed.error.flatten() } });
    return;
  }
  const actor = getAuthUser(request);
  const before = await prisma.user.findUnique({ where: { id: actor.id } });
  if (!before || before.deletedAt || !(await compare(parsed.data.currentPassword, before.passwordHash))) {
    response.status(400).json({ error: { code: "INVALID_CURRENT_PASSWORD", message: "Le mot de passe actuel est incorrect" } });
    return;
  }
  const email = parsed.data.email.trim().toLowerCase();
  const duplicate = await prisma.user.findFirst({ where: { email, id: { not: actor.id } } });
  if (duplicate) {
    response.status(409).json({ error: { code: "EMAIL_IN_USE", message: "Cette adresse e-mail est deja utilisee" } });
    return;
  }
  const after = await prisma.user.update({ where: { id: actor.id }, data: {
    name: parsed.data.name, email, address: parsed.data.address || null,
    ...(parsed.data.newPassword ? { passwordHash: await hash(parsed.data.newPassword, 12), mustChangePassword: false } : {}),
  } });
  const safeBefore = { name: before.name, email: before.email, address: before.address };
  const safeAfter = { name: after.name, email: after.email, address: after.address, passwordChanged: Boolean(parsed.data.newPassword) };
  await writeAudit(prisma.auditEvent, actor.id, "UPDATE_PROFILE", "User", actor.id, safeBefore, safeAfter, request.ip);
  response.json({ user: { ...actor, name: after.name, email: after.email, address: after.address } });
});

export default router;
