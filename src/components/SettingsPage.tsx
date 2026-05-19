import React, { useState } from 'react';
import { CheckCircle2, Copy, Eye, EyeOff, Save, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAppStore } from '../store/useAppStore';

export const SettingsPage = () => {
  const {
    shopifyDomain,
    shopifyToken,
    shopifyClientId,
    shopifyClientSecret,
    shopifyApiVersion,
    baserowToken,
    baserowTableId,
    setCredentials,
    setSettingsOpen,
  } = useAppStore();

  const [showSecrets, setShowSecrets] = useState(false);
  const [copied, setCopied] = useState('');

  const appUrl = window.location.origin;
  const callbackUrl = `${window.location.origin}/api/shopify/callback`;

  const copyToClipboard = (label: string, value: string) => {
    navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(''), 1800);
  };

  const normalizeTableId = (value: string) => {
    const match = value.match(/table\/(\d+)/);
    return match?.[1] || value;
  };

  const saveAndClose = () => {
    toast.success('Settings saved');
    setSettingsOpen(false);
  };

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-5 sm:h-20 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Settings</h2>
          <p className="text-sm text-slate-500 mt-1">Credentials, store URL, callback URLs, and API configuration.</p>
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen(false)}
          className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          aria-label="Close settings"
          title="Close settings"
        >
          <X className="w-4 h-4" />
        </button>
      </header>

      <div className="p-4 sm:p-8 max-w-5xl mx-auto w-full space-y-6">
        <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-widest">Shopify</h3>
            <button
              type="button"
              onClick={() => setShowSecrets((value) => !value)}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-2"
            >
              {showSecrets ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showSecrets ? 'Hide secrets' : 'Show secrets'}
            </button>
          </div>
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
            <label className="block">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Shopify URL</span>
              <input
                type="text"
                value={shopifyDomain}
                onChange={(event) => setCredentials({ shopifyDomain: event.target.value })}
                placeholder="my-store.myshopify.com"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Shopify API Version</span>
              <input
                type="text"
                value={shopifyApiVersion}
                onChange={(event) => setCredentials({ shopifyApiVersion: event.target.value })}
                placeholder="2024-01"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Client ID</span>
              <input
                type={showSecrets ? 'text' : 'password'}
                value={shopifyClientId}
                onChange={(event) => setCredentials({ shopifyClientId: event.target.value })}
                placeholder="Shopify custom app client ID"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Client Secret</span>
              <input
                type={showSecrets ? 'text' : 'password'}
                value={shopifyClientSecret}
                onChange={(event) => setCredentials({ shopifyClientSecret: event.target.value })}
                placeholder="Shopify custom app client secret"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>

            <label className="block md:col-span-2">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Admin Authentication Token</span>
              <input
                type={showSecrets ? 'text' : 'password'}
                value={shopifyToken}
                onChange={(event) => setCredentials({ shopifyToken: event.target.value })}
                placeholder="Admin API access token, or leave empty to authorize with OAuth"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 bg-slate-50">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-widest">Shopify App URLs</h3>
          </div>
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
            {[
              ['appUrl', 'App URL / Allowed Redirection URL', appUrl],
              ['callbackUrl', 'Callback URL / Redirect URI', callbackUrl],
            ].map(([id, label, value]) => (
              <label key={id} className="block">
                <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">{label}</span>
                <div className="flex gap-2">
                  <input
                    readOnly
                    value={value}
                    className="flex-1 px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg outline-none text-sm text-slate-600"
                  />
                  <button
                    type="button"
                    onClick={() => copyToClipboard(id, value)}
                    className="w-11 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    aria-label={`Copy ${label}`}
                    title={`Copy ${label}`}
                  >
                    {copied === id ? <CheckCircle2 className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            ))}
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 bg-slate-50">
            <h3 className="text-xs font-bold text-slate-700 uppercase tracking-widest">Baserow</h3>
          </div>
          <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
            <label className="block">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Database Token</span>
              <input
                type={showSecrets ? 'text' : 'password'}
                value={baserowToken}
                onChange={(event) => setCredentials({ baserowToken: event.target.value })}
                placeholder="Baserow database token"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>

            <label className="block">
              <span className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Fallback Table ID</span>
              <input
                type="text"
                value={baserowTableId}
                onChange={(event) => setCredentials({ baserowTableId: normalizeTableId(event.target.value) })}
                placeholder="Optional: 948137 or a Baserow table URL"
                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-sm"
              />
            </label>
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={saveAndClose}
            className="bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-6 rounded-lg inline-flex items-center gap-2 transition-colors shadow-sm"
          >
            <Save className="w-4 h-4" />
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};
