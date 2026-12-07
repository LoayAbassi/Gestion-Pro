import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";

export type LogLevel = "debug" | "info" | "warn" | "error";
const levels: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const configuredLevel = (process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "production" ? "info" : "debug")).toLowerCase() as LogLevel;
const minimumLevel = configuredLevel in levels ? levels[configuredLevel] : levels.info;

export function writeLog(level: LogLevel, event: string, fields: Record<string, unknown> = {}) {
  if (levels[level] < minimumLevel) return;
  const record = { timestamp: new Date().toISOString(), severity: level.toUpperCase(), event, ...fields };
  const line = JSON.stringify(record);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function requestLogger(request: Request, response: Response, next: NextFunction) {
  const suppliedId = request.header("x-request-id");
  const requestId = suppliedId && /^[A-Za-z0-9._:-]{8,100}$/.test(suppliedId) ? suppliedId : randomUUID();
  const startedAt = process.hrtime.bigint();
  response.locals.requestId = requestId;
  response.setHeader("x-request-id", requestId);

  const originalJson = response.json.bind(response);
  response.json = ((body: unknown) => {
    if (response.statusCode >= 400 && body && typeof body === "object") {
      const error = (body as { error?: { code?: unknown } }).error;
      if (typeof error?.code === "string") response.locals.errorCode = error.code;
    }
    return originalJson(body);
  }) as typeof response.json;

  response.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const status = response.statusCode;
    writeLog(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "http_request", {
      requestId,
      method: request.method,
      path: request.path,
      status,
      durationMs: Math.round(durationMs * 100) / 100,
      ...(request.authUser ? { userId: request.authUser.id, roles: request.authUser.roles } : {}),
      ...(request.ip ? { clientIp: request.ip } : {}),
      ...(typeof response.locals.errorCode === "string" ? { errorCode: response.locals.errorCode } : {}),
    });
  });
  next();
}
