import { create } from 'zustand';

export type ProductImportStatus = 'pending' | 'success' | 'failed' | 'skipped';

export interface ShopifyProduct {
  id: string;
  title: string;
  handle: string;
  descriptionHtml: string;
  tags: string[];
  category?: {
    id: string;
    name: string;
    fullName: string;
  } | null;
  variants: {
    edges: {
      node: {
        id: string;
        sku: string;
        price: string;
      }
    }[]
  };
  collections: {
    edges: {
      node: {
        id: string;
        title: string;
      }
    }[]
  };
  media: {
    edges: {
      node: {
        id: string;
        image?: {
          url: string;
        };
      }
    }[]
  };
  metafields: {
    edges: {
      node: {
        namespace: string;
        key: string;
        value: string;
        type: string;
      }
    }[]
  };
}

export interface BaserowField {
  id: number;
  name: string;
  type: string;
}

export interface RollbackLog {
  rowId: number;
  title: string;
  shopifyId: string;
  url: string;
  createdAt: string;
  status: 'active' | 'deleted' | 'failed';
}

export interface BulkDeleteHistoryItem {
  inputId: string;
  productId: string;
  title: string;
  sku: string;
  status: 'deleted' | 'failed' | 'skipped';
  reason: string;
  deletedAt: string;
}

export type ImageSlotMapping = Record<string, string>;
export type ShopifyMetafieldMapping = Record<string, string>;

export interface ShopifyMetafieldDefinition {
  name: string;
  namespace: string;
  key: string;
  type: string;
  constraints?: {
    key: string | null;
    values: string[];
  } | null;
}

export interface AppState {
  step: number;
  setStep: (step: number) => void;
  nextStep: () => void;
  prevStep: () => void;
  settingsOpen: boolean;
  setSettingsOpen: (settingsOpen: boolean) => void;

  // Credentials
  shopifyDomain: string;
  shopifyToken: string;
  shopifyClientId: string;
  shopifyClientSecret: string;
  baserowToken: string;
  baserowTableId: string;
  shopifyApiVersion: string;
  priceMarkupPercent: string;
  bulkDeleteInput: string;
  bulkDeleteHistory: BulkDeleteHistoryItem[];
  setCredentials: (creds: Partial<AppState>) => void;
  hydrateSettings: () => Promise<void>;
  setBulkDeleteInput: (input: string) => void;
  setBulkDeleteHistory: (history: BulkDeleteHistoryItem[]) => void;

  // Shopify Data
  shopifyProducts: ShopifyProduct[];
  setShopifyProducts: (products: ShopifyProduct[]) => void;
  shopifyCollections: any[];
  setShopifyCollections: (collections: any[]) => void;
  shopifyMetafieldDefinitions: ShopifyMetafieldDefinition[];
  setShopifyMetafieldDefinitions: (definitions: ShopifyMetafieldDefinition[]) => void;

  // Baserow Data
  baserowFields: BaserowField[];
  setBaserowFields: (fields: BaserowField[]) => void;
  baserowRows: any[];
  setBaserowRows: (rows: any[]) => void;

  // Mappings
  fieldMapping: Record<string, string>; // ShopifyField -> BaserowFieldID
  setFieldMapping: (mapping: Record<string, string>) => void;
  imageFieldIds: string[];
  setImageFieldIds: (fieldIds: string[]) => void;
  imageSlotMapping: ImageSlotMapping;
  setImageSlotMapping: (mapping: ImageSlotMapping) => void;
  shopifyMetafieldMapping: ShopifyMetafieldMapping;
  setShopifyMetafieldMapping: (mapping: ShopifyMetafieldMapping) => void;
  
  categoryMapping: Record<string, string>; // BaserowCategoryValue -> ShopifyCollectionID
  setCategoryMapping: (mapping: Record<string, string>) => void;

  tagsMapping: Record<string, Record<string, string>>; // field -> rawValue -> standardizedTag
  setTagsMapping: (mapping: Record<string, Record<string, string>>) => void;

  // Logs
  importLogs: any[];
  addLog: (log: any) => void;
  rollbackLogs: RollbackLog[];
  addRollbackLog: (log: RollbackLog) => void;
  updateRollbackLog: (shopifyId: string, patch: Partial<RollbackLog>) => void;
}

