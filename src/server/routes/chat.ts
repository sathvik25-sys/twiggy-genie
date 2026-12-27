import { Router } from 'express';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { type AuthedRequest, requireAuth } from '../security/auth.js';
import { viewCart } from '../services/cart.js';
import { runGenieTurn } from '../services/genie/agent.js';
import { detectLlmConfig } from '../services/genie/llmProvider.js';
import type { SessionState } from '../services/genie/planner.js';
import type { ChatMessage } from '../../shared/types.js';

function getOrCreateSession(db: DatabaseSync, userId: string, sessionId?: string): { id: string; state: SessionState } {
  if (sessionId) {
    const row = db
      .prepare('SELECT id, state_json FROM chat_sessions WHERE id = ? AND user_id = ?')
      .get(sessionId, userId) as { id: string; state_json: string } | undefined;
    if (row) {
      try {
        return { id: row.id, state: JSON.parse(row.state_json) as SessionState };
      } catch {
        return { id: row.id, state: {} };
      }
    }
  }
  const latest = db
    .prepare('SELECT id, state_json FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1')
    .get(userId) as { id: string; state_json: string } | undefined;
  if (latest) {
    try {
      return { id: latest.id, state: JSON.parse(latest.state_json) as SessionState };
    } catch {
      return { id: latest.id, state: {} };
    }
  }
  const id = `CS_${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO chat_sessions (id, user_id, state_json, created_at, updated_at)
    VALUES (?, ?, '{}', ?, ?)
  `).run(id, userId, now, now);
  return { id, state: {} };
}

function loadMessages(db: DatabaseSync, userId: string, sessionId: string): ChatMessage[] {
  const rows = db
    .prepare('SELECT id, role, content, metadata_json, created_at FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY created_at ASC LIMIT 80')
    .all(sessionId, userId) as unknown as Array<{
    id: string;
    role: 'user' | 'assistant';
    content: string;
    metadata_json: string;
    created_at: string;
  }>;

  return rows.map((r) => {
    let meta: Partial<ChatMessage> = {};
    try {
      meta = JSON.parse(r.metadata_json) as Partial<ChatMessage>;
    } catch {
      meta = {};
    }
    return {
      ...meta,
      id: r.id,
      role: r.role,
      content: r.content,
      created_at: r.created_at,
    };
  });
}

export function createChatRouter(db: DatabaseSync, getSelfBaseUrl: (port?: number) => string): Router {
  const router = Router();
  const auth = requireAuth(db);

  // GET /api/chat/session — load current conversation + provider badge
  router.get('/chat/session', auth, (req: AuthedRequest, res) => {
    const session = getOrCreateSession(db, req.user!.id, typeof req.query.session_id === 'string' ? req.query.session_id : undefined);
    const llm = detectLlmConfig();
    res.json({
      session_id: session.id,
      messages: loadMessages(db, req.user!.id, session.id),
      provider: llm ? `${llm.provider}:${llm.model}` : 'twiggy-local-mcp',
    });
  });

  // POST /api/chat/reset — start fresh conversation
  router.post('/chat/reset', auth, (req: AuthedRequest, res) => {
    const id = `CS_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO chat_sessions (id, user_id, state_json, created_at, updated_at)
      VALUES (?, ?, '{}', ?, ?)
    `).run(id, req.user!.id, now, now);
    res.json({ session_id: id, messages: [] });
  });

  // POST /api/chat — SSE streaming Genie reply with live tool traces (G1)
  router.post('/chat', auth, async (req: AuthedRequest, res) => {
    const parsed = z
      .object({
        message: z.string().min(1).max(1000),
        session_id: z.string().optional(),
        mode: z.enum(['auto', 'local', 'llm']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'INVALID_INPUT', details: parsed.error.flatten() });
      return;
    }

    const user = req.user!;
    const bearerToken = req.bearerToken!;
    const session = getOrCreateSession(db, user.id, parsed.data.session_id);
    const history = loadMessages(db, user.id, session.id).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const userMsgId = `MSG_${crypto.randomUUID().slice(0, 10)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO chat_messages (id, session_id, user_id, role, content, metadata_json, created_at)
      VALUES (?, ?, ?, 'user', ?, '{}', ?)
    `).run(userMsgId, session.id, user.id, parsed.data.message.trim(), now);

    const wantsStream = req.headers.accept?.includes('text/event-stream');
    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
    }

    const sendEvent = (event: string, data: unknown) => {
      if (wantsStream) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const mcpUrl = `${getSelfBaseUrl()}/mcp`;
      const outcome = await runGenieTurn({
        message: parsed.data.message.trim(),
        history,
        user,
        bearerToken,
        mcpUrl,
        state: session.state,
        mode: parsed.data.mode ?? 'auto',
        onTrace: (trace) => sendEvent('trace', trace),
      });

      const updatedCart = viewCart(db, user);
      const assistantMsgId = `MSG_${crypto.randomUUID().slice(0, 10)}`;
      const finishedAt = new Date().toISOString();

      const assistantMsg: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: outcome.reply,
        created_at: finishedAt,
        stop_reason: outcome.stop_reason,
        tool_traces: outcome.traces,
        preview: outcome.preview ?? null,
        order: outcome.order ?? null,
        suggested_dishes: outcome.suggested_dishes,
        suggested_restaurants: outcome.suggested_restaurants,
        quick_replies: outcome.quick_replies,
        provider: outcome.provider,
      };

      db.prepare(`
        INSERT INTO chat_messages (id, session_id, user_id, role, content, metadata_json, created_at)
        VALUES (?, ?, ?, 'assistant', ?, ?, ?)
      `).run(assistantMsgId, session.id, user.id, outcome.reply, JSON.stringify(assistantMsg), finishedAt);

      db.prepare('UPDATE chat_sessions SET state_json = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
        JSON.stringify(outcome.state),
        finishedAt,
        session.id,
        user.id,
      );

      if (wantsStream) {
        // Stream tokens progressively for crisp chat feel
        const chunks = outcome.reply.match(/\S+\s*/g) ?? [outcome.reply];
        for (let i = 0; i < chunks.length; i += 2) {
          sendEvent('token', { delta: chunks.slice(i, i + 2).join('') });
          await new Promise((r) => setTimeout(r, 12));
        }
        sendEvent('done', {
          session_id: session.id,
          message: assistantMsg,
          cart: updatedCart,
          latency_ms: outcome.latency_ms,
          estimated_cost_usd: outcome.estimated_cost_usd,
        });
        res.end();
      } else {
        res.json({
          session_id: session.id,
          message: assistantMsg,
          cart: updatedCart,
          latency_ms: outcome.latency_ms,
          estimated_cost_usd: outcome.estimated_cost_usd,
        });
      }
    } catch (err) {
      const msg = (err as Error).message || 'Agent error';
      if (wantsStream) {
        sendEvent('error', { error: msg });
        res.end();
      } else {
        res.status(500).json({ error: msg });
      }
    }
  });

  return router;
}
