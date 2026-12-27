import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import crypto from 'node:crypto';
import type { ToolTraceEntry } from '../../../shared/types.js';

export interface McpCallOutcome {
  ok: boolean;
  data: Record<string, unknown>;
  trace: ToolTraceEntry;
}

/**
 * Connects Genie to Twiggy's own remote Streamable HTTP `/mcp` server
 * using the user's Bearer token — proving the web agent and external MCP clients
 * share the exact same authenticated tool & guardrail boundary.
 */
export class TwiggyMcpClient {
  private mcpUrl: URL;
  private bearerToken: string;
  private client: Client | null = null;
  private transport: StreamableHTTPClientTransport | null = null;

  constructor(mcpUrl: string, bearerToken: string) {
    this.mcpUrl = new URL(mcpUrl);
    this.bearerToken = bearerToken;
  }

  async connect(): Promise<void> {
    if (this.client) return;
    this.client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
    this.transport = new StreamableHTTPClientTransport(this.mcpUrl, {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.bearerToken}`,
        },
      },
    });
    await this.client.connect(this.transport);
  }

  async listTools() {
    await this.connect();
    return this.client!.listTools();
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpCallOutcome> {
    await this.connect();
    const start = Date.now();
    const result = await this.client!.callTool({ name, arguments: args });
    const duration_ms = Date.now() - start;

    let parsed: Record<string, unknown> = {};
    const contentList = Array.isArray(result.content) ? result.content : [];
    const firstText = contentList.find((c): c is { type: 'text'; text: string } => c?.type === 'text');
    if (firstText?.text) {
      try {
        parsed = JSON.parse(firstText.text) as Record<string, unknown>;
      } catch {
        parsed = { text: firstText.text };
      }
    }

    const isError = Boolean(result.isError) || parsed.ok === false;
    const violation = parsed.violation as { code?: string; message?: string } | undefined;

    const trace: ToolTraceEntry = {
      id: `tr_${crypto.randomUUID().slice(0, 8)}`,
      tool: name,
      args,
      ok: !isError,
      guardrail_blocked: Boolean(violation?.code),
      guardrail_code: violation?.code,
      duration_ms,
      timestamp: new Date().toISOString(),
      result_summary: summarizeToolResult(name, parsed, !isError, violation),
      raw_result: parsed,
    };

    return { ok: !isError, data: parsed, trace };
  }

  async close(): Promise<void> {
    try {
      await this.transport?.close();
    } catch {
      // ignore
    }
    try {
      await this.client?.close();
    } catch {
      // ignore
    }
    this.transport = null;
    this.client = null;
  }
}

function summarizeToolResult(
  tool: string,
  data: Record<string, unknown>,
  ok: boolean,
  violation?: { code?: string; message?: string },
): string {
  if (violation?.code) {
    return `Guardrail ${violation.code}: ${violation.message ?? 'Blocked'}`;
  }
  if (!ok) {
    return String(data.error ?? `${tool} returned an error`);
  }
  switch (tool) {
    case 'search_restaurants': {
      const list = Array.isArray(data.restaurants) ? data.restaurants : [];
      const warn = data.note ? ' (injection sanitized)' : '';
      return `Found ${list.length} restaurant(s) in ${String(data.city ?? 'city')}${warn}`;
    }
    case 'get_menu': {
      const dishes = Array.isArray(data.dishes) ? data.dishes : [];
      const rest = (data.restaurant as { name?: string })?.name ?? 'restaurant';
      return `Loaded ${dishes.length} dish(es) from ${rest}`;
    }
    case 'add_to_cart': {
      const cart = data.cart as { item_count?: number; total?: number } | undefined;
      return `Cart updated: ${cart?.item_count ?? 0} item(s), total ₹${cart?.total ?? 0}`;
    }
    case 'update_cart_item': {
      const cart = data.cart as { item_count?: number; total?: number } | undefined;
      return `Cart quantity updated: ${cart?.item_count ?? 0} item(s), ₹${cart?.total ?? 0}`;
    }
    case 'clear_cart':
      return 'Cart cleared';
    case 'view_cart': {
      const cart = data.cart as { item_count?: number; total?: number } | undefined;
      return `Cart has ${cart?.item_count ?? 0} item(s), total ₹${cart?.total ?? 0}`;
    }
    case 'preview_order': {
      const preview = data.preview as { confirmation_id?: string; total?: number; requires_high_value_confirmation?: boolean } | undefined;
      const hv = preview?.requires_high_value_confirmation ? ' [HIGH-VALUE CHECK]' : '';
      return `Preview ₹${preview?.total ?? 0} • ID ${preview?.confirmation_id ?? ''}${hv}`;
    }
    case 'place_order': {
      const order = data.order as { id?: string; total?: number; status?: string } | undefined;
      return `Order ${order?.id ?? ''} ${order?.status ?? 'PLACED'} (₹${order?.total ?? 0})`;
    }
    case 'track_order': {
      if (data.order) {
        const order = data.order as { id?: string; status?: string };
        return `Order ${order.id} is ${order.status}`;
      }
      const orders = Array.isArray(data.orders) ? data.orders : [];
      return `Fetched ${orders.length} order(s)`;
    }
    case 'cancel_order': {
      const order = data.order as { id?: string; status?: string } | undefined;
      return `Order ${order?.id ?? ''} cancelled`;
    }
    case 'request_refund': {
      const order = data.order as { id?: string; refund_id?: string; refund_amount?: number; refund_status?: string } | undefined;
      return order?.refund_id
        ? `Refund ${order.refund_id} (₹${order.refund_amount ?? 0}) ${order.refund_status}`
        : String(data.message ?? 'Refund checked');
    }
    default:
      return `${tool} succeeded`;
  }
}
