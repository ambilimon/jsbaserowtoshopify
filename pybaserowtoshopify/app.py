"""
Baserow → Shopify Product Sync  (Python / Flask)
Mirrors the original TypeScript/Express application (server.ts + React frontend).
"""

import json
import os
import re
import secrets
import time

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request, session
from flask_cors import CORS

load_dotenv()

app = Flask(__name__)
app.secret_key = os.getenv("FLASK_SECRET_KEY", secrets.token_hex(32))
CORS(app)

# In-memory OAuth state store  { state: {clientId, clientSecret, redirectUrl} }
oauth_states: dict[str, dict] = {}

# ─────────────────────────────────────────────────────────────────────────────
# Shopify OAuth helpers
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/shopify/auth")
def shopify_auth():
    data = request.json or {}
    domain       = data.get("domain", "")
    client_id    = data.get("clientId", "")
    client_secret= data.get("clientSecret", "")
    redirect_url = data.get("redirectUrl", "")

    if not all([domain, client_id, client_secret, redirect_url]):
        return jsonify(error="Missing required parameters"), 400

    state = secrets.token_hex(16)
    oauth_states[state] = {
        "clientId":    client_id,
        "clientSecret":client_secret,
        "redirectUrl": redirect_url,
    }

    stripped = re.sub(r"^https?://", "", domain).rstrip("/")
    scopes = "read_products,write_products,read_content,write_content,read_collections,write_collections"
    url = (
        f"https://{stripped}/admin/oauth/authorize"
        f"?client_id={client_id}&scope={scopes}"
        f"&redirect_uri={redirect_url}&state={state}"
    )
    return jsonify(url=url)


@app.get("/api/shopify/callback")
def shopify_callback():
    shop  = request.args.get("shop", "")
    code  = request.args.get("code", "")
    state = request.args.get("state", "")

    auth_data = oauth_states.pop(state, None)
    if not auth_data:
        return "Invalid state or session expired.", 400

    try:
        resp = requests.post(
            f"https://{shop}/admin/oauth/access_token",
            json={
                "client_id":     auth_data["clientId"],
                "client_secret": auth_data["clientSecret"],
                "code":          code,
            },
            timeout=15,
        )
        resp.raise_for_status()
        resp_data = resp.json()

        if "access_token" in resp_data:
            token = resp_data["access_token"]
            return f"""
            <html><body>
              <script>
                if (window.opener) {{
                  window.opener.postMessage(
                    {{type:'SHOPIFY_AUTH_SUCCESS', token:'{token}', shop:'{shop}'}}, '*'
                  );
                  window.close();
                }} else {{
                  window.location.href = '/?shopifyToken={token}&shop={shop}';
                }}
              </script>
              <p>Authentication successful. This window should close automatically.</p>
            </body></html>
            """
        else:
            return f"Failed to get access token: {resp_data}", 400

    except Exception as exc:
        return f"Error exchanging token: {exc}", 500


# ─────────────────────────────────────────────────────────────────────────────
# Shopify GraphQL proxy
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/shopify")
def shopify_proxy():
    data     = request.json or {}
    domain   = data.get("domain", "")
    token    = data.get("token", "")
    query    = data.get("query")
    variables= data.get("variables", {})
    method   = data.get("method", "POST").upper()
    endpoint = data.get("endpoint", "/admin/api/2024-01/graphql.json")

    if not domain or not token:
        return jsonify(error="Domain and token are required"), 400

    url = f"https://{domain}{endpoint}"
    headers = {
        "Content-Type":          "application/json",
        "X-Shopify-Access-Token": token,
    }
    try:
        if method == "POST":
            resp = requests.post(
                url, headers=headers,
                json={"query": query, "variables": variables},
                timeout=30,
            )
        else:
            resp = requests.get(url, headers=headers, timeout=30)
        resp.raise_for_status()
        return jsonify(resp.json())
    except Exception as exc:
        return jsonify(error=str(exc)), 500


# ─────────────────────────────────────────────────────────────────────────────
# Baserow REST proxy
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/baserow")
def baserow_proxy():
    data     = request.json or {}
    token    = data.get("token", "")
    endpoint = data.get("endpoint", "")
    method   = data.get("method", "GET").upper()
    body     = data.get("body")

    if not token or not endpoint:
        return jsonify(error="Token and endpoint are required"), 400

    url = f"https://api.baserow.io/api{endpoint}"
    headers = {
        "Content-Type":  "application/json",
        "Authorization": f"Token {token}",
    }
    try:
        kwargs = dict(headers=headers, timeout=30)
        if body:
            kwargs["json"] = body

        resp = getattr(requests, method.lower())(url, **kwargs)
        resp.raise_for_status()
        return jsonify(resp.json())
    except requests.HTTPError as exc:
        try:
            return jsonify(exc.response.json()), exc.response.status_code
        except Exception:
            return jsonify(error=str(exc)), 500
    except Exception as exc:
        return jsonify(error=str(exc)), 500


# ─────────────────────────────────────────────────────────────────────────────
# Gemini AI field-mapping  (mirrors /api/ai/map)
# ─────────────────────────────────────────────────────────────────────────────

@app.post("/api/ai/map")
def ai_map():
    api_key = os.getenv("GEMINI_API_KEY", "")
    if not api_key or api_key == "MY_GEMINI_API_KEY":
        return jsonify(
            error="Gemini API Key not configured. Please add GEMINI_API_KEY to your .env file."
        ), 400

    data        = request.json or {}
    fields      = data.get("fields", [])
    sample_data = data.get("sampleData", {})

    fields_summary = json.dumps(
        [{"id": f["id"], "name": f["name"], "type": f["type"]} for f in fields],
        indent=2,
    )

    prompt = f"""
You are an expert data engineer. Your task is to map Baserow database fields to Shopify product fields.

Shopify Fields:
- title: The product name
- sku: Unique identifier / SKU
- price: The selling price
- descriptionHtml: Product description (HTML)
- specifications: Product specifications, measurements, material details, or technical details
- images: Image URLs or gallery
- category: Product category or type

Baserow Fields to analyze:
{fields_summary}

Sample Data from the first row:
{json.dumps(sample_data, indent=2)}

Rules:
1. Only map fields that clearly match.
2. If multiple fields match, pick the best one.
3. Return ONLY a JSON object where keys are Shopify field names and values are the corresponding Baserow field IDs (as strings).
4. Do not include any explanation, only the JSON.

Example Output:
{{
  "title": "123",
  "sku": "456",
  "price": "789"
}}
"""

    try:
        import google.generativeai as genai
        genai.configure(api_key=api_key)
        model  = genai.GenerativeModel(os.getenv("GEMINI_MODEL", "gemini-2.5-flash"))
        result = model.generate_content(prompt)
        text   = result.text or ""

        # Strip markdown fences if present
        match = re.search(r"\{[\s\S]*\}", text)
        if match:
            return jsonify(json.loads(match.group(0)))
        return jsonify(json.loads(text))
    except Exception as exc:
        return jsonify(error=str(exc)), 500


# ─────────────────────────────────────────────────────────────────────────────
# Serve the single-page frontend
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/")
def index():
    return render_template("index.html")


@app.get("/<path:path>")
def catch_all(path):
    return render_template("index.html")


if __name__ == "__main__":
    port = int(os.getenv("PORT", 3001))
    print(f"🐍 Python Baserow→Shopify server running on http://localhost:{port}")
    app.run(host="0.0.0.0", port=port, debug=True)
