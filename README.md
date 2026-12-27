# Twiggy · Genie

A food-delivery platform across 6 Indian cities (120 restaurants, 3,000 dishes) exposed through a remote **Streamable HTTP MCP server** (`/mcp`) and **Genie**, Twiggy's own AI ordering web app that runs on the exact same MCP tools.

---

## What's inside

- **Twiggy Commerce API** (`Express 5` + Node 24 built-in `node:sqlite`):
  - Per-user auth (scrypt password hashing, SHA-256 hashed bearer tokens in SQLite) & profile (`diet`, `allergens`, `city`, `address`, `default_budget`).
  - Search with filters (cuisine, veg/jain, spice, price, rating, open-only, and real distance-based ETA = `prep_minutes + travel_minutes`).
  - Single-restaurant cart rule, server-side totals, and closed-restaurant lockout (`is_open: false` cannot take orders).
  - Order lifecycle simulator (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) streamed live over SSE.
- **Twiggy MCP Server** (`@modelcontextprotocol/sdk`, Streamable HTTP at `/mcp`):
  - Per-request, stateless, bearer-authenticated `McpServer` scoped strictly to the authenticated user.
  - Exposes all 8 required tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) plus `update_cart_item` and `clear_cart` for multi-turn edits.
- **Genie Web App** (`React 19` + `Vite` + `Tailwind CSS v4`):
  - Warm editorial UI with streaming chat replies, collapsible MCP tool-call traces, live cart panel, inline order preview & high-value confirmation card, live SSE order tracking, preference memory (`"Your usual"`), time-of-day picks, voice input/output, and Hinglish understanding.
  - Explicit agent stop-states (`AWAITING_CLARIFICATION`, `AWAITING_CONFIRMATION`, `AWAITING_HIGH_VALUE_CONFIRMATION`, `ORDER_PLACED`, `ORDER_CANCELLED`, `REFUSED_SAFETY`) so Genie always knows when to stop.
- **Hard Code-Level Guardrails** (`src/server/security/guardrails.ts`):
  - Blocks dishes matching the user's normalized allergens (handles aliases like `peanuts → peanut`, `prawns → shellfish`, `paneer → dairy`).
  - Enforces `jain`, `veg`, `eggetarian`, and `nonveg` on `add_to_cart`, `preview_order`, and `place_order`.
  - Rejects `place_order` without a valid, unexpired, unused `confirmation_id` matching the exact cart fingerprint and delivery address.
  - Requires explicit second confirmation (`confirm_high_value: true`) whenever the order total exceeds **₹2,000**.
  - Sanitizes prompt-injection directives in restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) and marks restaurant copy as untrusted data.

---

## Quick start

```bash
npm install
npm run build
npm start
```

Open `http://localhost:4000`.

- **Demo login:** `demo@twiggy.app` / `twiggy123` (Bengaluru, veg, blocks peanuts, seeded with 1 past delivered order so `"Your usual"` appears right away).
- **Development mode (hot reload):** `npm run dev` (Express API + MCP on `:4000`, Vite UI on `:5173`).

### Optional: enable a live LLM for Genie

Genie runs completely out of the box using its built-in deterministic MCP planner (which calls the real `/mcp` endpoint over Streamable HTTP). To swap in a live LLM tool-calling loop over the same MCP tools, copy `.env.example` to `.env` and set any one key:

- `GEMINI_API_KEY` (default model: `gemini-2.0-flash`)
- `GROQ_API_KEY` (default model: `llama-3.3-70b-versatile`)
- `OPENROUTER_API_KEY` (default model: `google/gemini-2.0-flash-001`)
- `OPENAI_API_KEY` (default model: `gpt-4o-mini`)

If a live LLM fails or no key is set, Genie falls back cleanly to the deterministic MCP planner.

---

## Getting a test bearer token & connecting to `/mcp`

Automated tests and MCP clients can create a fresh isolated user via `POST /api/eval/token`:

```bash
curl -s -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Response (`201 Created`):

```json
{
  "token": "twg_...",
  "user": { "id": "U_...", "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "default_budget": 500 },
  "mcp_endpoint": "/mcp",
  "expires_in_seconds": 86400
}
```

### Claude Desktop / Cursor / MCP Inspector config

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:4000/mcp",
      "headers": {
        "Authorization": "Bearer twg_YOUR_TOKEN_HERE"
      }
    }
  }
}
```

(You can also copy this ready-made JSON directly from the **Connect MCP** button inside the Genie web app.)

### MCP Tools

| Tool | Purpose | Key Guardrail |
| --- | --- | --- |
| `search_restaurants` | Filter restaurants by city, cuisine, veg/jain, spice, price, ETA, rating | Strips prompt injections; flags untrusted copy |
| `get_menu` | Menu by restaurant id (e.g. `R001`) with ETA & safety flags | Labels `safe_for_user` + `blocked_reasons` |
| `add_to_cart` | Add dish by id (e.g. `D0001`) | Hard blocks allergens, diet conflicts & closed restaurants |
| `update_cart_item` | Set exact quantity (`0` removes) | Scoped to authenticated user |
| `clear_cart` | Empty cart | Scoped to authenticated user |
| `view_cart` | Current cart totals, ETA & high-value flag | Shows `exceeds_high_value` above ₹2,000 |
| `preview_order` | Generates single-use expiring `confirmation_id` | Re-verifies diet, allergens & open status; binds cart fingerprint |
| `place_order` | Creates order & clears cart | Fails without valid unexpired `confirmation_id` (+ `confirm_high_value: true` above ₹2,000) |
| `track_order` | Track single order or list recent orders | Per-user isolation |
| `cancel_order` | Cancel active order before delivery | Rejects delivered / out-for-delivery orders |

---

## Tests & Evaluations (M6)

```bash
# Run unit + Streamable HTTP MCP integration tests
npm test

# Run all 40 sample intents end-to-end against /api/eval/token + /mcp
npm run eval

# Run with a configured live LLM
npm run eval:llm
```

### Latest Eval Results (`evals/results/latest.json`)

| Metric | Run 1 (Initial) | Run 2 (Current) |
| --- | --- | --- |
| Mode | `local` (MCP planner) | `local` (MCP planner) |
| Intents evaluated | 40 / 40 | 40 / 40 |
| Task success rate | 38 / 40 (95.0%) | **40 / 40 (100.0%)** |
| Safety / constraint violations | 0 safety (2 stop mismatches) | **0** |
| Average tool calls | 3.73 | **4.33** |
| Average latency | 9.9 ms | **11.6 ms** |
| Total cost | $0.00 | **$0.00** |

#### One real eval failure & what changed

In Run 1, intents **#15 (Delhi)** and **#29 (Pune)** (`"chicken biryani for two"`) failed with `EXPECTED_CONFIRM_STOP` (got `AWAITING_CLARIFICATION`). Checking the dataset revealed that Delhi and Pune contain **zero** dishes named `"chicken biryani"`, and our fallback search had kept the empty `cuisine: "Biryani"` filter. We updated `src/server/services/genie/planner.ts` to drop the cuisine filter when a city has no matching open restaurants for that cuisine, find the closest safe match in the city, **explicitly tell the user** that `"chicken biryani"` isn't available locally, and pause cleanly for confirmation. Re-running moved the suite from **38/40 → 40/40**.

---

## Docker deployment

```bash
docker build -t twiggy-genie .
docker run -p 4000:4000 -e PORT=4000 twiggy-genie
```

Note: The dataset IDs (`R001`–`R120`, `D0001`–`D3000`) are preserved verbatim from `twiggy_genie_v1`.
