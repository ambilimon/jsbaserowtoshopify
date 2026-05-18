import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DatabaseSync } from 'node:sqlite';

export const SETTINGS_KEYS = [
  'shopifyDomain',
  'shopifyToken',
  'shopifyClientId',
  'shopifyClientSecret',
  'shopifyApiVersion',
  'baserowToken',
  'baserowTableId',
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

export type SettingsKey = typeof SETTINGS_KEYS[number];
export type AppSettings = Record<SettingsKey, string>;

const defaultSettings: AppSettings = {
  shopifyDomain: '',
  shopifyToken: '',
  shopifyClientId: '',
  shopifyClientSecret: '',
  shopifyApiVersion: '2024-01',
  baserowToken: '',
  baserowTableId: '',
  imageSlotMapping: '',
  shopifyMetafieldMapping: '',
  fieldMapping: '',
  categoryMapping: '',
  tagsMapping: '',
  imageFieldIds: '[]',
  safeImportFilters: '{"selectedCategoryKeys":[],"selectedImageCounts":[4,3,2,1,0],"productSearch":"","deselectedRowIds":[],"completedRowIds":[]}',
  safeImportRunResults: '{"status":"idle","mode":"test","startedAt":"","endedAt":"","processed":0,"total":0,"created":0,"updated":0,"skipped":0,"failed":0,"rows":{}}',
  bulkDeleteInput: '',
  bulkDeleteHistory: '[]',
  rollbackLogs: '[]',
  priceMarkupPercent: '0',
};

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(projectRoot, 'data');
const dbPath = path.join(dataDir, 'app-settings.sqlite');

fs.mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

const selectSetting = db.prepare('SELECT value FROM app_settings WHERE key = ?');
const upsertSetting = db.prepare(`
  INSERT INTO app_settings (key, value, updated_at)
  VALUES (?, ?, CURRENT_TIMESTAMP)
  ON CONFLICT(key) DO UPDATE SET
    value = excluded.value,
    updated_at = CURRENT_TIMESTAMP
`);

const isSettingsKey = (key: string): key is SettingsKey =>
  (SETTINGS_KEYS as readonly string[]).includes(key);

export const getSettings = (): AppSettings => {
  const settings = { ...defaultSettings };

  for (const key of SETTINGS_KEYS) {
    const row = selectSetting.get(key) as { value?: string } | undefined;
    if (typeof row?.value === 'string') {
      settings[key] = row.value;
    }
  }

  return settings;
};

export const saveSettings = (patch: Partial<AppSettings>): AppSettings => {
  for (const [key, value] of Object.entries(patch)) {
    if (isSettingsKey(key) && typeof value === 'string') {
      upsertSetting.run(key, value);
    }
  }

  return getSettings();
};

export const settingsDbPath = dbPath;
