import axios from 'axios';

const RETRYABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const shouldRetry = (error: any) => {
  const status = Number(error?.response?.status || error?.status || 0);
  const message = String(error?.message || '').toLowerCase();
  return RETRYABLE_STATUS_CODES.has(status) ||
    error?.code === 'ERR_NETWORK' ||
    message.includes('network error') ||
    message.includes('timeout') ||
    message.includes('temporarily');
};

const withRetry = async <T,>(operation: () => Promise<T>, label: string): Promise<T> => {
  let lastError: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await operation();
    } catch (error: any) {
      lastError = error;
      if (attempt === 2 || !shouldRetry(error)) break;
      await sleep(700 * (attempt + 1));
    }
  }
  throw new Error(lastError?.message || `${label} failed`);
};

export const shopifyRequest = async (
  domain: string,
  token: string,
  query: string,
  variables: any = {},
  apiVersion = localStorage.getItem('shopifyApiVersion') || '2024-01'
) => {
  const strippedDomain = domain
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .trim();

  if (!strippedDomain.endsWith('.myshopify.com')) {
    throw new Error('Use your .myshopify.com domain, for example my-store.myshopify.com.');
  }

  try {
    const response = await withRetry(() => axios.post('/api/shopify', {
      domain: strippedDomain,
      token,
      query,
      variables,
      endpoint: `/admin/api/${apiVersion}/graphql.json`
    }), 'Shopify request');
    
    if (response.data.errors) {
      const errs = response.data.errors;
      const errMsg = Array.isArray(errs) ? errs.map((e: any) => e.message || String(e)).join(', ') : String(errs);
      throw new Error(errMsg);
    }
    
    return response.data.data;
  } catch (error: any) {
    if (error.response?.data?.error) {
       throw new Error(error.response.data.error);
    }
    if (error.code === 'ERR_NETWORK' || error.message === 'Network Error') {
      throw new Error('Cannot reach the local Shopify proxy. Refresh the app and make sure it is open from http://localhost:3000, not a file URL or old preview tab.');
    }
    throw new Error(error.message || 'Shopify request failed');
  }
};

export const baserowRequest = async (token: string, endpoint: string, method = 'GET', body?: any) => {
  try {
    const response = await withRetry(() => axios.post('/api/baserow', {
      token,
      endpoint,
      method,
      body
    }), 'Baserow request');
    
    if (response.data.error) {
      const detail = response.data.detail ? `: ${response.data.detail}` : '';
      throw new Error(`${response.data.error}${detail}`);
    }
    
    return response.data;
  } catch (error: any) {
    if (error.response?.data?.error) {
       throw new Error(error.response.data.error);
    }
    if (error.response?.data?.detail) {
       throw new Error(error.response.data.detail);
    }
    throw error;
  }
};
