import React, { useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { AlertTriangle, CheckCircle2, Loader2, Search, Trash2, XCircle } from 'lucide-react';
import { shopifyRequest } from '../../lib/api';
import { useAppStore, type BulkDeleteHistoryItem, type ShopifyProduct } from '../../store/useAppStore';

type DeleteStatus = 'idle' | 'finding' | 'queued' | 'deleting' | 'deleted' | 'failed' | 'skipped' | 'ambiguous' | 'unmatched';

type DeleteCandidate = {
  productId: string;
  title: string;
  handle: string;
  sku: string;
  matchType: 'sku' | 'title';
};

type DeleteRow = {
  inputId: string;
  duplicateCount: number;
  candidates: DeleteCandidate[];
  selectedProductId: string;
  status: DeleteStatus;
  reason: string;
};

const normalizeCode = (value: string) => value.trim().toUpperCase();

const parseInputIds = (input: string) => {
  const counts = new Map<string, number>();
  input
    .split(/\r?\n|,|;|\t/)
    .map(normalizeCode)
    .filter(Boolean)
    .forEach((code) => counts.set(code, (counts.get(code) || 0) + 1));
  return Array.from(counts.entries()).map(([inputId, duplicateCount]) => ({ inputId, duplicateCount }));
};

const productUrl = (shopifyDomain: string, productId: string) =>
  `https://${shopifyDomain.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/admin/products/${productId.split('/').pop()}`;

const variantSkus = (product: ShopifyProduct) =>
  product.variants?.edges?.map((edge) => String(edge.node.sku || '').trim()).filter(Boolean) || [];

const toCandidate = (product: any, code: string, matchType: 'sku' | 'title'): DeleteCandidate => {
  const skus = product.variants?.edges?.map((edge: any) => String(edge.node.sku || '').trim()).filter(Boolean) || [];
  const exactSku = skus.find((sku: string) => normalizeCode(sku) === code);
  return {
    productId: product.id,
    title: product.title || 'Untitled product',
    handle: product.handle || '',
    sku: exactSku || skus[0] || '',
    matchType,
  };
};

export const BulkDeleteStep = () => {
  const {
    shopifyDomain,
    shopifyToken,
    shopifyProducts,
    bulkDeleteInput,
    bulkDeleteHistory,
    setBulkDeleteInput,
    setBulkDeleteHistory,
  } = useAppStore();

  const [rows, setRows] = useState<DeleteRow[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState({ processed: 0, total: 0 });
  const stopRequestedRef = useRef(false);

  const parsedIds = useMemo(() => parseInputIds(bulkDeleteInput), [bulkDeleteInput]);
  const duplicateTotal = useMemo(
    () => parsedIds.reduce((total, item) => total + Math.max(0, item.duplicateCount - 1), 0),
    [parsedIds]
  );

  const updateRow = (inputId: string, patch: Partial<DeleteRow>) => {
    setRows((current) => current.map((row) => row.inputId === inputId ? { ...row, ...patch } : row));
  };

  const dedupeCandidates = (candidates: DeleteCandidate[]) => {
    const byId = new Map<string, DeleteCandidate>();
    candidates.forEach((candidate) => {
      const existing = byId.get(candidate.productId);
      if (!existing || existing.matchType !== 'sku') byId.set(candidate.productId, candidate);
    });
    return Array.from(byId.values());
  };

  const matchFromScannedProducts = (code: string) => {
    const skuMatches = shopifyProducts.filter((product) =>
      variantSkus(product).some((sku) => normalizeCode(sku) === code)
    );
    if (skuMatches.length > 0) {
      return dedupeCandidates(skuMatches.map((product) => toCandidate(product, code, 'sku')));
    }

    const titleMatches = shopifyProducts.filter((product) => normalizeCode(product.title || '').includes(code));
    return dedupeCandidates(titleMatches.map((product) => toCandidate(product, code, 'title')));
  };

  const searchShopifyLive = async (code: string) => {
    const variantQuery = `
      query ProductVariantsBySku($query: String!) {
        productVariants(first: 20, query: $query) {
          edges {
            node {
              sku
              product {
                id
                title
                handle
                variants(first: 20) {
                  edges {
                    node {
                      sku
                    }
                  }
                }
              }
            }
          }
        }
      }
    `;
    const variantData = await shopifyRequest(shopifyDomain, shopifyToken, variantQuery, { query: `sku:${code}` });
    const skuProducts = (variantData.productVariants?.edges || [])
      .map((edge: any) => edge.node.product)
      .filter(Boolean);
    if (skuProducts.length > 0) {
      return dedupeCandidates(skuProducts.map((product: any) => toCandidate(product, code, 'sku')));
    }

    const titleQuery = `
      query ProductsByTitle($query: String!) {
        products(first: 20, query: $query) {
          edges {
            node {
              id
              title
              handle
              variants(first: 20) {
                edges {
                  node {
                    sku
                  }
                }
              }
            }
          }
        }
      }
    `;
    const titleData = await shopifyRequest(shopifyDomain, shopifyToken, titleQuery, { query: `title:${code}` });
    const titleProducts = (titleData.products?.edges || [])
      .map((edge: any) => edge.node)
      .filter((product: any) => normalizeCode(product.title || '').includes(code));
    return dedupeCandidates(titleProducts.map((product: any) => toCandidate(product, code, 'title')));
  };

  const previewMatches = async () => {
    if (!shopifyDomain || !shopifyToken) {
      toast.error('Shopify connection is missing. Add Shopify URL and Admin API token in Settings.');
      return;
    }
    if (parsedIds.length === 0) {
      toast.error('Paste at least one product code to preview.');
      return;
    }

    setPreviewing(true);
    setProgress({ processed: 0, total: parsedIds.length });
    const initialRows: DeleteRow[] = parsedIds.map((item) => ({
      inputId: item.inputId,
      duplicateCount: item.duplicateCount,
      candidates: [],
      selectedProductId: '',
      status: 'finding',
      reason: 'Finding Shopify product...',
    }));
    setRows(initialRows);

    for (let index = 0; index < parsedIds.length; index++) {
      const { inputId } = parsedIds[index];
      try {
        const localMatches = matchFromScannedProducts(inputId);
        const candidates = localMatches.length > 0 ? localMatches : await searchShopifyLive(inputId);
        const status: DeleteStatus =
          candidates.length === 0 ? 'unmatched' :
          candidates.length === 1 ? 'queued' :
          'ambiguous';
        updateRow(inputId, {
          candidates,
          selectedProductId: candidates.length === 1 ? candidates[0].productId : '',
          status,
          reason:
            candidates.length === 0 ? 'No Shopify product matched by SKU or title.' :
            candidates.length === 1 ? `Matched by ${candidates[0].matchType}.` :
            'Multiple products matched. Select one before deleting.',
        });
      } catch (error: any) {
        updateRow(inputId, {
          status: 'failed',
          reason: error.message || 'Preview lookup failed.',
        });
      }
      setProgress({ processed: index + 1, total: parsedIds.length });
    }

    setPreviewing(false);
  };

  const checkWriteProductsScope = async () => {
    const query = `{
      appInstallation {
        accessScopes {
          handle
        }
      }
    }`;
    const data = await shopifyRequest(shopifyDomain, shopifyToken, query);
    const scopes = new Set((data.appInstallation?.accessScopes || []).map((scope: any) => String(scope.handle)));
    if (!scopes.has('write_products')) {
      throw new Error('Missing write_products scope. Enable write_products in Shopify, reinstall/reauthorize, and use the new Admin API token.');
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
    const res = await shopifyRequest(shopifyDomain, shopifyToken, mutation, { input: { id: productId } });
    const errors = res.productDelete?.userErrors || [];
    if (errors.length > 0) {
      throw new Error(errors.map((error: any) => error.message).join(', '));
    }
  };

  const eligibleRows = useMemo(() => rows.filter((row) => {
    if (row.status === 'deleted') return false;
    const selectedId = row.selectedProductId;
    return Boolean(selectedId && row.candidates.some((candidate) => candidate.productId === selectedId));
  }), [rows]);

  const runDelete = async () => {
    if (eligibleRows.length === 0) {
      toast.error('No matched products are selected for deletion.');
      return;
    }

    const confirmed = window.confirm(`Permanently delete ${eligibleRows.length} Shopify products? This cannot be undone.`);
    if (!confirmed) return;

    setDeleting(true);
    setStopping(false);
    stopRequestedRef.current = false;
    setProgress({ processed: 0, total: eligibleRows.length });

    try {
      await checkWriteProductsScope();
    } catch (error: any) {
      toast.error(error.message || 'Shopify scope check failed.');
      setDeleting(false);
      return;
    }

    const history: BulkDeleteHistoryItem[] = [];
    let processed = 0;

    for (let batchStart = 0; batchStart < eligibleRows.length; batchStart += 10) {
      const batch = eligibleRows.slice(batchStart, batchStart + 10);
      for (const row of batch) {
        if (stopRequestedRef.current) {
          updateRow(row.inputId, { status: 'skipped', reason: 'Stopped before delete.' });
          continue;
        }

        const candidate = row.candidates.find((item) => item.productId === row.selectedProductId);
        if (!candidate) {
          updateRow(row.inputId, { status: 'skipped', reason: 'No selected product.' });
          continue;
        }

        updateRow(row.inputId, { status: 'deleting', reason: 'Deleting from Shopify...' });
        try {
          await deleteProduct(candidate.productId);
          const deletedAt = new Date().toLocaleString();
          updateRow(row.inputId, { status: 'deleted', reason: 'Deleted from Shopify.' });
          history.push({
            inputId: row.inputId,
            productId: candidate.productId,
            title: candidate.title,
            sku: candidate.sku,
            status: 'deleted',
            reason: 'Deleted from Shopify.',
            deletedAt,
          });
        } catch (error: any) {
          const deletedAt = new Date().toLocaleString();
          const reason = error.message || 'Delete failed.';
          updateRow(row.inputId, { status: 'failed', reason });
          history.push({
            inputId: row.inputId,
            productId: candidate.productId,
            title: candidate.title,
            sku: candidate.sku,
            status: 'failed',
            reason,
            deletedAt,
          });
        }

        processed++;
        setProgress({ processed, total: eligibleRows.length });
      }
    }

    if (history.length > 0) {
      setBulkDeleteHistory([...history, ...bulkDeleteHistory].slice(0, 300));
    }

    setDeleting(false);
    setStopping(false);
    if (stopRequestedRef.current) {
      toast(`Stopped after ${processed} of ${eligibleRows.length} delete attempts.`);
    } else {
      toast.success(`Bulk delete finished for ${processed} products.`);
    }
  };

  const requestStop = () => {
    stopRequestedRef.current = true;
    setStopping(true);
  };

  const statusClass = (status: DeleteStatus) => {
    if (status === 'deleted') return 'text-emerald-700 bg-emerald-50 border-emerald-100';
    if (status === 'failed' || status === 'unmatched') return 'text-red-700 bg-red-50 border-red-100';
    if (status === 'ambiguous' || status === 'skipped') return 'text-amber-700 bg-amber-50 border-amber-100';
    if (status === 'deleting' || status === 'finding') return 'text-blue-700 bg-blue-50 border-blue-100';
    return 'text-slate-600 bg-slate-50 border-slate-100';
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Bulk Delete</h2>
          <p className="text-sm text-slate-500 mt-1">Preview and permanently delete Shopify products by SKU/product code.</p>
        </div>
        <div className="flex gap-2">
          {deleting ? (
            <button
              type="button"
              onClick={requestStop}
              disabled={stopping}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 text-white text-sm font-bold disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
              {stopping ? 'Stopping...' : 'Stop'}
            </button>
          ) : (
            <button
              type="button"
              onClick={runDelete}
              disabled={previewing || eligibleRows.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-bold disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              Delete Selected ({eligibleRows.length})
            </button>
          )}
        </div>
      </header>

      <div className="p-4 sm:p-8 max-w-6xl mx-auto w-full space-y-6">
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-red-900">Permanent Shopify Delete</h3>
            <p className="text-sm text-red-800 mt-1">Only products shown as matched in the preview can be deleted. Unmatched and ambiguous rows are skipped unless you select exactly one product.</p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 sm:p-6">
          <div className="flex flex-col lg:flex-row gap-4">
            <div className="flex-1">
              <label className="text-xs font-bold uppercase tracking-widest text-slate-500">Product codes / IDs</label>
              <textarea
                value={bulkDeleteInput}
                onChange={(event) => setBulkDeleteInput(event.target.value)}
                disabled={previewing || deleting}
                rows={10}
                placeholder="AT213322&#10;AK201295&#10;AL212151"
                className="mt-2 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-3 text-sm font-mono text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60"
              />
            </div>
            <div className="lg:w-72 space-y-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] uppercase tracking-widest font-bold text-slate-500">Unique IDs</div>
                <div className="text-2xl font-bold text-slate-800">{parsedIds.length}</div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-[10px] uppercase tracking-widest font-bold text-slate-500">Duplicates ignored</div>
                <div className="text-2xl font-bold text-slate-800">{duplicateTotal}</div>
              </div>
              <button
                type="button"
                onClick={previewMatches}
                disabled={previewing || deleting || parsedIds.length === 0}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white px-4 py-3 text-sm font-bold disabled:opacity-50"
              >
                {previewing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                {previewing ? 'Finding matches...' : 'Preview Matches'}
              </button>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-100 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Delete Preview</h3>
              <p className="text-xs text-slate-500 mt-1">{progress.processed}/{progress.total || rows.length} processed</p>
            </div>
          </div>
          <div className="overflow-auto">
            <div className="min-w-[980px]">
              <div className="grid grid-cols-12 gap-3 bg-slate-50 p-3 text-[10px] font-bold uppercase text-slate-500 border-b border-slate-200">
                <div className="col-span-1">Code</div>
                <div className="col-span-1">Dupes</div>
                <div className="col-span-4">Matched Product</div>
                <div className="col-span-1">SKU</div>
                <div className="col-span-1">Match</div>
                <div className="col-span-2">Status</div>
                <div className="col-span-2">Reason</div>
              </div>
              {rows.map((row) => {
                const selected = row.candidates.find((candidate) => candidate.productId === row.selectedProductId);
                return (
                  <div key={row.inputId} className="grid grid-cols-12 gap-3 p-3 text-xs border-b border-slate-100 items-center">
                    <div className="col-span-1 font-mono font-bold">{row.inputId}</div>
                    <div className="col-span-1">{row.duplicateCount > 1 ? row.duplicateCount : '-'}</div>
                    <div className="col-span-4 min-w-0">
                      {row.candidates.length > 1 ? (
                        <select
                          value={row.selectedProductId}
                          disabled={deleting}
                          onChange={(event) => {
                            const productId = event.target.value;
                            updateRow(row.inputId, {
                              selectedProductId: productId,
                              status: productId ? 'queued' : 'ambiguous',
                              reason: productId ? 'Manual product selected for delete.' : 'Multiple products matched. Select one before deleting.',
                            });
                          }}
                          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5"
                        >
                          <option value="">Select matched product</option>
                          {row.candidates.map((candidate) => (
                            <option key={candidate.productId} value={candidate.productId}>
                              {candidate.title}
                            </option>
                          ))}
                        </select>
                      ) : selected ? (
                        <a href={productUrl(shopifyDomain, selected.productId)} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 hover:text-blue-800 truncate block">
                          {selected.title}
                        </a>
                      ) : (
                        <span className="text-slate-400">No match</span>
                      )}
                    </div>
                    <div className="col-span-1 font-mono truncate">{selected?.sku || '-'}</div>
                    <div className="col-span-1">{selected?.matchType || '-'}</div>
                    <div className="col-span-2">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[10px] font-bold uppercase ${statusClass(row.status)}`}>
                        {row.status === 'deleted' && <CheckCircle2 className="w-3 h-3" />}
                        {row.status}
                      </span>
                    </div>
                    <div className="col-span-2 truncate" title={row.reason}>{row.reason}</div>
                  </div>
                );
              })}
              {rows.length === 0 && (
                <div className="p-6 text-sm text-slate-500">Paste product codes and click Preview Matches.</div>
              )}
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 sm:p-6">
          <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest mb-3">Latest Delete History</h3>
          <div className="space-y-2 max-h-56 overflow-auto">
            {bulkDeleteHistory.slice(0, 30).map((item, index) => (
              <div key={`${item.productId}-${item.deletedAt}-${index}`} className="grid grid-cols-1 md:grid-cols-12 gap-2 text-xs rounded-lg border border-slate-100 bg-slate-50 p-3">
                <div className="md:col-span-2 font-mono font-bold">{item.inputId}</div>
                <div className="md:col-span-4 truncate">{item.title}</div>
                <div className="md:col-span-2 font-mono truncate">{item.sku || '-'}</div>
                <div className="md:col-span-2 uppercase font-bold">{item.status}</div>
                <div className="md:col-span-2 text-slate-500 truncate">{item.deletedAt}</div>
              </div>
            ))}
            {bulkDeleteHistory.length === 0 && (
              <div className="text-sm text-slate-500">No bulk delete history yet.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
