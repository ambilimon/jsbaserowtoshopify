export const compactBaserowRows = (rows: any[], limit = 40) =>
  rows.slice(0, limit).map((row) => {
    const compact: Record<string, any> = { id: row.id };
    Object.entries(row).forEach(([key, value]) => {
      if (!key.startsWith('field_')) return;
      if (Array.isArray(value)) {
        compact[key] = value.slice(0, 4).map((item: any) => item?.value || item?.name || item?.url || item);
      } else if (typeof value === 'object' && value !== null) {
        compact[key] = (value as any).value || (value as any).name || (value as any).url || null;
      } else {
        compact[key] = value;
      }
    });
    return compact;
  });

export const compactShopifyProducts = (products: any[], limit = 120) =>
  products.slice(0, limit).map((product) => ({
    title: product.title,
    tags: (product.tags || []).slice(0, 30),
    productType: product.productType,
    vendor: product.vendor,
    collections: product.collections?.edges?.slice(0, 8).map((edge: any) => edge.node.title) || [],
  }));
