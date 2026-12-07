import "dotenv/config";
import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import authRoutes from "./routes/auth.js";
import catalogRoutes from "./routes/catalog.js";
import partiesRoutes from "./routes/parties.js";
import salesRoutes from "./routes/sales.js";
import purchasingRoutes from "./routes/purchasing.js";
import inventoryRoutes from "./routes/inventory.js";
import financeRoutes from "./routes/finance.js";
import adminRoutes from "./routes/admin.js";
import { authenticate, requirePasswordChangeComplete } from "./middleware/auth.js";
import { requestLogger, writeLog } from "./lib/logger.js";

export const app = express();
const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const allowedOrigins = process.env.NODE_ENV === "production"
  ? [webOrigin]
  : [...new Set([webOrigin, "http://localhost:3000", "http://127.0.0.1:3000"])];

if (process.env.NODE_ENV === "production" && (!process.env.WEB_ORIGIN || /localhost|127\.0\.0\.1/.test(webOrigin))) {
  throw new Error("Set WEB_ORIGIN to the deployed web app origin before starting the API in production.");
}

app.disable("x-powered-by");
app.use(cors({ origin: allowedOrigins, methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"] }));
app.use(express.json({ limit: "1mb" }));
app.use(requestLogger);
app.get("/api/v1/health", (_request, response) => response.json({ status: "ok" }));
app.use("/api/v1/auth", authRoutes);
app.use("/api/v1", authenticate);
app.use("/api/v1", requirePasswordChangeComplete);
app.use("/api/v1", catalogRoutes);
app.use("/api/v1", partiesRoutes);
app.use("/api/v1/sales", salesRoutes);
app.use("/api/v1", purchasingRoutes);
app.use("/api/v1/inventory", inventoryRoutes);
app.use("/api/v1", financeRoutes);
app.use("/api/v1", adminRoutes);

app.use((_request, response) => response.status(404).json({ error: { code: "NOT_FOUND", message: "API endpoint not found" } }));

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, _next) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  writeLog("error", "unhandled_api_error", {
    requestId: response.locals.requestId,
    method: request.method,
    path: request.path,
    userId: request.authUser?.id,
    errorName,
    ...(process.env.NODE_ENV !== "production" && error instanceof Error ? { stack: error.stack } : {}),
  });
  if (response.headersSent) return;
  response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "An unexpected server error occurred" } });
};
app.use(errorHandler);