const parseJsonRecord = (value: string | null): ImageSlotMapping => {
  if (!value) return {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

const parseJsonArray = (value: string | null): any[] => {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const useAppStore = create<AppState>((set) => ({
  step: 1,
  setStep: (step) => set({ step }),
  nextStep: () => set((state) => ({ step: state.step + 1 })),
  prevStep: () => set((state) => ({ step: Math.max(1, state.step - 1) })),
  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  shopifyDomain: localStorage.getItem('shopifyDomain') || '',
  shopifyToken: localStorage.getItem('shopifyToken') || '',
  shopifyClientId: localStorage.getItem('shopifyClientId') || '',
  shopifyClientSecret: localStorage.getItem('shopifyClientSecret') || '',
  baserowToken: localStorage.getItem('baserowToken') || '',
  baserowTableId: localStorage.getItem('baserowTableId') || '',
  shopifyApiVersion: localStorage.getItem('shopifyApiVersion') || '2024-01',
  priceMarkupPercent: localStorage.getItem('priceMarkupPercent') || '0',
  bulkDeleteInput: localStorage.getItem('bulkDeleteInput') || '',
  bulkDeleteHistory: parseJsonArray(localStorage.getItem('bulkDeleteHistory')) as BulkDeleteHistoryItem[],
  
  setCredentials: (creds) => set((state) => {
    if ('shopifyDomain' in creds && typeof creds.shopifyDomain === 'string') localStorage.setItem('shopifyDomain', creds.shopifyDomain);
    if ('shopifyToken' in creds && typeof creds.shopifyToken === 'string') localStorage.setItem('shopifyToken', creds.shopifyToken);
    if ('shopifyClientId' in creds && typeof creds.shopifyClientId === 'string') localStorage.setItem('shopifyClientId', creds.shopifyClientId);
    if ('shopifyClientSecret' in creds && typeof creds.shopifyClientSecret === 'string') localStorage.setItem('shopifyClientSecret', creds.shopifyClientSecret);
    if ('baserowToken' in creds && typeof creds.baserowToken === 'string') localStorage.setItem('baserowToken', creds.baserowToken);
    if ('baserowTableId' in creds && typeof creds.baserowTableId === 'string') localStorage.setItem('baserowTableId', creds.baserowTableId);
    if ('shopifyApiVersion' in creds && typeof creds.shopifyApiVersion === 'string') localStorage.setItem('shopifyApiVersion', creds.shopifyApiVersion);
    if ('priceMarkupPercent' in creds && typeof creds.priceMarkupPercent === 'string') localStorage.setItem('priceMarkupPercent', creds.priceMarkupPercent);
    persistSettings(creds);
    return { ...state, ...creds };
  }),

  hydrateSettings: async () => {
    try {
      const response = await fetch('/api/settings');
      if (!response.ok) return;
      const settings = await response.json();
      const hydratedSettings = {
        ...settings,
  imageSlotMapping: parseJsonRecord(settings.imageSlotMapping),
  shopifyMetafieldMapping: parseJsonRecord(settings.shopifyMetafieldMapping),
  fieldMapping: parseJsonRecord(settings.fieldMapping),
  categoryMapping: parseJsonRecord(settings.categoryMapping),
  tagsMapping: parseJsonRecord(settings.tagsMapping) as unknown as Record<string, Record<string, string>>,
  imageFieldIds: parseJsonArray(settings.imageFieldIds),
  rollbackLogs: parseJsonArray(settings.rollbackLogs) as RollbackLog[],
  bulkDeleteHistory: parseJsonArray(settings.bulkDeleteHistory) as BulkDeleteHistoryItem[],
      };
      persistSettingsToLocalStorage(settings);
      set(hydratedSettings);
    } catch (error) {
      console.warn('Could not load settings from SQLite database.', error);
    }
  },

  shopifyProducts: [],
  setShopifyProducts: (shopifyProducts) => set({ shopifyProducts }),
  shopifyCollections: [],
  setShopifyCollections: (shopifyCollections) => set({ shopifyCollections }),
  shopifyMetafieldDefinitions: [],
  setShopifyMetafieldDefinitions: (shopifyMetafieldDefinitions) => set({ shopifyMetafieldDefinitions }),

  setBulkDeleteInput: (bulkDeleteInput) => {
    localStorage.setItem('bulkDeleteInput', bulkDeleteInput);
    persistSettings({ bulkDeleteInput } as Partial<AppState>);
    set({ bulkDeleteInput });
  },
  setBulkDeleteHistory: (bulkDeleteHistory) => {
    localStorage.setItem('bulkDeleteHistory', JSON.stringify(bulkDeleteHistory));
    persistSettings({ bulkDeleteHistory } as Partial<AppState>);
    set({ bulkDeleteHistory });
  },

  baserowFields: [],
  setBaserowFields: (baserowFields) => set({ baserowFields }),
  baserowRows: [],
  setBaserowRows: (baserowRows) => set({ baserowRows }),

  fieldMapping: parseJsonRecord(localStorage.getItem('fieldMapping')),
  setFieldMapping: (fieldMapping) => {
    localStorage.setItem('fieldMapping', JSON.stringify(fieldMapping));
    persistSettings({ fieldMapping } as Partial<AppState>);
    set({ fieldMapping });
  },
  imageFieldIds: parseJsonArray(localStorage.getItem('imageFieldIds')),
  setImageFieldIds: (imageFieldIds) => {
    localStorage.setItem('imageFieldIds', JSON.stringify(imageFieldIds));
    persistSettings({ imageFieldIds } as Partial<AppState>);
    set({ imageFieldIds });
  },
  imageSlotMapping: parseJsonRecord(localStorage.getItem('imageSlotMapping')),
  setImageSlotMapping: (imageSlotMapping) => {
    localStorage.setItem('imageSlotMapping', JSON.stringify(imageSlotMapping));
    persistSettings({ imageSlotMapping });
    set({ imageSlotMapping });
  },
  shopifyMetafieldMapping: parseJsonRecord(localStorage.getItem('shopifyMetafieldMapping')),
  setShopifyMetafieldMapping: (shopifyMetafieldMapping) => {
    localStorage.setItem('shopifyMetafieldMapping', JSON.stringify(shopifyMetafieldMapping));
    persistSettings({ shopifyMetafieldMapping });
    set({ shopifyMetafieldMapping });
  },

  categoryMapping: parseJsonRecord(localStorage.getItem('categoryMapping')),
  setCategoryMapping: (categoryMapping) => {
    localStorage.setItem('categoryMapping', JSON.stringify(categoryMapping));
    persistSettings({ categoryMapping } as Partial<AppState>);
    set({ categoryMapping });
  },

  tagsMapping: parseJsonRecord(localStorage.getItem('tagsMapping')) as unknown as Record<string, Record<string, string>>,
  setTagsMapping: (tagsMapping) => {
    localStorage.setItem('tagsMapping', JSON.stringify(tagsMapping));
    persistSettings({ tagsMapping } as Partial<AppState>);
    set({ tagsMapping });
  },

  importLogs: parseJsonArray(localStorage.getItem('importLogs')),
  addLog: (log) => set((state) => {
    const importLogs = [...state.importLogs, log];
    localStorage.setItem('importLogs', JSON.stringify(importLogs.slice(-500)));
    return { importLogs };
  }),
  rollbackLogs: parseJsonArray(localStorage.getItem('rollbackLogs')),
  addRollbackLog: (log) => set((state) => {
    const rollbackLogs = [...state.rollbackLogs.filter((item) => item.shopifyId !== log.shopifyId), log];
    localStorage.setItem('rollbackLogs', JSON.stringify(rollbackLogs));
    persistSettings({ rollbackLogs } as Partial<AppState>);
    return { rollbackLogs };
  }),
  updateRollbackLog: (shopifyId, patch) => set((state) => {
    const rollbackLogs = state.rollbackLogs.map((log) => log.shopifyId === shopifyId ? { ...log, ...patch } : log);
    localStorage.setItem('rollbackLogs', JSON.stringify(rollbackLogs));
    persistSettings({ rollbackLogs } as Partial<AppState>);
    return { rollbackLogs };
  }),
}));

const SETTINGS_KEYS = [
  'shopifyDomain',
  'shopifyToken',
  'shopifyClientId',
  'shopifyClientSecret',
  'baserowToken',
  'baserowTableId',
  'shopifyApiVersion',
  'imageSlotMapping',
  'shopifyMetafieldMapping',
  'fieldMapping',
  'categoryMapping',
  'tagsMapping',
  'imageFieldIds',
  'safeImportFilters',
  'safeImportRunResults',
  'bulkDeleteInput',
  'bulkDeleteHistory',
  'rollbackLogs',
  'priceMarkupPercent',
] as const;

type SettingsKey = typeof SETTINGS_KEYS[number];

const isSettingsKey = (key: string): key is SettingsKey =>
  (SETTINGS_KEYS as readonly string[]).includes(key);

const pickSettings = (creds: Partial<AppState>) => {
  const settings: Partial<Record<SettingsKey, string>> = {};

  for (const [key, value] of Object.entries(creds)) {
    if (isSettingsKey(key) && typeof value === 'string') {
      settings[key] = value;
    } else if (isSettingsKey(key) && value && typeof value === 'object') {
      settings[key] = JSON.stringify(value);
    }
  }

  return settings;
};

const persistSettingsToLocalStorage = (creds: Partial<AppState>) => {
  const settings = pickSettings(creds);

  for (const [key, value] of Object.entries(settings)) {
    if (typeof value === 'string') {
      localStorage.setItem(key, value);
    }
  }
};

const persistSettings = (creds: Partial<AppState>) => {
  const settings = pickSettings(creds);
  if (!Object.keys(settings).length) return;

  fetch('/api/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(settings),
  }).catch((error) => {
    console.warn('Could not save settings to SQLite database.', error);
  });
};
