import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { shopifyRequest, baserowRequest } from '../../lib/api';
import { CheckCircle, AlertCircle, PlayCircle, ExternalLink, Trash2, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { SAREE_IMAGE_SLOTS, buildProductSyncPlan, filterMetafieldsForProduct, getImageSyncPreviewMessage, getPrimaryVariant, splitVerificationMismatches, validateProductSyncResult, type ProductSyncDraft, type ProductSyncPlan } from '../../lib/sync';

type SyncMode = 'test' | 'remaining' | 'all';
type PreflightLevel = 'ok' | 'warning' | 'error' | 'pending';
type PreflightCheck = { key: string; label: string; detail: string; level: PreflightLevel };
type RunState = 'idle' | 'running' | 'stopping' | 'stopped' | 'completed';
type SafeImportFilters = {
  selectedCategoryKeys: string[];
  selectedImageCounts: number[];
  productSearch: string;
  deselectedRowIds: number[];
  completedRowIds: number[];
};
type RowRunResult = {
  rowId: number;
  status: string;
  reason: string;
  shopifyId?: string;
  url?: string;
  timestamp: string;
};
type SafeImportRunResults = {
  status: RunState;
  mode: SyncMode;
  startedAt: string;
  endedAt: string;
  processed: number;
  total: number;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  rows: Record<string, RowRunResult>;
};

const ALL_IMAGE_COUNTS = [4, 3, 2, 1, 0];

const parseJson = <T,>(value: string | null, fallback: T): T => {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
};

const defaultSafeImportFilters = (): SafeImportFilters => ({
  selectedCategoryKeys: [],
  selectedImageCounts: ALL_IMAGE_COUNTS,
  productSearch: '',
  deselectedRowIds: [],
  completedRowIds: [],
});

const defaultRunResults = (): SafeImportRunResults => ({
  status: 'idle',
  mode: 'test',
  startedAt: '',
  endedAt: '',
  processed: 0,
  total: 0,
  created: 0,
  updated: 0,
  skipped: 0,
  failed: 0,
  rows: {},
});

const readSafeImportFilters = (): SafeImportFilters => {
  const saved = parseJson<Partial<SafeImportFilters>>(localStorage.getItem('safeImportFilters'), {});
  const migrated = {
    selectedCategoryKeys: parseJson<string[]>(localStorage.getItem('selectedUploadCategoryKeys'), []),
    selectedImageCounts: parseJson<number[]>(localStorage.getItem('selectedImageCompletenessCounts'), ALL_IMAGE_COUNTS),
    productSearch: localStorage.getItem('safeImportProductSearch') || '',
    deselectedRowIds: parseJson<number[]>(localStorage.getItem('deselectedUploadRowIds'), []),
    completedRowIds: parseJson<number[]>(localStorage.getItem('completedImportRowIds'), []),
  };
  const merged = { ...defaultSafeImportFilters(), ...migrated, ...saved };
  return {
    selectedCategoryKeys: Array.isArray(merged.selectedCategoryKeys) ? merged.selectedCategoryKeys : [],
    selectedImageCounts: Array.isArray(merged.selectedImageCounts) && merged.selectedImageCounts.length > 0 ? merged.selectedImageCounts : ALL_IMAGE_COUNTS,
    productSearch: typeof merged.productSearch === 'string' ? merged.productSearch : '',
    deselectedRowIds: Array.isArray(merged.deselectedRowIds) ? merged.deselectedRowIds : [],
    completedRowIds: Array.isArray(merged.completedRowIds) ? merged.completedRowIds : [],
  };
};

const readRunResults = (): SafeImportRunResults => {
  const saved = parseJson<Partial<SafeImportRunResults>>(localStorage.getItem('safeImportRunResults'), {});
  return { ...defaultRunResults(), ...saved, rows: saved.rows || {} };
};

export const ImportStep = () => {
  const { 
    shopifyDomain, shopifyToken, baserowToken, baserowTableId,
    priceMarkupPercent, setCredentials,
    baserowRows, fieldMapping, categoryMapping, tagsMapping, shopifyProducts,
    shopifyCollections,
    baserowFields, imageFieldIds, imageSlotMapping, shopifyMetafieldMapping, shopifyMetafieldDefinitions,
    importLogs, addLog, rollbackLogs, addRollbackLog, updateRollbackLog
  } = useAppStore();

  const [isRunning, setIsRunning] = useState(false);
  const [rollbackRunning, setRollbackRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stats, setStats] = useState({ created: 0, updated: 0, skipped: 0, failed: 0, deleted: 0 });
  const [syncMode, setSyncMode] = useState<SyncMode>('test');
  const [runState, setRunState] = useState<RunState>('idle');
  const [testLimit, setTestLimit] = useState(10);
  const [categorySearch, setCategorySearch] = useState('');
  const [resultFilter, setResultFilter] = useState<'all' | 'synced' | 'failed' | 'warnings' | 'not_processed'>('all');
  const [safeImportFilters, setSafeImportFilters] = useState<SafeImportFilters>(() => readSafeImportFilters());
  const [safeImportRunResults, setSafeImportRunResults] = useState<SafeImportRunResults>(() => readRunResults());
  const [filtersWereReset, setFiltersWereReset] = useState(false);
  const [preflightChecks, setPreflightChecks] = useState<PreflightCheck[]>([]);
  const [preflightRunning, setPreflightRunning] = useState(false);
  const [preflightPassed, setPreflightPassed] = useState(false);
  
  const stopRef = useRef(false);

  const persistSetting = (key: string, value: unknown) => {
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [key]: typeof value === 'string' ? value : JSON.stringify(value) }),
    }).catch((error) => console.warn('Could not persist setting', key, error));
  };

  const updateSafeImportFilters = (patch: Partial<SafeImportFilters>) => {
    setSafeImportFilters((current) => {
      const next = { ...current, ...patch };
      localStorage.setItem('safeImportFilters', JSON.stringify(next));
      persistSetting('safeImportFilters', next);
      setProgress(0);
      return next;
    });
  };

  const persistRunResults = (next: SafeImportRunResults) => {
    localStorage.setItem('safeImportRunResults', JSON.stringify(next));
    persistSetting('safeImportRunResults', next);
  };

  const updateRunResults = (patch: Partial<SafeImportRunResults>) => {
    setSafeImportRunResults((current) => {
      const next = { ...current, ...patch };
      persistRunResults(next);
      return next;
    });
  };

  const setRowRunResult = (result: RowRunResult) => {
    setSafeImportRunResults((current) => {
      const next = {
        ...current,
        rows: {
          ...current.rows,
          [result.rowId]: result,
        },
      };
      persistRunResults(next);
      return next;
    });
  };

  const getProductUrl = (productId: string) =>
    `https://${shopifyDomain}/admin/products/${productId.split('/').pop()}`;

  const getRowPlan = (row: any) => buildProductSyncPlan(
    row,
    shopifyProducts,
    fieldMapping,
    categoryMapping,
    tagsMapping,
    baserowFields,
    imageFieldIds,
    imageSlotMapping,
    shopifyMetafieldMapping,
    shopifyMetafieldDefinitions,
    priceMarkupPercent
  );

  const getCollectionTitle = (collectionId: string | null) => {
    if (!collectionId) return 'Unmapped / No collection';
    return shopifyCollections.find((collection) => collection.id === collectionId)?.title || 'Mapped collection';
  };

  const getRowText = (row: any, plan: ProductSyncPlan) => {
    const values = Object.values(row)
      .filter((value) => typeof value === 'string')
      .join(' ');
    return `${plan.draft.title || ''} ${plan.draft.sku || ''} ${plan.draft.categoryRaw || ''} ${values}`;
  };

  const getPrimaryUploadCategory = (row: any, plan: ProductSyncPlan) => {
    const text = getRowText(row, plan);
    const normalized = text.toLowerCase();

    if (/\bsuits?\b/.test(normalized) || /^suit\s*\//i.test(String(plan.draft.categoryRaw || ''))) {
      return { key: 'business:suits', label: 'Suits' };
    }
    if (/kanj|kanch|kanjeevaram|kanjivaram|kanchipuram/i.test(text)) {
      return { key: 'business:kanjivaram', label: 'Kanjivaram / Kanjeevaram Silks' };
    }
    if (plan.draft.mappedCollectionId) {
      return { key: `collection:${plan.draft.mappedCollectionId}`, label: getCollectionTitle(plan.draft.mappedCollectionId) };
    }

    return { key: '__unmapped__', label: 'Unmapped / No collection' };
  };

  const planItems = useMemo(() => {
    return baserowRows
      .map((row) => ({ row, plan: getRowPlan(row) }))
      .map((item) => ({ ...item, category: getPrimaryUploadCategory(item.row, item.plan) }));
  }, [
    baserowRows,
    shopifyProducts,
    fieldMapping,
    categoryMapping,
    tagsMapping,
    baserowFields,
    imageFieldIds,
    imageSlotMapping,
    shopifyMetafieldMapping,
    shopifyMetafieldDefinitions,
    priceMarkupPercent,
    shopifyCollections,
  ]);

  const categoryOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string; total: number; create: number; update: number; ready: number }>();
    planItems.forEach(({ plan, category }) => {
      const existing = map.get(category.key) || { ...category, total: 0, create: 0, update: 0, ready: 0 };
      existing.total += 1;
      if (plan.action === 'create') existing.create += 1;
      if (plan.action === 'update') existing.update += 1;
      if ((plan.action === 'create' || plan.action === 'update') && plan.draft.imageSyncSummary.filledSlots > 0) existing.ready += 1;
      map.set(category.key, existing);
    });
    return Array.from(map.values()).sort((left, right) => {
      const leftRank = left.key.startsWith('business:') ? 0 : left.key === '__unmapped__' ? 2 : 1;
      const rightRank = right.key.startsWith('business:') ? 0 : right.key === '__unmapped__' ? 2 : 1;
      return leftRank - rightRank || left.label.localeCompare(right.label);
    });
  }, [planItems]);

  useEffect(() => {
    if (categoryOptions.length === 0) return;
    const validCategoryKeys = new Set(categoryOptions.map((option) => option.key));
    const selectedValidKeys = safeImportFilters.selectedCategoryKeys.filter((key) => validCategoryKeys.has(key));
    const nextCategoryKeys = selectedValidKeys.length > 0 ? selectedValidKeys : categoryOptions.map((option) => option.key);
    const selectedChanged =
      nextCategoryKeys.length !== safeImportFilters.selectedCategoryKeys.length ||
      nextCategoryKeys.some((key, index) => key !== safeImportFilters.selectedCategoryKeys[index]);
    if (!selectedChanged) return;
    setFiltersWereReset(true);
    updateSafeImportFilters({ selectedCategoryKeys: nextCategoryKeys });
  }, [categoryOptions, safeImportFilters.selectedCategoryKeys]);

  const selectedCategoryKeys = safeImportFilters.selectedCategoryKeys;
  const selectedImageCounts = safeImportFilters.selectedImageCounts;
  const productSearch = safeImportFilters.productSearch;
  const deselectedRowIds = safeImportFilters.deselectedRowIds;
  const completedRowIds = safeImportFilters.completedRowIds;

  const selectedCategorySet = useMemo(() => new Set(selectedCategoryKeys), [selectedCategoryKeys]);
  const deselectedRowSet = useMemo(() => new Set(deselectedRowIds), [deselectedRowIds]);
  const selectedImageCountSet = useMemo(() => new Set(selectedImageCounts), [selectedImageCounts]);

  const categoryFilteredPlanItems = useMemo(() => {
    return planItems.filter(({ category }) => selectedCategorySet.has(category.key));
  }, [planItems, selectedCategorySet]);

  const imageCompletenessOptions = useMemo(() => {
    return [4, 3, 2, 1, 0].map((count) => ({
      count,
      total: categoryFilteredPlanItems.filter(({ plan }) => plan.draft.imageSyncSummary.filledSlots === count).length,
    }));
  }, [categoryFilteredPlanItems]);

  const searchFilteredPlanItems = useMemo(() => {
    const search = productSearch.toLowerCase().trim();
    return categoryFilteredPlanItems.filter(({ row, plan }) => {
      if (!search) return true;
      return `${plan.draft.title || ''} ${plan.draft.sku || ''} ${row.id}`.toLowerCase().includes(search);
    });
  }, [categoryFilteredPlanItems, productSearch]);

  const visiblePlanItems = useMemo(() => {
    return searchFilteredPlanItems.filter(({ row, plan }) =>
      selectedImageCountSet.has(plan.draft.imageSyncSummary.filledSlots) &&
      (resultFilter === 'all' || getResultFilterGroup(safeImportRunResults.rows[String(row.id)]) === resultFilter)
    );
  }, [searchFilteredPlanItems, selectedImageCountSet, resultFilter, safeImportRunResults.rows]);

  const uploadablePlanItems = useMemo(
    () => visiblePlanItems.filter(({ plan }) =>
      (plan.action === 'create' || plan.action === 'update') &&
      plan.draft.imageSyncSummary.filledSlots > 0
    ),
    [visiblePlanItems]
  );

  const selectedPlanItems = useMemo(
    () => uploadablePlanItems.filter(({ row }) => !deselectedRowSet.has(row.id)),
    [uploadablePlanItems, deselectedRowSet]
  );

  const imageSlotDiagnostics = useMemo(() => {
    return SAREE_IMAGE_SLOTS.map((slot) => {
      const fieldId = imageSlotMapping[slot.key];
      const field = fieldId ? baserowFields.find((candidate) => String(candidate.id) === String(fieldId)) : null;
      return {
        key: slot.key,
        label: slot.label,
        fieldId: fieldId || '',
        fieldName: field?.name || '',
        valid: Boolean(fieldId && field),
      };
    });
  }, [imageSlotMapping, baserowFields]);

  const hasValidImageSlotMapping = imageSlotDiagnostics.every((slot) => slot.valid);

  const rowDiagnostics = useMemo(() => {
    const categoryRowIds = new Set(categoryFilteredPlanItems.map(({ row }) => row.id));
    const searchRowIds = new Set(searchFilteredPlanItems.map(({ row }) => row.id));
    const visibleRowIds = new Set(visiblePlanItems.map(({ row }) => row.id));
    const uploadableRowIds = new Set(uploadablePlanItems.map(({ row }) => row.id));

    return planItems.map(({ row, plan, category }) => {
      let reason = 'Uploadable';
      if (!categoryRowIds.has(row.id)) reason = 'Hidden by category';
      else if (!searchRowIds.has(row.id)) reason = 'Hidden by search';
      else if (!visibleRowIds.has(row.id)) reason = 'Hidden by image/result filter';
      else if (!hasValidImageSlotMapping) reason = 'Stale image mapping';
      else if (plan.action === 'skip') reason = 'Already synced';
      else if (plan.action === 'failed') reason = plan.reasons.join(', ') || 'Missing title/SKU/price';
      else if (plan.draft.imageSyncSummary.filledSlots === 0) reason = 'No mapped images';
      else if (plan.draft.imageSyncSummary.filledSlots < 4) reason = 'Partial images';
      else if (deselectedRowSet.has(row.id)) reason = 'Not selected';
      else if (!uploadableRowIds.has(row.id)) reason = 'Not uploadable';

      return { row, plan, category, reason };
    });
  }, [planItems, categoryFilteredPlanItems, searchFilteredPlanItems, visiblePlanItems, uploadablePlanItems, hasValidImageSlotMapping, deselectedRowSet]);

  const diagnostics = useMemo(() => {
    const validCoreRows = planItems.filter(({ plan }) => plan.draft.title && plan.draft.sku && plan.draft.price && !plan.draft.priceError).length;
    const fourImageRows = planItems.filter(({ plan }) => plan.draft.imageSyncSummary.filledSlots === 4).length;
    const hiddenByCategory = rowDiagnostics.filter((item) => item.reason === 'Hidden by category').length;
    const hiddenByImage = rowDiagnostics.filter((item) => item.reason === 'Hidden by image/result filter').length;
    const hiddenBySearch = rowDiagnostics.filter((item) => item.reason === 'Hidden by search').length;

    return {
      totalRows: baserowRows.length,
      plannedRows: planItems.length,
      validCoreRows,
      validImageSlotMapping: hasValidImageSlotMapping,
      fourImageRows,
      hiddenByCategory,
      hiddenByImage,
      hiddenBySearch,
      uploadableNow: uploadablePlanItems.length,
      selectedUploadable: selectedPlanItems.length,
    };
  }, [baserowRows.length, planItems, rowDiagnostics, hasValidImageSlotMapping, uploadablePlanItems.length, selectedPlanItems.length]);

  const toggleCategory = (categoryKey: string) => {
    const next = selectedCategoryKeys.includes(categoryKey)
      ? selectedCategoryKeys.filter((key) => key !== categoryKey)
      : [...selectedCategoryKeys, categoryKey];
    updateSafeImportFilters({ selectedCategoryKeys: next });
  };

  const setAllCategories = (categoryKeys: string[]) => {
    updateSafeImportFilters({ selectedCategoryKeys: categoryKeys });
  };

  const toggleRowSelection = (rowId: number) => {
    const next = deselectedRowIds.includes(rowId)
      ? deselectedRowIds.filter((id) => id !== rowId)
      : [...deselectedRowIds, rowId];
    updateSafeImportFilters({ deselectedRowIds: next });
  };

  const toggleImageCount = (count: number) => {
    const next = selectedImageCounts.includes(count)
      ? selectedImageCounts.filter((value) => value !== count)
      : [...selectedImageCounts, count].sort((left, right) => right - left);
    updateSafeImportFilters({ selectedImageCounts: next.length > 0 ? next : ALL_IMAGE_COUNTS });
  };

  const showAllImageCounts = () => {
    updateSafeImportFilters({ selectedImageCounts: ALL_IMAGE_COUNTS });
  };

  const resetFilters = () => {
    setFiltersWereReset(false);
    setResultFilter('all');
    updateSafeImportFilters({
      selectedCategoryKeys: categoryOptions.map((option) => option.key),
      selectedImageCounts: ALL_IMAGE_COUNTS,
      productSearch: '',
      deselectedRowIds: [],
    });
  };

  const clearRunResults = () => {
    const next = defaultRunResults();
    setSafeImportRunResults(next);
    persistRunResults(next);
    setResultFilter('all');
  };

  const showAllProducts = () => {
    setResultFilter('all');
    updateSafeImportFilters({
      selectedCategoryKeys: categoryOptions.map((option) => option.key),
      selectedImageCounts: ALL_IMAGE_COUNTS,
      productSearch: '',
    });
  };

  const showFourByFourOnly = () => {
    setResultFilter('all');
    updateSafeImportFilters({
      selectedImageCounts: [4],
      productSearch: '',
    });
  };

  const getProductTableEmptyMessage = () => {
    if (filtersWereReset) return 'Saved filters were stale after the latest scan or mapping change, so category selections were reset.';
    if (planItems.length === 0) return 'No products found from the current Baserow scan.';
    if (!hasValidImageSlotMapping) return 'Image slot mappings are missing or stale. Review the image mapping in Field Mapping.';
    if (selectedCategoryKeys.length === 0) return 'No valid categories selected. Select one or more categories, or use Select all.';
    if (categoryFilteredPlanItems.length === 0) return 'No products found in the selected categories.';
    if (searchFilteredPlanItems.length === 0) return 'Product search removed all matches. Clear search to show category products.';
    if (visiblePlanItems.length === 0) return 'Image filter removed all matches. Use Show all image counts to review products.';
    if (uploadablePlanItems.length === 0) return 'Products are visible, but none have mapped images, so upload is blocked.';
    return 'No products to show for the current filters.';
  };

  const getImageCompletenessLabel = (plan: ProductSyncPlan) => {
    const summary = plan.draft.imageSyncSummary;
    if (summary.filledSlots === summary.totalSlots) return `${summary.filledSlots}/${summary.totalSlots} complete`;
    if (summary.filledSlots > 0) return `${summary.filledSlots}/${summary.totalSlots} syncable`;
    return `0/${summary.totalSlots} no images`;
  };

  const getMissingImageTitle = (plan: ProductSyncPlan) => {
    const missing = plan.draft.imageSyncSummary.missingSlots;
    return missing.length > 0 ? `Missing: ${missing.join(', ')}` : 'All required images are ready';
  };

  const getReviewStatus = (rowId: number, plan: ProductSyncPlan) => {
    const runResult = safeImportRunResults.rows[String(rowId)];
    if (runResult?.status) return runResult.status;
    if (plan.action === 'skip') return 'Already synced';
    if (plan.action === 'failed') return plan.reasons.join(', ') || 'Failed validation';
    if (plan.draft.priceError) return 'Invalid price';
    if (plan.draft.imageSyncSummary.filledSlots === 0) return 'No images';
    if (fieldMapping.category && !plan.draft.mappedCollectionId) return 'Unmapped category';
    if (deselectedRowSet.has(rowId)) return 'Not selected';
    return plan.action;
  };

  const getDiagnosticReason = (rowId: number) =>
    rowDiagnostics.find((item) => item.row.id === rowId)?.reason || 'Uploadable';

  const canUploadPlan = (plan: ProductSyncPlan) =>
    (plan.action === 'create' || plan.action === 'update') &&
    plan.draft.imageSyncSummary.filledSlots > 0;

  const getResultFilterGroup = (result: RowRunResult | undefined) => {
    if (!result) return 'not_processed';
    const status = result.status.toLowerCase();
    if (status.includes('warning')) return 'warnings';
    if (status.includes('failed')) return 'failed';
    if (status.includes('uploaded') || status.includes('updated')) return 'synced';
    return 'not_processed';
  };

  const getTargetRows = () => {
    const activeCreatedRowIds = new Set(
      rollbackLogs
        .filter((log) => log.status === 'active')
        .map((log) => log.rowId)
    );
    const completedRows = new Set(completedRowIds);
    const eligibleRows = selectedPlanItems;
    const unsyncedEligibleRows = eligibleRows
      .filter(({ row, plan }) => plan.action === 'update' || !completedRows.has(row.id))
      .map(({ row }) => row);

    if (syncMode === 'test') return unsyncedEligibleRows.slice(0, testLimit);
    if (syncMode === 'remaining') {
      return eligibleRows
        .filter(({ row, plan }) => {
          if (plan.action === 'update') return true;
          return !completedRows.has(row.id) && !activeCreatedRowIds.has(row.id);
        })
        .map(({ row }) => row);
    }
    return eligibleRows.map(({ row }) => row);
  };

  const markRowCompleted = (rowId: number) => {
    if (completedRowIds.includes(rowId)) return;
    updateSafeImportFilters({ completedRowIds: [...completedRowIds, rowId] });
  };

  const getFilenameFromUrl = (url: string, index: number) => {
    try {
      const parsed = new URL(url);
      const filename = parsed.pathname.split('/').filter(Boolean).pop();
      return filename || `baserow-image-${index + 1}.jpg`;
    } catch {
      return `baserow-image-${index + 1}.jpg`;
    }
  };

  const attachImages = async (productId: string, title: string, imageUrls: string[], existingUrls: string[] = []) => {
    const existing = new Set(existingUrls);
    const missingUrls = Array.from(new Set(imageUrls)).filter((url) => !existing.has(url));
    if (missingUrls.length === 0) return;

    const mediaMutation = `
      mutation productSet($identifier: ProductSetIdentifiers, $input: ProductSetInput!, $synchronous: Boolean) {
        productSet(identifier: $identifier, input: $input, synchronous: $synchronous) {
          product {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `;
    const mediaVariables = {
      identifier: { id: productId },
      synchronous: true,
      input: {
        files: missingUrls.map((url: string, index: number) => ({
          alt: title,
          contentType: 'IMAGE',
          filename: getFilenameFromUrl(url, index),
          originalSource: url,
        })),
      },
    };
    const res = await shopifyRequest(shopifyDomain, shopifyToken, mediaMutation, mediaVariables);
    const errors = res.productSet?.userErrors || [];
    if (errors.length > 0) {
      throw new Error(errors.map((error: any) => error.message).join(', '));
    }
  };

  const deleteProductMedia = async (mediaIds: string[]) => {
    const ids = Array.from(new Set(mediaIds.filter(Boolean)));
    if (ids.length === 0) return;

    const deleteMutation = `
      mutation fileDelete($fileIds: [ID!]!) {
        fileDelete(fileIds: $fileIds) {
          deletedFileIds
          userErrors {
            field
            message
          }
        }
      }
    `;
    let res;
    try {
      res = await shopifyRequest(shopifyDomain, shopifyToken, deleteMutation, { fileIds: ids });
    } catch (error: any) {
      const message = String(error.message || '');
      if (message.includes('Access denied for fileDelete') || message.includes('write_files')) {
        throw new Error('Shopify token is missing write_files scope or the user lacks delete files permission. Enable write_files in the Shopify custom app, reinstall/reauthorize it, then use the new Admin API token before running image replacement.');
      }
      throw error;
    }
    const errors = res.fileDelete?.userErrors || [];
    const blockingErrors = errors.filter((error: any) => {
      const message = String(error.message || '').toLowerCase();
      return !message.includes('not found') && !message.includes('does not exist') && !message.includes('already');
    });
    if (blockingErrors.length > 0) {
      throw new Error(blockingErrors.map((error: any) => error.message).join(', '));
    }
  };

  const replaceProductImages = async (product: any, draft: ProductSyncDraft) => {
    const baserowUrls = Array.from(new Set(draft.imageUrls.filter(Boolean)));
    if (baserowUrls.length === 0) return { skipped: true, uploaded: 0, deleted: 0 };

    const existingMedia =
      product.media?.edges
        ?.map((edge: any) => ({
          id: edge.node.id,
          url: edge.node.image?.url ? String(edge.node.image.url) : '',
        }))
        .filter((media: any) => media.id) || [];

    const existingUrls = existingMedia.map((media: any) => media.url).filter(Boolean);
    await attachImages(product.id, draft.title || product.title || '', baserowUrls, existingUrls);
    const uploaded = baserowUrls.filter((url) => !existingUrls.includes(url)).length;

    return { skipped: false, uploaded, deleted: 0 };
  };

  const assertCanDeleteFilesForImageReplacement = async (targetRows: any[]) => {
    const requiresFileDelete = targetRows.some((row) => {
      const plan = getRowPlan(row);
      return plan.action === 'update' && plan.existingProduct && plan.draft.imageUrls.length > 0;
    });
    if (!requiresFileDelete) return;

    const query = `{
      appInstallation {
        accessScopes {
          handle
        }
      }
    }`;
    const data = await shopifyRequest(shopifyDomain, shopifyToken, query);
    const scopes = new Set((data.appInstallation?.accessScopes || []).map((scope: any) => scope.handle));
    if (!scopes.has('write_files')) {
      throw new Error('Image replacement requires Shopify write_files scope to delete old product images. Enable write_files in the Shopify custom app, reinstall/reauthorize it, then paste the newly generated Admin API token.');
    }
  };

  const addToCollection = async (productId: string, collectionId: string | null) => {
    if (!collectionId) return;

    const collectionMutation = `
      mutation collectionAddProducts($id: ID!, $productIds: [ID!]!) {
        collectionAddProducts(id: $id, productIds: $productIds) {
          userErrors { message }
        }
      }
    `;
    const res = await shopifyRequest(shopifyDomain, shopifyToken, collectionMutation, {
      id: collectionId,
      productIds: [productId]
    });
    const errors = res.collectionAddProducts?.userErrors || [];
    if (errors.length > 0) {
      throw new Error(errors[0].message);
    }
  };

  const setProductMetafields = async (productId: string, metafields: { namespace: string; key: string; type: string; value: string }[]) => {
    const filtered = metafields.filter((metafield) => String(metafield.value || '').trim());
    if (filtered.length === 0) return;
    const metafieldMutation = `
      mutation metafieldsSet($metafields: [MetafieldsSetInput!]!) {
        metafieldsSet(metafields: $metafields) {
          metafields {
            id
            key
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const res = await shopifyRequest(shopifyDomain, shopifyToken, metafieldMutation, {
      metafields: filtered.map((metafield) => {
        const { constraints: _constraints, ...input } = metafield as any;
        return {
          ownerId: productId,
          ...input,
        };
      })
    });
    const errors = res.metafieldsSet?.userErrors || [];
    if (errors.length > 0) {
      const firstError = errors[0];
      const fieldPath = Array.isArray(firstError.field) ? firstError.field.join('.') : firstError.field;
      throw new Error(`Metafield error${fieldPath ? ` at ${fieldPath}` : ''}: ${firstError.message}`);
    }
  };

  const setSpecificationsMetafield = async (productId: string, specifications: string) => {
    await setProductMetafields(productId, [{
      namespace: 'custom',
      key: 'specifications',
      type: 'multi_line_text_field',
      value: specifications,
    }]);
  };

  const setMappedProductMetafields = async (product: any, draft: ProductSyncDraft, rowId: number) => {
    const { allowed, skipped } = filterMetafieldsForProduct(product, draft.mappedMetafields);
    skipped.forEach((reason) => addLog({
      rowId,
      title: draft.title || 'Unknown product',
      status: 'skipped',
      reason,
      shopifyId: product.id,
    }));
    await setProductMetafields(product.id, allowed);
  };

  const markAppCreatedProduct = async (productId: string, rowId: number) => {
    await setProductMetafields(productId, [
      {
        namespace: 'custom',
        key: 'baserow_sync_source',
        type: 'single_line_text_field',
        value: 'jsbaserowtoshopify',
      },
      {
        namespace: 'custom',
        key: 'baserow_row_id',
        type: 'single_line_text_field',
        value: String(rowId),
      },
      {
        namespace: 'custom',
        key: 'baserow_sync_created_at',
        type: 'single_line_text_field',
        value: new Date().toISOString(),
      },
    ]);
  };

  const updateVariantPriceAndSku = async (productId: string, variant: any, draft: ProductSyncDraft) => {
    if (!variant?.id) return;

    const variantMutation = `
      mutation productVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
        productVariantsBulkUpdate(productId: $productId, variants: $variants) {
          product {
            id
          }
          productVariants {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `;
    const variantInput: any = {
      id: variant.id,
      price: draft.price || variant.price || '0.00',
    };
    if (draft.sku) {
      variantInput.inventoryItem = { sku: draft.sku };
    }

    const variantRes = await shopifyRequest(shopifyDomain, shopifyToken, variantMutation, {
      productId,
      variants: [variantInput]
    });
    const variantErrors = variantRes.productVariantsBulkUpdate?.userErrors || [];
    if (variantErrors.length > 0) {
      throw new Error(variantErrors.map((error: any) => error.message).join(', '));
    }
  };

  const createProduct = async (draft: ProductSyncDraft, rowId: number) => {
    const mutation = `
      mutation productCreate($product: ProductCreateInput!) {
        productCreate(product: $product) {
          product {
            id
            variants(first: 1) {
              edges {
                node {
                  id
                  sku
                  price
                }
              }
            }
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const variables = {
      product: {
        title: draft.title || '',
        handle: String(draft.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, ''),
        descriptionHtml: draft.descriptionHtml,
        status: 'DRAFT',
        tags: Array.from(new Set([...draft.tags, 'baserow_sync'])),
      }
    };

    const res = await shopifyRequest(shopifyDomain, shopifyToken, mutation, variables);
    const errors = res.productCreate?.userErrors || [];
    if (errors.length > 0) {
      throw new Error(errors[0].message);
    }

    const productId = res.productCreate.product.id;
    const defaultVariant = res.productCreate.product.variants?.edges?.[0]?.node;
    await updateVariantPriceAndSku(productId, defaultVariant, draft);
    await markAppCreatedProduct(productId, rowId);
    await setSpecificationsMetafield(productId, draft.specifications);
    await setMappedProductMetafields(res.productCreate.product, draft, rowId);
    await attachImages(productId, draft.title || '', draft.imageUrls);
    await addToCollection(productId, draft.mappedCollectionId);

    return productId;
  };

  const updateProduct = async (product: any, draft: ProductSyncDraft, rowId: number) => {
    const mutation = `
      mutation productUpdate($input: ProductInput!) {
        productUpdate(input: $input) {
          product {
            id
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const variables = {
      input: {
        id: product.id,
        title: draft.title || product.title,
        descriptionHtml: draft.descriptionHtml,
        tags: draft.tags,
      }
    };

    const res = await shopifyRequest(shopifyDomain, shopifyToken, mutation, variables);
    const errors = res.productUpdate?.userErrors || [];
    if (errors.length > 0) {
      throw new Error(errors[0].message);
    }

    const variant = getPrimaryVariant(product, draft.sku);
    await updateVariantPriceAndSku(product.id, variant, draft);

    await setSpecificationsMetafield(product.id, draft.specifications);
    await setMappedProductMetafields(product, draft, rowId);

    await replaceProductImages(product, draft);

    const existingCollectionIds = product.collections?.edges?.map((edge: any) => edge.node.id) || [];
    if (draft.mappedCollectionId && !existingCollectionIds.includes(draft.mappedCollectionId)) {
      await addToCollection(product.id, draft.mappedCollectionId);
    }

    return product.id;
  };

  const fetchShopifyProductById = async (productId: string) => {
    const query = `
      query ProductForVerification($id: ID!) {
        product(id: $id) {
          id
          title
          handle
          descriptionHtml
          tags
          category {
            id
            name
            fullName
          }
          collections(first: 100) {
            edges {
              node {
                id
                title
              }
            }
          }
          media(first: 100) {
            edges {
              node {
                id
                ... on MediaImage {
                  image {
                    url
                  }
                }
              }
            }
          }
          metafields(first: 100, namespace: "custom") {
            edges {
              node {
                namespace
                key
                value
                type
              }
            }
          }
          variants(first: 100) {
            edges {
              node {
                id
                sku
                price
              }
            }
          }
        }
      }
    `;
    const data = await shopifyRequest(shopifyDomain, shopifyToken, query, { id: productId });
    return data.product || null;
  };

  const verifySyncedProduct = async (productId: string, draft: ProductSyncDraft) => {
    let lastWarnings: string[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const product = await fetchShopifyProductById(productId);
      const mismatches = validateProductSyncResult(product, draft);
      const { critical, warnings } = splitVerificationMismatches(mismatches);
      if (critical.length > 0) {
        throw new Error(`Post-sync verification mismatch: ${critical.join(', ')}`);
      }
      if (warnings.length === 0) return { product, warnings: [] };
      lastWarnings = warnings;
      await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 1200 : 2500));
    }
    return { product: await fetchShopifyProductById(productId), warnings: lastWarnings };
  };

  const testBaserowAuditWrite = async (fields: any[], row: any) => {
    const requiredAuditIds = ['8253903', '8253902', '8253905', '8253906'];
    const existingFieldIds = new Set(fields.map((field: any) => String(field.id)));
    const missing = requiredAuditIds.filter((id) => !existingFieldIds.has(id));
    if (missing.length > 0) {
      throw new Error(`Missing fixed Baserow audit fields: ${missing.map((id) => `field_${id}`).join(', ')}`);
    }
    if (!row?.id) return;

    const body = requiredAuditIds.reduce((acc: Record<string, unknown>, id) => {
      acc[`field_${id}`] = row[`field_${id}`] ?? '';
      return acc;
    }, {});
    await baserowRequest(baserowToken, `/database/rows/table/${baserowTableId}/${row.id}/`, 'PATCH', body);
  };

  const runPreflight = async (rows: any[] = getTargetRows()) => {
    setPreflightRunning(true);
    const checks: PreflightCheck[] = [];
    const addCheck = (check: PreflightCheck) => {
      checks.push(check);
      setPreflightChecks([...checks]);
    };

    try {
      addCheck({
        key: 'selection',
        label: 'Selected upload scope',
        detail: `${selectedCategoryKeys.length} categories, ${selectedPlanItems.length} products selected, ${rows.length} in this run.`,
        level: rows.length > 0 ? 'ok' : 'error',
      });

      const partialSelected = selectedPlanItems.filter(({ plan }) =>
        plan.draft.imageSyncSummary.filledSlots > 0 && plan.draft.imageSyncSummary.filledSlots < 4
      ).length;
      const zeroImageVisible = visiblePlanItems.filter(({ plan }) => plan.draft.imageSyncSummary.filledSlots === 0).length;
      addCheck({
        key: 'images',
        label: 'Image availability',
        detail: partialSelected === 0
          ? `Selected rows have complete images where required. ${zeroImageVisible} visible rows have 0/4 images and remain blocked.`
          : `${partialSelected} selected rows have partial images and will sync only available mapped images. ${zeroImageVisible} visible rows have 0/4 images and remain blocked.`,
        level: partialSelected > 0 ? 'warning' : 'ok',
      });

      const requiredMappings = ['title', 'sku', 'price'];
      const missingMappings = requiredMappings.filter((key) => !fieldMapping[key]);
      addCheck({
        key: 'requiredMappings',
        label: 'Required field mappings',
        detail: missingMappings.length === 0 ? 'Title, SKU/code, and price are mapped.' : `Missing mappings: ${missingMappings.join(', ')}`,
        level: missingMappings.length === 0 ? 'ok' : 'error',
      });

      const shopifyIdFieldId = fieldMapping.syncShopifyId || '8268803';
      const shopifyIdField = baserowFields.find((field) => String(field.id) === String(shopifyIdFieldId));
      addCheck({
        key: 'shopifyId',
        label: 'Shopify ID write-back',
        detail: shopifyIdField ? `Writing Shopify ID to ${shopifyIdField.name} (field_${shopifyIdField.id}).` : `Fallback Shopify ID field field_${shopifyIdFieldId} was not found.`,
        level: shopifyIdField ? 'ok' : 'warning',
      });

      const suspiciousSuitMappings = rows.filter((row) => {
        const plan = getRowPlan(row);
        return /^Suit\s*\//i.test(String(plan.draft.categoryRaw || '')) &&
          plan.draft.mappedCollectionId &&
          /saree|saris|lehenga/i.test(getCollectionTitle(plan.draft.mappedCollectionId));
      });
      addCheck({
        key: 'category',
        label: 'Category mapping',
        detail: suspiciousSuitMappings.length === 0 ? 'No selected suit rows are mapped to saree collections.' : `${suspiciousSuitMappings.length} selected suit rows look mapped to saree collections.`,
        level: suspiciousSuitMappings.length === 0 ? 'ok' : 'warning',
      });

      const shopifyData = await shopifyRequest(shopifyDomain, shopifyToken, `{
        shop { name }
        appInstallation { accessScopes { handle } }
      }`);
      const scopes = new Set((shopifyData.appInstallation?.accessScopes || []).map((scope: any) => scope.handle));
      const missingScopes = ['read_products', 'write_products', 'read_files', 'write_files'].filter((scope) => !scopes.has(scope));
      addCheck({
        key: 'shopifyScopes',
        label: 'Shopify permissions',
        detail: missingScopes.length === 0 ? 'Product and file scopes are active.' : `Missing scopes: ${missingScopes.join(', ')}`,
        level: missingScopes.length === 0 ? 'ok' : 'error',
      });

      addCheck({
        key: 'shopifyScan',
        label: 'Shopify scan data',
        detail: `${shopifyProducts.length} products, ${shopifyCollections.length} collections, ${shopifyMetafieldDefinitions.length} metafield definitions loaded.`,
        level: shopifyProducts.length > 0 && shopifyCollections.length > 0 ? 'ok' : 'warning',
      });

      const fields = await baserowRequest(baserowToken, `/database/fields/table/${baserowTableId}/`);
      const rowsRes = await baserowRequest(baserowToken, `/database/rows/table/${baserowTableId}/?size=1`);
      await testBaserowAuditWrite(fields, rowsRes.results?.[0]);
      addCheck({
        key: 'baserowAudit',
        label: 'Baserow audit write-back',
        detail: 'Fixed status, error, created date, and last modified fields exist and accepted a safe write test.',
        level: 'ok',
      });

      const hasErrors = checks.some((check) => check.level === 'error');
      setPreflightPassed(!hasErrors);
      if (hasErrors) throw new Error('Preflight checks found blocking errors.');
      return checks;
    } catch (error: any) {
      const message = error.message || 'Preflight failed';
      if (!checks.some((check) => check.level === 'error')) {
        addCheck({ key: 'preflightError', label: 'Preflight failed', detail: message, level: 'error' });
      }
      setPreflightPassed(false);
      throw error;
    } finally {
      setPreflightRunning(false);
    }
  };

  const classifySyncError = (message: string) => {
    const text = String(message || 'Sync failed');
    const lower = text.toLowerCase();
    if (lower.includes('invalid price') || lower.includes('invalid money')) return `Invalid price: ${text}`;
    if (lower.includes('missing') && lower.includes('image')) return `Missing images: ${text}`;
    if (lower.includes('scope') || lower.includes('access denied')) return `Missing Shopify permission: ${text}`;
    if (lower.includes('owner subtype') || lower.includes('constraint')) return `Metafield constraint error: ${text}`;
    if (lower.includes('verification mismatch')) return text;
    if (lower.includes('baserow')) return `Baserow write-back failed: ${text}`;
    return text;
  };

  const executeImport = async () => {
    const targetRows = getTargetRows();
    if (targetRows.length === 0) {
      toast.error('No eligible products found for the selected sync mode.');
      return;
    }

    try {
      await runPreflight(targetRows);
    } catch (error: any) {
      toast.error(error.message || 'Preflight failed. Fix blocking checks before syncing.', {
        duration: 5000,
        style: { maxWidth: '520px' },
      });
      return;
    }

    if (syncMode === 'all') {
      const confirmed = window.confirm(`This will sync all ${targetRows.length} eligible products. Run a test batch first unless you already verified the setup. Continue?`);
      if (!confirmed) return;
    }

    setIsRunning(true);
    setRunState('running');
    stopRef.current = false;
    const localStats = { created: 0, updated: 0, skipped: 0, failed: 0, deleted: 0 };
    setStats(localStats);
    setProgress(0);
    const startedAt = new Date().toLocaleString();
    const nextRunResults: SafeImportRunResults = {
      ...defaultRunResults(),
      status: 'running',
      mode: syncMode,
      startedAt,
      processed: 0,
      total: targetRows.length,
    };
    setSafeImportRunResults(nextRunResults);
    persistRunResults(nextRunResults);
    const processedRowIds = new Set<number>();

    for (let i = 0; i < targetRows.length; i++) {
      if (stopRef.current) break;

      const row = targetRows[i];
      const plan = getRowPlan(row);
      const title = plan.draft.title || `Row ${row.id}`;
      setRowRunResult({
        rowId: row.id,
        status: 'Syncing',
        reason: 'In progress',
        timestamp: new Date().toLocaleString(),
      });

      try {
        if (plan.action === 'failed') {
          localStats.failed++;
          const reason = plan.reasons.join(', ');
          addLog({ rowId: row.id, title, status: 'failed', reason });
          await syncToBaserow(row.id, 'Failed', '', reason);
          setRowRunResult({ rowId: row.id, status: 'Failed', reason, timestamp: new Date().toLocaleString() });
        } else if (plan.action === 'skip') {
          localStats.skipped++;
          const productUrl = plan.existingProduct ? getProductUrl(plan.existingProduct.id) : '';
          addLog({
            rowId: row.id,
            title,
            status: 'skipped',
            reason: 'Already in sync',
            shopifyId: plan.existingProduct?.id,
            url: productUrl
          });
          await syncToBaserow(row.id, 'Skipped - Already in sync', productUrl, '', plan.existingProduct?.id || '');
          setRowRunResult({ rowId: row.id, status: 'Skipped', reason: 'Already in sync', shopifyId: plan.existingProduct?.id, url: productUrl, timestamp: new Date().toLocaleString() });
        } else if (plan.action === 'update' && plan.existingProduct) {
          const productId = await updateProduct(plan.existingProduct, plan.draft, row.id);
          const verification = await verifySyncedProduct(productId, plan.draft);
          const productUrl = getProductUrl(productId);
          const imageMsg = getImageSyncPreviewMessage(plan.draft.imageSyncSummary);
          const warningMsg = verification.warnings.length > 0 ? ` | Warnings: ${verification.warnings.join(', ')}` : '';
          const status = verification.warnings.length > 0 ? 'Updated - Verified with warnings' : 'Updated - Verified';
          localStats.updated++;
          addLog({
            rowId: row.id,
            title,
            status: 'success',
            reason: `${status} ${plan.reasons.join(', ')} | ${imageMsg}${warningMsg}`,
            shopifyId: productId,
            url: productUrl
          });
          await syncToBaserow(row.id, status, productUrl, verification.warnings.join(', '), productId);
          setRowRunResult({ rowId: row.id, status, reason: verification.warnings.join(', ') || plan.reasons.join(', '), shopifyId: productId, url: productUrl, timestamp: new Date().toLocaleString() });
          markRowCompleted(row.id);
        } else {
          const productId = await createProduct(plan.draft, row.id);
          const verification = await verifySyncedProduct(productId, plan.draft);
          const productUrl = getProductUrl(productId);
          const warningMsg = verification.warnings.length > 0 ? ` | Warnings: ${verification.warnings.join(', ')}` : '';
          const status = verification.warnings.length > 0 ? 'Uploaded - Verified with warnings' : 'Uploaded - Verified';
          localStats.created++;
          addRollbackLog({
            rowId: row.id,
            title,
            shopifyId: productId,
            url: productUrl,
            createdAt: new Date().toISOString(),
            status: 'active',
          });
          addLog({
            rowId: row.id,
            title,
            status: 'success',
            reason: `${status}${warningMsg}`,
            shopifyId: productId,
            url: productUrl
          });
          await syncToBaserow(row.id, status, productUrl, verification.warnings.join(', '), productId);
          setRowRunResult({ rowId: row.id, status, reason: verification.warnings.join(', ') || 'Created', shopifyId: productId, url: productUrl, timestamp: new Date().toLocaleString() });
          markRowCompleted(row.id);
        }
      } catch (error: any) {
        localStats.failed++;
        const reason = classifySyncError(error.message || 'Sync failed');
        addLog({
          rowId: row.id,
          title,
          status: 'failed',
          reason
        });
        setRowRunResult({ rowId: row.id, status: 'Failed', reason, timestamp: new Date().toLocaleString() });
        try {
          await syncToBaserow(row.id, 'Failed', '', reason, plan.existingProduct?.id || '');
        } catch (writeError: any) {
          addLog({
            rowId: row.id,
            title,
            status: 'failed',
            reason: `Baserow write-back failed: ${writeError.message || writeError}`,
          });
        }
      } finally {
        processedRowIds.add(row.id);
        setStats({ ...localStats });
        const processed = processedRowIds.size;
        updateRunResults({
          processed,
          total: targetRows.length,
          created: localStats.created,
          updated: localStats.updated,
          skipped: localStats.skipped,
          failed: localStats.failed,
        });
        setProgress(Math.round((processed / targetRows.length) * 100));
        await new Promise(r => setTimeout(r, 600));
      }
    }

    const stopped = stopRef.current;
    if (stopped) {
      targetRows
        .filter((row) => !processedRowIds.has(row.id))
        .forEach((row) => setRowRunResult({
          rowId: row.id,
          status: 'Stopped before sync',
          reason: 'Run stopped before this row started',
          timestamp: new Date().toLocaleString(),
        }));
    }

    const endedAt = new Date().toLocaleString();
    updateRunResults({
      status: stopped ? 'stopped' : 'completed',
      endedAt,
      processed: processedRowIds.size,
      total: targetRows.length,
      created: localStats.created,
      updated: localStats.updated,
      skipped: localStats.skipped,
      failed: localStats.failed,
    });
    setRunState(stopped ? 'stopped' : 'completed');
    setIsRunning(false);
    if (stopped) {
      toast(`Stopped after ${processedRowIds.size} of ${targetRows.length} products.`);
    } else {
      toast.success(syncMode === 'test' ? `Test batch completed for ${targetRows.length} products.` : `Sync completed for ${targetRows.length} products.`);
    }
  };

  const deleteProduct = async (productId: string) => {
    const mutation = `
      mutation productDelete($input: ProductDeleteInput!) {
        productDelete(input: $input) {
          deletedProductId
          userErrors {
            field
            message
          }
        }
      }
    `;
    const res = await shopifyRequest(shopifyDomain, shopifyToken, mutation, {
      input: { id: productId }
    });
    const errors = res.productDelete?.userErrors || [];
    if (errors.length > 0) throw new Error(errors[0].message);
  };

  const rollbackCreatedProducts = async () => {
    const activeLogs = rollbackLogs.filter((log) => log.status === 'active');
    if (activeLogs.length === 0) {
      toast.error('No app-created products are available for rollback.');
      return;
    }

    const confirmed = window.confirm(`Delete ${activeLogs.length} Shopify products created by this app? Existing pre-sync products are not included.`);
    if (!confirmed) return;

    setRollbackRunning(true);
    let deleted = 0;
    let failed = 0;
    for (const log of activeLogs) {
      try {
        await deleteProduct(log.shopifyId);
        updateRollbackLog(log.shopifyId, { status: 'deleted' });
        addLog({ rowId: log.rowId, title: log.title, status: 'skipped', reason: 'Rollback deleted app-created product', shopifyId: log.shopifyId });
        deleted++;
      } catch (error: any) {
        updateRollbackLog(log.shopifyId, { status: 'failed' });
        addLog({ rowId: log.rowId, title: log.title, status: 'failed', reason: `Rollback failed: ${error.message}`, shopifyId: log.shopifyId });
        failed++;
      }
      setStats((current) => ({ ...current, deleted }));
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    setRollbackRunning(false);
    if (failed > 0) toast.error(`Rollback completed with ${failed} failures.`);
    else toast.success(`Rollback deleted ${deleted} app-created products.`);
  };

  const getReadableTimestamp = () => new Date().toLocaleString();

  const syncToBaserow = async (rowId: number, status: string, url: string, errorMsg: string = '', shopifyId: string = '') => {
    const statusField = fieldMapping['syncStatus'];
    const shopifyIdField = fieldMapping['syncShopifyId'] || '8268803';
    const urlField = fieldMapping['syncUrl'];
    const errorField = fieldMapping['syncError'];

    const isFailure = status === 'Failed';
    const hasWarning = status.includes('warnings');
    const timestamp = getReadableTimestamp();
    const updateBody: any = {};
    updateBody.field_8253903 = status;
    updateBody.field_8253902 = isFailure || hasWarning ? errorMsg : '';
    updateBody.field_8253906 = timestamp;
    if (status.startsWith('Uploaded')) updateBody.field_8253905 = timestamp;

    if (statusField) updateBody[`field_${statusField}`] = status;
    if (shopifyId || isFailure) updateBody[`field_${shopifyIdField}`] = shopifyId;
    if (urlField && url) updateBody[`field_${urlField}`] = url;
    if (errorField) updateBody[`field_${errorField}`] = isFailure || hasWarning ? errorMsg : '';

    if (Object.keys(updateBody).length > 0) {
      await baserowRequest(baserowToken, `/database/rows/table/${baserowTableId}/${rowId}/`, 'PATCH', updateBody);
    }
  };

  const handleStop = () => {
    stopRef.current = true;
    setRunState('stopping');
    updateRunResults({ status: 'stopping' });
  };

  const targetRows = getTargetRows();
  const activeRollbackCount = rollbackLogs.filter((log) => log.status === 'active').length;
  const selectedProductCount = selectedPlanItems.length;
  const processedCount = safeImportRunResults.processed;
  const runTotalCount = safeImportRunResults.total;
  const filteredCategoryOptions = categoryOptions.filter((option) =>
    option.label.toLowerCase().includes(categorySearch.toLowerCase().trim())
  );
  const selectedCreateCount = selectedPlanItems.filter(({ plan }) => plan.action === 'create').length;
  const selectedUpdateCount = selectedPlanItems.filter(({ plan }) => plan.action === 'update').length;
  const visibleProductCount = visiblePlanItems.length;
  const uploadableProductCount = uploadablePlanItems.length;
  const modeOptions: { value: SyncMode; title: string; description: string }[] = [
    {
      value: 'test',
      title: `Test first ${testLimit}`,
      description: 'Sync a small controlled batch before touching the full catalog.',
    },
    {
      value: 'remaining',
      title: 'Remaining eligible',
      description: 'Continue after the test while avoiding rows already completed by this app.',
    },
    {
      value: 'all',
      title: 'All eligible',
      description: 'Sync every create/update row after final review and confirmation.',
    },
  ];

  return (
    <div className="flex flex-col h-full bg-slate-50">
      <header className="h-auto py-6 sm:h-16 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-lg font-bold text-slate-800">Execution & Logs</h2>
          <p className="text-xs text-slate-500 hidden sm:block">Safely executing sync and writing back to Baserow.</p>
        </div>
        <div className="flex gap-3">
          {isRunning ? (
            <button onClick={handleStop} className="px-4 py-2 sm:px-6 sm:py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md shadow-sm transition-colors">
              {runState === 'stopping' ? 'Stopping...' : 'Stop'}
            </button>
          ) : (
            <button 
              onClick={executeImport} 
              disabled={targetRows.length === 0 || preflightRunning}
              className="px-4 py-2 sm:px-6 sm:py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 shadow-sm disabled:bg-slate-400 transition-colors flex items-center gap-2"
            >
              <PlayCircle className="w-4 h-4 hidden sm:block"/>
              <span>{syncMode === 'test' ? `Run Test (${targetRows.length})` : `Start (${targetRows.length})`}</span>
            </button>
          )}
          <button
            onClick={rollbackCreatedProducts}
            disabled={isRunning || rollbackRunning || rollbackLogs.filter((log) => log.status === 'active').length === 0}
            className="px-4 py-2 sm:px-6 sm:py-2 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-md shadow-sm disabled:opacity-40 transition-colors flex items-center gap-2"
            title="Delete only products created by this app"
          >
            <Trash2 className="w-4 h-4 hidden sm:block" />
            {rollbackRunning ? 'Deleting...' : 'Rollback Created'}
          </button>
        </div>
      </header>
      
      <div className="p-4 sm:p-8 flex-1 flex flex-col min-h-0">
        <div className="mb-6 bg-white border border-slate-200 rounded-xl shadow-sm p-4 shrink-0">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Safe Import Diagnostics</h3>
              <p className="text-xs text-slate-500 mt-1">This shows exactly where rows are being filtered before upload.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={isRunning} onClick={resetFilters} className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Reset all Safe Import filters</button>
              <button type="button" disabled={isRunning} onClick={clearRunResults} className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Clear previous run results</button>
              <button type="button" disabled={isRunning} onClick={showAllProducts} className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Show all products</button>
              <button type="button" disabled={isRunning} onClick={showFourByFourOnly} className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Show 4/4 only</button>
              <button type="button" disabled={isRunning} onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Review image mapping</button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
            {[
              ['Baserow rows', diagnostics.totalRows],
              ['Plan rows', diagnostics.plannedRows],
              ['Title/SKU/Price', diagnostics.validCoreRows],
              ['4/4 images', diagnostics.fourImageRows],
              ['Hidden category', diagnostics.hiddenByCategory],
              ['Hidden image/filter', diagnostics.hiddenByImage],
              ['Hidden search', diagnostics.hiddenBySearch],
              ['Uploadable now', diagnostics.uploadableNow],
            ].map(([label, value]) => (
              <div key={String(label)} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-[10px] uppercase tracking-widest font-bold text-slate-500">{label}</div>
                <div className="text-sm font-bold text-slate-800">{value}</div>
              </div>
            ))}
          </div>
          <div className={`mt-4 rounded-lg border p-3 ${hasValidImageSlotMapping ? 'border-emerald-200 bg-emerald-50' : 'border-red-200 bg-red-50'}`}>
            <div className={`text-xs font-bold uppercase tracking-widest ${hasValidImageSlotMapping ? 'text-emerald-800' : 'text-red-800'}`}>
              Image Slot Mapping {hasValidImageSlotMapping ? 'Valid' : 'Needs Review'}
            </div>
            <div className="mt-2 grid grid-cols-1 md:grid-cols-4 gap-2">
              {imageSlotDiagnostics.map((slot) => (
                <div key={slot.key} className="text-xs rounded-md bg-white/70 border border-white px-2 py-2">
                  <div className="font-bold text-slate-700">{slot.label}</div>
                  <div className={slot.valid ? 'text-emerald-700' : 'text-red-700'}>
                    {slot.valid ? `${slot.fieldName} (field_${slot.fieldId})` : slot.fieldId ? `Stale field_${slot.fieldId}` : 'Not mapped'}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="mb-6 bg-white border border-slate-200 rounded-xl shadow-sm p-4 shrink-0">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Preflight Check</h3>
              <p className="text-xs text-slate-500 mt-1">
                Validates Shopify scopes, Baserow audit write-back, mappings, selected products, four-image readiness, and category risks before sync.
              </p>
            </div>
            <button
              type="button"
              onClick={() => runPreflight().then(() => toast.success('Preflight passed')).catch((error) => toast.error(error.message || 'Preflight failed'))}
              disabled={preflightRunning || isRunning}
              className="px-4 py-2 text-xs font-semibold rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-50 inline-flex items-center justify-center gap-2"
            >
              {preflightRunning ? 'Checking...' : preflightPassed ? 'Recheck Preflight' : 'Run Preflight'}
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
            {(preflightChecks.length > 0 ? preflightChecks : [
              { key: 'pending', label: 'Not checked yet', detail: 'Run preflight before starting import.', level: 'pending' as PreflightLevel },
            ]).map((check) => (
              <div
                key={check.key}
                className={`rounded-lg border p-3 ${
                  check.level === 'ok' ? 'border-emerald-200 bg-emerald-50' :
                  check.level === 'warning' ? 'border-amber-200 bg-amber-50' :
                  check.level === 'error' ? 'border-red-200 bg-red-50' :
                  'border-slate-200 bg-slate-50'
                }`}
              >
                <div className={`text-xs font-bold flex items-center gap-2 ${
                  check.level === 'ok' ? 'text-emerald-800' :
                  check.level === 'warning' ? 'text-amber-800' :
                  check.level === 'error' ? 'text-red-800' :
                  'text-slate-600'
                }`}>
                  {check.level === 'ok' ? <CheckCircle className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
                  {check.label}
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-5">{check.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mb-6 bg-white border border-slate-200 rounded-xl shadow-sm p-4 shrink-0">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Category & Product Selection</h3>
              <p className="text-xs text-slate-500 mt-1">
                {selectedCategoryKeys.length} categories selected, {visibleProductCount} visible, {uploadableProductCount} uploadable with images, {selectedProductCount} selected ({selectedCreateCount} create / {selectedUpdateCount} update).
              </p>
            </div>
            <label className="text-xs font-semibold text-slate-600 flex items-center gap-2">
              Price markup %
              <input
                type="number"
                min={-100}
                max={1000}
                step={0.5}
                value={priceMarkupPercent}
                disabled={isRunning}
                onChange={(event) => setCredentials({ priceMarkupPercent: event.target.value || '0' })}
                className="w-24 px-2 py-1.5 border border-slate-300 rounded-md text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
          </div>

          <div className="mt-4 grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-4">
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Upload Categories</p>
                <div className="flex gap-2 text-[10px] font-bold">
                  <button type="button" disabled={isRunning} onClick={() => setAllCategories(categoryOptions.map((option) => option.key))} className="text-blue-600 hover:text-blue-700 disabled:opacity-50">Select all</button>
                  <button type="button" disabled={isRunning} onClick={() => setAllCategories([])} className="text-slate-500 hover:text-slate-700 disabled:opacity-50">Clear</button>
                </div>
              </div>
              <input
                type="search"
                value={categorySearch}
                disabled={isRunning}
                onChange={(event) => setCategorySearch(event.target.value)}
                placeholder="Search categories"
                className="mb-3 w-full px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <div className="max-h-72 overflow-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                {filteredCategoryOptions.map((option) => (
                  <label key={option.key} className="flex items-start gap-3 p-3 hover:bg-slate-50 text-sm">
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={selectedCategoryKeys.includes(option.key)}
                      onChange={() => toggleCategory(option.key)}
                      className="mt-1"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold text-slate-800 truncate">{option.label}</span>
                      <span className="block text-xs text-slate-500">{option.total} products | {option.ready} with images | {option.create} create / {option.update} update</span>
                    </span>
                  </label>
                ))}
                {filteredCategoryOptions.length === 0 && (
                  <div className="p-3 text-xs text-slate-500">No matching categories.</div>
                )}
              </div>
            </div>

            <div className="xl:col-span-8">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-2">
                <p className="text-[10px] font-bold uppercase tracking-widest text-slate-500">Products in Selected Categories</p>
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={showAllImageCounts}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Show all image counts
                  </button>
                  {productSearch && (
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => updateSafeImportFilters({ productSearch: '' })}
                      className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Clear search
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isRunning}
                    onClick={resetFilters}
                    className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Reset filters
                  </button>
                  <input
                    type="search"
                    value={productSearch}
                    disabled={isRunning}
                    onChange={(event) => updateSafeImportFilters({ productSearch: event.target.value })}
                    placeholder="Search title, SKU, or row"
                    className="w-full sm:w-64 px-3 py-2 border border-slate-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
              <div className="mb-3 grid grid-cols-2 sm:grid-cols-5 gap-2">
                {imageCompletenessOptions.map((option) => (
                  <button
                    key={option.count}
                    type="button"
                    disabled={isRunning}
                    onClick={() => toggleImageCount(option.count)}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                      selectedImageCounts.includes(option.count)
                        ? 'border-blue-500 bg-blue-50 text-blue-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                    } disabled:opacity-50`}
                    title={option.count === 0 ? 'Rows with no mapped images are visible but blocked from upload' : 'Products with one or more mapped images can upload available images'}
                  >
                    <span className="block text-xs font-bold">{option.count}/4 images</span>
                    <span className="block text-[10px] text-slate-500">{option.total} products</span>
                  </button>
                ))}
              </div>
              <div className="mb-3 flex flex-wrap gap-2">
                {[
                  ['all', 'All'],
                  ['synced', 'Synced'],
                  ['failed', 'Failed'],
                  ['warnings', 'Warnings'],
                  ['not_processed', 'Not processed'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    disabled={isRunning}
                    onClick={() => setResultFilter(value as typeof resultFilter)}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold ${
                      resultFilter === value ? 'border-blue-500 bg-blue-50 text-blue-900' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    } disabled:opacity-50`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="mb-3 grid grid-cols-2 lg:grid-cols-5 gap-2">
                {[
                  ['Categories', selectedCategoryKeys.length],
                  ['In categories', categoryFilteredPlanItems.length],
                  ['Visible', visibleProductCount],
                  ['Uploadable images', uploadableProductCount],
                  ['Selected', selectedProductCount],
                ].map(([label, value]) => (
                  <div key={String(label)} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                    <div className="text-[10px] uppercase tracking-widest font-bold text-slate-500">{label}</div>
                    <div className="text-sm font-bold text-slate-800">{value}</div>
                  </div>
                ))}
              </div>
              <div className="max-h-72 overflow-auto border border-slate-200 rounded-lg">
                <div className="min-w-[900px]">
                  <div className="grid grid-cols-12 gap-3 bg-slate-50 p-2 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                    <div className="col-span-1">Use</div>
                    <div className="col-span-1">Row</div>
                    <div className="col-span-3">Product</div>
                    <div className="col-span-2">Category</div>
                    <div className="col-span-1">Images</div>
                    <div className="col-span-1">Status</div>
                    <div className="col-span-1">Reason</div>
                    <div className="col-span-1 text-right">Base</div>
                    <div className="col-span-1 text-right">Upload</div>
                  </div>
                  {visiblePlanItems.map(({ row, plan, category }) => {
                    const uploadable = canUploadPlan(plan);
                    const selected = uploadable && !deselectedRowSet.has(row.id);
                    const categoryLabel = category.label;
                    const reviewStatus = getReviewStatus(row.id, plan);
                    const diagnosticReason = getDiagnosticReason(row.id);
                    return (
                      <label
                        key={row.id}
                        className={`grid grid-cols-12 gap-3 p-2 text-xs border-b border-slate-100 items-center ${
                          selected ? 'bg-white' : uploadable ? 'bg-slate-50 text-slate-400' : 'bg-amber-50 text-amber-900'
                        }`}
                        title={!uploadable ? reviewStatus : undefined}
                      >
                        <div className="col-span-1">
                          <input
                            type="checkbox"
                            disabled={isRunning || !uploadable}
                            checked={selected}
                            onChange={() => toggleRowSelection(row.id)}
                            title={!uploadable ? reviewStatus : undefined}
                          />
                        </div>
                        <div className="col-span-1 font-mono">{row.id}</div>
                        <div className="col-span-3 min-w-0">
                          <div className="font-semibold truncate" title={plan.draft.title || ''}>{plan.draft.title || 'Untitled'}</div>
                          <div className="text-[10px] text-slate-500 truncate">{plan.draft.sku || '-'}</div>
                        </div>
                        <div className="col-span-2 truncate" title={categoryLabel}>{categoryLabel}</div>
                        <div className={`col-span-1 font-bold text-[10px] ${plan.draft.imageSyncSummary.filledSlots === 4 ? 'text-emerald-600' : plan.draft.imageSyncSummary.filledSlots > 0 ? 'text-blue-700' : 'text-amber-700'}`} title={getMissingImageTitle(plan)}>
                          {getImageCompletenessLabel(plan)}
                        </div>
                        <div className="col-span-1 uppercase font-bold text-[10px]" title={reviewStatus}>{reviewStatus}</div>
                        <div className="col-span-1 truncate text-[10px] text-slate-500" title={diagnosticReason}>{diagnosticReason}</div>
                        <div className="col-span-1 text-right font-mono">{plan.draft.basePrice || '-'}</div>
                        <div className="col-span-1 text-right font-mono">{plan.draft.price || '-'}{Number(plan.draft.priceMarkupPercent) !== 0 ? ` (+${plan.draft.priceMarkupPercent}%)` : ''}</div>
                      </label>
                    );
                  })}
                  {visiblePlanItems.length === 0 && (
                    <div className="p-4 text-sm text-slate-500">{getProductTableEmptyMessage()}</div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="mb-6 bg-white border border-slate-200 rounded-xl shadow-sm p-4 shrink-0">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Sync Run Mode</h3>
              <p className="text-xs text-slate-500 mt-1">
                Selected mode will process {targetRows.length} eligible products. Rollback history has {activeRollbackCount} app-created products available.
              </p>
            </div>
            <label className="text-xs font-semibold text-slate-600 flex items-center gap-2">
              Test size
              <input
                type="number"
                min={1}
                max={100}
                value={testLimit}
                disabled={isRunning}
                onChange={(event) => {
                  setTestLimit(Math.max(1, Math.min(100, Number(event.target.value) || 10)));
                  setProgress(0);
                }}
                className="w-20 px-2 py-1.5 border border-slate-300 rounded-md text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </label>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-4">
            {modeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                disabled={isRunning}
                onClick={() => {
                  setSyncMode(option.value);
                  setProgress(0);
                }}
                className={`text-left rounded-lg border p-3 transition-colors ${
                  syncMode === option.value
                    ? 'border-blue-500 bg-blue-50 text-blue-950'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                } disabled:opacity-60`}
              >
                <span className="block text-sm font-bold">{option.title}</span>
                <span className="block text-xs mt-1 leading-5">{option.description}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mb-8 shrink-0">
          <div className="flex justify-between text-xs mb-2 font-bold text-slate-500 uppercase">
            <span>Overall Progress</span>
            <span>{processedCount}/{runTotalCount || targetRows.length} processed - {progress}%</span>
          </div>
          <div className="w-full bg-slate-200 rounded-full h-2 overflow-hidden">
            <div 
              className="bg-blue-600 h-2 rounded-full transition-all duration-300 ease-out" 
              style={{ width: `${progress}%` }}
            ></div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-4 mb-6 shrink-0">
          <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-emerald-600 text-[10px] sm:text-xs font-bold uppercase mb-1 flex items-center gap-1">
              <CheckCircle className="w-3.5 h-3.5 hidden sm:block"/> <span className="truncate">Created</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-700">{stats.created}</div>
          </div>
          <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-blue-600 text-[10px] sm:text-xs font-bold uppercase mb-1 flex items-center gap-1">
              <CheckCircle className="w-3.5 h-3.5 hidden sm:block"/> <span className="truncate">Updated</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-700">{stats.updated}</div>
          </div>
          <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-amber-600 text-[10px] sm:text-xs font-bold uppercase mb-1 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5 hidden sm:block"/> <span className="truncate">Skipped</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-700">{stats.skipped}</div>
          </div>
          <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-red-600 text-[10px] sm:text-xs font-bold uppercase mb-1 flex items-center gap-1">
              <AlertCircle className="w-3.5 h-3.5 hidden sm:block"/> <span className="truncate">Failed</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-700">{stats.failed}</div>
          </div>
          <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-red-600 text-[10px] sm:text-xs font-bold uppercase mb-1 flex items-center gap-1">
              <Trash2 className="w-3.5 h-3.5 hidden sm:block"/> <span className="truncate">Deleted</span>
            </div>
            <div className="text-xl sm:text-2xl font-bold text-slate-700">{stats.deleted}</div>
          </div>
        </div>

        <div className="mb-6 bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex gap-3 shrink-0">
          <ShieldCheck className="w-5 h-5 text-emerald-600 mt-0.5 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-emerald-900">Safe Media & Rollback Guard</h3>
            <p className="text-xs text-emerald-800 mt-1">
              Baserow images replace Shopify images only when mapped Baserow image fields contain valid image URLs. Blank image rows will not delete Shopify media. Rollback deletes only products created by this app in this browser session history.
            </p>
          </div>
        </div>

        <div className="flex-1 border bg-slate-900 border-slate-800 rounded-xl flex flex-col overflow-hidden shadow-sm">
          <div className="p-3 bg-slate-800/80 border-b border-slate-700 text-xs text-slate-300 grid grid-cols-2 md:grid-cols-6 gap-2 shrink-0">
            <span><strong>Status:</strong> {safeImportRunResults.status}</span>
            <span><strong>Mode:</strong> {safeImportRunResults.mode}</span>
            <span><strong>Processed:</strong> {safeImportRunResults.processed}/{safeImportRunResults.total}</span>
            <span><strong>Created:</strong> {safeImportRunResults.created}</span>
            <span><strong>Updated:</strong> {safeImportRunResults.updated}</span>
            <span><strong>Failed:</strong> {safeImportRunResults.failed}</span>
          </div>
          <div className="p-3 bg-slate-800 border-b border-slate-700 text-xs font-bold text-slate-300 uppercase tracking-wider shrink-0 flex justify-between">
            <span>Live Audit Logs</span>
            <span>{importLogs.length} events</span>
          </div>
          <div className="flex-1 overflow-auto p-4 bg-slate-900">
            <div className="min-w-[600px] flex flex-col gap-2 font-mono text-xs text-slate-300">
              {importLogs.length === 0 && (
                 <p className="text-slate-500 italic">Waiting to begin import... System ready.</p>
              )}
              {importLogs.map((log, i) => (
                <div key={i} className="flex items-start space-x-3 hover:bg-slate-800/50 p-1 rounded">
                  <span className="text-slate-500 shrink-0 w-16">Row {log.rowId}</span>
                  <span className="flex-1 truncate">{log.title}</span>
                  
                  <span className="w-52 text-right truncate shrink-0" title={log.reason}>
                    {log.status === 'success' && <span className="text-emerald-400 font-medium">Success: {log.reason}</span>}
                    {log.status === 'skipped' && <span className="text-amber-400 font-medium">Skipped: {log.reason}</span>}
                    {log.status === 'failed' && <span className="text-red-400 font-medium">Failed: {log.reason}</span>}
                  </span>
                  
                  {log.url ? (
                    <a href={log.url} target="_blank" rel="noreferrer" className="text-blue-400 hover:text-blue-300 w-6 flex justify-end shrink-0">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  ) : <span className="w-6 shrink-0"></span>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
