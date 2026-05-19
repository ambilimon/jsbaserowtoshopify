import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { Loader2, Sparkles } from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { compactBaserowRows, compactShopifyProducts } from '../../lib/aiContext';
import { getCategoryRawValues, getSuitCategoryKey, isOptionalCategoryValue } from '../../lib/sync';
import { getRowFieldMapping, getRowFields, getRowTableName } from '../../lib/workspaceSync';

const FIXED_AUDIT_FIELD_IDS = ['8253902', '8253903', '8253905', '8253906'];

const SUIT_COLLECTION_TITLES: Record<string, string[]> = {
  'Suit / Cotton': ['Cotton Suit Set', 'Cotton Suit Sets'],
  'Suit / Tussar': ['Tussar Suit Set', 'Tussar Suit Sets'],
  'Suit / Crepe': ['Crepe Suit Set', 'Crepe Suit Sets'],
  'Suit / Silk': ['Silk Suit Set', 'Silk Suit Sets'],
  'Suit / General': ['Suit Sets', 'Suit Set'],
};

export const CategoryMappingStep = () => {
  const { 
    baserowRows,
    fieldMapping,
    shopifyMetafieldDefinitions,
    shopifyMetafieldMapping,
    categoryMapping,
    setCategoryMapping,
    shopifyCollections,
    shopifyProducts,
    baserowFields,
    nextStep 
  } = useAppStore();

  const [aiLoading, setAiLoading] = useState(false);

  const handleMap = (categoryValue: string, collectionId: string) => {
    setCategoryMapping({
      ...categoryMapping,
      [categoryValue]: collectionId
    });
  };

  const getDefaultSuitMappings = () => {
    const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const mappings: Record<string, string> = {};

    Object.entries(SUIT_COLLECTION_TITLES).forEach(([categoryKey, collectionTitles]) => {
      if (!suitCategoryStats[categoryKey]) return;
      const collection = shopifyCollections.find((candidate) =>
        collectionTitles.some((title) => normalize(candidate.title) === normalize(title))
      );
      if (collection) mappings[categoryKey] = collection.id;
    });

    return mappings;
  };

  const categoryFieldId = fieldMapping['category'];

  const uniqueCategories = useMemo(() => {
    const cats = new Set<string>();
    baserowRows.forEach(row => {
      const rowFieldMapping = getRowFieldMapping(row, fieldMapping);
      const rowFields = getRowFields(row, baserowFields);
      getCategoryRawValues(row, rowFieldMapping).forEach((value) => cats.add(value));
      const suitCategoryKey = getSuitCategoryKey(row, rowFields);
      if (suitCategoryKey) cats.add(suitCategoryKey);
      const tableName = getRowTableName(row);
      if (!getCategoryRawValues(row, rowFieldMapping).length && tableName) cats.add(tableName);
    });
    return Array.from(cats).sort((a, b) => a.localeCompare(b));
  }, [baserowRows, baserowFields, fieldMapping]);

  const suitCategoryStats = useMemo(() => {
    const stats: Record<string, { count: number; sourceCategories: Set<string> }> = {};
    baserowRows.forEach((row) => {
      const rowFieldMapping = getRowFieldMapping(row, fieldMapping);
      const rowFields = getRowFields(row, baserowFields);
      const suitCategoryKey = getSuitCategoryKey(row, rowFields);
      if (!suitCategoryKey) return;
      if (!stats[suitCategoryKey]) stats[suitCategoryKey] = { count: 0, sourceCategories: new Set() };
      stats[suitCategoryKey].count += 1;
      getCategoryRawValues(row, rowFieldMapping).forEach((value) => stats[suitCategoryKey].sourceCategories.add(value));
    });

    return Object.fromEntries(
      Object.entries(stats).map(([key, value]) => [
        key,
        {
          count: value.count,
          sourceCategories: Array.from(value.sourceCategories).sort((a, b) => a.localeCompare(b)),
        },
      ])
    );
  }, [baserowRows, baserowFields, fieldMapping]);

  const handleAIMap = async () => {
    if (uniqueCategories.length === 0) {
      toast.error('No category values found to map.');
      return;
    }

    setAiLoading(true);
    try {
      const response = await axios.post('/api/ai/suggest', {
        type: 'category',
        baserowFields,
        baserowRows: compactBaserowRows(baserowRows),
        shopifyProducts: compactShopifyProducts(shopifyProducts),
        shopifyCollections,
        fieldMapping,
        metafieldDefinitions: shopifyMetafieldDefinitions,
        metafieldMapping: shopifyMetafieldMapping,
        auditFieldIds: FIXED_AUDIT_FIELD_IDS,
        categoryValues: uniqueCategories,
        suitCategoryValues: suitCategoryStats,
      });

      const suggested = response.data?.categoryMapping || {};
      const defaultSuitMappings = getDefaultSuitMappings();
      setCategoryMapping({
        ...categoryMapping,
        ...defaultSuitMappings,
        ...suggested,
      });
      const count = Object.keys({ ...defaultSuitMappings, ...suggested }).length;
      toast.success(`AI suggested ${count} category mappings.`);
    } catch (error: any) {
      const defaultSuitMappings = getDefaultSuitMappings();
      if (Object.keys(defaultSuitMappings).length > 0) {
        setCategoryMapping({
          ...categoryMapping,
          ...defaultSuitMappings,
        });
        toast.success(`Applied ${Object.keys(defaultSuitMappings).length} suit mappings. AI category mapping was unavailable.`);
      } else {
        toast.error(error.response?.data?.error || 'AI category mapping failed');
      }
    } finally {
      setAiLoading(false);
    }
  };

  if (!categoryFieldId && uniqueCategories.length === 0) {
    return (
      <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
        <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-xl font-bold text-slate-800">Map Categories</h2>
            <p className="text-sm text-slate-500 mt-1">Match your Baserow categories to Shopify Collections.</p>
          </div>
        </header>

        <div className="p-4 sm:p-8 max-w-2xl mx-auto w-full">
            <div className="bg-white p-6 sm:p-12 rounded-xl shadow-sm border border-slate-200 text-center">
            <h2 className="text-xl font-bold text-slate-800 mb-2">No Category Field Mapped</h2>
            <p className="text-sm text-slate-500 mb-8">You didn't select a field for categories in the previous step. All products will be imported without collection assignment.</p>
            <button 
                onClick={nextStep}
                className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white font-semibold px-8 py-3 rounded-lg transition-colors shadow-sm inline-flex justify-center"
            >
                Skip & Continue
            </button>
            </div>
        </div>
      </div>
    );
  }

  const mappedCount = uniqueCategories.filter(c => categoryMapping[c]).length;
  const optionalCount = uniqueCategories.filter(c => !categoryMapping[c] && isOptionalCategoryValue(c)).length;
  const unmappedCount = uniqueCategories.length - mappedCount - optionalCount;

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Map Categories</h2>
          <p className="text-sm text-slate-500 mt-1">Match your Baserow categories to Shopify Collections.</p>
        </div>
        <button
          onClick={handleAIMap}
          disabled={aiLoading || uniqueCategories.length === 0}
          className="flex items-center gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-all active:scale-95 disabled:opacity-50"
        >
          {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {aiLoading ? 'AI Analyzing...' : 'Suggest with AI'}
        </button>
      </header>

      <div className="p-4 sm:p-8 max-w-5xl mx-auto w-full">
        <div className="mb-6 bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Category Source</p>
            <p className="text-sm text-slate-700 mt-1">
              {baserowFields.find((field) => String(field.id) === String(categoryFieldId))?.name || `Field ${categoryFieldId}`}
            </p>
          </div>
          <div className="text-sm font-bold text-slate-800">
            {mappedCount} mapped / {optionalCount} optional / {unmappedCount} unmapped
          </div>
        </div>

        {uniqueCategories.length === 0 ? (
          <div className="p-4 bg-amber-50 text-amber-800 rounded-lg border border-amber-200 shadow-sm text-sm font-medium">No distinct category values found in Baserow data.</div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {uniqueCategories.map(cat => {
              const mappedId = categoryMapping[cat];
              const mappedCollection = shopifyCollections.find(c => c.id === mappedId);
              const isSmart = mappedCollection?.ruleSet != null;
              const suitStats = suitCategoryStats[cat];

              return (
                <div key={cat} className="bg-white border border-slate-200 rounded-xl shadow-sm hover:border-slate-300 transition-colors p-6 flex flex-col justify-between">
                  <div className="mb-6">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">{suitStats ? 'AI Suit Decision' : 'Baserow Value'}</p>
                    <p className="font-bold text-xl text-slate-800">{cat}</p>
                    {suitStats && (
                      <div className="mt-3 bg-blue-50 border border-blue-100 rounded-md p-3">
                        <p className="text-xs text-blue-800 font-semibold">{suitStats.count} suit rows detected</p>
                        <p className="text-xs text-blue-700 mt-1 leading-relaxed">
                          Source category: {suitStats.sourceCategories.join(', ') || 'not mapped'}
                        </p>
                      </div>
                    )}
                  </div>
                  
                  <div className="mt-auto">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-2">Shopify Collection</p>
                    <select 
                      className="w-full bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm transition-all py-2.5 px-3 font-medium text-slate-700"
                      value={categoryMapping[cat] || ''}
                      onChange={(e) => handleMap(cat, e.target.value)}
                    >
                      <option value="">-- Select Collection --</option>
                      <option value="">Skip collection assignment</option>
                      {shopifyCollections.map(c => (
                        <option key={c.id} value={c.id}>
                          {c.title} {c.ruleSet ? '(Smart)' : ''}
                        </option>
                      ))}
                    </select>
                    {isSmart && (
                      <div className="mt-3 bg-amber-50 border border-amber-200 rounded-md p-3">
                        <p className="text-xs text-amber-800 font-medium leading-relaxed">
                            <span className="font-bold uppercase tracking-wider text-[10px]">Warning:</span> This is a Smart Collection. The app cannot directly add products to it. Shopify will auto-add them if they match rules (e.g. tags).
                        </p>
                      </div>
                    )}
                    {!mappedId && isOptionalCategoryValue(cat) && (
                      <div className="mt-3 bg-slate-50 border border-slate-200 rounded-md p-3">
                        <p className="text-xs text-slate-600 font-medium leading-relaxed">
                          Optional value. Products with this value can continue without collection assignment.
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="flex justify-end pt-8 mt-4 border-t border-slate-200">
          <button 
            onClick={nextStep}
            className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold px-8 py-3 rounded-lg transition-colors shadow-sm"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
};
