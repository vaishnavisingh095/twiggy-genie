# Twiggy Genie — AI Food Ordering over Remote MCP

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
Result: **11 / 11 passed** (eval token + `/mcp` auth, diet/allergen/closed-restaurant guardrails, expired/reused/stale `confirmation_id` & >₹2,000 check, cross-user isolation, end-to-end `StreamableHTTPClientTransport` ordering, prompt-injection sanitization, per-request budget enforcement at `preview_order`, and Hinglish/multi-turn budget extraction & reset on `place_order`).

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
