import React, { useEffect, useMemo, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { baserowRequest } from '../../lib/api';
import toast from 'react-hot-toast';
import { AlertCircle, Loader2, Database, Search, TableProperties } from 'lucide-react';
import { annotateWorkspaceRow, type BaserowTableDataset, type BaserowTableInfo } from '../../lib/workspaceSync';

const REQUIRED_PRODUCT_COLUMNS = [
  ['Product Title', ['title', 'product title', 'name']],
  ['Product Code / SKU', ['sku', 'product code', 'product_code', 'code']],
  ['Price', ['price', 'selling price', 'sale price']],
  ['Description', ['description', 'description html', 'descriptionhtml']],
  ['Specifications', ['specifications', 'specification', 'specs', 'product specifications']],
  ['Category / Collection', ['category', 'collection', 'product type']],
  ['Images / Gallery', ['images', 'gallery', 'image', 'photos']],
  ['Videos', ['videos', 'video', 'product videos']],
  ['Sync Status', ['sync status', 'sync_status', 'status']],
  ['Product URL', ['product url', 'shopify url', 'sync url']],
  ['Sync Error', ['sync error', 'sync_error', 'error']],
];

const normalizeName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export const AnalyzeBaserowStep = () => {
  const { 
    baserowToken,
    baserowTableId,
    baserowFields,
    setBaserowFields,
    baserowRows,
    setBaserowRows,
    fieldMapping,
    imageSlotMapping,
    nextStep 
  } = useAppStore();

  const [loading, setLoading] = useState(true);
  const [scanStatus, setScanStatus] = useState('Starting Baserow scan...');
  const [fieldSearch, setFieldSearch] = useState('');
  const [datasets, setDatasets] = useState<BaserowTableDataset[]>([]);

  const visibleFields = useMemo(() => {
    const search = normalizeName(fieldSearch);
    if (!search) return baserowFields;
    return baserowFields.filter((field) => normalizeName(field.name).includes(search) || normalizeName(field.type).includes(search));
  }, [baserowFields, fieldSearch]);

  const missingRecommendedColumns = useMemo(() => {
    const fieldNames = baserowFields.map((field) => normalizeName(field.name));
    return REQUIRED_PRODUCT_COLUMNS.filter(([, aliases]) =>
      !(aliases as string[]).some((alias) => fieldNames.some((name) => name === normalizeName(alias) || name.includes(normalizeName(alias))))
    ).map(([label]) => label);
  }, [baserowFields]);

  useEffect(() => {
    const extractTables = (payload: any): BaserowTableInfo[] => {
      const candidates = Array.isArray(payload) ? payload : payload?.results || payload?.tables || [];
      return candidates
        .map((table: any) => ({
          id: Number(table.id),
          name: String(table.name || `Table ${table.id}`),
          database_id: table.database_id || table.database?.id,
          order: table.order,
        }))
        .filter((table: BaserowTableInfo) => Number.isFinite(table.id));
    };

    const fetchRows = async (tableId: number) => {
      const rows: any[] = [];
      let page = 1;
      let hasMoreRows = true;

      while (hasMoreRows) {
        const rowsRes = await baserowRequest(baserowToken, `/database/rows/table/${tableId}/?size=200&page=${page}`);
        rows.push(...(rowsRes.results || []));
        hasMoreRows = Boolean(rowsRes.next);
        page += 1;
      }

      return rows;
    };

    const fetchBaserowData = async () => {
      try {
        setLoading(true);
        setScanStatus('Discovering Baserow tables...');

        let tables: BaserowTableInfo[] = [];
        try {
          tables = extractTables(await baserowRequest(baserowToken, '/database/tables/all-tables/'));
        } catch (error) {
          if (baserowTableId) {
            tables = [{ id: Number(baserowTableId), name: `Table ${baserowTableId}` }];
          } else {
            throw error;
          }
        }

        if (tables.length === 0 && baserowTableId) {
          tables = [{ id: Number(baserowTableId), name: `Table ${baserowTableId}` }];
        }

        const nextDatasets: BaserowTableDataset[] = [];
        const allFields = new Map<string, any>();
        const annotatedRows: any[] = [];

        for (const table of tables) {
          setScanStatus(`Scanning ${table.name}...`);
          try {
            const fieldsRes = await baserowRequest(baserowToken, `/database/fields/table/${table.id}/`);
            const rows = await fetchRows(table.id);
            const annotated = rows.map((row) => annotateWorkspaceRow(row, table, fieldsRes, fieldMapping, imageSlotMapping));
            annotated.forEach((row) => annotatedRows.push(row));
            fieldsRes.forEach((field: any) => allFields.set(String(field.id), field));
            const eligibleRows = annotated.filter((row) => row.__workspaceSync?.syncGateEligible).length;
            nextDatasets.push({
              table,
              fields: fieldsRes,
              rows: annotated,
              eligibleRows,
              blockedRows: annotated.length - eligibleRows,
              syncGateFieldId: annotated[0]?.__workspaceSync?.syncGateFieldId || null,
              syncGateFieldName: annotated[0]?.__workspaceSync?.syncGateFieldName || null,
            });
          } catch (error) {
            console.warn(`Skipping Baserow table ${table.id}`, error);
          }
        }

        setDatasets(nextDatasets);
        setBaserowFields(Array.from(allFields.values()));
        setBaserowRows(annotatedRows);

      } catch (error: any) {
        toast.error('Failed to fetch Baserow structure: ' + error.message);
      } finally {
        setLoading(false);
      }
    };

    fetchBaserowData();
  }, []);

  const eligibleRowCount = baserowRows.filter((row) => row.__workspaceSync?.syncGateEligible).length;
  const blockedRowCount = Math.max(0, baserowRows.length - eligibleRowCount);

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Analyzing Baserow Data</h2>
          <p className="text-sm text-slate-500 mt-1">Identifying columns and loading every row available for sync.</p>
        </div>
      </header>

      <div className="p-4 sm:p-8 max-w-5xl mx-auto w-full">
        {loading ? (
           <div className="flex flex-col items-center justify-center py-20 bg-white rounded-xl border border-slate-200 shadow-sm">
             <Loader2 className="w-12 h-12 animate-spin text-blue-600 mb-6" />
             <p className="text-sm font-bold text-slate-500 uppercase tracking-widest animate-pulse">{scanStatus}</p>
           </div>
        ) : (
          <div className="space-y-8">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="p-6 bg-white border border-slate-200 rounded-xl shadow-sm hover:border-slate-300 transition-colors flex items-center gap-4">
                 <div className="w-12 h-12 bg-blue-50 border border-blue-100 rounded-lg flex items-center justify-center shrink-0">
                    <Database className="text-blue-600 w-6 h-6" />
                 </div>
                 <div>
                    <h3 className="text-sm font-bold text-slate-800 uppercase tracking-widest mb-1">Rows Found</h3>
                    <p className="text-3xl font-bold text-slate-800">{eligibleRowCount}</p>
                    <p className="text-xs text-slate-500 mt-1">{blockedRowCount} blocked by sync gate</p>
                 </div>
              </div>
              <div className="p-6 bg-white border border-slate-200 rounded-xl shadow-sm hover:border-slate-300 transition-colors flex items-center gap-4">
                 <div className="w-12 h-12 bg-emerald-50 border border-emerald-100 rounded-lg flex items-center justify-center shrink-0">
                    <TableProperties className="text-emerald-600 w-6 h-6" />
                 </div>
                 <div>
                    <h3 className="text-sm font-bold text-slate-800 uppercase tracking-widest mb-1">Tables Found</h3>
                    <p className="text-3xl font-bold text-slate-800">{datasets.length}</p>
                    <p className="text-xs text-slate-500 mt-1">{baserowFields.length} total fields</p>
                 </div>
              </div>
            </div>

            {datasets.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-100 bg-slate-50">
                  <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Workspace Tables</h3>
                </div>
                <div className="divide-y divide-slate-100">
                  {datasets.map((dataset) => (
                    <div key={dataset.table.id} className="px-6 py-4 grid grid-cols-1 md:grid-cols-12 gap-3 text-sm">
                      <div className="md:col-span-4 font-semibold text-slate-800">{dataset.table.name}</div>
                      <div className="md:col-span-2 text-slate-600">{dataset.rows.length} rows</div>
                      <div className="md:col-span-2 text-emerald-700 font-semibold">{dataset.eligibleRows} eligible</div>
                      <div className="md:col-span-2 text-amber-700 font-semibold">{dataset.blockedRows} blocked</div>
                      <div className="md:col-span-2 text-slate-500 truncate" title={dataset.syncGateFieldName || 'No sync gate'}>{dataset.syncGateFieldName || 'No sync gate'}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {missingRecommendedColumns.length > 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-amber-900">Recommended Product Columns Missing</h3>
                  <p className="text-sm text-amber-800 mt-1">
                    {missingRecommendedColumns.join(', ')}
                  </p>
                </div>
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
               <div className="px-6 py-4 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-slate-50">
                   <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Discovered Schema</h3>
                   <label className="relative w-full sm:w-72">
                     <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                     <input
                       type="search"
                       value={fieldSearch}
                       onChange={(event) => setFieldSearch(event.target.value)}
                       placeholder="Search fields"
                       className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-lg text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                     />
                   </label>
               </div>
               <div className="overflow-x-auto">
                 <table className="min-w-full divide-y divide-slate-100">
                   <thead className="bg-slate-50">
                     <tr>
                       <th className="px-6 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">Field Name</th>
                       <th className="px-6 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">Data Type</th>
                       <th className="px-6 py-3 text-left text-xs font-bold text-slate-500 uppercase tracking-wider">Sample Data</th>
                     </tr>
                   </thead>
                   <tbody className="bg-white divide-y divide-slate-100">
                     {visibleFields.map(field => {
                       const sampleValue = baserowRows.length > 0 ? baserowRows[0][`field_${field.id}`] : null;
                       let displayValue = sampleValue;
                       if (typeof sampleValue === 'object' && sampleValue !== null) {
                         if (Array.isArray(sampleValue)) {
                            displayValue = sampleValue.map((v:any) => v?.value || v?.url || v).join(', ');
                         } else {
                            displayValue = sampleValue?.value || JSON.stringify(sampleValue);
                         }
                       }

                       return (
                         <tr key={field.id} className="hover:bg-slate-50/50 transition-colors">
                           <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-slate-800">
                             {field.name}
                           </td>
                           <td className="px-6 py-4 whitespace-nowrap">
                             <span className="px-2.5 py-1 inline-flex text-[10px] uppercase font-bold tracking-wider rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                                {field.type}
                             </span>
                           </td>
                           <td className="px-6 py-4 whitespace-nowrap text-sm text-slate-500 font-mono truncate max-w-xs">
                             {displayValue ? String(displayValue) : <span className="text-slate-300 italic">null</span>}
                           </td>
                         </tr>
                       )
                     })}
                   </tbody>
                 </table>
               </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-slate-200 mt-6">
               <button 
                 onClick={nextStep}
                 className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-8 rounded-lg transition-colors shadow-sm"
               >
                 Start Field Mapping
               </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
