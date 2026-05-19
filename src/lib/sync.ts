import type { BaserowField, ImageSlotMapping, ShopifyMetafieldDefinition, ShopifyMetafieldMapping, ShopifyProduct } from '../store/useAppStore';

export type SyncAction = 'create' | 'update' | 'skip' | 'failed';

export interface ProductSyncDraft {
  title: string | null;
  sku: string | null;
  price: string | null;
  basePrice: string | null;
  priceBeforeMarkup: string | null;
  priceMarkupPercent: number;
  priceError: string | null;
  descriptionHtml: string;
  specifications: string;
  categoryRaw: string | null;
  mappedCollectionId: string | null;
  tags: string[];
  imageUrls: string[];
  imageSyncSummary: ImageSyncSummary;
  mappedMetafields: ProductMappedMetafield[];
}

export interface ProductMappedMetafield {
  namespace: string;
  key: string;
  type: string;
  value: string;
  constraints?: ShopifyMetafieldDefinition['constraints'];
}

export interface ImageSyncSummary {
  mode: 'slot' | 'legacy' | 'none';
  totalSlots: number;
  mappedSlots: number;
  filledSlots: number;
  emptySlots: number;
  missingSlots: string[];
}

export interface ProductSyncPlan {
  action: SyncAction;
  draft: ProductSyncDraft;
  existingProduct: ShopifyProduct | null;
  reasons: string[];
}

export interface MetafieldConstraintResult {
  allowed: ProductMappedMetafield[];
  skipped: string[];
}

const clean = (value: unknown) => String(value ?? '').trim();
const normalizeText = (value: unknown) => clean(value).toLowerCase();
const WORKSPACE_ROW_META = '__workspaceSync';

export const SAREE_IMAGE_SLOTS = [
  { key: 'fullSareeImage', label: 'Full Saree Image', defaultBaserowField: 'Full Saree Image' },
  { key: 'blouseImage', label: 'Blouse Image', defaultBaserowField: 'Side View' },
  { key: 'palluImage', label: 'Pallu Image', defaultBaserowField: 'Back View' },
  { key: 'borderImage', label: 'Border Image', defaultBaserowField: 'Close Up View' },
] as const;

export const isOptionalCategoryValue = (value: unknown) => {
  const normalized = normalizeText(value);
  return ['unknown', 'uncategorized', 'na', 'n/a', 'none', 'null', 'not available', '-'].includes(normalized);
};

const getValuesFromLikelyField = (row: any, fields: BaserowField[], patterns: RegExp[]) => {
  const field = fields.find((candidate) => patterns.some((pattern) => pattern.test(candidate.name)));
  return field ? extractBaserowValues(row[`field_${field.id}`]) : [];
};

const getSuitMaterial = (text: string) => {
  const normalized = normalizeText(text);
  if (!normalized.includes('suit')) return null;
  if (/\bcotton\b/.test(normalized)) return 'Cotton';
  if (/\btussar\b/.test(normalized)) return 'Tussar';
  if (/\bcrepe\b/.test(normalized)) return 'Crepe';
  if (/\bsilk\b/.test(normalized)) return 'Silk';
  return 'General';
};

export const getSuitCategoryKey = (row: any, baserowFields: BaserowField[]) => {
  const typeText = getValuesFromLikelyField(row, baserowFields, [/^type$/i, /product\s*type/i]).join(' ');
  const titleText = getValuesFromLikelyField(row, baserowFields, [/title/i, /name/i]).join(' ');
  const categoryText = getValuesFromLikelyField(row, baserowFields, [/category/i, /collection/i]).join(' ');
  const combined = [typeText, titleText, categoryText].filter(Boolean).join(' ');
  const isSuit = normalizeText(typeText) === 'suit' || /\bsuits?\b/i.test(combined);
  if (!isSuit) return null;

  const material = getSuitMaterial(combined) || 'General';
  return `Suit / ${material}`;
};

