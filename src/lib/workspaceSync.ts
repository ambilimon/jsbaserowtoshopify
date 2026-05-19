import type { BaserowField, ImageSlotMapping } from '../store/useAppStore';
import { SAREE_IMAGE_SLOTS, extractBaserowValues } from './sync';

export const WORKSPACE_ROW_META = '__workspaceSync';

export type WorkspaceRowMeta = {
  tableId: number;
  tableName: string;
  fields: BaserowField[];
  fieldMapping: Record<string, string>;
  imageFieldIds: string[];
  imageSlotMapping: ImageSlotMapping;
  syncGateFieldId: string | null;
  syncGateFieldName: string | null;
  syncGateEligible: boolean;
  syncGateReason: string;
};

export type BaserowTableInfo = {
  id: number;
  name: string;
  database_id?: number;
  order?: number;
};

export type BaserowTableDataset = {
  table: BaserowTableInfo;
  fields: BaserowField[];
  rows: any[];
  eligibleRows: number;
  blockedRows: number;
  syncGateFieldId: string | null;
  syncGateFieldName: string | null;
};

const normalizeName = (value: unknown) =>
  String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const normalizeMetafieldKey = (value: unknown) => {
  const key = normalizeName(value).replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '').replace(/^_+|_+$/g, '');
  return key.slice(0, 64) || 'detail';
};

const isFieldMatch = (field: BaserowField, patterns: RegExp[]) =>
  patterns.some((pattern) => pattern.test(normalizeName(field.name)));

const getFirstField = (fields: BaserowField[], patterns: RegExp[]) =>
  fields.find((field) => isFieldMatch(field, patterns));

const isImageLikeField = (field: BaserowField) => {
  const name = normalizeName(field.name);
  return ['file', 'url'].includes(field.type) || /\b(image|images|photo|photos|gallery|media|picture|thumbnail|view)\b/.test(name);
};

const syncGatePatterns = [
  /^sync$/,
  /\bsync status\b/,
  /\bupload\b/,
  /\bupload to shopify\b/,
  /^available$/,
  /^status$/,
];

const auditPatterns = [
  /\bsync\b/,
  /\bstatus\b/,
  /\berror\b/,
  /\bnotes?\b/,
  /\bshopify\b.*\bid\b/,
  /\bproduct url\b/,
  /\bcreated\b/,
  /\bmodified\b/,
  /\blast modified\b/,
];

const includeGateValues = new Set(['true', '1', 'yes', 'y', 'sync', 'available', 'ready', 'upload', 'to upload']);
const excludeGateValues = new Set(['uploaded', 'synced', 'done', 'false', '0', 'no', 'n', 'skip', 'skipped', '']);

export const getWorkspaceRowMeta = (row: any): WorkspaceRowMeta | null =>
  row?.[WORKSPACE_ROW_META] || null;

export const isWorkspaceRow = (row: any) => Boolean(getWorkspaceRowMeta(row));

export const getRowFields = (row: any, fallbackFields: BaserowField[]) =>
  getWorkspaceRowMeta(row)?.fields || fallbackFields;

export const getRowFieldMapping = (row: any, fallbackMapping: Record<string, string>) =>
  getWorkspaceRowMeta(row)?.fieldMapping || fallbackMapping;

export const getRowImageFieldIds = (row: any, fallbackImageFieldIds: string[]) =>
  getWorkspaceRowMeta(row)?.imageFieldIds || fallbackImageFieldIds;

export const getRowImageSlotMapping = (row: any, fallbackImageSlotMapping: ImageSlotMapping) =>
  getWorkspaceRowMeta(row)?.imageSlotMapping || fallbackImageSlotMapping;

export const getRowTableId = (row: any, fallbackTableId: string) =>
  String(getWorkspaceRowMeta(row)?.tableId || fallbackTableId);

export const getRowTableName = (row: any) =>
  getWorkspaceRowMeta(row)?.tableName || '';

export const getWorkspaceRowKey = (row: any) => {
  const meta = getWorkspaceRowMeta(row);
  if (!meta) return Number(row?.id || 0);
  return (Number(meta.tableId) * 1000000000) + Number(row?.id || 0);
};

export const isRowSyncGateEligible = (row: any) => {
  const meta = getWorkspaceRowMeta(row);
  return !meta || meta.syncGateEligible;
};

export const getBlockedSyncGateReason = (row: any) => {
  const meta = getWorkspaceRowMeta(row);
  if (!meta || meta.syncGateEligible) return '';
  return meta.syncGateReason || 'Sync gate is not available';
};

