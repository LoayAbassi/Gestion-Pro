import "dotenv/config";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

const url = process.env.DATABASE_URL ?? "file:./dev.db";
if (!url.startsWith("file:")) throw new Error("GestionPro is configured for SQLite. DATABASE_URL must use file:...");
const pathPart = url.slice("file:".length).split("?")[0];
const dbPath = isAbsolute(pathPart) ? pathPart : resolve("prisma", pathPart);
mkdirSync(dirname(dbPath), { recursive: true });
if (!existsSync(dbPath)) writeFileSync(dbPath, new Uint8Array());
