export function moneyToMinor(value: string): bigint {
  const [whole = "0", fraction = ""] = value.trim().split(".");
  return BigInt(whole) * 1000n + BigInt((fraction + "000").slice(0, 3));
}

export function quantityToMilli(value: string): bigint {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [whole = "0", fraction = ""] = unsigned.split(".");
  const result = BigInt(whole) * 1000n + BigInt((fraction + "000").slice(0, 3));
  return negative ? -result : result;
}

export function multiplyQuantityByUnitPrice(quantityMilli: bigint, unitPriceMinor: bigint): bigint {
  const numerator = quantityMilli * unitPriceMinor;
  const quotient = numerator / 1000n;
  const remainder = numerator % 1000n;
  const absoluteRemainder = remainder < 0n ? -remainder : remainder;
  if (absoluteRemainder >= 500n) return quotient + (numerator < 0n ? -1n : 1n);
  return quotient;
}

export function toJsonSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value, (_key: string, item: unknown) =>
    typeof item === "bigint" ? item.toString() : item,
  )) as T;
}

export function newReference(prefix: string): string {
  const date = new Date();
  const stamp = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  return `${prefix}-${stamp}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}
