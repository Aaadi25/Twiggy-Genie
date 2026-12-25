# Architecture

```mermaid
flowchart LR
  subgraph clients [Clients]
    browser[Browser]
    other[Claude Desktop, Cursor, MCP Inspector]
  end
  subgraph web [web: Next.js]
    proxy[Proxy, keeps the token in an httpOnly cookie]
  end
  subgraph api [api: one Express service]
    rest[REST /api]
    mcp[MCP server /mcp, 8 tools]
    genie[Genie agent]
    policy[Policy: ask, act or confirm]
    services[Services: catalog, cart, orders, users]
  end
  llm[Gemini, backup Groq]
  db[(Postgres on Neon)]

  browser --> proxy --> rest
  proxy -->|chat, server-sent events| genie
  other -->|Streamable HTTP and bearer token| mcp
  genie --> policy
  genie <-->|text and tool calls| llm
  genie -->|same tools, in memory| mcp
  rest --> services
  mcp --> services
  services --> db
```

All rules live in `api/src/services` and `api/src/lib/rules.ts`. REST, MCP and Genie are three doors to the same code, so none of them can skip a check.

## Data model

```mermaid
erDiagram
  users ||--o{ access_tokens : "logs in with"
  users ||--o| carts : has
  users ||--o{ orders : places
  users ||--o{ order_confirmations : previews
  users ||--o{ conversations : chats
  restaurants ||--o{ dishes : serves
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "is in"
  orders ||--|{ order_items : contains
  orders ||--|{ order_events : "goes through"
  order_confirmations |o--o| orders : creates
```

- `access_tokens` stores only SHA-256 hashes. Passwords are salted scrypt hashes.
- `carts.version` goes up on every change and never down.
- `order_items` copies the name and price, so an old order stays correct if a menu changes.
- `conversations.messages` is what the user sees. `conversations.state` is what the agent must remember in code.

## The confirmation id

`preview_order` checks the cart and stores a confirmation: user, expiry (10 minutes) and a fingerprint of the cart version, dishes, quantities, prices, restaurant and address. `place_order` runs in one transaction:

1. Lock the confirmation row. Unknown, or another user's: refuse.
2. Already used: refuse, and name the order it made. Expired: refuse.
3. Lock the cart and work out the fingerprint again. Any difference: refuse.
4. Check opening, city, diet and allergens again.
5. Above Rs 2,000: the first attempt is always refused, even if the agent already claims a second yes.
6. Create the order, mark the id as used and empty the cart, all together.

It lives in code because a prompt is only a request. A model can be confused or tricked by text in a menu. A missing database row cannot.

## Ask or act

`api/src/agent/policy.ts` decides before the model is called:

| Situation | Decision |
|---|---|
| A preview is waiting and every word of the message fits a plain yes | **Confirm**: code calls `place_order`. No model is involved |
| "make it two" with an empty cart and no earlier message | **Ask** one question |
| No dish, cuisine, price, time, spice or diet in the message, and nothing before it | **Ask** one question |
| "My usual", with past orders | **Act** on the order history. Without past orders: **Ask** |
| Genie asked a question just now | **Act** on whatever the user answered |
| Everything else | **Act**: search, add, preview |

When the decision is "ask", the model gets no tools, so it can only ask. The model never gets `place_order` at all.

## Memory of past orders

`api/src/services/suggestions.ts` works out the usual from the last 30 orders: the restaurant ordered from most, and the dish chosen most often there. Cancelled orders, closed restaurants and dishes that no longer fit the profile do not count. It is a query over orders, not a separate store, so there is nothing to keep in sync. The model gets it as one line with real dish ids and is told never to add it unasked.

## The live cart panel

The web chat shows the user's real cart beside the conversation (`web/src/components/cart-panel.tsx`). It reads `/api/cart` again after every cart tool call and when the user returns to the tab, so it also shows changes made from Claude or Cursor. Changing a quantity there goes through the same checks as every other door. It also makes the bill in the chat out of date: the button on it disappears, and the server would refuse the old confirmation id anyway.

## Guardrails

| Risk | Where it is stopped |
|---|---|
| Allergen or diet | `assertDishAllowed`, when adding, previewing and placing |
| "no peanuts" said only in the chat | Genie's code adds it to every tool call. Other agents can use `avoid_allergens` and `also_diet` |
| Injected restaurant text | Suspicious sentences are removed and the rest is marked as data. More importantly, no text can create a confirmation, change an address or say yes |
| Another user's data | Every query is limited to the user the token belongs to |
| Model forgets the preview | Code makes the preview and adds it to the answer |
| Model is down after a yes | The order was placed by code, and a fixed sentence confirms it |

## Trade-offs

- **No background job for orders.** Each step has a planned time, and whoever reads the order applies the steps that are due. This survives restarts and lets the free database sleep. The cost: a row can be out of date until someone reads it.
- **Stateless MCP.** Every request carries its token and gets its own server object. Restarts break nothing, but the server cannot push messages to clients.
- **Genie calls the MCP server in memory.** It uses the same tools and schemas without a network trip to itself.
- **Diet and allergy text filters are for finding, not for safety.** Search understands "no peanuts", but the check on the dish itself is what protects the user.
- **No geocoding service.** Addresses use known areas or the city centre, and travel is distance times 1.3 at 25 km/h. ETAs are estimates.
- **`is_open` decides, not `open_hours`.** The dataset says so, and it keeps behaviour the same at any hour.
- **Search reads one city into memory** (about 500 dishes). That is simple and fast here. With a much larger catalogue it should move into SQL.
- **One turn at a time per user is tracked in memory.** With several API servers this lock would have to move to the database.
- **Free model limits.** Calls are spaced out, retried with the wait the provider asks for, then sent to the backup. Long tool results are shortened before the model sees them.