export const getCategoryRawValues = (row: any, fieldMapping: Record<string, string>) => {
  const categoryFieldId = fieldMapping['category'];
  return categoryFieldId ? extractBaserowValues(row[`field_${categoryFieldId}`]).map(String) : [];
};

export const getCategoryMappingValue = (
  row: any,
  fieldMapping: Record<string, string>,
  categoryMapping: Record<string, string>,
  baserowFields: BaserowField[]
) => {
  const categoryRaw = getCategoryRawValues(row, fieldMapping)[0] || null;
  const suitCategoryKey = getSuitCategoryKey(row, baserowFields);

  if (suitCategoryKey) {
    return suitCategoryKey;
  }

  return categoryRaw;
};

const normalizeHtml = (value: unknown) =>
  clean(value)
    .replace(/\s+/g, ' ')
    .toLowerCase();

const normalizePrice = (value: unknown) => {
  const money = normalizeMoney(value);
  return money.value || clean(value);
};

export const normalizeMoney = (value: unknown): { value: string | null; error: string | null } => {
  const raw = clean(value);
  if (!raw) return { value: null, error: null };

  const match = raw.match(/[-+]?\d[\d,]*(?:\.\d+)?/);
  if (!match) {
    return { value: null, error: `Invalid price: ${raw}` };
  }

  const parsed = Number(match[0].replace(/,/g, ''));
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { value: null, error: `Invalid price: ${raw}` };
  }

  return { value: parsed.toFixed(2), error: null };
};

export const normalizeMarkupPercent = (value: unknown) => {
  const parsed = Number(String(value ?? '0').replace(/%/g, '').trim());
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(-100, Math.min(1000, parsed));
};

export const applyPriceMarkup = (price: string | null, markupPercent: unknown) => {
  if (!price) return null;
  const parsed = Number(price);
  if (!Number.isFinite(parsed)) return price;
  const markup = normalizeMarkupPercent(markupPercent);
  const markedUp = Math.round(parsed * (1 + markup / 100));
  return markedUp.toFixed(2);
};

const normalizeSet = (values: string[]) =>
  new Set(values.map((value) => normalizeText(value)).filter(Boolean));

const getUrlFilename = (value: string) => {
  try {
    const parsed = new URL(value);
    return decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '').toLowerCase();
  } catch {
    return value.split('/').filter(Boolean).pop()?.toLowerCase() || value.toLowerCase();
  }
};

const imageUrlMatches = (expectedUrl: string, existingUrl: string) => {
  if (expectedUrl === existingUrl) return true;
  const expectedFile = getUrlFilename(expectedUrl);
  const existingFile = getUrlFilename(existingUrl);
  return Boolean(expectedFile && existingFile && existingFile.includes(expectedFile.replace(/\.[a-z0-9]+$/i, '')));
};

const setsEqual = (left: Set<string>, right: Set<string>) => {
  if (left.size !== right.size) return false;
  for (const value of left) {
    if (!right.has(value)) return false;
  }
  return true;
};

export const getRowValue = (
  row: any,
  fieldMapping: Record<string, string>,
  key: string
) => {
  const fieldId = fieldMapping[key];
  if (!fieldId) return null;

  const value = row[`field_${fieldId}`];
  if (Array.isArray(value)) return value.length > 0 ? value[0]?.value || value[0] : null;
  if (typeof value === 'object' && value !== null) return value.value || null;
  return value ?? null;
};

export const extractBaserowValues = (value: any): string[] => {
  if (value === null || value === undefined || value === '') return [];

  if (Array.isArray(value)) {
    return value.flatMap((item) => extractBaserowValues(item));
  }

  if (typeof value === 'object') {
    const possibleValue =
      value.value ??
      value.name ??
      value.title ??
      value.text ??
      value.url ??
      value.id;
    return possibleValue === undefined || possibleValue === null ? [] : extractBaserowValues(possibleValue);
  }

  return String(value)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
};

export const getRowArrayValue = (
  row: any,
  fieldMapping: Record<string, string>,
  key: string
) => {
  const fieldId = fieldMapping[key];
  if (!fieldId) return [];

  const value = row[`field_${fieldId}`];
  return Array.isArray(value) ? value : [];
};

