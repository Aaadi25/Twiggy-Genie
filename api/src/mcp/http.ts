import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { Router, type Response } from 'express';
import type { Ctx } from '../context.js';
import { AppError, toAppError } from '../lib/errors.js';
import { authenticate, type User } from '../services/users.js';
import { callTool, INSTRUCTIONS, TOOL_LIST } from './tools.js';

/** The low-level Server is used, not McpServer, so that bad arguments get our own error format too. */
export function createMcpServer(ctx: Ctx, user: User): Server {
  const server = new Server({ name: 'twiggy', title: 'Twiggy food ordering', version: '1.0.0' },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: TOOL_LIST }));
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => callTool(ctx, user, params.name, params.arguments));
  return server;
}

function fail(res: Response, error: AppError, rpcCode: number) {
  res.status(error.status).json({ jsonrpc: '2.0', error: { code: rpcCode, message: error.message, data: error }, id: null });
}

/**
 * Stateless Streamable HTTP: each request carries its token and gets its own server object bound to
 * that user. Nothing is shared between users, and a restart of the service breaks no session.
 */
export function mcpRouter(ctx: Ctx): Router {
  const router = Router();
  router.post('/', async (req, res) => {
    try {
      const user = await authenticate(ctx, req.headers.authorization);
      const server = createMcpServer(ctx, user);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on('close', () => void server.close());
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      const error = toAppError(err);
      if (res.headersSent) return void res.end();
      if (error.status === 401) res.set('WWW-Authenticate', 'Bearer realm="twiggy"');
      fail(res, error, error.status === 401 ? -32001 : -32603);
    }
  });
  router.all('/', (_req, res) => {
    res.set('Allow', 'POST');
    fail(res, new AppError('METHOD_NOT_ALLOWED', 'This MCP server is stateless, so only POST is supported.',
      'Connect with an MCP client over Streamable HTTP.', 405), -32000);
  });
  return router;
}
