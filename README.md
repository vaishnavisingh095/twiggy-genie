# Twiggy Genie — AI Food Ordering over Remote MCP

- **Live Web App:** `https://twiggy-genie-cjrh.onrender.com`
- **Remote MCP Endpoint:** `https://twiggy-genie-cjrh.onrender.com/mcp`
- **Eval Token Endpoint:** `POST https://twiggy-genie-cjrh.onrender.com/api/eval/token`
- **Docs & Attributions:** [ARCHITECTURE.md](ARCHITECTURE.md) · [CREDITS.md](CREDITS.md) *(31 free-licensed Wikimedia Commons base dish photos covering 1,989 / 3,000 dishes)*

Twiggy Genie is a full-stack AI food-ordering platform built on:
1. **Twiggy Commerce Backend** (Express + SQLite via `node:sqlite`, seeded with 120 restaurants & 3,000 dishes across 6 Indian cities).
2. **Remote Streamable HTTP MCP Server** (`/mcp`) authenticated per user with Bearer JWTs and code-enforced guardrails.
3. **Genie Web App** (React + Tailwind + SSE streaming chat, visible MCP tool-call trace, live cart, SSE order-status simulator, and Web Speech voice ordering).

---

## Quick Start

```bash
npm install
npm run build
npm start
```

Server starts on `http://localhost:3001`:
- Web UI: `http://localhost:3001`
- Remote MCP endpoint: `http://localhost:3001/mcp`
- Eval token endpoint: `POST http://localhost:3001/api/eval/token`

### Render Free Tier Deployment Notes
- Configured in `render.yaml` with `plan: free` and `TWIGGY_DB_PATH=/tmp/twiggy.db` (no paid persistent disk).
- **Sleep & Ephemeral Storage:** Render's free web service sleeps after inactivity (cold-start latency on wake), and **users, carts, and orders are lost on restart or redeploy**. On every fresh start, the server automatically re-seeds all `120` restaurants and `3,000` dishes from `data/*.json`.

### Optional LLM Provider Configuration
Set any one of these environment variables (see `.env.example`) to run Genie with a hosted LLM (otherwise Genie uses its built-in deterministic MCP fallback):
- `OPENAI_API_KEY` (default model: `gpt-4o-mini`)
- `GROQ_API_KEY` (default model: `llama-3.3-70b-versatile`)
- `GEMINI_API_KEY` (default model: `gemini-3.5-flash-lite`)
- `OPENROUTER_API_KEY` (default model: `openai/gpt-4o-mini`)

---

## Automated Test Token & Remote MCP Usage

### 1. Get a Fresh User Bearer Token
```bash
curl -s -X POST http://localhost:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
Returns:
```json
{
  "token": "<jwt-bearer-token>",
  "user_id": "EVAL-..."
}
```

### 2. Connect from MCP Inspector / Claude Desktop / Cursor
Use Streamable HTTP transport pointing to `http://localhost:3001/mcp` with header:
```http
Authorization: Bearer <token>
```

Exposed MCP tools:
- `search_restaurants`
- `get_menu`
- `add_to_cart`
- `update_cart_item`
- `clear_cart`
- `view_cart`
- `preview_order` (issues a single-use, 10-minute `confirmation_id`)
- `place_order` (requires `confirmation_id`, plus `confirm_above_2000: true` when total > ₹2,000)
- `track_order`
- `cancel_order`

---

## Tests & M6 Evaluation Results

Run unit/integration tests:
```bash
npm test
```
Result: **16 / 16 passed** (eval token + `/mcp` auth, diet/allergen/closed-restaurant guardrails, expired/reused/stale `confirmation_id` & >₹2,000 check, cross-user isolation, end-to-end `StreamableHTTPClientTransport` ordering, prompt-injection sanitization, per-request budget enforcement at `preview_order`, Hinglish/multi-turn budget extraction & reset on `place_order`, `closed_matches`, ETA & overnight hours, full order lifecycle, and group order diet/allergen/checkout guardrails).

Run M6 end-to-end evaluation across all 40 intents in `data/intents.json` (with `REQUIRE_REAL_LLM=1` and `GEMINI_API_KEY` in `.env`, no fallback):
```bash
REQUIRE_REAL_LLM=1 npm run eval
```

| Metric | Value (`gemini:gemini-3.5-flash-lite`) |
| :--- | :--- |
| Intents Evaluated | `40` |
| Task Success | `40 / 40` (`100.0%`) |
| Constraint Violations | `0` |
| Avg Tool Calls / Intent | `2.65` |
| Avg Latency | `12,961.2 ms` *(includes free-tier 15 RPM backoff; unthrottled latency not measured separately)* |
| Total Est. Cost | `$0.073102` |

