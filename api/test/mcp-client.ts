import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { expect } from 'vitest';
import type { App } from './helpers.js';

export async function listen(app: App) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, close: () => server.close() };
}

/** The official MCP client over real HTTP, the same way an outside agent connects. */
export async function mcpClient(url: string, token: string) {
  const client = new Client({ name: 'twiggy-tests', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  const { tools } = await client.listTools(); // also makes the client check results against the output schemas
  return {
    client, tools,
    async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
      const res = await client.callTool({ name, arguments: args });
      const [text] = res.content as { text: string }[];
      const body = JSON.parse(text!.text);
      if (!res.isError) expect(res.structuredContent).toEqual(body);
      return { ok: !res.isError, ...body };
    },
  };
}
