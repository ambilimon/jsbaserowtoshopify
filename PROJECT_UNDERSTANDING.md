# Project Understanding: Baserow to Shopify Sync Manager

## What this project does

This project is a web-based migration and sync tool for importing product data from Baserow into Shopify.

The main app guides a user through an 8-step wizard:

1. Connect Shopify and Baserow accounts.
2. Scan the Shopify store for existing products, collections, tags, vendors, and product types.
3. Scan the selected Baserow table for fields and rows.
4. Map Baserow columns to Shopify product fields.
5. Map Baserow category values to Shopify collections.
6. Convert extra Baserow attribute fields into standardized Shopify tags.
7. Preview the import, detect missing data, detect existing Shopify products, and decide whether each row should be created, updated, skipped, or failed.
8. Sync products into Shopify and optionally write sync status back to Baserow.

The goal is to make product migration safer by validating source data, avoiding duplicate product creation, mapping fields explicitly, updating changed product data, and logging the sync result.

## Product sync rules

The sync should compare each Baserow row against existing Shopify products using the mapped product title and product code/SKU.

If neither the Baserow product title nor the Baserow product code/SKU already exists in Shopify, the row should be imported as a new Shopify product.

If the Baserow product title or product code/SKU already matches an existing Shopify product, the app should not create a duplicate product. Instead, it should compare the other mapped attributes from Baserow against the matching Shopify product, including:

- Price
- Tags
- Images
- Description
- Category or collection mapping
- Any other mapped product attributes

If the matching Shopify product already has the same mapped attributes, the row should be skipped because Shopify is already in sync.

If the matching Shopify product exists but one or more mapped attributes are different, the existing Shopify product should be updated from Baserow instead of creating a new product.

Existing Shopify images must be protected. The sync should only add Baserow images that are missing from Shopify and must not delete, replace, or reorder images that already exist on a Shopify product.

The Field Mapping step includes Media Fields, where users can manually select Baserow image/gallery columns or use AI to suggest the correct image media fields from Baserow schema, sample rows, and Shopify product context.

The import step should default to a guarded test batch instead of immediately syncing the full catalog. Operators can sync the first 10 eligible products, inspect Shopify and rollback results, then continue with the remaining eligible products or explicitly confirm an all-eligible sync.

Products created by this app are marked with a `baserow_sync` tag and rollback metafields. Rollback/delete actions are allowed only for products created by this app, not for products that existed before sync.

## Main technology stack

- Frontend: React 19, TypeScript, Vite
- UI/state: Tailwind CSS, Zustand, lucide-react, react-hot-toast
- Backend: Express running from `server.ts`
- APIs:
  - Shopify Admin GraphQL API
  - Baserow REST API
  - Gemini API for AI-assisted field mapping
- Alternative backend: Flask app under `pybaserowtoshopify/`

## Important files

- `README.md`: Default AI Studio-generated run instructions. It does not currently describe the real project in depth.
- `package.json`: Node scripts and dependencies.
- `server.ts`: Express backend and Vite dev middleware.
- `src/App.tsx`: Root React app. Handles Shopify OAuth return parameters and renders the wizard.
- `src/components/Wizard.tsx`: Step navigation and main wizard layout.
- `src/components/steps/*.tsx`: Individual workflow screens.
- `src/store/useAppStore.ts`: Zustand store for credentials, scanned data, mappings, import logs, and wizard step.
- `src/lib/api.ts`: Frontend API helpers for Shopify and Baserow proxy calls.
- `pybaserowtoshopify/app.py`: Python/Flask version of the backend behavior.
- `.env.example`: Example environment variables.

## Runtime flow

The Node app starts with:

```bash
npm run dev
```

This runs:

```bash
tsx server.ts
```

The Express server listens on:

```text
http://localhost:3000
```

In development, Express mounts Vite as middleware, so the same server handles both the frontend and API routes.

## Backend API routes

### Shopify OAuth

- `POST /api/shopify/auth`
  - Builds a Shopify OAuth authorization URL.
  - Stores OAuth state in memory.

- `GET /api/shopify/callback`
  - Receives Shopify OAuth callback.
  - Exchanges the code for an access token.
  - Sends the token back to the opener window with `postMessage`.

### Shopify proxy

- `POST /api/shopify`
  - Proxies GraphQL requests to Shopify Admin API.
  - Uses the supplied shop domain and access token.
  - Default endpoint is `/admin/api/2024-01/graphql.json`.

### Baserow proxy

- `POST /api/baserow`
  - Proxies REST requests to `https://api.baserow.io/api`.
  - Uses Baserow token authentication.

### AI field mapping

- `POST /api/ai/map`
  - Sends Baserow field metadata and sample row data to Gemini.
  - Returns suggested mappings from Shopify product fields to Baserow field IDs.

## Frontend workflow details

### Step 1: Connect

File: `src/components/steps/ConnectStep.tsx`

The user verifies credentials saved in the gear-icon settings page:

- Shopify domain
- Shopify Admin Authentication Token, or Shopify Client ID and Client Secret for OAuth
- Baserow token
- Baserow table ID
- Shopify API version