export const extractMediaUrls = (value: any): string[] => {
  if (value === null || value === undefined || value === '') return [];
  if (Array.isArray(value)) return value.flatMap((item) => extractMediaUrls(item));
  if (typeof value === 'object') {
    return extractMediaUrls(value.url ?? value.name ?? value.value ?? value);
  }
  const text = String(value).trim();
  if (!text) return [];
  return text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => /^https?:\/\//i.test(part));
};

export const getImageSyncPreviewMessage = (summary: ImageSyncSummary) => {
  if (summary.mode === 'slot') {
    if (summary.filledSlots === summary.totalSlots) {
      return `${summary.filledSlots}/${summary.totalSlots} images ready`;
    }
    if (summary.filledSlots > 0) {
      return `${summary.filledSlots}/${summary.totalSlots} images - missing ${summary.missingSlots.join(', ')}`;
    }
    return `0/${summary.totalSlots} images - missing ${summary.missingSlots.join(', ')}`;
  }

  if (summary.mode === 'legacy' && summary.filledSlots > 0) {
    return `Replace images: ${summary.filledSlots} mapped`;
  }

  return 'Skip image replace: no mapped Baserow images';
};

export const getMappedImageUrls = (
  row: any,
  imageSlotMapping: ImageSlotMapping = {},
  fieldMapping: Record<string, string>,
  imageFieldIds: string[] = []
) => {
  const configuredSlotIds = SAREE_IMAGE_SLOTS
    .map((slot) => imageSlotMapping[slot.key])
    .filter(Boolean);

  if (configuredSlotIds.length > 0) {
    const slotUrls = SAREE_IMAGE_SLOTS.map((slot) => {
      const fieldId = imageSlotMapping[slot.key];
      return fieldId ? extractMediaUrls(row[`field_${fieldId}`]) : [];
    });
    const imageUrls = slotUrls.flat();
    const filledSlots = slotUrls.filter((urls) => urls.length > 0).length;
    const mappedSlots = configuredSlotIds.length;
    const missingSlots = SAREE_IMAGE_SLOTS
      .filter((_, index) => slotUrls[index].length === 0)
      .map((slot) => slot.label);

    return {
      imageUrls: Array.from(new Set(imageUrls)),
      summary: {
        mode: 'slot' as const,
        totalSlots: SAREE_IMAGE_SLOTS.length,
        mappedSlots,
        filledSlots,
        emptySlots: SAREE_IMAGE_SLOTS.length - filledSlots,
        missingSlots,
      },
    };
  }

  const imageIds = Array.from(new Set([fieldMapping.images, ...imageFieldIds].filter(Boolean)));
  const imageUrls = Array.from(new Set(
    imageIds.flatMap((fieldId) => extractMediaUrls(row[`field_${fieldId}`]))
  ));

  return {
    imageUrls,
    summary: {
      mode: imageIds.length > 0 ? 'legacy' as const : 'none' as const,
      totalSlots: imageIds.length,
      mappedSlots: imageIds.length,
      filledSlots: imageUrls.length,
      emptySlots: imageIds.length > 0 && imageUrls.length === 0 ? imageIds.length : 0,
      missingSlots: [],
    },
  };
};

const getMetafieldMappingId = (definition: Pick<ShopifyMetafieldDefinition, 'namespace' | 'key'>) =>
  `${definition.namespace}.${definition.key}`;

const taxonomyIdHandle = (value: unknown) => clean(value).split('/').pop() || clean(value);

const getConstraintValues = (constraints: ShopifyMetafieldDefinition['constraints']) => {
  if (!constraints || !constraints.key || !Array.isArray(constraints.values) || constraints.values.length === 0) {
    return [];
  }
  return constraints.values.map(taxonomyIdHandle).filter(Boolean);
};

