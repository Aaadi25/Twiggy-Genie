import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import { errorEvent, listConversations, loadConversation, runTurn } from './agent/genie.js';
import type { Llm } from './agent/llm.js';
import { config } from './config.js';
import type { Ctx } from './context.js';
import { AppError, toAppError } from './lib/errors.js';
import { areasByCity, CITY_NAMES } from './lib/geo.js';
import { ALLERGENS, DIETS } from './lib/rules.js';
import { mcpRouter } from './mcp/http.js';
import * as cart from './services/cart.js';
import * as catalog from './services/catalog.js';
import * as orders from './services/orders.js';
import { getSuggestions } from './services/suggestions.js';
import * as users from './services/users.js';
import { openStream } from './sse.js';

const ChatInput = z.object({
  message: z.string().trim().min(1).max(500),
  conversation_id: z.string().max(40).nullish(),
});

/** Counts per signed-in user where there is one, because all web users arrive through the web server's address. */
const limiter = (perMinute: number) =>
  rateLimit({
    windowMs: 60_000, limit: perMinute, standardHeaders: true, legacyHeaders: false,
    keyGenerator: (req, res) => (res.locals.user as users.User | undefined)?.id ?? ipKeyGenerator(req.ip ?? ''),
    handler: (_req, res) => {
      const error = new AppError('RATE_LIMITED', 'Too many requests.', 'Wait a minute and try again.', 429);
      res.status(429).json({ error });
    },
  });

/** Query strings are text; turn "300" and "true" into the types the schema expects. */
const fromQueryString = (query: Request['query']) =>
  Object.fromEntries(Object.entries(query).map(([key, value]) => {
    if (key === 'query' || key === 'cuisine' || key === 'sort') return [key, value];
    if (key === 'exclude_allergens') return [key, String(value).split(',').filter(Boolean)];
    if (value === 'true' || value === 'false') return [key, value === 'true'];
    return [key, value === '' ? undefined : Number(value)];
  }));

