import React, { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { ArrowRight, Sparkles, Loader2, ImagePlus } from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { compactBaserowRows, compactShopifyProducts } from '../../lib/aiContext';
import { SAREE_IMAGE_SLOTS } from '../../lib/sync';
import { shopifyRequest } from '../../lib/api';

const REQUIRED_SHOPIFY_FIELDS = [
  { key: 'title', label: 'Product Title', required: true },
  { key: 'sku', label: 'SKU / Product Code', required: true },
  { key: 'price', label: 'Price', required: true },
  { key: 'descriptionHtml', label: 'Description', required: false },
  { key: 'specifications', label: 'Specifications (Metafield)', required: false },
  { key: 'images', label: 'Images (Gallery)', required: false },
  { key: 'category', label: 'Category for Mapping', required: false },
  { key: 'syncStatus', label: 'Sync Status (Write-back)', required: false },
  { key: 'syncShopifyId', label: 'Shopify ID (Write-back)', required: false },
  { key: 'syncUrl', label: 'Product URL (Write-back)', required: false },
  { key: 'syncError', label: 'Sync Error (Write-back)', required: false },
];

const FIXED_AUDIT_FIELDS = [
  { key: 'shopifyStatus', label: 'Shopify Status', fieldId: '8253903' },
  { key: 'errorNotes', label: 'Error Notes', fieldId: '8253902' },
  { key: 'createdDate', label: 'Created Date', fieldId: '8253905' },
  { key: 'lastModified', label: 'Last Modified', fieldId: '8253906' },
];

type MappingReview = {
  accepted: string[];
  rejected: string[];
};

const normalizeName = (value: unknown) =>
  String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const hasMediaValue = (value: unknown): boolean => {
  if (value === null || value === undefined || value === '') return false;
  if (Array.isArray(value)) return value.some(hasMediaValue);
  if (typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(hasMediaValue);
  }
  const text = String(value);
  return /https?:\/\/|\/(?:media|user_files)\//i.test(text) || /\.(?:jpe?g|png|webp|gif|avif)(?:\?|$)/i.test(text);
};

const isShopifyIdName = (name: string) =>
  /\bshopify\b.*\b(id|gid)\b/.test(name) || /\bproduct\s*gid\b/.test(name) || /\bshopify\s*product\s*id\b/.test(name);

const isSkuName = (name: string) =>
  !isShopifyIdName(name) && (/\bsku\b/.test(name) || /\b(product|style|item)\s*code\b/.test(name) || /^code$/.test(name));

const isProductUrlName = (name: string) =>
  /\b(shopify|product|admin)\s*url\b/.test(name) || /^url$/.test(name);

const isAuditLikeName = (name: string) =>
  /\b(status|error|note|created|modified|uploaded|sync)\b/.test(name);

const isPriceName = (name: string) =>
  /\b(price|mrp|selling|sale|rate|amount)\b/.test(name);

const isTitleName = (name: string) =>
  /\b(title|name|product name)\b/.test(name) && !isProductUrlName(name);

const isCategoryName = (name: string) =>
  /\b(category|collection|type)\b/.test(name);

const isImageField = (field: { id: string | number; name: string; type: string }, rows: any[]) => {
  const name = normalizeName(field.name);
  if (['file', 'url'].includes(field.type)) return true;
  if (/\b(image|photo|gallery|media|picture|thumbnail|view)\b/.test(name)) return true;
  return rows.slice(0, 20).some((row) => hasMediaValue(row[`field_${field.id}`]));
};

const hasMediaInRows = (fieldId: string, rows: any[]) =>
  rows.length === 0 || rows.some((row) => hasMediaValue(row[`field_${fieldId}`]));

export const FieldMappingStep = () => {
  const { 
    baserowFields,
    baserowRows,
    fieldMapping,
    setFieldMapping,
    imageFieldIds,
    setImageFieldIds,
    imageSlotMapping,
    setImageSlotMapping,
    shopifyMetafieldDefinitions,
    setShopifyMetafieldDefinitions,
    shopifyMetafieldMapping,
    setShopifyMetafieldMapping,
    shopifyDomain,
    shopifyToken,
    shopifyProducts,
    nextStep 
  } = useAppStore();

  const [aiLoading, setAiLoading] = useState(false);
  const [mediaAiLoading, setMediaAiLoading] = useState(false);
  const [metafieldLoading, setMetafieldLoading] = useState(false);
  const [mappingReview, setMappingReview] = useState<MappingReview | null>(null);

  const auditFieldIds = useMemo(() => new Set(FIXED_AUDIT_FIELDS.map((field) => field.fieldId)), []);

  const validateAiMappings = (payload: any): {
    fieldMapping: Record<string, string>;
    shopifyMetafieldMapping: Record<string, string>;
    imageSlotMapping: Record<string, string>;
    review: MappingReview;
  } => {
    const validFieldKeys = new Set(REQUIRED_SHOPIFY_FIELDS.map((field) => field.key));
    const validSlotKeys = new Set<string>(SAREE_IMAGE_SLOTS.map((slot) => slot.key));
    const validMetafieldKeys = new Set(shopifyMetafieldDefinitions.map((definition) => `${definition.namespace}.${definition.key}`));
    const fieldsById = new Map(baserowFields.map((field) => [String(field.id), field]));
    const imageFieldIds = new Set(
      baserowFields
        .filter((field) => isImageField(field, baserowRows))
        .map((field) => String(field.id))
    );
    const accepted: string[] = [];
    const rejected: string[] = [];
    const safeFieldMapping: Record<string, string> = {};
    const safeMetafieldMapping: Record<string, string> = {};
    const safeImageSlotMapping: Record<string, string> = {};

    const reject = (label: string, reason: string) => rejected.push(`${label}: ${reason}`);
    const accept = (label: string) => accepted.push(label);
    const getField = (fieldId: unknown) => fieldsById.get(String(fieldId || ''));
    const getName = (field: { name: string }) => normalizeName(field.name);

    Object.entries(payload?.fieldMapping || payload || {}).forEach(([key, rawFieldId]) => {
      if (!validFieldKeys.has(key)) {
        reject(`fieldMapping.${key}`, 'unknown Shopify mapping key');
        return;
      }

      const fieldId = String(rawFieldId || '');
      const field = getField(fieldId);
      if (!field) {
        reject(`fieldMapping.${key}`, `field_${fieldId} does not exist`);
        return;
      }

      const name = getName(field);
      const isAuditField = auditFieldIds.has(fieldId);
      const isImage = imageFieldIds.has(fieldId);

      if (isAuditField && !['syncStatus', 'syncError'].includes(key)) {
        reject(`${key} -> ${field.name}`, 'fixed audit fields can only map to status/error write-back');
        return;
      }
      if (isShopifyIdName(name) && key !== 'syncShopifyId') {
        reject(`${key} -> ${field.name}`, 'Shopify ID fields can only map to Shopify ID write-back');
        return;
      }
      if (isSkuName(name) && key === 'syncShopifyId') {
        reject(`${key} -> ${field.name}`, 'SKU/product code fields cannot map to Shopify ID');
        return;
      }
      if (isProductUrlName(name) && key !== 'syncUrl') {
        reject(`${key} -> ${field.name}`, 'URL fields can only map to Product URL write-back');
        return;
      }
      if (isImage && !['images'].includes(key)) {
        reject(`${key} -> ${field.name}`, 'image/media fields cannot map to product text, SKU, price, or category');
        return;
      }
      if (key === 'images' && !isImage) {
        reject(`${key} -> ${field.name}`, 'Images must map to an image/file/media/url field');
        return;
      }
      if (key === 'title' && (!isTitleName(name) || isAuditLikeName(name))) {
        reject(`${key} -> ${field.name}`, 'title must map to a product title/name field');
        return;
      }
      if (key === 'sku' && !isSkuName(name)) {
        reject(`${key} -> ${field.name}`, 'SKU must map to SKU/product code/style code/item code');
        return;
      }
      if (key === 'price' && !isPriceName(name)) {
        reject(`${key} -> ${field.name}`, 'price must map to a price/rate/amount field');
        return;
      }
      if (key === 'category' && !isCategoryName(name)) {
        reject(`${key} -> ${field.name}`, 'category must map to a category/collection/type field');
        return;
      }
      if (key === 'syncStatus' && !(fieldId === '8253903' || /\b(status|sync)\b/.test(name))) {
        reject(`${key} -> ${field.name}`, 'status write-back must map to a status/sync field');
        return;
      }
      if (key === 'syncError' && !(fieldId === '8253902' || /\b(error|note)\b/.test(name))) {
        reject(`${key} -> ${field.name}`, 'error write-back must map to an error/notes field');
        return;
      }

      safeFieldMapping[key] = fieldId;
      accept(`${key} -> ${field.name}`);
    });

    Object.entries(payload?.imageSlotMapping || {}).forEach(([slotKey, rawFieldId]) => {
      if (!validSlotKeys.has(slotKey)) {
        reject(`imageSlotMapping.${slotKey}`, 'unknown image slot');
        return;
      }

      const fieldId = String(rawFieldId || '');
      const field = getField(fieldId);
      if (!field) {
        reject(`imageSlotMapping.${slotKey}`, `field_${fieldId} does not exist`);
        return;
      }

      if (!imageFieldIds.has(fieldId) || auditFieldIds.has(fieldId)) {
        reject(`${slotKey} -> ${field.name}`, 'image slots must map to image/file/media/url fields');
        return;
      }

      if (!hasMediaInRows(fieldId, baserowRows)) {
        reject(`${slotKey} -> ${field.name}`, 'this image/file field has no media in scanned Baserow rows');
        return;
      }

      safeImageSlotMapping[slotKey] = fieldId;
      accept(`${slotKey} -> ${field.name}`);
    });

    Object.entries(payload?.shopifyMetafieldMapping || {}).forEach(([mappingKey, rawFieldId]) => {
      if (!validMetafieldKeys.has(mappingKey)) {
        reject(`shopifyMetafieldMapping.${mappingKey}`, 'unknown Shopify metafield definition');
        return;
      }

      const fieldId = String(rawFieldId || '');
      const field = getField(fieldId);
      if (!field) {
        reject(`shopifyMetafieldMapping.${mappingKey}`, `field_${fieldId} does not exist`);
        return;
      }

      const name = getName(field);
      if (auditFieldIds.has(fieldId) || imageFieldIds.has(fieldId) || isShopifyIdName(name) || isProductUrlName(name)) {
        reject(`${mappingKey} -> ${field.name}`, 'metafields cannot use audit, image, Shopify ID, or URL fields');
        return;
      }

      safeMetafieldMapping[mappingKey] = fieldId;
      accept(`${mappingKey} -> ${field.name}`);
    });

    return {
      fieldMapping: safeFieldMapping,
      shopifyMetafieldMapping: safeMetafieldMapping,
      imageSlotMapping: safeImageSlotMapping,
      review: { accepted, rejected },
    };
  };

  const handleAIMap = async () => {
    if (baserowFields.length === 0) {
      toast.error('No Baserow fields found to analyze.');
      return;
    }

    setAiLoading(true);
    try {
      const response = await axios.post('/api/ai/map', {
        fields: baserowFields,
        sampleData: baserowRows.length > 0 ? baserowRows[0] : {},
        sampleRows: compactBaserowRows(baserowRows, 60),
        currentMappings: {
          fieldMapping,
          shopifyMetafieldMapping,
          imageSlotMapping,
        },
        imageCandidates: imageCandidateFields.map((field) => ({
          id: String(field.id),
          name: field.name,
          type: field.type,
          samples: baserowRows.slice(0, 20).map((row) => row[`field_${field.id}`]).filter(Boolean).slice(0, 6),
        })),
        metafieldDefinitions: shopifyMetafieldDefinitions,
        imageSlots: SAREE_IMAGE_SLOTS,
        auditFields: FIXED_AUDIT_FIELDS,
      });

      if (response.data) {
        const validated = validateAiMappings(response.data);
        const suggestedFieldMapping = validated.fieldMapping;
        const suggestedMetafieldMapping = validated.shopifyMetafieldMapping;
        const suggestedImageSlotMapping = validated.imageSlotMapping;

        if (Object.keys(suggestedFieldMapping).length > 0) {
          setFieldMapping({
            ...fieldMapping,
            ...suggestedFieldMapping,
          });
        }
        if (Object.keys(suggestedMetafieldMapping).length > 0) {
          setShopifyMetafieldMapping({
            ...shopifyMetafieldMapping,
            ...suggestedMetafieldMapping,
          });
        }
        if (Object.keys(suggestedImageSlotMapping).length > 0) {
          setImageSlotMapping({
            ...imageSlotMapping,
            ...suggestedImageSlotMapping,
          });
        }
        setMappingReview(validated.review);
        const acceptedCount = validated.review.accepted.length;
        const rejectedCount = validated.review.rejected.length;
        if (acceptedCount > 0) {
          toast.success(`AI applied ${acceptedCount} safe mappings${rejectedCount ? ` and rejected ${rejectedCount}` : ''}.`);
        } else {
          toast.error(rejectedCount ? `AI returned ${rejectedCount} unsafe mappings. Nothing was applied.` : 'AI did not return any safe mappings.');
        }
      }
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'AI Mapping failed');
    } finally {
      setAiLoading(false);
    }
  };

  const handleMap = (shopifyKey: string, baserowFieldId: string) => {
    setFieldMapping({
      ...fieldMapping,
      [shopifyKey]: baserowFieldId
    });
  };

  const isReady = REQUIRED_SHOPIFY_FIELDS.filter(f => f.required).every(f => fieldMapping[f.key]);
  const imageCandidateFields = baserowFields.filter((field) =>
    ['file', 'multiple_select', 'text', 'long_text', 'url'].includes(field.type) ||
    /image|photo|gallery|media/i.test(field.name)
  );

  const normalizedFieldNames = useMemo(
    () => baserowFields.map((field) => ({
      id: String(field.id),
      normalized: field.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
    })),
    [baserowFields]
  );

  useEffect(() => {
    if (Object.values(imageSlotMapping).some(Boolean) || baserowFields.length === 0) return;

    const defaults: Record<string, string> = {};
    SAREE_IMAGE_SLOTS.forEach((slot) => {
      const target = slot.defaultBaserowField.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      const match = normalizedFieldNames.find((field) => field.normalized === target);
      if (match) defaults[slot.key] = match.id;
    });

    if (Object.keys(defaults).length > 0) {
      setImageSlotMapping(defaults);
    }
  }, [baserowFields.length, imageSlotMapping, normalizedFieldNames, setImageSlotMapping]);

  useEffect(() => {
    const fetchMetafieldDefinitions = async () => {
      if (!shopifyDomain || !shopifyToken) return;

      setMetafieldLoading(true);
      try {
        const query = `{
          metafieldDefinitions(first: 100, ownerType: PRODUCT, namespace: "custom") {
            edges {
              node {
                name
                namespace
                key
                type {
                  name
                }
                constraints {
                  key
                  values(first: 20) {
                    edges {
                      node {
                        value
                      }
                    }
                  }
                }
              }
            }
          }
        }`;
        const data = await shopifyRequest(shopifyDomain, shopifyToken, query);
        const definitions = (data.metafieldDefinitions?.edges || []).map((edge: any) => ({
          name: edge.node.name,
          namespace: edge.node.namespace,
          key: edge.node.key,
          type: edge.node.type?.name || 'single_line_text_field',
          constraints: edge.node.constraints ? {
            key: edge.node.constraints.key,
            values: (edge.node.constraints.values?.edges || []).map((constraintEdge: any) => constraintEdge.node.value),
          } : null,
        }));
        setShopifyMetafieldDefinitions(definitions);
      } catch (error: any) {
        toast.error(error.message || 'Could not load Shopify metafields');
      } finally {
        setMetafieldLoading(false);
      }
    };

    fetchMetafieldDefinitions();
  }, [shopifyDomain, shopifyToken, setShopifyMetafieldDefinitions]);

  const toggleImageField = (fieldId: string) => {
    setImageFieldIds(
      imageFieldIds.includes(fieldId)
        ? imageFieldIds.filter((id) => id !== fieldId)
        : [...imageFieldIds, fieldId]
    );
  };

  const handleImageSlotMap = (slotKey: string, fieldId: string) => {
    setImageSlotMapping({
      ...imageSlotMapping,
      [slotKey]: fieldId,
    });
  };

  const handleMetafieldMap = (mappingKey: string, fieldId: string) => {
    setShopifyMetafieldMapping({
      ...shopifyMetafieldMapping,
      [mappingKey]: fieldId,
    });
  };

  const handleAIMediaMap = async () => {
    if (baserowFields.length === 0) {
      toast.error('No Baserow fields found to analyze.');
      return;
    }

    setMediaAiLoading(true);
    try {
      const mediaCandidates = imageCandidateFields.map((field) => ({
        id: String(field.id),
        name: field.name,
        type: field.type,
        samples: baserowRows.slice(0, 12).map((row) => row[`field_${field.id}`]).filter(Boolean).slice(0, 4),
      }));

      const response = await axios.post('/api/ai/suggest', {
        type: 'media',
        baserowFields,
        baserowRows: compactBaserowRows(baserowRows),
        shopifyProducts: compactShopifyProducts(shopifyProducts),
        mediaCandidates,
        imageSlotMapping,
        auditFieldIds: FIXED_AUDIT_FIELDS.map((field) => field.fieldId),
      });

      const suggestedIds = (response.data?.imageFieldIds || []).map(String);
      const merged = Array.from(new Set([...imageFieldIds, ...suggestedIds]));
      setImageFieldIds(merged);
      toast.success(`AI selected ${suggestedIds.length} media fields.`);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'AI media field suggestion failed');
    } finally {
      setMediaAiLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Map Fields</h2>
          <p className="text-sm text-slate-500 mt-1">Connect your Baserow columns to Shopify's product fields.</p>
        </div>
        <button 
          onClick={handleAIMap}
          disabled={aiLoading}
          className="flex items-center gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-all active:scale-95 disabled:opacity-50"
        >
          {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {aiLoading ? 'AI Analyzing...' : 'Suggest with AI'}
        </button>
      </header>

      <div className="p-4 sm:p-8 max-w-4xl mx-auto w-full">
        {mappingReview && (
          <div className="mb-6 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50">
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">AI Mapping Review</h3>
              <p className="text-xs text-slate-500 mt-1">
                {mappingReview.accepted.length} accepted, {mappingReview.rejected.length} rejected before saving.
              </p>
            </div>
            <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-emerald-700 mb-2">Accepted</p>
                <div className="max-h-40 overflow-auto rounded-lg border border-emerald-100 bg-emerald-50 p-3 text-xs text-emerald-900 space-y-1">
                  {mappingReview.accepted.length > 0 ? mappingReview.accepted.map((item) => (
                    <div key={item}>{item}</div>
                  )) : <div>No safe mappings accepted.</div>}
                </div>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest text-red-700 mb-2">Rejected</p>
                <div className="max-h-40 overflow-auto rounded-lg border border-red-100 bg-red-50 p-3 text-xs text-red-900 space-y-1">
                  {mappingReview.rejected.length > 0 ? mappingReview.rejected.map((item) => (
                    <div key={item}>{item}</div>
                  )) : <div>No unsafe mappings rejected.</div>}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-8">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50 flex grid grid-cols-1 md:grid-cols-12 gap-2 sm:gap-4 items-center">
                <div className="hidden md:block col-span-5 text-xs font-bold text-slate-500 uppercase tracking-wider">Shopify Field</div>
                <div className="hidden md:block col-span-2 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">Map To</div>
                <div className="hidden md:block col-span-5 text-xs font-bold text-slate-500 uppercase tracking-wider">Baserow Column</div>
            </div>
            <div className="divide-y divide-slate-100">
                {REQUIRED_SHOPIFY_FIELDS.map(sf => (
                <div key={sf.key} className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-2 sm:gap-4 items-center hover:bg-slate-50/50 transition-colors">
                    <div className="col-span-1 md:col-span-5">
                    <div className="flex items-center gap-3">
                        <p className="font-semibold text-slate-800">{sf.label}</p>
                        {sf.required && <span className="text-[10px] bg-red-50 border border-red-100 text-red-600 px-2 py-0.5 rounded uppercase tracking-widest font-bold">Required</span>}
                    </div>
                    </div>
                    
                    <div className="hidden md:flex col-span-2 justify-center text-slate-300">
                      <ArrowRight className="w-5 h-5" />
                    </div>
                    <div className="md:hidden flex justify-start pl-2 text-slate-400">
                      <ArrowRight className="w-4 h-4 rotate-90" />
                    </div>

                    <div className="col-span-1 md:col-span-5">
                    <select 
                        className="w-full bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm transition-all py-2.5 px-3 font-medium text-slate-700"
                        value={fieldMapping[sf.key] || ''}
                        onChange={(e) => handleMap(sf.key, e.target.value)}
                    >
                        <option value="">-- Do not map --</option>
                        {baserowFields.map(bf => (
                        <option key={bf.id} value={bf.id}>
                            {bf.name} ({bf.type})
                        </option>
                        ))}
                    </select>
                    </div>
                </div>
                ))}
            </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-8">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-center gap-3">
              <ImagePlus className="w-5 h-5 text-blue-600" />
              <div>
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Media Fields</h3>
                <p className="text-xs text-slate-500 mt-1">AI can suggest media columns, but the manual saree slot mapping below controls image replacement.</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleAIMediaMap}
              disabled={mediaAiLoading || imageCandidateFields.length === 0}
              className="flex items-center justify-center gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-all active:scale-95 disabled:opacity-50"
            >
              {mediaAiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
              {mediaAiLoading ? 'AI Analyzing...' : 'Suggest Media with AI'}
            </button>
          </div>
          <div className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-3">
            {imageCandidateFields.map((field) => {
              const checked = imageFieldIds.includes(String(field.id)) || fieldMapping.images === String(field.id);
              return (
                <label key={field.id} className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm transition-colors ${checked ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleImageField(String(field.id))}
                    disabled={fieldMapping.images === String(field.id)}
                    className="w-4 h-4"
                  />
                  <span className="font-semibold">{field.name}</span>
                  <span className="ml-auto text-xs text-slate-500">{field.type}</span>
                </label>
              );
            })}
            {imageCandidateFields.length === 0 && (
              <div className="text-sm text-slate-500">No likely image fields found. You can still map Images (Gallery) above.</div>
            )}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-8">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center gap-3">
            <ImagePlus className="w-5 h-5 text-blue-600" />
            <div>
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Discovered Schema / Image Slot Mapping</h3>
              <p className="text-xs text-slate-500 mt-1">Mapped Baserow images replace all Shopify product images in this order.</p>
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {SAREE_IMAGE_SLOTS.map((slot, index) => (
              <div key={slot.key} className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-2 sm:gap-4 items-center hover:bg-slate-50/50 transition-colors">
                <div className="col-span-1 md:col-span-5">
                  <p className="font-semibold text-slate-800">{index + 1}. {slot.label}</p>
                  <p className="text-xs text-slate-500 mt-1">Default source: {slot.defaultBaserowField}</p>
                </div>
                <div className="hidden md:flex col-span-2 justify-center text-slate-300">
                  <ArrowRight className="w-5 h-5" />
                </div>
                <div className="md:hidden flex justify-start pl-2 text-slate-400">
                  <ArrowRight className="w-4 h-4 rotate-90" />
                </div>
                <div className="col-span-1 md:col-span-5">
                  <select
                    className="w-full bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm transition-all py-2.5 px-3 font-medium text-slate-700"
                    value={imageSlotMapping[slot.key] || ''}
                    onChange={(event) => handleImageSlotMap(slot.key, event.target.value)}
                  >
                    <option value="">-- Leave slot empty --</option>
                    {imageCandidateFields.map((field) => (
                      <option key={field.id} value={field.id}>
                        {field.name} ({field.type})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-8">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
            <div>
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Shopify Metafields</h3>
              <p className="text-xs text-slate-500 mt-1">Map Baserow columns to Shopify custom product metafields.</p>
            </div>
            {metafieldLoading && <Loader2 className="w-4 h-4 animate-spin text-slate-500" />}
          </div>
          <div className="divide-y divide-slate-100">
            {shopifyMetafieldDefinitions.map((definition) => {
              const mappingKey = `${definition.namespace}.${definition.key}`;
              return (
                <div key={mappingKey} className="p-4 sm:p-6 grid grid-cols-1 md:grid-cols-12 gap-2 sm:gap-4 items-center hover:bg-slate-50/50 transition-colors">
                  <div className="col-span-1 md:col-span-5">
                    <p className="font-semibold text-slate-800">{definition.name}</p>
                    <p className="text-xs text-slate-500 mt-1">{mappingKey} ({definition.type})</p>
                  </div>
                  <div className="hidden md:flex col-span-2 justify-center text-slate-300">
                    <ArrowRight className="w-5 h-5" />
                  </div>
                  <div className="md:hidden flex justify-start pl-2 text-slate-400">
                    <ArrowRight className="w-4 h-4 rotate-90" />
                  </div>
                  <div className="col-span-1 md:col-span-5">
                    <select
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm transition-all py-2.5 px-3 font-medium text-slate-700"
                      value={shopifyMetafieldMapping[mappingKey] || ''}
                      onChange={(event) => handleMetafieldMap(mappingKey, event.target.value)}
                    >
                      <option value="">-- Do not sync --</option>
                      {baserowFields.map((field) => (
                        <option key={field.id} value={field.id}>
                          {field.name} ({field.type})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
            {!metafieldLoading && shopifyMetafieldDefinitions.length === 0 && (
              <div className="p-4 sm:p-6 text-sm text-slate-500">No Shopify custom product metafield definitions found.</div>
            )}
          </div>
        </div>

        <div className="flex justify-end pt-4 mt-4 border-t border-slate-200">
            <button 
            onClick={nextStep}
            disabled={!isReady}
            className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold px-8 py-3 rounded-lg transition-colors shadow-sm"
            >
            Continue to Categories
            </button>
        </div>
      </div>
    </div>
  );
};