export const filterMetafieldsForProduct = (
  product: Pick<ShopifyProduct, 'category'> | null | undefined,
  metafields: ProductMappedMetafield[]
): MetafieldConstraintResult => {
  const productCategoryId = taxonomyIdHandle(product?.category?.id);
  const productCategoryName = product?.category?.name || product?.category?.fullName || 'uncategorized';
  const allowed: ProductMappedMetafield[] = [];
  const skipped: string[] = [];

  metafields.forEach((metafield) => {
    const constraintValues = getConstraintValues(metafield.constraints);
    if (constraintValues.length === 0) {
      allowed.push(metafield);
      return;
    }

    if (productCategoryId && constraintValues.includes(productCategoryId)) {
      allowed.push(metafield);
      return;
    }

    skipped.push(
      `Skipped ${metafield.namespace}.${metafield.key}: product category ${productCategoryName} does not match ${constraintValues.join(', ')} constraint`
    );
  });

  return { allowed, skipped };
};

const cleanSingleLine = (value: unknown) =>
  clean(value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const uniqueCleanValues = (values: unknown[]) =>
  Array.from(new Set(
    values
      .map(cleanSingleLine)
      .filter(Boolean)
      .map((value) => value.slice(0, 255))
  ));

const splitListText = (value: string) =>
  value
    .split(/[,;\n]+/)
    .flatMap((part) => part.split(/\s+\|\s+/))
    .map(cleanSingleLine)
    .filter(Boolean);

const getSpecLineValue = (text: string, labels: string[]) => {
  const lines = String(text || '').split(/\r?\n/);
  for (const line of lines) {
    const cleanedLine = cleanSingleLine(line);
    const match = cleanedLine.match(/^([^:]+):\s*(.+)$/);
    if (!match) continue;

    const label = normalizeText(match[1]);
    if (labels.some((candidate) => label.includes(candidate))) {
      return match[2];
    }
  }
  return '';
};

const extractDefinitionAwareValues = (
  rawValue: any,
  definition: Pick<ShopifyMetafieldDefinition, 'name' | 'key'>
) => {
  const values = extractBaserowValues(rawValue);
  const rawText = values.join('\n');
  const target = normalizeText(`${definition.name} ${definition.key}`);

  if (target.includes('color')) {
    const colorValue = getSpecLineValue(rawText, ['color']);
    if (colorValue) return splitListText(colorValue).flatMap((part) => part.split(/\s*\/\s*/));
  }

  if (target.includes('fabric')) {
    const fabricValue = getSpecLineValue(rawText, ['fabric', 'silk quality', 'zari silk quality']);
    if (fabricValue) return [fabricValue];
  }

  if (target.includes('pattern')) {
    const patternValue = getSpecLineValue(rawText, ['pattern', 'choose by pattern']);
    if (patternValue) return splitListText(patternValue);
  }

  if (target.includes('zari')) {
    const zariValue = getSpecLineValue(rawText, ['zari', 'silk quality', 'zari silk quality']);
    if (zariValue) return [zariValue];
  }

  if (target.includes('occasion')) {
    return splitListText(rawText).filter((value) =>
      /wedding|bridal|festive|party|traditional|celebration|formal|occasion/i.test(value)
    );
  }

  return values.flatMap((value) => splitListText(String(value)));
};

export const formatMetafieldValue = (
  rawValue: any,
  type: string,
  definition: Pick<ShopifyMetafieldDefinition, 'name' | 'key'> = { name: '', key: '' }
) => {
  const values = type.startsWith('list.')
    ? uniqueCleanValues(extractDefinitionAwareValues(rawValue, definition))
    : uniqueCleanValues(extractBaserowValues(rawValue));

  if (values.length === 0) return '';
  if (type.startsWith('list.')) return JSON.stringify(values);
  return values.join(', ');
};

export const getMappedMetafields = (
  row: any,
  metafieldMapping: ShopifyMetafieldMapping = {},
  metafieldDefinitions: ShopifyMetafieldDefinition[] = []
): ProductMappedMetafield[] => {
  return metafieldDefinitions.flatMap((definition) => {
    if (definition.namespace === 'custom' && definition.key === 'specifications') return [];

    const fieldId = metafieldMapping[getMetafieldMappingId(definition)];
    if (!fieldId) return [];

    const value = formatMetafieldValue(row[`field_${fieldId}`], definition.type, definition);
    if (!value) return [];

    return [{
      namespace: definition.namespace,
      key: definition.key,
      type: definition.type,
      value,
      constraints: definition.constraints || null,
    }];
  });
};

const normalizeBaserowMetafieldKey = (value: unknown) => {
  const key = clean(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return key || 'detail';
};

const isWorkspaceAuditField = (field: BaserowField) =>
  /\b(sync|status|error|notes?|shopify|product url|created|modified)\b/i.test(field.name);

const isWorkspaceImageField = (field: BaserowField) =>
  ['file', 'url'].includes(field.type) || /\b(image|images|photo|photos|gallery|media|picture|thumbnail|view)\b/i.test(field.name);

const getWorkspaceExtraMetafields = (
  row: any,
  baserowFields: BaserowField[],
  fieldMapping: Record<string, string>,
  imageFieldIds: string[],
  imageSlotMapping: ImageSlotMapping
): ProductMappedMetafield[] => {
  if (!row?.[WORKSPACE_ROW_META]) return [];

  const excludedFieldIds = new Set([
    ...Object.values(fieldMapping).map(String),
    ...imageFieldIds.map(String),
    ...Object.values(imageSlotMapping).map(String),
  ]);

  return baserowFields.flatMap((field) => {
    const fieldId = String(field.id);
    if (excludedFieldIds.has(fieldId)) return [];
    if (isWorkspaceAuditField(field) || isWorkspaceImageField(field)) return [];

    const value = Array.from(new Set(extractBaserowValues(row[`field_${field.id}`]).map((item) => String(item).trim()).filter(Boolean))).join(', ');
    if (!value) return [];

    return [{
      namespace: 'baserow',
      key: normalizeBaserowMetafieldKey(field.name),
      type: value.length > 255 ? 'multi_line_text_field' : 'single_line_text_field',
      value: value.slice(0, 65000),
    }];
  });
};

export const getGeneratedTags = (
  row: any,
  baserowFields: BaserowField[],
  tagsMapping: Record<string, Record<string, string>>
) => {
  const tags = new Set<string>();

  Object.entries(tagsMapping).forEach(([fieldName, valueMap]) => {
    const baserowField = baserowFields.find((field) => field.name === fieldName);
    if (!baserowField) return;

    const rawValue = row[`field_${baserowField.id}`];
    if (!rawValue) return;

    let values: string[] = [];
    if (typeof rawValue === 'string') values = [rawValue];
    else if (rawValue.value) values = [rawValue.value];
    else if (Array.isArray(rawValue)) values = rawValue.map((value: any) => value.value || value);

    values.forEach((value) => {
      const mappedTag = valueMap[value];
      if (mappedTag) tags.add(mappedTag);
    });
  });

  return Array.from(tags);
};

export const buildProductSyncDraft = (
  row: any,
  fieldMapping: Record<string, string>,
  categoryMapping: Record<string, string>,
  tagsMapping: Record<string, Record<string, string>>,
  baserowFields: BaserowField[],
  imageFieldIds: string[] = [],
  imageSlotMapping: ImageSlotMapping = {},
  metafieldMapping: ShopifyMetafieldMapping = {},
  metafieldDefinitions: ShopifyMetafieldDefinition[] = [],
  priceMarkupPercent: unknown = 0
): ProductSyncDraft => {
  const title = getRowValue(row, fieldMapping, 'title');
  const sku = getRowValue(row, fieldMapping, 'sku');
  const price = getRowValue(row, fieldMapping, 'price');
  const normalizedPrice = normalizeMoney(price);
  const normalizedMarkup = normalizeMarkupPercent(priceMarkupPercent);
  const uploadPrice = applyPriceMarkup(normalizedPrice.value, normalizedMarkup);
  const descriptionHtml = getRowValue(row, fieldMapping, 'descriptionHtml');
  const specifications = getRowValue(row, fieldMapping, 'specifications');
  const mappedCategoryRaw = getCategoryMappingValue(row, fieldMapping, categoryMapping, baserowFields);
  const workspaceCategoryFallback = row?.[WORKSPACE_ROW_META]?.tableName || null;
  const categoryRaw = mappedCategoryRaw || workspaceCategoryFallback;
  const mappedImages = getMappedImageUrls(row, imageSlotMapping, fieldMapping, imageFieldIds);
  const mappedMetafields = [
    ...getMappedMetafields(row, metafieldMapping, metafieldDefinitions),
    ...getWorkspaceExtraMetafields(row, baserowFields, fieldMapping, imageFieldIds, imageSlotMapping),
  ];

  return {
    title: title ? String(title) : null,
    sku: sku ? String(sku) : null,
    price: uploadPrice,
    basePrice: normalizedPrice.value,
    priceBeforeMarkup: normalizedPrice.value,
    priceMarkupPercent: normalizedMarkup,
    priceError: normalizedPrice.error,
    descriptionHtml: descriptionHtml ? String(descriptionHtml) : '',
    specifications: specifications ? String(specifications) : '',
    categoryRaw: categoryRaw ? String(categoryRaw) : null,
    mappedCollectionId: categoryRaw ? categoryMapping[String(categoryRaw)] || null : null,
    tags: getGeneratedTags(row, baserowFields, tagsMapping),
    imageUrls: mappedImages.imageUrls,
    imageSyncSummary: mappedImages.summary,
    mappedMetafields,
  };
};

export const findMatchingShopifyProduct = (
  products: ShopifyProduct[],
  title: string | null,
  sku: string | null
) => {
  const normalizedTitle = normalizeText(title);
  const normalizedSku = normalizeText(sku);

  if (normalizedSku) {
    const skuMatch = products.find((product) =>
      product.variants?.edges?.some((variant) => normalizeText(variant.node.sku) === normalizedSku)
    );
    if (skuMatch) return skuMatch;
  }

  if (normalizedTitle) {
    return products.find((product) => normalizeText(product.title) === normalizedTitle) || null;
  }

  return null;
};

export const getPrimaryVariant = (product: ShopifyProduct, sku: string | null) => {
  const normalizedSku = normalizeText(sku);
  return (
    product.variants?.edges?.find((variant) => normalizeText(variant.node.sku) === normalizedSku)?.node ||
    product.variants?.edges?.[0]?.node ||
    null
  );
};

export const validateProductSyncResult = (
  product: ShopifyProduct | null,
  draft: ProductSyncDraft
) => {
  if (!product?.id) return ['Shopify product was not returned after sync'];

  const mismatches = getProductDifferenceReasons(product, draft);
  const primaryVariant = getPrimaryVariant(product, draft.sku);
  if (draft.sku && normalizeText(primaryVariant?.sku) !== normalizeText(draft.sku)) {
    return Array.from(new Set(['sku', ...mismatches]));
  }
  return mismatches;
};

export const splitVerificationMismatches = (mismatches: string[]) => {
  const critical = mismatches.filter((reason) => ['sku', 'price'].includes(reason));
  const warnings = mismatches.filter((reason) => !critical.includes(reason));
  return { critical, warnings };
};

/*
  Historical exact URL checks are too strict after Shopify imports external files:
  Shopify often rewrites the source image into a CDN URL. Filename matching still
  catches missing mapped images without treating preserved extra images as errors.
*/
const allMappedImagesPresent = (existingImageUrls: string[], expectedImageUrls: string[]) =>
  expectedImageUrls.every((url) => existingImageUrls.some((existingUrl) => imageUrlMatches(url, existingUrl)));

export const getProductDifferenceReasons = (
  product: ShopifyProduct,
  draft: ProductSyncDraft
) => {
  const reasons: string[] = [];
  const primaryVariant = getPrimaryVariant(product, draft.sku);

  if (draft.title && normalizeText(product.title) !== normalizeText(draft.title)) {
    reasons.push('title');
  }

  if (draft.descriptionHtml && normalizeHtml(product.descriptionHtml) !== normalizeHtml(draft.descriptionHtml)) {
    reasons.push('description');
  }

  if (draft.specifications) {
    const existingSpecifications = product.metafields?.edges?.find(
      (edge) => edge.node.namespace === 'custom' && edge.node.key === 'specifications'
    )?.node.value || '';
    if (normalizeHtml(existingSpecifications) !== normalizeHtml(draft.specifications)) {
      reasons.push('specifications');
    }
  }

  if (draft.sku && normalizeText(primaryVariant?.sku) !== normalizeText(draft.sku)) {
    reasons.push('sku');
  }

  if (draft.price && normalizePrice(primaryVariant?.price) !== normalizePrice(draft.price)) {
    reasons.push('price');
  }

  if (!setsEqual(normalizeSet(product.tags || []), normalizeSet(draft.tags))) {
    reasons.push('tags');
  }

  const allowedMetafields = filterMetafieldsForProduct(product, draft.mappedMetafields).allowed;
  if (allowedMetafields.length > 0) {
    const existingMetafields = product.metafields?.edges || [];
    const metafieldChanged = allowedMetafields.some((metafield) => {
      const existing = existingMetafields.find(
        (edge) => edge.node.namespace === metafield.namespace && edge.node.key === metafield.key
      )?.node.value || '';
      return normalizeHtml(existing) !== normalizeHtml(metafield.value);
    });
    if (metafieldChanged) reasons.push('metafields');
  }

  if (draft.mappedCollectionId) {
    const productCollections = product.collections?.edges?.map((edge) => edge.node.id) || [];
    if (!productCollections.includes(draft.mappedCollectionId)) {
      reasons.push('collection');
    }
  }

  if (draft.imageUrls.length > 0) {
    const existingImageUrls =
      product.media?.edges
        ?.map((edge) => edge.node.image?.url)
        .filter(Boolean)
        .map(String) || [];
    if (!allMappedImagesPresent(existingImageUrls, draft.imageUrls)) reasons.push('images');
  }

  return reasons;
};

export const buildProductSyncPlan = (
  row: any,
  products: ShopifyProduct[],
  fieldMapping: Record<string, string>,
  categoryMapping: Record<string, string>,
  tagsMapping: Record<string, Record<string, string>>,
  baserowFields: BaserowField[],
  imageFieldIds: string[] = [],
  imageSlotMapping: ImageSlotMapping = {},
  metafieldMapping: ShopifyMetafieldMapping = {},
  metafieldDefinitions: ShopifyMetafieldDefinition[] = [],
  priceMarkupPercent: unknown = 0
): ProductSyncPlan => {
  const draft = buildProductSyncDraft(
    row,
    fieldMapping,
    categoryMapping,
    tagsMapping,
    baserowFields,
    imageFieldIds,
    imageSlotMapping,
    metafieldMapping,
    metafieldDefinitions,
    priceMarkupPercent
  );
  const missingFields = [];

  if (!draft.title) missingFields.push('Title');
  if (!draft.sku) missingFields.push('SKU');
  if (draft.priceError) missingFields.push(draft.priceError);
  if (!draft.price && !draft.priceError) missingFields.push('Price');
  if (missingFields.length > 0) {
    return {
      action: 'failed',
      draft,
      existingProduct: null,
      reasons: missingFields.some((field) => field.startsWith('Invalid price'))
        ? missingFields
        : [`Missing ${missingFields.join(', ')}`],
    };
  }

  const existingProduct = findMatchingShopifyProduct(products, draft.title, draft.sku);
  if (!existingProduct) {
    return {
      action: 'create',
      draft,
      existingProduct: null,
      reasons: ['New product'],
    };
  }

  const differenceReasons = getProductDifferenceReasons(existingProduct, draft);
  if (differenceReasons.length === 0) {
    return {
      action: 'skip',
      draft,
      existingProduct,
      reasons: ['Already in sync'],
    };
  }

  return {
    action: 'update',
    draft,
    existingProduct,
    reasons: differenceReasons,
  };
};
