/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect } from 'react';
import { Toaster } from 'react-hot-toast';
import { Wizard } from './components/Wizard';
import { useAppStore } from './store/useAppStore';

export default function App() {
  const { hydrateSettings, setCredentials } = useAppStore();

  useEffect(() => {
    hydrateSettings();
  }, [hydrateSettings]);

  useEffect(() => {
    // Check if returning from Shopify OAuth
    const params = new URLSearchParams(window.location.search);
    const shopifyToken = params.get('shopifyToken');
    const shop = params.get('shop');

    if (shopifyToken && shop) {
      setCredentials({ shopifyToken, shopifyDomain: shop });
      // Remove params from URL without reloading
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [setCredentials]);

  return (
    <>
      <Wizard />
      <Toaster position="bottom-right" />
    </>
  );
}
