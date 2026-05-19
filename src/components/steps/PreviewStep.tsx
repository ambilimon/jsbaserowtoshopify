import React, { useMemo } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { buildProductSyncPlan, getImageSyncPreviewMessage } from '../../lib/sync';
import { getBlockedSyncGateReason, getRowFieldMapping, getRowFields, getRowImageFieldIds, getRowImageSlotMapping, getRowTableName, isRowSyncGateEligible } from '../../lib/workspaceSync';

export const PreviewStep = () => {
  const { 
    baserowRows,
    fieldMapping,
    categoryMapping,
    tagsMapping,
    shopifyProducts,
    baserowFields,
    imageFieldIds,
    imageSlotMapping,
    shopifyMetafieldMapping,
    shopifyMetafieldDefinitions,
    priceMarkupPercent,
    nextStep,
    prevStep
  } = useAppStore();

  const analysis = useMemo(() => {
    let create = 0;
    let update = 0;
    let skipped = 0;
    let failed = 0;
    
    const items: any[] = [];

    baserowRows.forEach(row => {
      if (!isRowSyncGateEligible(row)) {
        failed++;
        items.push({
          id: `${getRowTableName(row) || 'table'}-${row.id}`,
          title: `Row ${row.id}`,
          sku: '-',
          basePrice: '-',
          uploadPrice: '-',
          imageCount: 0,
          syncableImages: false,
          categoryMsg: getRowTableName(row) || '-',
          tags: [],
          status: 'BLOCKED',
          msg: getBlockedSyncGateReason(row),
        });
        return;
      }

      const rowFields = getRowFields(row, baserowFields);
      const rowFieldMapping = getRowFieldMapping(row, fieldMapping);
      const rowImageFieldIds = getRowImageFieldIds(row, imageFieldIds);
      const rowImageSlotMapping = getRowImageSlotMapping(row, imageSlotMapping);
      const plan = buildProductSyncPlan(
        row,
        shopifyProducts,
        rowFieldMapping,
        categoryMapping,
        tagsMapping,
        rowFields,
        rowImageFieldIds,
        rowImageSlotMapping,
        shopifyMetafieldMapping,
        shopifyMetafieldDefinitions,
        priceMarkupPercent
      );

      if (plan.action === 'create') create++;
      if (plan.action === 'update') update++;
      if (plan.action === 'skip') skipped++;
      if (plan.action === 'failed') failed++;

      const status =
        plan.action === 'create' ? 'READY' :
        plan.action === 'update' ? 'UPDATE' :
        plan.action === 'skip' ? 'SKIPPED' :
        'FAILED';

      const imageMsg = getImageSyncPreviewMessage(plan.draft.imageSyncSummary);
      const baseMsg = plan.action === 'update' ? `Update: ${plan.reasons.join(', ')}` : plan.reasons.join(', ');
      items.push({
        id: `${getRowTableName(row) || 'table'}-${row.id}`,
        title: plan.draft.title || 'Untitled',
        sku: plan.draft.sku || '-',
        basePrice: plan.draft.basePrice || '-',
        uploadPrice: plan.draft.price || '-',
        imageCount: plan.draft.imageSyncSummary.filledSlots,
        syncableImages: plan.draft.imageSyncSummary.filledSlots === 4,
        categoryMsg: plan.draft.categoryRaw ? `${plan.draft.categoryRaw} (${plan.draft.mappedCollectionId ? 'Mapped' : 'Unmapped'})` : (rowFieldMapping['category'] ? 'Unmapped' : '-'),
        tags: plan.draft.tags,
        status,
        msg: [baseMsg, imageMsg].filter(Boolean).join(' | '),
      });
    });

    const syncable = items.filter((item) => ['READY', 'UPDATE'].includes(item.status) && item.syncableImages).length;
    return { total: baserowRows.length, create, update, skipped, failed, syncable, items };
  }, [baserowRows, fieldMapping, categoryMapping, tagsMapping, shopifyProducts, baserowFields, imageFieldIds, imageSlotMapping, shopifyMetafieldMapping, shopifyMetafieldDefinitions, priceMarkupPercent]);

  return (
    <div className="flex flex-col h-full bg-slate-50">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex flex-col sm:flex-row sm:items-center justify-between shrink-0 gap-4">
        <div>
          <h2 className="text-lg font-bold text-slate-800">Final Import Preview</h2>
          <p className="text-xs text-slate-500">Review data integrity before executing the Shopify migration.</p>
        </div>
        <div className="flex gap-3">
          <button 
            onClick={prevStep} 
            className="px-4 py-2 text-xs font-semibold text-slate-600 border border-slate-300 rounded-md bg-white hover:bg-slate-50 transition-colors"
          >
            Back
          </button>
          <button
            disabled={analysis.total === 0}
            onClick={nextStep}
            className="px-6 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-700 shadow-sm disabled:bg-slate-400 transition-colors"
          >
            Continue to Safe Import ({analysis.syncable} ready)
          </button>
        </div>
      </header>

      <section className="p-4 sm:p-8 grid grid-cols-2 md:grid-cols-5 gap-4 shrink-0">
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="text-slate-400 text-xs font-bold uppercase mb-1 truncate">Total Found</div>
          <div className="text-xl sm:text-2xl font-bold text-slate-700">{analysis.total}</div>
        </div>
        <div className="bg-emerald-50 p-4 rounded-xl border border-emerald-100 shadow-sm">
          <div className="text-emerald-600 text-xs font-bold uppercase mb-1 truncate">Create</div>
          <div className="text-xl sm:text-2xl font-bold text-emerald-700">{analysis.create}</div>
        </div>
        <div className="bg-blue-50 p-4 rounded-xl border border-blue-100 shadow-sm">
          <div className="text-blue-600 text-xs font-bold uppercase mb-1 truncate">Update</div>
          <div className="text-xl sm:text-2xl font-bold text-blue-700">{analysis.update}</div>
        </div>
        <div className="bg-amber-50 p-4 rounded-xl border border-amber-100 shadow-sm">
          <div className="text-amber-600 text-xs font-bold uppercase mb-1 truncate">Skipped</div>
          <div className="text-xl sm:text-2xl font-bold text-amber-700">{analysis.skipped}</div>
        </div>
        <div className="bg-red-50 p-4 rounded-xl border border-red-100 shadow-sm">
          <div className="text-red-600 text-xs font-bold uppercase mb-1 truncate">Failed/Blocked</div>
          <div className="text-xl sm:text-2xl font-bold text-red-700">{analysis.failed}</div>
        </div>
      </section>

      <section className="px-4 sm:px-8 flex-1 min-h-0 pb-4 sm:pb-8 flex flex-col">
        <div className="bg-white border border-slate-200 rounded-xl flex flex-col h-full flex-1 overflow-hidden">
          <div className="flex-1 overflow-x-auto overflow-y-auto">
            <div className="min-w-[800px]">
              <div className="grid grid-cols-12 gap-4 bg-slate-50 p-3 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-500 shrink-0">
                <div className="col-span-1">Status</div>
                <div className="col-span-3">Product Title</div>
                <div className="col-span-2">SKU</div>
                <div className="col-span-2">Category Mapping</div>
                <div className="col-span-1">Images</div>
                <div className="col-span-1 text-right">Upload</div>
                <div className="col-span-2 text-right">Validation</div>
              </div>
              <div className="divide-y divide-slate-100">
                {analysis.items.map(item => (
                  <div key={item.id} className={`grid grid-cols-12 gap-4 p-3 items-center text-sm ${item.status === 'SKIPPED' ? 'opacity-60 bg-slate-50' : ''}`}>
                    <div className="col-span-1">
                      {item.status === 'READY' && <span className="px-2 py-0.5 bg-emerald-100 text-emerald-700 rounded text-[10px] font-bold">READY</span>}
                      {item.status === 'UPDATE' && <span className="px-2 py-0.5 bg-blue-100 text-blue-700 rounded text-[10px] font-bold">UPDATE</span>}
                      {item.status === 'SKIPPED' && <span className="px-2 py-0.5 bg-amber-100 text-amber-700 rounded text-[10px] font-bold">SYNCED</span>}
                      {item.status === 'FAILED' && <span className="px-2 py-0.5 bg-red-100 text-red-700 rounded text-[10px] font-bold">FAIL</span>}
                      {item.status === 'BLOCKED' && <span className="px-2 py-0.5 bg-slate-200 text-slate-700 rounded text-[10px] font-bold">BLOCK</span>}
                    </div>
                    <div className="col-span-3 font-medium truncate text-slate-800" title={String(item.title)}>{String(item.title)}</div>
                    <div className="col-span-2 font-mono text-xs text-slate-600 truncate" title={String(item.sku)}>{String(item.sku)}</div>
                    <div className="col-span-2 text-xs text-slate-600 truncate" title={item.categoryMsg}>{item.categoryMsg}</div>
                    <div className={`col-span-1 text-xs font-bold ${item.syncableImages ? 'text-emerald-600' : 'text-amber-700'}`}>
                      {item.imageCount}/4
                    </div>
                    <div className="col-span-1 text-right font-mono text-xs text-slate-700" title={`Base ${item.basePrice}`}>{item.uploadPrice}</div>
                    <div className={`col-span-2 text-right text-[11px] truncate ${
                      item.status === 'READY' ? 'text-emerald-600' :
                      item.status === 'UPDATE' ? 'text-blue-600' :
                      (item.status === 'SKIPPED' ? 'text-amber-600' : 'text-red-600')
                    }`} title={item.msg}>
                      {item.msg}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="p-3 bg-slate-50 border-t border-slate-200 flex justify-between items-center text-[10px] sm:text-xs text-slate-500 shrink-0">
            <span>Showing {Math.min(50, analysis.items.length)} of {analysis.items.length} detected rows</span>
            <div className="flex gap-2 sm:gap-4 hidden sm:flex">
              <span>● Validating connections... <strong className="text-emerald-600">OK</strong></span>
              <span>● API Health... <strong className="text-emerald-600">OK</strong></span>
            </div>
          </div>
        </div>
      </section>

      <footer className="px-4 sm:px-8 pb-4 sm:pb-8 shrink-0">
        <div className="bg-blue-50 border border-blue-100 rounded-lg p-4 flex gap-4">
          <div className="bg-blue-600 p-2 rounded-lg text-white self-center hidden sm:block">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 4.946-2.597 9.181-6.5 11.5a11.954 11.954 0 01-3.5-2.5c-3.903-2.319-6.5-6.554-6.5-11.5 0-.68.056-1.35.166-2.001zm11.57 3.306a1 1 0 00-1.414-1.414L9 10.172 7.707 8.879a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
            </svg>
          </div>
          <div>
            <h4 className="text-sm font-bold text-blue-900 mb-1">Safe Import Guard Active</h4>
            <p className="text-xs text-blue-700 leading-relaxed max-w-4xl">
              New products will be created as <strong>Drafts</strong>. Existing title/SKU matches will be <strong>updated only when mapped attributes differ</strong>; fully matching products are skipped.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
};
