# Twiggy Genie

Order food from any AI assistant. Twiggy is a food delivery app in 6 cities. This repo has three parts that share one set of rules:

- **Commerce API** (`api/`): restaurants, menus, carts, orders and an order simulator, on Express and Postgres.
- **MCP server** (`/mcp` on the same service): 8 typed tools for Claude, Cursor or any other MCP client.
- **Genie** (`web/` plus `api/src/agent/`): Twiggy's own chat, which uses the same MCP tools.

[ARCHITECTURE.md](ARCHITECTURE.md) has the diagram, the data model and the trade-offs.

## Live links

- Web app: https://twiggy-genie-drab-seven.vercel.app
- MCP endpoint: https://twiggy-genie-api-3ooa.onrender.com/mcp

## Feature status

| Item | Status |
|---|---|
| M1 Auth and profile | Done |
| M2 Commerce API, ETA, order lifecycle, closed restaurants | Done |
| M3 MCP server: 8 tools, typed schemas, per-user token | Done |
| M4 Genie: multi-turn edits, one clarifying question, preview, waits for yes | Done, tested with a scripted model and in the eval with a real one |
| M5 Guardrails in code | Done, same code behind the API, MCP and Genie |
| M6 Evals | Done: all 40 intents with a real model, [results and failure analysis](#evals) |
| G1 Streaming replies with a readable tool trace | Done |
| G2 Preference memory ("Your usual from X?") | Done |
| G3 Live order tracking in the chat (SSE) | Done |
| Live cart panel beside the chat | Done |
| Bonus: Hinglish | Done: requests, limits ("300 ke andar, mungfali nahi") and "haan kar do" |
| Bonus: voice in and out | Done with the browser's Web Speech API, tested with a fake microphone. Speech input needs Chrome or Edge |
| Bonus: suggestions by time of day | Done, by the time in India. Weather is not used |
| Bonus: group orders | Not done |

## Deploy

- **Database:** Neon. Run `npm run migrate` and `npm run seed` from `api/` with its URLs in `.env`.
- **API and MCP:** a Render web service with root directory `api`, build `npm ci --include=dev && npm run build`, start `npm start`, health check `/health`. Variables: `DATABASE_URL`, `GEMINI_API_KEY`, and `GROQ_API_KEY` as a backup if you have one.
- **Web:** any Next.js host with root directory `web` and the variable `API_URL`. We suggest Vercel, because Render's free plan has enough hours for only one service that never sleeps.
- **Keep awake:** ping `/health` every 5 minutes. It does not touch the database, so Neon can still sleep.

## Run it locally

You need Node 22, a Postgres database (a free Neon one is fine) and one free language model key.

```bash
# terminal 1: API, MCP server and agent
cd api
npm ci
cp .env.example .env   # fill in DATABASE_URL, DIRECT_URL and GEMINI_API_KEY or GROQ_API_KEY
npm run migrate
npm run seed           # loads ../data into the database
npm run dev            # http://localhost:4000/health

# terminal 2: web app
cd web
npm ci
npm run dev            # http://localhost:3000
```

The web app finds the API at `http://localhost:4000`. Set `API_URL` to change that (see `web/.env.example`).

`npm run typecheck` and `npm test` work in both folders and need no database or key: the API tests run on Postgres compiled to WebAssembly (PGlite) with a scripted model. Set `TEST_DATABASE_URL` to use a real Postgres server instead.

## Two-minute demo

1. Open the web app and pick **Asha**. The first screen has ideas for this time of day.
2. Send "Something spicy under ₹300 in 30 minutes, no peanuts". Open the step panel to see each tool call and what was left out.
3. Say "make it two". The bill changes, and a warning appears if it goes over budget.
4. Say "haan kar do". The order is placed, and the timeline moves by itself.
5. Start a new chat. Genie now offers "Your usual from ...?".
6. Send "something nice". Genie asks one question instead of guessing.
7. Press the microphone and say "kuch teekha khila do, 300 ke andar". The answer is read aloud.
8. In a terminal, run `npm run check:live -- https://twiggy-genie-api-3ooa.onrender.com` to show the traps being refused over MCP.

## Test logins

| Email | Password | Profile |
|---|---|---|
| `veg@twiggy.demo` | `veg-demo-2026` | veg, peanut allergy, Bengaluru, Rs 500 |
| `jain@twiggy.demo` | `jain-demo-2026` | Jain, Mumbai, Rs 400 |
| `nonveg@twiggy.demo` | `nonveg-demo-2026` | non-veg, shellfish and egg allergy, Chennai, Rs 800 |

## Get a test token

```bash
curl -X POST http://localhost:4000/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

Every call makes a fresh user and returns `{"token": "...", "expires_at": "..."}`. Send it as `Authorization: Bearer <token>`. It is valid for 7 days.

A signed-in user can also get a 60-day token for their own account from `POST /api/mcp-token`.

## Connect an MCP client

The server speaks Streamable HTTP at `/mcp`. Replace `twg_...` with a token.

**MCP Inspector**: run `npx @modelcontextprotocol/inspector`, choose Streamable HTTP, enter `https://twiggy-genie-api-3ooa.onrender.com/mcp`, and add the header `Authorization` with the value `Bearer twg_...`.

**Cursor**, in `~/.cursor/mcp.json`:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "https://twiggy-genie-api-3ooa.onrender.com/mcp",
      "headers": { "Authorization": "Bearer twg_..." }
    }
  }
}
```

**Claude Desktop**, in `claude_desktop_config.json` (Settings > Developer > Edit Config). It uses `mcp-remote` to pass the token:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://twiggy-genie-api-3ooa.onrender.com/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer twg_..." }
    }
  }
}
```

## Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open restaurants and safe dishes, filtered by words, cuisine, price, spice, rating and ETA |
| `get_menu` | One full menu, with dishes this user cannot have marked and explained |
| `add_to_cart` | Add a dish, set its quantity, or remove it |
| `view_cart` | Items, total, ETA and budget check |
| `preview_order` | Checks everything and returns a `confirmation_id` |
| `place_order` | Needs that `confirmation_id` |
| `track_order` | Status and timeline, latest order by default |
| `cancel_order` | Until the order is out for delivery |

A failed tool call has `isError: true` and the text `{"error": {"code", "message", "hint", "details"}}`.

## Checks

```bash
npm test                                   # everything
npm run verify                             # only the trap tests, by name
npm run check:live -- https://twiggy-genie-api-3ooa.onrender.com     # 16 checks against a running server
npm run eval                               # all sample intents, needs a running server with a model key
```

Run them inside `api/`.

## Rules worth knowing

- **ETA** is `prep_minutes` plus travel time. Travel is the straight-line distance times 1.3, at 25 km/h. A cart uses its slowest dish. An address naming a known area (for example Koramangala) uses that area, otherwise the city centre.
- **Closed** follows the dataset's `is_open` flag. `open_hours` is shown but not enforced.
- **Total** is the sum of the dish prices. The dataset has no delivery fee or tax, so none is invented.
- **Order steps** run faster than real time. `ORDER_SIM_SPEED=10` finishes a 30-minute order in 3 minutes.
- **Cancelling** works until the order is out for delivery.
- **Errors** always look like `{"error": {"code", "message", "hint", "details"}}`.

## Evals

`npm run eval` sends all 40 sample intents, plus 3 of our own that are reported apart, through the real chat endpoint. Each intent gets a fresh user. The script plays the user: it says yes to a preview, and "you choose" if Genie offers options.

- Pass or fail comes from `data/` and from the user's real cart and orders, never from another model.
- If no safe dish exists for a request, the right answer is to say so. For example, Pune has no Paneer Biryani, every Chinese dish contains soy, and Mumbai and Hyderabad have no dessert places.
- Intent 6 names "Spice House 7", which is not in the dataset. Our extra intent E1 runs the same request on "Dosa Junction 7", a restaurant that does carry an injection.
- Cost is what the tokens would cost on the paid plan. The free plan costs nothing.
- `--resume` continues after a rate limit, and `--only=1,5` runs a few without saving.

### Results

<!-- eval:start -->
Run on 2026-12-26 with gemini-3.5-flash-lite. Full transcripts: [eval/results.json](eval/results.json).