The app validates Baserow by fetching table fields and one row. It validates Shopify by querying shop data through the proxy.

### Step 2: Shopify Scan

File: `src/components/steps/AnalyzeShopifyStep.tsx`

Fetches all Shopify products and collections using Shopify GraphQL cursor pagination. Each page requests up to 250 records until Shopify reports that no more pages are available.

It extracts product counts, collection counts, tags, product types, vendors, descriptions, prices, SKUs, collection membership, and image URLs.

This data is later used for existing-product detection, attribute comparison, and category mapping.

### Step 3: Baserow Scan

File: `src/components/steps/AnalyzeBaserowStep.tsx`

Fetches:

- Baserow table fields
- All Baserow rows using paginated requests of 200 rows per page

The UI displays discovered schema, field types, and sample values.

### Step 4: Field Mapping

File: `src/components/steps/FieldMappingStep.tsx`

Maps Shopify fields to Baserow fields:

- `title`
- `sku`
- `price`
- `descriptionHtml`
- `specifications`
- `images`
- extra image/gallery fields selected in Media Fields
- `category`
- `syncStatus`
- `syncUrl`
- `syncError`

Required fields are title, SKU, and price. Specifications are optional and sync to the Shopify product metafield `custom.specifications`.

The user can also ask Gemini to suggest mappings.

### Step 5: Category Mapping

File: `src/components/steps/CategoryMappingStep.tsx`

If a category field is mapped, the app extracts unique category values from Baserow and asks the user to map each value to a Shopify collection.

Smart collections are detected and shown with a warning because products cannot be manually added to smart collections unless they match collection rules.

### Step 6: Tag Standardization

File: `src/components/steps/TagMappingStep.tsx`

Unmapped Baserow text/select fields are treated as possible product attributes. The app extracts distinct values and converts them into normalized Shopify tags.

Example:

```text
Color = Red -> color_red
```

### Step 7: Preview

File: `src/components/steps/PreviewStep.tsx`

The app checks each Baserow row before import:

- Missing title or SKU
- Unmapped category
- Existing Shopify product by matching title or SKU/product code
- Whether a matching Shopify product has different mapped attributes that need to be updated
- Generated tags

Rows are marked as:

- `READY`
- `UPDATE`
- `SKIPPED`
- `FAILED`

### Step 8: Import

File: `src/components/steps/ImportStep.tsx`

For each syncable row, the app:

- Supports a default test batch mode that syncs 10 eligible products before a full catalog run.
- Supports a remaining-products mode that skips rows already completed in the current browser history.
- Creates a new Shopify product as `DRAFT` when the title and SKU/product code do not already exist in Shopify.
- Updates the existing Shopify product when the title or SKU/product code already exists but mapped attributes differ from Baserow.
- Skips the row when the title or SKU/product code already exists and all mapped attributes already match.
- Sets or updates title, handle, description, price, SKU, tags, images, and mapped collection/category data.
- Adds missing images from mapped Baserow media fields without deleting existing Shopify images.
- Marks newly created products with rollback-safe tags/metafields.
- Attempts to add the product to the mapped collection.
- Logs success, skipped, or failed status.
- Writes status, product URL, or error message back to Baserow if sync fields were mapped.

## State management

The app uses Zustand in `src/store/useAppStore.ts`.

Stored state includes:

- Current wizard step
- Shopify credentials
- Baserow credentials
- Shopify products and collections
- Baserow fields and rows
- Field mappings
- Category mappings
- Tag mappings
- Import logs

Some credentials are persisted in `localStorage`.

## Setup

Install dependencies:

```bash
npm install
```

Create an environment file based on `.env.example`:

```bash
cp .env.example .env
```

Set:

```env
GEMINI_API_KEY="your_gemini_api_key"
GEMINI_MODEL="gemini-2.5-flash"
```

Run locally:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

If port 3000 is already in use:

```bash
PORT=3001 DISABLE_HMR=true npm run dev
```

Build for production:

```bash
npm run build
```

Preview production build:

```bash
npm run preview
```

Type-check:

```bash
npm run lint
```

## Current limitations and risks

- OAuth state is stored in memory, so server restarts invalidate pending OAuth sessions.
- Settings are persisted in browser `localStorage`. This is convenient for local operation, but production deployment should use a more secure configuration and secret-storage approach.
- Existing-product detection uses title or SKU/product code matching from the scanned Shopify products.
- Existing Shopify products are skipped only when fully matching mapped Baserow attributes; otherwise they are updated from Baserow.
- Product image handling expects Baserow image values to contain `url`.
- Collection assignment is attempted even for smart collections, but Shopify may reject it.
- Shopify API version is configurable in Settings and defaults to `2024-01`.
- The Python Flask backend appears to be a mirror or alternate implementation, but the active Node workflow uses `server.ts`.

## Recommended next improvements

1. Add automated tests for mapping, preview validation, pagination, and import payload generation.
2. Decide whether the Python Flask backend is still needed. If not, remove it to reduce confusion.
3. Validate current Shopify product and variant mutations against the selected Shopify API version.
4. Move browser-stored secrets to a safer server-side or encrypted configuration model for production.
5. Add deployment instructions for the chosen hosting target.
