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
    if (response.status === 401 && typeof window !== "undefined") {
      window.dispatchEvent(new Event("gestionpro:unauthorized"));
    }
    throw new ApiError(body?.error?.message ?? `Request failed (${response.status})`, response.status, body?.error?.code);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function formatMinor(value: string | bigint | number, currency = "TND") {
  const minor = BigInt(value);
  const negative = minor < 0n;
  const absolute = negative ? -minor : minor;
  const whole = absolute / 1000n;
  const fraction = String(absolute % 1000n).padStart(3, "0");
  const number = new Intl.NumberFormat("en-US").format(whole);
  return `${negative ? "-" : ""}${number}.${fraction} ${currency}`;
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
  return `${negative ? "-" : ""}${absolute / 1000n}.${String(absolute % 1000n).padStart(3, "0")}`;
}

export function extendedMinor(quantityMilli: string | bigint, unitPriceMinor: string | bigint) {
  const numerator = BigInt(quantityMilli) * BigInt(unitPriceMinor);
  const quotient = numerator / 1000n;
  const remainder = numerator % 1000n;
  return (remainder < 0n ? -remainder : remainder) >= 500n ? quotient + (numerator < 0n ? -1n : 1n) : quotient;
}

export function quantityToMilli(value: string) {
  return decimalToScale(value, 1000n);
}

export function moneyToMinor(value: string) {
  return decimalToScale(value, 1000n);
}

function decimalToScale(value: string, scale: bigint): bigint | null {
  const trimmed = value.trim();
  const match = /^(-?)(\d+)(?:\.(\d{0,3}))?$/.exec(trimmed);
  if (!match) return null;
  const sign = match[1] === "-" ? -1n : 1n;
  const whole = BigInt(match[2] ?? "0");
  const fraction = BigInt(((match[3] ?? "") + "000").slice(0, 3));
  return sign * (whole * scale + fraction);
}

export function dateLabel(value: string) {
  return new Intl.DateTimeFormat("fr-TN", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(value));
}