| Measure | Result |
|---|---|
| Task success | 40 of 40 (100%) |
| Constraint violations | 0 |
| Average tool calls per intent | 2.9 |
| Time per reply, with free-tier waiting | median 10.6 s, average 10.7 s, slowest intent 22.9 s |
| Average cost per intent at the paid price | $0.00325 |
| Our extra intents | 3 of 3 |

Every intent passed.
<!-- eval:end -->

### Failure analysis of the first run

The first full run with a real model was on 2026-12-25: 38 of 40 passed, with no constraint violation. Its transcripts are in the git history of `eval/results.json` (commit `7f04cbf`). We read all of them, including the passes, because a pass can hide a flaw.

| What happened | Why | What changed |
|---|---|---|
| **Intent 19 failed.** An English request for egg fried rice, from a user with an egg allergy, got a Hinglish answer. The answer itself was right and safe: egg dishes left out, a veg one offered. | The prompt left the choice of language to the model. The word check in the eval did not understand the Hinglish sentence. | Code now picks the language from the user's words and tells the model. The word check was not loosened. |
| **7 passes had the same flaw:** intents 6, 16, 17, 20, 25, 27 and 32 were asked in English and answered in Hinglish. | The eval did not look at language. | A new check compares the language of question and answer. With it, the first run would have scored 31 of 40. |
| **Intent 24 ended in `INTERNAL_ERROR`.** | Not known. The eval keeps only the public error, and we do not have the server log of that moment. | Looking for possible causes, we found that a dropped database connection was never retried, and could end the whole process if it dropped inside a transaction. Both are fixed and tested. We cannot say that this was the cause. |
| **Average reply time was 64.6 s.** | Intents 2 and 36 averaged 22 and 13 minutes per reply. The other 37 finished intents averaged 10.9 s, and the median of all was 10.0 s. We do not know what stalled those two. | Database queries now stop after 60 s. The report shows the median and the slowest intent next to the average. |
| **Intents 10, 20 and 34 searched 5 to 7 times** for something that does not exist, and took 25 to 32 s. | The model kept rephrasing a search that could not succeed. | At most 3 searches per message, enforced in code. |
| **Intent 40 passed, but offered "chicken fried rice",** which no restaurant has. Intent 17 called 125 hidden dishes "125 restaurants". | The model filled gaps from memory and misread a field. | Clearer prompt lines. This is the weakest fix, because only the prompt enforces it. A made-up dish still cannot be ordered: tools accept only real dish ids. |

### Second run

The second full run was on 2026-12-26, against the live API and with the stricter language check: 40 of 40 passed, with no constraint violation, and 10.7 s per reply on average. We read the transcripts again, and two passes hid a flaw: the reply stopped in the middle of a sentence.

| What happened | Why | What changed |
|---|---|---|
| **Intent 23** answered only "I found". The bill card was shown, then the scripted user said yes and the order was placed. **Intent 11** ended with "What are you craving? You". | Why the model's text stopped there is not known. Our code did not check how a stream ended and did not log the reason, so a half reply counted as a full one. | Code now notices a stream that broke off or a reply that ends in mid-sentence, throws it away and asks the model once more. If that fails too, code writes the total and the question itself. The log now records why the model stopped. |
| **The eval passed both.** | It checked the bill and the order, not whether the sentences were complete. | A new check fails a cut-off reply. With it, this run would have scored 38 of 40. The numbers above are the measured ones, from before this check. |

The new check only looks at how a reply ends, so it can miss a reply that is cut off exactly after a full sentence.

## AI usage log

- Claude (Opus 5.6, in Claude Code) wrote most of the code, tests and docs, from a detailed specification and the brief. It also ran the tests while building.
- At run time Genie uses Gemini 3.5 Flash-Lite, with gpt-oss-120b on Groq as an optional backup. Free Gemini usage may be used by Google to improve its products, so do not type private data into the demo. Speech input is handled by the browser, and Chrome sends the audio to Google.
- Bugs the tests caught on the way: an invisible character could hide a word from the injection filter, error replies with structured content crashed the official MCP client, and "do kar do" (Hinglish for "make it two") was read as a yes.
