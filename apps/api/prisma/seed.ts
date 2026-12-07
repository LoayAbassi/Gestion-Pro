import "dotenv/config";
import { hash } from "bcryptjs";
import { prisma } from "../src/db.js";

const adminName = process.env.ADMIN_INITIAL_NAME ?? "GestionPro Admin";
const adminEmail = (process.env.ADMIN_INITIAL_EMAIL ?? "admin@gestionpro.local").toLowerCase();
const adminPassword = process.env.ADMIN_INITIAL_PASSWORD;

if (!adminPassword || adminPassword.length < 12) {
  throw new Error("Set ADMIN_INITIAL_PASSWORD to a value with at least 12 characters before seeding.");
}

const permissionKeys = [
  "dashboard:read", "products:read", "products:write", "customers:read", "customers:write",
  "suppliers:read", "suppliers:write", "sales:read", "sales:write", "inventory:read",
  "inventory:write", "purchasing:read", "purchasing:write", "finance:read", "finance:write",
  "expenses:read", "expenses:write", "audit:read", "users:write",
];

async function main() {
  const adminRole = await prisma.role.upsert({ where: { name: "ADMIN" }, update: {}, create: { name: "ADMIN" } });
  const clientRole = await prisma.role.upsert({ where: { name: "CLIENT" }, update: {}, create: { name: "CLIENT" } });
  const staffRole = await prisma.role.upsert({ where: { name: "STAFF" }, update: {}, create: { name: "STAFF" } });
  const staffPermissions = new Set(["dashboard:read", "products:read", "products:write", "customers:read", "suppliers:read", "sales:read", "sales:write", "inventory:read", "inventory:write", "purchasing:read", "purchasing:write"]);
  for (const key of permissionKeys) {
    const permission = await prisma.permission.upsert({ where: { key }, update: {}, create: { key } });
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: adminRole.id, permissionId: permission.id } },
      update: {}, create: { roleId: adminRole.id, permissionId: permission.id },
    });
    if (["dashboard:read", "products:read", "sales:read", "sales:write"].includes(key)) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: clientRole.id, permissionId: permission.id } },
        update: {}, create: { roleId: clientRole.id, permissionId: permission.id },
      });
    }
    if (staffPermissions.has(key)) {
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: staffRole.id, permissionId: permission.id } },
        update: {}, create: { roleId: staffRole.id, permissionId: permission.id },
      });
    }
  }
  const passwordHash = await hash(adminPassword, 12);
  const user = await prisma.user.upsert({
    where: { email: adminEmail },
    update: { name: adminName, deletedAt: null, passwordHash },
    create: { name: adminName, email: adminEmail, passwordHash },
  });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: adminRole.id } },
    update: {}, create: { userId: user.id, roleId: adminRole.id },
  });
  console.info(`Seeded administrator ${adminEmail}. Change the password after first sign-in.`);
}

main().finally(async () => prisma.$disconnect());
