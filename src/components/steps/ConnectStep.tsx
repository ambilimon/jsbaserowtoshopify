import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Circle, Loader2, Settings } from 'lucide-react';
import toast from 'react-hot-toast';
import { shopifyRequest, baserowRequest } from '../../lib/api';
import { useAppStore } from '../../store/useAppStore';

const REQUIRED_SHOPIFY_SCOPES = [
  { handle: 'read_products', label: 'Read products' },
  { handle: 'write_products', label: 'Write products' },
  { handle: 'read_files', label: 'Read files' },
  { handle: 'write_files', label: 'Write files' },
];

export const ConnectStep = () => {
  const {
    shopifyDomain,
    shopifyToken,
    shopifyClientId,
    shopifyClientSecret,
    baserowToken,
    baserowTableId,
    setCredentials,
    setSettingsOpen,
    nextStep,
  } = useAppStore();

  const [loading, setLoading] = useState(false);
  const [shopifyStatus, setShopifyStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [shopifyMessage, setShopifyMessage] = useState('');
  const [shopifyScopes, setShopifyScopes] = useState<Set<string> | null>(null);
  const [baserowStatus, setBaserowStatus] = useState<'idle' | 'testing' | 'success' | 'error'>('idle');
  const [baserowMessage, setBaserowMessage] = useState('');

  const getRedirectUrl = () => `${window.location.origin}/api/shopify/callback`;

  const verifyShopifyAccess = async (domain: string, token: string) => {
    const query = `{
       shop { name url }
       products(first: 1) { edges { node { id } } }
       collections(first: 1) { edges { node { id } } }
       appInstallation { accessScopes { handle } }
    }`;
    const data = await shopifyRequest(domain, token, query);
    const scopes = new Set<string>((data.appInstallation?.accessScopes || []).map((scope: any) => String(scope.handle)));
    setShopifyScopes(scopes);
    const missingScopes = REQUIRED_SHOPIFY_SCOPES.map((scope) => scope.handle).filter((scope) => !scopes.has(scope));
    if (missingScopes.length > 0) {
      throw new Error(`Missing Shopify access scopes: ${missingScopes.join(', ')}. Enable these scopes in the Shopify custom app, reinstall/reauthorize it, and paste the newly generated Admin API token.`);
    }
    return data;
  };

  const testShopify = async () => {
    if (!shopifyDomain || !shopifyToken) {
      toast.error('Add Shopify URL and Admin Authentication Token in Settings, or authorize with OAuth.');
      return;
    }

    setShopifyStatus('testing');
    setShopifyMessage('Testing connection...');
    try {
      await verifyShopifyAccess(shopifyDomain, shopifyToken);
      setShopifyStatus('success');
      setShopifyMessage('Connected successfully. Product, collection, and file-delete scopes are available.');
    } catch (err: any) {
      setShopifyStatus('error');
      const msg = err.message || '';
      if (msg.includes('Invalid API key or access token') || msg.includes('unrecognized login')) {
        setCredentials({ shopifyToken: '' });
        setShopifyMessage('The Shopify token is invalid or expired. Add a valid Admin Authentication Token in Settings or authorize again.');
      } else {
        setShopifyMessage(`Failed: ${msg || 'Check your Shopify URL, token, and scopes.'}`);
      }
    }
  };

  const testBaserow = async () => {
    if (!baserowToken) {
      toast.error('Add Baserow Database Token in Settings.');
      return;
    }

    setBaserowStatus('testing');
    setBaserowMessage('Testing connection...');
    try {
      if (baserowTableId) {
        await baserowRequest(baserowToken, `/database/fields/table/${baserowTableId}/`);
        await baserowRequest(baserowToken, `/database/rows/table/${baserowTableId}/?size=1`);
      } else {
        await baserowRequest(baserowToken, '/database/tables/all-tables/');
      }
      setBaserowStatus('success');
      setBaserowMessage(baserowTableId ? 'Connected successfully. The token has read access to this table.' : 'Connected successfully. The token can discover accessible workspace tables.');
    } catch (err: any) {
      setBaserowStatus('error');
      setBaserowMessage(`Failed: ${err.message || 'Check token and table ID.'}`);
    }
  };

  const authorizeShopify = async () => {
    if (!shopifyDomain || !shopifyClientId || !shopifyClientSecret) {
      throw new Error('Add Shopify URL, Client ID, and Client Secret in Settings before OAuth authorization.');
    }

    const authWindow = window.open('', 'oauth_popup', 'width=800,height=600');
    if (!authWindow) {
      throw new Error('Popup blocked. Allow popups for this site to connect Shopify.');
    }

    try {
      const res = await fetch('/api/shopify/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          domain: shopifyDomain,
          clientId: shopifyClientId,
          clientSecret: shopifyClientSecret,
          redirectUrl: getRedirectUrl(),
        }),
      });
      const data = await res.json();

      if (!data.url) {
        authWindow.close();
        throw new Error(data.error || 'Failed to initialize OAuth.');
      }

      authWindow.location.href = data.url;
      await new Promise<void>((resolve, reject) => {
        const handleMessage = async (event: MessageEvent) => {
          if (event.data?.type === 'SHOPIFY_AUTH_SUCCESS') {
            window.removeEventListener('message', handleMessage);
            setCredentials({ shopifyToken: event.data.token, shopifyDomain: event.data.shop });

            try {
              await verifyShopifyAccess(event.data.shop, event.data.token);
              resolve();
            } catch (err: any) {
              reject(err);
            }
          }
        };

        window.addEventListener('message', handleMessage);
        const timer = setInterval(() => {
          if (authWindow.closed) {
            clearInterval(timer);
            window.removeEventListener('message', handleMessage);
            reject(new Error('Shopify authentication window was closed before completion.'));
          }
        }, 1000);
      });
    } catch (err) {
      authWindow.close();
      throw err;
    }
  };

  const handleConnect = async () => {
    setLoading(true);
    try {
      if (baserowTableId) {
        await baserowRequest(baserowToken, `/database/fields/table/${baserowTableId}/`);
      } else {
        await baserowRequest(baserowToken, '/database/tables/all-tables/');
      }

      if (!shopifyToken) {
        await authorizeShopify();
      } else {
        await verifyShopifyAccess(shopifyDomain, shopifyToken);
      }

      toast.success('Connections verified');
      nextStep();
    } catch (error: any) {
      toast.error(error.message || 'Failed to verify connections', {
        duration: 5000,
        style: { maxWidth: '520px' },
      });
    } finally {
      setLoading(false);
    }
  };

  const missingSettings = [
    !shopifyDomain && 'Shopify URL',
    !shopifyToken && !shopifyClientId && 'Shopify token or Client ID',
    !shopifyToken && !shopifyClientSecret && 'Client Secret',
    !baserowToken && 'Baserow token',
  ].filter(Boolean);

  return (
    <div className="flex flex-col h-full bg-slate-50 overflow-y-auto">
      <header className="h-auto py-6 sm:h-24 sm:py-0 bg-white border-b border-slate-200 px-4 sm:px-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="text-xl font-bold text-slate-800">Connect Accounts</h2>
          <p className="text-sm text-slate-500 mt-1">Verify saved settings before scanning Shopify and Baserow.</p>
        </div>
        <button
          type="button"
          onClick={() => setSettingsOpen(true)}
          className="w-full sm:w-auto bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold px-4 py-2 rounded-lg inline-flex items-center justify-center gap-2"
        >
          <Settings className="w-4 h-4" />
          Open Settings
        </button>
      </header>

      <div className="p-4 sm:p-8 max-w-4xl mx-auto w-full space-y-6">
        {missingSettings.length > 0 ? (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-5">
            <h3 className="text-sm font-bold text-amber-900 mb-2">Settings Required</h3>
            <p className="text-sm text-amber-800">Missing: {missingSettings.join(', ')}.</p>
          </div>
        ) : (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 flex gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-emerald-900">Settings Ready</h3>
              <p className="text-sm text-emerald-800 mt-1">Shopify and Baserow settings are saved. Verify both connections, then continue.</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-widest">Shopify</h3>
                <p className="text-sm text-slate-500 mt-2 truncate">{shopifyDomain || 'No store URL saved'}</p>
              </div>
              {shopifyToken && <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />}
            </div>
            <button
              type="button"
              onClick={testShopify}
              disabled={!shopifyDomain || !shopifyToken || shopifyStatus === 'testing'}
              className="mt-6 w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 rounded-lg disabled:opacity-50 inline-flex items-center justify-center"
            >
              {shopifyStatus === 'testing' && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
              Test Shopify
            </button>
            {shopifyStatus !== 'idle' && (
              <p className={`mt-4 text-sm ${shopifyStatus === 'success' ? 'text-emerald-700' : 'text-red-700'}`}>{shopifyMessage}</p>
            )}
            <div className="mt-5 border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3 py-2 bg-slate-50 border-b border-slate-200">
                <h4 className="text-xs font-bold text-slate-700 uppercase tracking-widest">Required Shopify Scopes</h4>
              </div>
              <div className="divide-y divide-slate-100">
                {REQUIRED_SHOPIFY_SCOPES.map((scope) => {
                  const checked = shopifyScopes?.has(scope.handle);
                  const pending = shopifyScopes === null;
                  return (
                    <div key={scope.handle} className="px-3 py-2.5 flex items-center justify-between gap-3 text-sm">
                      <div>
                        <p className="font-semibold text-slate-700">{scope.label}</p>
                        <p className="text-xs text-slate-500 font-mono">{scope.handle}</p>
                      </div>
                      <div className={`inline-flex items-center gap-1.5 text-xs font-bold ${pending ? 'text-slate-400' : checked ? 'text-emerald-700' : 'text-red-700'}`}>
                        {pending ? (
                          <Circle className="w-4 h-4" />
                        ) : checked ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          <AlertCircle className="w-4 h-4" />
                        )}
                        {pending ? 'Not checked' : checked ? 'Active' : 'Missing'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl shadow-sm p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-widest">Baserow</h3>
                <p className="text-sm text-slate-500 mt-2 truncate">{baserowTableId ? `Fallback table ${baserowTableId}` : 'Workspace table discovery'}</p>
              </div>
              {baserowToken && <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />}
            </div>
            <button
              type="button"
              onClick={testBaserow}
              disabled={!baserowToken || baserowStatus === 'testing'}
              className="mt-6 w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 rounded-lg disabled:opacity-50 inline-flex items-center justify-center"
            >
              {baserowStatus === 'testing' && <Loader2 className="w-4 h-4 animate-spin mr-2" />}
              Test Baserow
            </button>
            {baserowStatus !== 'idle' && (
              <p className={`mt-4 text-sm ${baserowStatus === 'success' ? 'text-emerald-700' : 'text-red-700'}`}>{baserowMessage}</p>
            )}
          </section>
        </div>

        <div className="flex justify-end pt-4 border-t border-slate-200">
          <button
            type="button"
            onClick={handleConnect}
            disabled={loading || missingSettings.length > 0}
            className="w-full sm:w-auto bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 px-8 rounded-lg inline-flex items-center justify-center transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-sm"
          >
            {loading && <Loader2 className="w-5 h-5 animate-spin mr-2" />}
            {loading ? 'Verifying...' : 'Verify & Continue'}
          </button>
        </div>
      </div>
    </div>
  );
};
