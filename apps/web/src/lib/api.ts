const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api/v1";

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); }
}

export async function api<T>(path: string, token: string | null, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`${API_BASE}${path}`, { ...init, headers, cache: "no-store" });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null;
    throw new ApiError(body?.error?.message ?? `Request failed (${response.status})`, response.status, body?.error?.code);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function formatMinor(value: string | bigint | number, currency = "EUR") {
  const minor = BigInt(value);
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const whole = absolute / 100n;
  const fraction = String(absolute % 100n).padStart(2, "0");
  const number = new Intl.NumberFormat("en-GB").format(whole);
  const symbol = new Intl.NumberFormat("en-GB", { style: "currency", currency }).formatToParts(0).find((part) => part.type === "currency")?.value ?? currency;
  return `${negative ? "-" : ""}${symbol}${number}.${fraction}`;
}

export function formatQuantity(value: string | bigint | number, scale = 1000n) {
  const milli = BigInt(value);
  const negative = milli < 0n;
  const absolute = negative ? -milli : milli;
  const whole = absolute / scale;
  const places = scale === 1000n ? 3 : 2;
  const fraction = String(absolute % scale).padStart(places, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole.toString()}${fraction ? `.${fraction}` : ""}`;
}

export function minorToInput(value: string | bigint | number) {
  const minor = BigInt(value);
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  return `${negative ? "-" : ""}${absolute / 100n}.${String(absolute % 100n).padStart(2, "0")}`;
}

export function extendedMinor(quantityMilli: string | bigint, unitPriceMinor: string | bigint) {
  const numerator = BigInt(quantityMilli) * BigInt(unitPriceMinor);
  const quotient = numerator / 1000n;
  const remainder = numerator % 1000n;
  return (remainder < 0n ? -remainder : remainder) >= 500n ? quotient + (numerator < 0n ? -1n : 1n) : quotient;
}

export function dateLabel(value: string) {
  return new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value));
}
