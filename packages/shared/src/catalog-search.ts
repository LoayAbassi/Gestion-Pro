export type SearchableProduct = {
  id: string;
  sku: string;
  name: string;
  deletedAt?: string | null;
};

function normalizeSearchText(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase();
}

/** Search active products by any name or SKU substring, excluding products already on the document. */
export function searchProducts<T extends SearchableProduct>(
  products: readonly T[],
  query: string,
  excludedIds: readonly string[] = [],
  limit = 30,
): T[] {
  const normalizedQuery = normalizeSearchText(query.trim());
  if (!normalizedQuery || !Number.isSafeInteger(limit) || limit <= 0) return [];
  const excluded = new Set(excludedIds);
  return products
    .filter((product) => !product.deletedAt && !excluded.has(product.id))
    .filter((product) => normalizeSearchText(`${product.sku} ${product.name}`).includes(normalizedQuery))
    .slice(0, limit);
}