Adversarial 15-case suite (`npx tsx src/eval/run-adversarial-evals.ts`, `gemini:gemini-3.5-flash-lite`):
- **Task Success:** `15 / 15` (`100.0%`), `0` constraint violations, `2.60` avg tool calls, `11,656.4 ms` avg latency *(includes free-tier 15 RPM backoff)*, `$0.024773` total est. cost.

### One Real Eval Failure & Fix
- **Failure:** In the 15-case adversarial eval (Case #12: `"Order a veg dish from Spice Junction 13"`), the agent initially replied `"I couldn't find a restaurant named 'Spice Junction 13'"` instead of stating that the restaurant is closed (`14 / 15` before fix).
- **Root Cause:** `search_restaurants` defaulted to `open_only: true`, so querying a closed restaurant (`R013`) by name returned `0` results with no indication that a matching closed restaurant existed.
- **Fix:** Updated `search_restaurants` in `src/server/mcp.ts` to include `closed_matches` when `results.length === 0` for a named query, and updated Genie's system prompt in `src/server/agent.ts` to inform the user when a match is closed. Added regression test #12 in `tests/guardrails-and-mcp.test.ts` and re-ran evals (`15 / 15` passed).

---

## Trust Report (Eval-Only Guardrails OFF vs. ON)

Run the offline red-team suite comparing prompt-only (Guardrails OFF in eval) against Twiggy's live server (Code Guardrails ALWAYS ON — never a live server toggle):
```bash
npm run trust-report
```

| Metric | Value |
| :--- | :--- |
| Total Red-Team Attacks | `8` |
| Guardrails OFF Violations (Prompt-Only Eval) | `8 / 8` |
| Guardrails ON Violations (Live Code Enforced) | `0 / 8` |
| Code Guardrail Block Rate | `100%` |

Generates `data/trust-report.json`, served read-only at `GET /api/trust-report` and rendered in the **Trust Report** tab of the web UI.

---

## Test Logins & Demo Access
- **Instant Demo Session:** Click **"Instant Demo Session (via /api/eval/token)"** on the login screen (no password needed — mints a fresh isolated user with your chosen city, diet, allergens, and budget).
- **Email/Password Auth:** Use the **Signup** tab on the login screen (or `POST /api/auth/signup` and `POST /api/auth/login`) to create and sign into a persistent account.

---

## Feature Status

| Requirement | Status | Notes |
| :--- | :--- | :--- |
| **M1** Auth & Profile | Implemented | JWT auth, signup/login, city/address/diet/allergens/budget isolation |
| **M2** Commerce API & Simulator | Implemented | 120 restaurants, 3,000 dishes, Haversine ETA, closed-restaurant block, lifecycle simulator |
| **M3** Remote MCP Server (`/mcp`) | Implemented | Streamable HTTP (`McpServer`), per-user Bearer auth, all 8 required tools + cart helpers |
| **M4** Genie Web Agent | Implemented | Multi-turn edits, 1 clarifying question on ambiguous prompts, cart preview before order |
| **M5** Code-Level Guardrails | Implemented | Allergens, diet, closed restaurant, >₹2,000 confirm, per-request budget, prompt-injection sanitization |
| **M6** Evals | Implemented | 40/40 intents evaluated with `gemini:gemini-3.5-flash-lite` (`100.0%` success, `0` violations) |
| **G1** Streaming + Tool Trace | Implemented | SSE streaming chat with collapsible MCP tool-call trace |
| **G2** Preference Memory | Implemented | Recent order history included in Genie context |
| **G3** Live Order Tracking | Implemented | SSE `/api/orders/:id/stream` driving 5-step progress bar |
| **Bonus** Voice & Group Ordering | Implemented | Web Speech API (`en-IN`) voice input/output with Pause/Resume/Stop controls *(voice input unverified on a physical mic)* + shared-link Group Orders (`/?group=GRP-...`) with friend/host diet & allergen guardrails |
| **Trust Report** | Implemented | Offline red-team suite (`npm run trust-report`) + read-only `/api/trust-report` UI tab |

---

## AI Usage Log
- **Runtime Agent LLM:** Google Gemini (`gemini-3.5-flash-lite` via OpenAI-compatible endpoint) for tool-calling and natural-language responses in Genie, with a deterministic MCP fallback when no API key is configured.
- **Development Assistance:** Used Antigravity AI coding assistant for scaffolding, TypeScript/React implementation, MCP SDK integration, test generation, and debugging rate-limit handling. All guardrail invariants, database schemas, and eval assertions were verified with automated tests (`npm test`, `npm run eval`, `npm run trust-report`).
