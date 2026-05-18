import React from 'react';
import { useAppStore } from '../store/useAppStore';
import { ConnectStep } from './steps/ConnectStep';
import { AnalyzeShopifyStep } from './steps/AnalyzeShopifyStep';
import { AnalyzeBaserowStep } from './steps/AnalyzeBaserowStep';
import { FieldMappingStep } from './steps/FieldMappingStep';
import { CategoryMappingStep } from './steps/CategoryMappingStep';
import { TagMappingStep } from './steps/TagMappingStep';
import { PreviewStep } from './steps/PreviewStep';
import { ImportStep } from './steps/ImportStep';
import { BulkDeleteStep } from './steps/BulkDeleteStep';
import { SettingsPage } from './SettingsPage';

import { Check, Settings } from 'lucide-react';

const STEPS = [
  { id: 1, name: 'Connect' },
  { id: 2, name: 'Shopify Scan' },
  { id: 3, name: 'Baserow Scan' },
  { id: 4, name: 'Field Mapping' },
  { id: 5, name: 'Category Map' },
  { id: 6, name: 'Tag Standard' },
  { id: 7, name: 'Preview' },
  { id: 8, name: 'Safe Import' },
  { id: 9, name: 'Bulk Delete' },
];

export const Wizard = () => {
  const { step, setStep, shopifyDomain, settingsOpen, setSettingsOpen } = useAppStore();

  const goToStep = (stepId: number) => {
    if (stepId > step && stepId !== 9) return;
    setStep(stepId);
    setSettingsOpen(false);
  };

  return (
    <div className="w-full min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row font-sans overflow-hidden">
      {/* Mobile Top Bar */}
      <div className="md:hidden bg-white border-b border-slate-200 p-4 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <div className="w-3 h-3 rounded-full bg-blue-600"></div>
          <h1 className="text-sm font-bold uppercase tracking-wider text-slate-500">Sync Manager</h1>
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className={`w-9 h-9 inline-flex items-center justify-center rounded-lg border transition-colors ${settingsOpen ? 'border-blue-200 bg-blue-50 text-blue-600' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
          aria-label="Open settings"
          title="Settings"
        >
          <Settings className="w-4 h-4" />
        </button>
      </div>

      <aside className="hidden md:flex w-64 bg-white border-r border-slate-200 flex-col shrink-0">
        <div className="p-6 border-b border-slate-100">
          <div className="flex items-center gap-2 mb-1">
            <div className="w-3 h-3 rounded-full bg-blue-600"></div>
            <h1 className="text-xs font-bold uppercase tracking-wider text-slate-500">Sync Manager</h1>
          </div>
          <p className="text-sm font-semibold">Baserow &rarr; Shopify</p>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className={`mt-4 w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border text-xs font-bold transition-colors ${settingsOpen ? 'border-blue-200 bg-blue-50 text-blue-600' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
            aria-label="Open settings"
            title="Settings"
          >
            <Settings className="w-4 h-4" />
            Settings
          </button>
        </div>
        <nav className="flex-1 overflow-y-auto p-4 space-y-1">
          {STEPS.map((s) => {
            const isActive = step === s.id;
            const isPast = step > s.id;
            const canNavigate = isPast || isActive || s.id === 9;
            
            if (isPast) {
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => goToStep(s.id)}
                  className="w-full flex items-center gap-3 p-2 rounded-lg text-left text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-slate-700 transition-colors"
                  aria-label={`Go to step ${s.id}: ${s.name}`}
                >
                  <span className="w-5 h-5 flex items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                    <Check className="w-3 h-3" />
                  </span>
                  <span>Step {s.id}: {s.name}</span>
                </button>
              );
            }
            if (isActive) {
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => goToStep(s.id)}
                  className="w-full flex items-center gap-3 p-2 text-left text-xs font-bold text-blue-600 bg-blue-50 rounded-lg"
                  aria-current="step"
                  aria-label={`Current step ${s.id}: ${s.name}`}
                >
                  <span className="w-5 h-5 flex items-center justify-center rounded-full bg-blue-600 text-white">
                    {s.id}
                  </span>
                  <span>Step {s.id}: {s.name}</span>
                </button>
              );
            }
            return (
              <button
                key={s.id}
                type="button"
                disabled={!canNavigate}
                onClick={() => goToStep(s.id)}
                className={`w-full flex items-center gap-3 p-2 text-left text-xs font-medium transition-colors ${
                  canNavigate ? 'text-slate-500 hover:bg-slate-50 hover:text-slate-700 rounded-lg' : 'text-slate-300 cursor-not-allowed'
                }`}
                aria-disabled={!canNavigate}
              >
                <span className="w-5 h-5 flex items-center justify-center rounded-full border border-slate-200 text-slate-300">
                  {s.id}
                </span>
                <span>Step {s.id}: {s.name}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-4 bg-slate-50 border-t border-slate-200">
          <div className="text-[10px] uppercase font-bold text-slate-400 mb-2">Logged in as</div>
          <div className="text-xs font-medium truncate text-slate-700">
            {shopifyDomain || 'Not connected'}
          </div>
        </div>
      </aside>

      <main className="flex-1 flex flex-col h-[calc(100vh-60px)] md:h-screen overflow-y-auto bg-slate-50 relative">
        {settingsOpen ? (
          <SettingsPage />
        ) : (
          <>
            {step === 1 && <ConnectStep />}
            {step === 2 && <AnalyzeShopifyStep />}
            {step === 3 && <AnalyzeBaserowStep />}
            {step === 4 && <FieldMappingStep />}
            {step === 5 && <CategoryMappingStep />}
            {step === 6 && <TagMappingStep />}
            {step === 7 && <PreviewStep />}
            {step === 8 && <ImportStep />}
            {step === 9 && <BulkDeleteStep />}
          </>
        )}
      </main>
    </div>
  );
};