export function createApp(ctx: Ctx, llm: Llm) {
  const app = express();
  app.set('trust proxy', 1); // Render puts one proxy in front of the service
  app.disable('x-powered-by');
  app.use(helmet());
  // Any origin may reach /mcp: it takes only a bearer token, never cookies, and browser-based MCP clients need it.
  app.use('/mcp', cors({ exposedHeaders: ['WWW-Authenticate', 'Mcp-Session-Id', 'Mcp-Protocol-Version'] }));
  app.use('/api', cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '100kb' }));

  // No database call here: the uptime pinger hits this often and Neon should be free to sleep.
  app.get('/health', (_req, res) => void res.json({ status: 'ok' }));
  app.get('/health/db', limiter(20), async (_req, res) => {
    const [row] = await ctx.db.query<{ n: number }>('SELECT count(*)::int AS n FROM dishes');
    res.json({ status: 'ok', dishes: row!.n });
  });

  app.use('/mcp', limiter(600), mcpRouter(ctx));

  const api = express.Router();
  api.get('/meta', (_req, res) => void res.json({
    cities: CITY_NAMES, areas: areasByCity(), cuisines: catalog.CUISINES, diets: DIETS, allergens: ALLERGENS,
  }));

  const authLimit = limiter(60);
  api.post('/auth/signup', authLimit, async (req, res) =>
    void res.status(201).json(await users.signup(ctx, users.SignupInput.parse(req.body))));
  api.post('/auth/login', authLimit, async (req, res) =>
    void res.json(await users.login(ctx, users.LoginInput.parse(req.body))));
  api.post('/eval/token', limiter(120), async (req, res) =>
    void res.json(await users.createEvalUser(ctx, users.EvalTokenInput.parse(req.body))));

  // Everything below needs a token. Handlers only ever use the id of the user it belongs to.
  api.use(async (req, res, next) => {
    res.locals.user = await users.authenticate(ctx, req.headers.authorization);
    next();
  });
  const me = (res: Response) => res.locals.user as users.User;

  api.post('/auth/logout', async (req, res) => {
    await users.logout(ctx, req.headers.authorization!);
    res.status(204).end();
  });
  api.get('/profile', (_req, res) => void res.json({ user: me(res) }));
  api.patch('/profile', async (req, res) =>
    void res.json({ user: await users.updateProfile(ctx, me(res), users.ProfileInput.parse(req.body)) }));
  api.post('/mcp-token', authLimit, async (_req, res) =>
    void res.status(201).json(await users.issueToken(ctx, me(res).id, 'mcp')));

  api.get('/restaurants', async (req, res) =>
    void res.json(await catalog.searchRestaurants(ctx, me(res), catalog.SearchInput.parse(fromQueryString(req.query)))));
  api.get('/restaurants/:id/menu', async (req, res) =>
    void res.json(await catalog.getMenu(ctx, me(res), req.params.id)));

  api.get('/cart', async (_req, res) => void res.json(await cart.viewCart(ctx, me(res))));
  api.post('/cart/items', async (req, res) =>
    void res.json(await cart.changeCartItem(ctx, me(res), cart.CartItemInput.parse(req.body))));
  api.delete('/cart', async (_req, res) => void res.json(await cart.clearCart(ctx, me(res))));

  api.post('/orders/preview', async (req, res) =>
    void res.json(await orders.previewOrder(ctx, me(res), orders.PreviewInput.parse(req.body ?? {}))));
  api.post('/orders', async (req, res) =>
    void res.status(201).json(await orders.placeOrder(ctx, me(res), orders.PlaceInput.parse(req.body))));
  api.get('/orders', async (_req, res) => void res.json({ orders: await orders.listOrders(ctx, me(res).id) }));
  api.get('/orders/:id', async (req, res) => void res.json(await orders.trackOrder(ctx, me(res).id, req.params.id)));
  api.post('/orders/:id/cancel', async (req, res) =>
    void res.json(await orders.cancelOrder(ctx, me(res).id, req.params.id)));
  api.get('/orders/:id/stream', async (req, res) => {
    const user = me(res);
    let order = await orders.trackOrder(ctx, user.id, req.params.id); // a wrong id still gets a normal 404
    const stream = openStream(res);
    let shown = '';
    while (stream.open) {
      if (order.status !== shown) stream.send(order);
      shown = order.status;
      if (!order.next) break;
      // The simulator knows when the next step is due, so sleep until then (10 s at most, to notice a cancel).
      const wait = new Date(order.next.at).getTime() - ctx.now().getTime() + 50;
      await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(wait, 200), 10_000)));
      if (!stream.open) break;
      try {
        order = await orders.trackOrder(ctx, user.id, req.params.id);
      } catch (err) {
        console.warn('Order stream stopped:', (err as Error).message);
        break; // the browser reconnects by itself
      }
    }
    stream.end();
  });

  api.get('/suggestions', async (_req, res) => void res.json(await getSuggestions(ctx, me(res))));
  api.get('/chats', async (_req, res) => void res.json({ chats: await listConversations(ctx, me(res).id) }));
  api.get('/chats/:id', async (req, res) => {
    const { id, title, messages } = await loadConversation(ctx, me(res).id, req.params.id);
    res.json({ id, title, messages });
  });
  api.post('/chat', limiter(30), async (req, res) => {
    const { message, conversation_id } = ChatInput.parse(req.body);
    const stream = openStream(res);
    try {
      await runTurn(ctx, llm, me(res), { message, conversationId: conversation_id ?? undefined }, (e) => stream.send(e));
    } catch (err) {
      stream.send(errorEvent(err));
    }
    stream.end();
  });
  app.use('/api', api);

  app.use((_req, _res, next) => next(new AppError('NOT_FOUND', 'There is nothing at this address.', 'Check the path.', 404)));
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const error = toAppError(err);
    res.status(error.status).json({ error });
  });
  return app;
}
