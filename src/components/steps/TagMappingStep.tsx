import React, { useMemo, useState } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { Loader2, Sparkles, Tag } from 'lucide-react';
import axios from 'axios';
import toast from 'react-hot-toast';
import { compactBaserowRows, compactShopifyProducts } from '../../lib/aiContext';

const FIXED_AUDIT_FIELD_IDS = ['8253902', '8253903', '8253905', '8253906'];

export const TagMappingStep = () => {
  const { 
    baserowRows, 
    fieldMapping, 
    baserowFields,
    shopifyProducts,
    shopifyMetafieldDefinitions,
    shopifyMetafieldMapping,
    imageSlotMapping,
    tagsMapping,
    setTagsMapping,
    nextStep,
    prevStep
  } = useAppStore();

  const [aiLoading, setAiLoading] = useState(false);

  // Find fields that were NOT mapped to standard required fields, to treat them as attribute fields.
  const attributeFields = useMemo(() => {
    const mappedIds = new Set([
      ...Object.values(fieldMapping),
      ...Object.values(shopifyMetafieldMapping),
      ...Object.values(imageSlotMapping),
      ...FIXED_AUDIT_FIELD_IDS,
    ].filter(Boolean).map(String));
    const unmapped = baserowFields.filter(f => !mappedIds.has(String(f.id)));
    // For simplicity, we just pick fields that look like dropdowns/multiple selects/strings
    return unmapped.filter(f => ['single_select', 'multiple_select', 'text', 'long_text'].includes(f.type));
  }, [baserowFields, fieldMapping, imageSlotMapping, shopifyMetafieldMapping]);

  // Extract unique values for these attribute fields
  const extractedTags = useMemo<Record<string, string[]>>(() => {
    const raw: Record<string, Set<string>> = {};
    
    attributeFields.forEach(f => {
      raw[f.name] = new Set<string>();
    });

    baserowRows.forEach(row => {
      attributeFields.forEach(f => {
        const val = row[`field_${f.id}`];
        if (!val) return;
        
        let strVal = '';
        if (typeof val === 'string') strVal = val;
        else if (val.value) strVal = val.value; // Single select
        else if (Array.isArray(val)) {
          val.forEach((v:any) => raw[f.name].add(v.value || v)); // Multi select
          return;
        }
        
        if (strVal) raw[f.name].add(strVal);
      });
    });

    const result: Record<string, string[]> = {};
    Object.keys(raw).forEach(k => {
      if (raw[k].size > 0 && raw[k].size < 50) { // arbitrary limit so we don't map freeform descriptions
        result[k] = Array.from(raw[k]);
      }
    });
    return result;
  }, [attributeFields, baserowRows]);

  // Auto-generate standard tags
  const getStandardTag = (field: string, value: string) => {
    const cleanField = field.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    const cleanValue = value.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    return `${cleanField}_${cleanValue}`;
  };

  const handleUpdateTag = (field: string, rawVal: string, standardVal: string) => {
    setTagsMapping({
      ...tagsMapping,
      [field]: {
        ...(tagsMapping[field] || {}),
        [rawVal]: standardVal
      }
    });
  };

  const handleAIMap = async () => {
    if (Object.keys(extractedTags).length === 0) {
      toast.error('No tag candidates found to map.');
      return;
    }

    setAiLoading(true);
    try {
      const response = await axios.post('/api/ai/suggest', {
        type: 'tags',
        baserowFields,
        baserowRows: compactBaserowRows(baserowRows),
        shopifyProducts: compactShopifyProducts(shopifyProducts),
        fieldMapping,
        metafieldDefinitions: shopifyMetafieldDefinitions,
        metafieldMapping: shopifyMetafieldMapping,
        imageSlotMapping,
        auditFieldIds: FIXED_AUDIT_FIELD_IDS,
        tagCandidates: extractedTags,
      });

      const suggested = response.data?.tagsMapping || {};
      setTagsMapping({
        ...tagsMapping,
        ...suggested,
      });
      const count = Object.values(suggested).reduce((total: number, values: any) => total + Object.keys(values || {}).length, 0);
      toast.success(`AI suggested ${count} tag mappings.`);
    } catch (error: any) {
      toast.error(error.response?.data?.error || 'AI tag mapping failed');
    } finally {
      setAiLoading(false);
    }
  };

  const hasTags = Object.keys(extractedTags).length > 0;

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Tag & Filter Standardization</h2>
          <p className="text-sm text-slate-500 mt-1">Review how messy attributes will be converted into structured Shopify tags.</p>
        </div>
        <button
          onClick={handleAIMap}
          disabled={aiLoading || !hasTags}
          className="flex items-center gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700 text-white px-4 py-2 rounded-lg font-bold text-sm shadow-md transition-all active:scale-95 disabled:opacity-50"
        >
          {aiLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {aiLoading ? 'AI Analyzing...' : 'Suggest with AI'}
        </button>
      </header>

      <div className="p-4 sm:p-8 max-w-5xl mx-auto w-full">
        {!hasTags ? (
           <div className="p-4 bg-slate-100 text-slate-500 rounded-lg border border-slate-200 shadow-sm text-sm font-medium">No extra attribute fields found to convert to tags.</div>
        ) : (
          <div className="space-y-8">
            {Object.entries(extractedTags).map(([fieldName, values]) => (
              <div key={fieldName} className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-6">
                <div className="px-6 py-4 border-b border-slate-100 bg-slate-50 flex items-center">
                  <Tag className="w-5 h-5 mr-3 text-indigo-500" />
                  <h3 className="text-xs font-bold text-slate-800 uppercase tracking-widest">Field: {fieldName}</h3>
                </div>
                <div className="divide-y divide-slate-100 max-h-[400px] overflow-y-auto p-4 bg-white">
                  {(values as string[]).map(val => {
                    const defaultStandardForm = getStandardTag(fieldName, val);
                    const currentMappedVal = tagsMapping[fieldName]?.[val] ?? defaultStandardForm;
                    
                    return (
                      <div key={val} className="flex flex-col sm:flex-row items-start sm:items-center justify-between py-3 hover:bg-slate-50/50 transition-colors px-2 rounded-md gap-2">
                         <span className="text-sm font-semibold text-slate-700 w-full sm:w-1/2 break-all sm:pr-4">{val}</span>
                         <div className="w-full sm:w-1/2 flex items-center">
                           <span className="text-slate-300 mr-3 hidden sm:inline">→</span>
                           <input 
                             type="text"
                             className="flex-1 text-sm font-mono text-slate-600 bg-slate-50 border border-slate-200 rounded-md px-3 py-2 outline-none focus:border-indigo-400 focus:ring-1 focus:ring-indigo-400 transition-all w-full"
                             value={currentMappedVal}
                             onChange={(e) => handleUpdateTag(fieldName, val, e.target.value)}
                           />
                         </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex justify-between pt-8 mt-4 border-t border-slate-200">
          <button 
            onClick={prevStep}
            className="bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 hover:text-slate-900 font-semibold px-8 py-3 rounded-lg transition-colors shadow-sm"
          >
            Back
          </button>
          <button 
            onClick={nextStep}
            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-8 py-3 rounded-lg transition-colors shadow-sm"
          >
            Confirm Tag Mapping
          </button>
        </div>
      </div>
    </div>
  );
};