export const deriveWorkspaceFieldMapping = (
  fields: BaserowField[],
  savedMapping: Record<string, string> = {}
) => {
  const ids = new Set(fields.map((field) => String(field.id)));
  const preserve = (key: string) => ids.has(String(savedMapping[key] || '')) ? String(savedMapping[key]) : '';
  const find = (key: string, patterns: RegExp[]) => preserve(key) || String(getFirstField(fields, patterns)?.id || '');

  const fieldMapping: Record<string, string> = {};
  const assignments: Record<string, RegExp[]> = {
    title: [/\bproduct title\b/, /^title$/, /^name$/, /\bproduct name\b/],
    sku: [/\bsku\b/, /\bproduct code\b/, /\bstyle code\b/, /\bitem code\b/, /^code$/],
    price: [/\bprice\b/, /\bselling price\b/, /\bsale price\b/, /\bmrp\b/, /\brate\b/, /\bamount\b/],
    descriptionHtml: [/\bdescription\b/, /\bdescription html\b/],
    specifications: [/\bspecifications?\b/, /\bspecs\b/, /\bdetails\b/],
    category: [/\bcategory\b/, /\bcollection\b/, /\bproduct type\b/, /^type$/],
    syncStatus: [/\bsync status\b/, /^status$/, /\bshopify status\b/],
    syncShopifyId: [/\bshopify\b.*\bid\b/, /\bproduct gid\b/, /\bshopify product id\b/],
    syncUrl: [/\bproduct url\b/, /\bshopify url\b/, /\badmin url\b/],
    syncError: [/\bsync error\b/, /\berror notes?\b/, /^error$/],
  };

  Object.entries(assignments).forEach(([key, patterns]) => {
    const fieldId = find(key, patterns);
    if (fieldId) fieldMapping[key] = fieldId;
  });

  const imageFieldIds = fields.filter(isImageLikeField).map((field) => String(field.id));
  if (preserve('images')) {
    fieldMapping.images = preserve('images');
  } else if (imageFieldIds[0]) {
    fieldMapping.images = imageFieldIds[0];
  }

  return fieldMapping;
};

export const deriveWorkspaceImageSlotMapping = (
  fields: BaserowField[],
  savedSlotMapping: ImageSlotMapping = {}
) => {
  const ids = new Set(fields.map((field) => String(field.id)));
  const mapping: ImageSlotMapping = {};
  const normalizedFields = fields.map((field) => ({ field, normalized: normalizeName(field.name) }));

  SAREE_IMAGE_SLOTS.forEach((slot) => {
    const saved = String(savedSlotMapping[slot.key] || '');
    if (ids.has(saved)) {
      mapping[slot.key] = saved;
      return;
    }

    const exact = normalizeName(slot.defaultBaserowField);
    const match = normalizedFields.find((item) => item.normalized === exact);
    if (match) mapping[slot.key] = String(match.field.id);
  });

  return mapping;
};

export const detectSyncGateField = (fields: BaserowField[]) =>
  getFirstField(fields, syncGatePatterns) || null;

export const isSyncGateValueEligible = (value: unknown) => {
  const values = extractBaserowValues(value).map((item) => normalizeName(item));
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value === 1;
  if (values.length === 0) return false;
  if (values.some((item) => includeGateValues.has(item))) return true;
  if (values.some((item) => excludeGateValues.has(item))) return false;
  return false;
};

const getSyncGateReason = (field: BaserowField | null, row: any) => {
  if (!field) return 'No sync gate column found';
  const values = extractBaserowValues(row[`field_${field.id}`]).join(', ');
  return values ? `Sync gate "${field.name}" is "${values}"` : `Sync gate "${field.name}" is blank`;
};

export const annotateWorkspaceRow = (
  row: any,
  table: BaserowTableInfo,
  fields: BaserowField[],
  savedFieldMapping: Record<string, string>,
  savedImageSlotMapping: ImageSlotMapping
) => {
  const syncGateField = detectSyncGateField(fields);
  const syncGateEligible = syncGateField ? isSyncGateValueEligible(row[`field_${syncGateField.id}`]) : false;
  const fieldMapping = deriveWorkspaceFieldMapping(fields, savedFieldMapping);
  const imageFieldIds = fields.filter(isImageLikeField).map((field) => String(field.id));
  const imageSlotMapping = deriveWorkspaceImageSlotMapping(fields, savedImageSlotMapping);

  return {
    ...row,
    [WORKSPACE_ROW_META]: {
      tableId: table.id,
      tableName: table.name,
      fields,
      fieldMapping,
      imageFieldIds,
      imageSlotMapping,
      syncGateFieldId: syncGateField ? String(syncGateField.id) : null,
      syncGateFieldName: syncGateField?.name || null,
      syncGateEligible,
      syncGateReason: syncGateEligible ? 'Eligible for sync' : getSyncGateReason(syncGateField, row),
    } satisfies WorkspaceRowMeta,
  };
};

export const getWorkspaceCategoryFallback = (row: any) =>
  getWorkspaceRowMeta(row)?.tableName || null;

export const getWorkspaceExtraMetafields = (
  row: any,
  fields: BaserowField[],
  fieldMapping: Record<string, string>,
  imageFieldIds: string[],
  imageSlotMapping: ImageSlotMapping
) => {
  if (!isWorkspaceRow(row)) return [];

  const excluded = new Set<string>([
    ...Object.values(fieldMapping).map(String),
    ...imageFieldIds.map(String),
    ...Object.values(imageSlotMapping).map(String),
  ]);

  return fields.flatMap((field) => {
    const fieldId = String(field.id);
    if (excluded.has(fieldId)) return [];
    if (isFieldMatch(field, auditPatterns)) return [];
    if (isImageLikeField(field)) return [];

    const values = extractBaserowValues(row[`field_${field.id}`]).map((value) => String(value).trim()).filter(Boolean);
    if (values.length === 0) return [];

    const value = Array.from(new Set(values)).join(', ');
    return [{
      namespace: 'baserow',
      key: normalizeMetafieldKey(field.name),
      type: value.length > 255 ? 'multi_line_text_field' : 'single_line_text_field',
      value: value.slice(0, 65000),
    }];
  });
};
