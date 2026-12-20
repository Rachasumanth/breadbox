import type { Catalog } from '@breadbox/catalog';
import type { ProjectDoc } from '@breadbox/schema';
import { validateToolArgs, type ToolDefinition } from '@breadbox/tool-registry';

export interface McpState {
  doc: ProjectDoc;
  catalog: Catalog;
}

export interface RpcContext {
  tools: ToolDefinition[];
  toolMap: Record<string, ToolDefinition>;
  onMutate?: () => void;
}

export const SERVER_INFO = { name: 'breadbox', version: '0.1.0' };
export const DEFAULT_PROTOCOL_VERSION = '2025-06-18';

/**
 * Handle a single JSON-RPC 2.0 message from an MCP client.
 * Returns a response object, or null for notifications.
 */
export async function handleRpc(msg: any, state: McpState, ctx: RpcContext): Promise<any | null> {
  if (!msg || msg.jsonrpc !== '2.0') {
    return { jsonrpc: '2.0', id: msg?.id ?? null, error: { code: -32600, message: 'Invalid Request' } };
  }
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  const ok = (result: unknown) => (isNotification ? null : { jsonrpc: '2.0', id, result });
  const fail = (code: number, message: string) => (isNotification ? null : { jsonrpc: '2.0', id, error: { code, message } });

  try {
    switch (method) {
      case 'initialize':
        return ok({
          protocolVersion: params?.protocolVersion ?? DEFAULT_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        });
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null;
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({
          tools: ctx.tools.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.parameters,
          })),
        });
      case 'tools/call': {
        if (!params || typeof params !== 'object' || Array.isArray(params)) return fail(-32602, 'Invalid params: expected an object with "name"');
        const name = params.name;
        if (typeof name !== 'string' || !name.trim()) return fail(-32602, 'Invalid params: "name" must be a non-empty string');
        const tool = Object.hasOwn(ctx.toolMap, name) ? ctx.toolMap[name] : undefined;
        if (!tool) return fail(-32602, `Unknown tool "${name}"`);
        const args = params.arguments === undefined ? {} : params.arguments;
        const validation = validateToolArgs(tool.parameters, args);
        if (!validation.ok) {
          return fail(-32602, `Invalid arguments for "${name}": ${validation.errors.join('; ')}`);
        }
        let result;
        try {
          result = await tool.handler({ doc: state.doc, catalog: state.catalog }, validation.value);
        } catch (e) {
          result = { ok: false, error: `Tool ${name} threw: ${(e as Error).message}` };
        }
        if (tool.mutates && result.ok) ctx.onMutate?.();
        return ok({
          content: [{ type: 'text', text: JSON.stringify(result) }],
          isError: !result.ok,
        });
      }
      case 'resources/list':
        return ok({ resources: [] });
      case 'prompts/list':
        return ok({ prompts: [] });
      default:
        return fail(-32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return fail(-32603, `Internal error: ${(e as Error).message}`);
  }
}
