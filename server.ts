import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import crypto from 'crypto';
import { GoogleGenAI } from '@google/genai';
import 'dotenv/config';
import { getSettings, saveSettings } from './settingsDb';

const SHOPIFY_OAUTH_SCOPES = [
  'read_products',
  'write_products',
  'read_content',
  'write_content',
  'read_collections',
  'write_collections',
  'read_files',
  'write_files',
].join(',');

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '5mb' }));

  const oauthStates = new Map<string, { clientId: string, clientSecret: string, redirectUrl: string }>();

  app.get('/api/settings', (_req, res) => {
    res.json(getSettings());
  });

  app.post('/api/settings', (req, res) => {
    res.json(saveSettings(req.body || {}));
  });

  // API proxy route for Shopify Auth Generator
  app.post('/api/shopify/auth', (req, res) => {
    const { domain, redirectUrl, clientId: bodyClientId, clientSecret: bodyClientSecret } = req.body;
    const clientId = bodyClientId || process.env.SHOPIFY_CLIENT_ID;
    const clientSecret = bodyClientSecret || process.env.SHOPIFY_CLIENT_SECRET;

    if (!domain || !clientId || !clientSecret || !redirectUrl) {
       res.status(400).json({ error: 'Missing Shopify OAuth configuration. Add Client ID and Client Secret in Settings or set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET in .env.' });
       return;
    }
    const state = crypto.randomUUID();
    oauthStates.set(state, { clientId, clientSecret, redirectUrl });
    const strippedDomain = domain.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const url = `https://${strippedDomain}/admin/oauth/authorize?client_id=${clientId}&scope=${SHOPIFY_OAUTH_SCOPES}&redirect_uri=${redirectUrl}&state=${state}`;
    res.json({ url });
  });

  // API proxy route for Shopify Auth Callback
  app.get('/api/shopify/callback', async (req, res) => {
    const { shop, code, state } = req.query;
    const authData = oauthStates.get(state as string);
    if (!authData) {
       res.status(400).send('Invalid state or session expired.');
       return;
    }
    try {
      const url = `https://${shop}/admin/oauth/access_token`;
      const response = await fetch(url, {
         method: 'POST',
         headers: { 'Content-Type': 'application/json' },
         body: JSON.stringify({
            client_id: authData.clientId,
            client_secret: authData.clientSecret,
            code
         })
      });
      const data = await response.json();
      if (data.access_token) {
         res.send(`
            <html>
              <body>
                <script>
                  if (window.opener) {
                    window.opener.postMessage({ type: 'SHOPIFY_AUTH_SUCCESS', token: '${data.access_token}', shop: '${shop}' }, '*');
                    window.close();
                  } else {
                    window.location.href = '/?shopifyToken=${data.access_token}&shop=${shop}';
                  }
                </script>
                <p>Authentication successful. This window should close automatically.</p>
              </body>
            </html>
         `);
      } else {
         res.status(400).send('Failed to get access token: ' + JSON.stringify(data));
      }
    } catch (e: any) {
      res.status(500).send('Error exchanging token: ' + e.message);
    }
  });

  // API proxy route for Shopify
  app.post('/api/shopify', async (req, res) => {
    try {
      const { domain, token, query, variables, method = 'POST', endpoint = '/admin/api/2024-01/graphql.json' } = req.body;
      
      if (!domain || !token) {
         res.status(400).json({ error: 'Domain and token are required' });
         return;
      }

      const strippedDomain = String(domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
      if (!strippedDomain.endsWith('.myshopify.com')) {
        res.status(400).json({ error: 'Use your .myshopify.com domain, for example my-store.myshopify.com.' });
        return;
      }

      const url = `https://${strippedDomain}${endpoint}`;
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': token,
        },
        body: method === 'POST' ? JSON.stringify({ query, variables }) : undefined,
      });

      const text = await response.text();
      let data: any;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: text || response.statusText };
      }

      if (!response.ok) {
        res.status(response.status).json({
          error: data.errors || data.error || data.message || `Shopify returned HTTP ${response.status}`,
          detail: data,
        });
        return;
      }

      res.json(data);
    } catch (error: any) {
      console.error('Shopify API Error:', error);
      res.status(500).json({ error: error.message || 'Error communicating with Shopify' });
    }
  });

  // API proxy route for Baserow
  app.post('/api/baserow', async (req, res) => {
    try {
      const { token, endpoint, method = 'GET', body } = req.body;
      
      if (!token || !endpoint) {
         res.status(400).json({ error: 'Token and endpoint are required' });
         return;
      }

      const url = `https://api.baserow.io/api${endpoint}`;
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Token ${token}`,
        },
        body: body ? JSON.stringify(body) : undefined,
      });

      const data = await response.json();
      if (!response.ok) {
        res.status(response.status).json({
          error: data.error || data.detail || `Baserow returned HTTP ${response.status}`,
          detail: data,
        });
        return;
      }
      res.json(data);
    } catch (error: any) {
      console.error('Baserow API Error:', error);
      res.status(500).json({ error: error.message || 'Error communicating with Baserow' });
    }
  });

  const runGeminiJsonPrompt = async (prompt: string) => {
    const apiKey = process.env.GEMINI_API_KEY;
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
      throw new Error('Gemini API Key not configured. Please add GEMINI_API_KEY to your .env file.');
    }

    const genAI = new GoogleGenAI({ apiKey });
    const result = await genAI.models.generateContent({
      model,
      contents: prompt,
    });
    const text = result.text ?? '';
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    return JSON.parse(jsonMatch ? jsonMatch[0] : text);
  };

  // API route for AI Field Mapping
  app.post('/api/ai/map', async (req, res) => {
    try {
      const {
        fields = [],
        sampleData = {},
        sampleRows = [],
        currentMappings = {},
        imageCandidates = [],
        metafieldDefinitions = [],
        imageSlots = [],
        auditFields = [],
      } = req.body;
      const prompt = `
        You are an expert data engineer. Your task is to map Baserow database fields to Shopify product sync settings.
        
        Standard Shopify product fields:
        - title: The product name
        - sku: Unique identifier / SKU
        - price: The selling price
        - descriptionHtml: Product description (HTML)
        - specifications: Product specifications, measurements, material details, or technical details
        - images: Image URLs or gallery
        - category: Product category or type
        - syncStatus: optional Baserow write-back status column
        - syncShopifyId: optional Baserow write-back Shopify product GraphQL ID column
        - syncUrl: optional Baserow write-back product URL column
        - syncError: optional Baserow write-back error column

        Shopify metafield definitions available for optional mapping:
        ${JSON.stringify(metafieldDefinitions, null, 2)}

        Saree image slots available for optional mapping:
        ${JSON.stringify(imageSlots, null, 2)}

        Current saved mappings. Preserve these unless the samples and field names show a clearly better match:
        ${JSON.stringify(currentMappings, null, 2)}

        Fixed Baserow audit fields. These are written by the app and must not be used as tags, categories, images, or Shopify metafields:
        ${JSON.stringify(auditFields, null, 2)}
        
        Baserow Fields to analyze:
        ${JSON.stringify(fields.map((f: any) => ({ id: String(f.id), name: f.name, type: f.type })), null, 2)}
        
        Sample Data from the first row:
        ${JSON.stringify(sampleData, null, 2)}

        Additional compact sample rows:
        ${JSON.stringify(sampleRows, null, 2)}

        Candidate image/file/media fields with samples:
        ${JSON.stringify(imageCandidates, null, 2)}
        
        Rules:
        1. Only map fields that clearly match.
        2. If multiple fields match, pick the best one.
        3. Use Baserow field IDs exactly as strings.
        4. Prefer mapping Shopify metafields like fabric, weave, zari, pattern, occasion, region, color filter, age group, or target gender to matching Baserow attribute columns instead of turning them into tags.
        5. Map saree image slots by field name when clear, but only to fields that contain media in the samples. Preferred current project mapping is Full Saree Image <- Full Saree Image, Blouse Image <- Blouse Image, Pallu Image <- Pallu Image, Border Image <- Border Image. Only use Side View, Back View, and Close Up View when samples show they actually contain images.
        6. Fixed audit fields may only be used for syncStatus or syncError when names match. Created Date and Last Modified are handled by fixed IDs and should not be returned in fieldMapping.
        7. Fields named Shopify Id, Shopify ID, Shopify Product ID, Product GID, or Shopify GID must map to syncShopifyId. Never map Shopify Id to sku.
        8. Fields named Product Code, SKU, Style Code, or Item Code should map to sku, not syncShopifyId.
        9. Fields named Shopify Product URL, Product URL, Shopify URL, or Admin URL should map to syncUrl, not syncShopifyId.
        10. Image slot mappings must point to Baserow fields that actually contain file/image/media/url values in samples when possible. Do not map empty generated image columns.
        11. For core mappings, prefer exact or strongly semantic field names over sample coincidence. Do not map status, errors, dates, URLs, images, or IDs to title, SKU, price, or category.
        12. Preserve the current manual mapping if it is already correct and no clearly better field exists.
        13. Return ONLY JSON in this shape. Omit unclear entries:
        {
          "fieldMapping": {
            "title": "123",
            "sku": "456",
            "price": "789",
            "syncStatus": "8253903",
            "syncShopifyId": "8268803",
            "syncError": "8253902"
          },
          "shopifyMetafieldMapping": {
            "custom.fabric": "111",
            "custom.occasion": "222"
          },
          "imageSlotMapping": {
            "fullSareeImage": "333",
            "blouseImage": "444",
            "palluImage": "555",
            "borderImage": "666"
          }
        }
        14. Do not include any explanation, only the JSON.
        
      `;
      res.json(await runGeminiJsonPrompt(prompt));
    } catch (error: any) {
      console.error('AI Mapping Error:', error);
      res.status(500).json({ error: error.message || 'Error communicating with Gemini AI' });
    }
  });

  // General AI suggestion route for category and tag mappings.
  app.post('/api/ai/suggest', async (req, res) => {
    try {
      const {
        type,
        baserowFields = [],
        baserowRows = [],
        shopifyProducts = [],
        shopifyCollections = [],
        fieldMapping = {},
        categoryValues = [],
        suitCategoryValues = {},
        tagCandidates = {},
        mediaCandidates = [],
        metafieldDefinitions = [],
        metafieldMapping = {},
        imageSlotMapping = {},
        auditFieldIds = [],
      } = req.body;

      const compactProducts = shopifyProducts.slice(0, 300).map((p: any) => ({
        title: p.title,
        tags: p.tags,
        productType: p.productType,
        vendor: p.vendor,
        collections: p.collections?.edges?.map((edge: any) => edge.node.title) || [],
      }));

      const compactRows = baserowRows.slice(0, 80);

      let prompt = '';
      if (type === 'category') {
        prompt = `
          You are an expert Shopify catalog data mapper.
          Suggest mappings from Baserow category values to Shopify collection IDs.

          Return ONLY JSON in this shape:
          {
            "categoryMapping": {
              "Baserow category value": "Shopify collection id"
            }
          }

          Rules:
          1. Map only when the collection is a clear semantic match.
          2. Prefer exact title matches, close synonyms, product context, and Shopify collection usage.
          3. If no confident match exists, omit that category value.
          4. Use Shopify collection IDs exactly as provided.
          5. Category values shaped like "Suit / Cotton", "Suit / Tussar", "Suit / Crepe", "Suit / Silk", or "Suit / General" are AI-derived suit decisions. Map them to suit collections, not saree collections.
          6. Use these preferred suit targets when present: Cotton -> Cotton Suit Set, Tussar -> Tussar Suit Set, Crepe -> Crepe Suit Set, Silk -> Silk Suit Set, General -> Suit Sets.
          7. If Baserow source category says saree but the derived value says Suit, trust the derived Suit value for that mapping key.

          Baserow fields:
          ${JSON.stringify(baserowFields.map((f: any) => ({ id: f.id, name: f.name, type: f.type })), null, 2)}

          Field mapping:
          ${JSON.stringify(fieldMapping, null, 2)}

          Shopify metafield mapping context:
          ${JSON.stringify({ metafieldDefinitions, metafieldMapping }, null, 2)}

          Fixed audit field IDs to ignore for category decisions:
          ${JSON.stringify(auditFieldIds, null, 2)}

          Baserow category values:
          ${JSON.stringify(categoryValues, null, 2)}

          Derived suit category context:
          ${JSON.stringify(suitCategoryValues, null, 2)}

          Shopify collections:
          ${JSON.stringify(shopifyCollections.map((c: any) => ({ id: c.id, title: c.title, smart: Boolean(c.ruleSet) })), null, 2)}

          Shopify product context:
          ${JSON.stringify(compactProducts, null, 2)}

          Baserow sample rows:
          ${JSON.stringify(compactRows, null, 2)}
        `;
      } else if (type === 'tags') {
        prompt = `
          You are an expert Shopify catalog taxonomy mapper.
          Suggest standardized Shopify tags for Baserow attribute values.

          Return ONLY JSON in this shape:
          {
            "tagsMapping": {
              "Baserow field name": {
                "Raw Baserow value": "standardized_shopify_tag"
              }
            }
          }

          Rules:
          1. Keep tags short, lowercase, stable, and machine-friendly.
          2. Use existing Shopify tag patterns when they exist.
          3. Prefer filter-friendly prefixes: occasion_, fabric_, color_, work_, border_, style_, material_, product_type_, saree_type_, size_.
          4. Infer useful tags from product title, category, specifications, and attribute values when the meaning is clear.
          5. Preserve important attribute meaning, such as fabric, color, size, occasion, style, work, border, material, and specifications.
          6. Do not invent mappings for unclear values.
          7. Return one tag string per raw value.
          8. Do not create tags for Baserow fields already mapped to Shopify product fields, Shopify metafields, saree image slots, or fixed audit fields.
          9. Treat Shopify metafield mappings as the source of truth for attributes like fabric, weave, zari, pattern, occasion, region, color filter, age group, and target gender.

          Baserow fields:
          ${JSON.stringify(baserowFields.map((f: any) => ({ id: f.id, name: f.name, type: f.type })), null, 2)}

          Excluded mappings:
          ${JSON.stringify({ fieldMapping, metafieldMapping, imageSlotMapping, auditFieldIds }, null, 2)}

          Baserow candidate values:
          ${JSON.stringify(tagCandidates, null, 2)}

          Existing Shopify tags and product context:
          ${JSON.stringify(compactProducts, null, 2)}

          Baserow sample rows:
          ${JSON.stringify(compactRows, null, 2)}
        `;
      } else if (type === 'media') {
        prompt = `
          You are an expert Baserow to Shopify media mapper.
          Select Baserow fields that should be used as Shopify product image/gallery media sources.

          Return ONLY JSON in this shape:
          {
            "imageFieldIds": ["123", "456"]
          }

          Rules:
          1. Select only fields that clearly contain product images, product photos, gallery images, or publicly reachable image URLs.
          2. Include all likely image/gallery fields, including fields named Image 1, Image 2, Main Image, Gallery, Photos, Media, Product Images, Thumbnail.
          3. For sarees, prioritize the image slot intent: Full Saree Image, Side View, Back View, and Close Up View are likely replacement image sources.
          4. Do not select video-only fields for imageFieldIds.
          5. Do not select description, specifications, category, SKU, price, tags, status, audit, or URL fields unless they clearly contain image URLs.
          6. Manual saree image slot mapping remains the source of truth for replacement order.
          7. Use Baserow field IDs exactly as strings.

          Baserow fields:
          ${JSON.stringify(baserowFields.map((f: any) => ({ id: String(f.id), name: f.name, type: f.type })), null, 2)}

          Saree image slot mapping context:
          ${JSON.stringify({ imageSlots: [
            { key: 'fullSareeImage', label: 'Full Saree Image', defaultBaserowField: 'Full Saree Image' },
            { key: 'blouseImage', label: 'Blouse Image', defaultBaserowField: 'Side View' },
            { key: 'palluImage', label: 'Pallu Image', defaultBaserowField: 'Back View' },
            { key: 'borderImage', label: 'Border Image', defaultBaserowField: 'Close Up View' },
          ], imageSlotMapping, auditFieldIds }, null, 2)}

          Candidate fields and sample values:
          ${JSON.stringify(mediaCandidates, null, 2)}

          Shopify product media context:
          ${JSON.stringify(compactProducts.map((p: any) => ({ title: p.title, productType: p.productType, collections: p.collections })), null, 2)}

          Baserow sample rows:
          ${JSON.stringify(compactRows, null, 2)}
        `;
      } else {
        res.status(400).json({ error: 'Unknown suggestion type. Use category, tags, or media.' });
        return;
      }

      res.json(await runGeminiJsonPrompt(prompt));
    } catch (error: any) {
      console.error('AI Suggestion Error:', error);
      res.status(500).json({ error: error.message || 'Error communicating with Gemini AI' });
    }
  });


  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
