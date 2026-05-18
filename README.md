# Baserow to Shopify Sync Manager

Web app for syncing product data from Baserow into Shopify.

The app scans both systems, maps Baserow fields to Shopify product fields, previews what will be created, updated, skipped, or failed, then syncs products through the Shopify Admin API.

For the full project explanation, see `PROJECT_UNDERSTANDING.md`.

Open the gear icon in the app to manage Shopify and Baserow settings.

## Sync Behavior

- Creates a new Shopify draft product when neither title nor SKU/product code exists in Shopify.
- Does not create duplicates when title or SKU/product code already exists.
- Compares mapped attributes for existing Shopify matches, including price, tags, images, description, and collection mapping.
- Syncs specifications to the Shopify product metafield `custom.specifications`.
- Updates the existing Shopify product when mapped Baserow attributes differ.
- Skips the row when Shopify already matches Baserow.
- Loads all Shopify products/collections and all Baserow rows using pagination.
- Preserves existing Shopify images and only adds missing Baserow images.
- Defaults import execution to a 10-product test batch, then lets you continue with remaining eligible products.
- Uses AI to suggest Baserow media/image fields for Shopify media sync.
- Marks app-created products with `baserow_sync` and rollback metafields.
- Rollback can delete only products created by this app, not products that already existed in Shopify.

## Settings

The settings page stores:

- Shopify URL
- Shopify Admin Authentication Token
- Shopify Client ID and Client Secret for OAuth
- Shopify API version
- Baserow Database Token
- Baserow Table ID
- Shopify app URL and callback URL for custom app setup

## Safety Rules

- Existing Shopify products are never deleted by normal sync.
- Existing Shopify media is never removed or replaced.
- Baserow images are added to Shopify only when missing.
- Full-catalog sync requires explicitly selecting the all-eligible mode and confirming the run.
- Rollback is limited to products created by this app and recorded in local rollback history.

## Setup

Install dependencies:

```bash
npm install
```

Create `.env` from the example:

```bash
cp .env.example .env
```

Set the required values:

```env
GEMINI_API_KEY="your_gemini_api_key"
GEMINI_MODEL="gemini-2.5-flash"
SHOPIFY_CLIENT_ID="your_shopify_client_id_optional_if_set_in_app"
SHOPIFY_CLIENT_SECRET="your_shopify_client_secret_optional_if_set_in_app"
```

Run locally:

```bash
npm run dev
```

Open:

```text
http://localhost:3000
```

## Scripts

```bash
npm run dev      # Start Express + Vite dev server
npm run lint     # Type-check
npm run build    # Production build
npm run preview  # Preview Vite production build
```

If port 3000 is already in use:

```bash
PORT=3001 DISABLE_HMR=true npm run dev
```
