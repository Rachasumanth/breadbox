// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import http from 'node:http';
import Fastify from 'fastify';
import { catalog } from '@breadbox/catalog';
import { getTemplate } from '@breadbox/projects';
import {
  ContextManager,
  OpenAICompatibleProvider,
  runBreadboxAgent,
  type AgentAttachment,
  type AgentProjectSnapshot,
  type ModelProvider,
  type ModelRequest,
  type ModelResponse,
} from '../src/index.js';
import { registerAgentRuntime } from '../../../backend/agent-runtime/src/index.js';

const IMAGE: AgentAttachment = {
  kind: 'image',
  name: 'robot.jpg',
  mime: 'image/jpeg',
  dataUrl: 'data:image/jpeg;base64,AAAA',
  size: 3,
};

const FILE: AgentAttachment = {
  kind: 'file',
  name: 'notes.txt',
  mime: 'text/plain',
  text: 'wheel radius 32mm',
  size: 17,
};

function snapshotFromTemplate(id = 'weather-station'): AgentProjectSnapshot {
  const doc = getTemplate(id);
  if (!doc) throw new Error(`missing template ${id}`);
  return { doc: structuredClone(doc), simConfig: { arena: { obstacles: [] } }, rlJobs: [] };
}

class ScriptedProvider implements ModelProvider {
  readonly name = 'scripted';
  requests: ModelRequest[] = [];
  constructor(private script: Array<(req: ModelRequest) => ModelResponse | Promise<ModelResponse>>) {}
  async complete(req: ModelRequest): Promise<ModelResponse> {
    this.requests.push(structuredClone(req));
    const idx = Math.min(this.requests.length - 1, this.script.length - 1);
    return this.script[idx](req);
  }
}

function toolCallResponse(calls: Array<{ name: string; args?: Record<string, unknown> }>, content = ''): ModelResponse {
  return {
    model: 'scripted',
    content,
    toolCalls: calls.map((c, i) => ({
      id: `tc_${Date.now()}_${i}_${Math.floor(Math.random() * 1e6)}`,
      type: 'function',
      function: { name: c.name, arguments: JSON.stringify(c.args ?? {}) },
    })),
    finishReason: 'tool_calls',
    usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130, costUsd: 0.0005 },
  };
}

function textResponse(content: string): ModelResponse {
  return {
    model: 'scripted',
    content,
    toolCalls: [],
    finishReason: 'stop',
    usage: { promptTokens: 100, completionTokens: 30, totalTokens: 130, costUsd: 0.0005 },
  };
}

const SKIP_ALL = ['mechanical', 'cad', 'erc', 'compile', 'sim'];

describe('Agent attachments — context & provider serialization', () => {
  it('ContextManager seeds attachments and counts image/file tokens roughly', () => {
    const cm = new ContextManager();
    cm.setSystem('SYSTEM');
    cm.addUser('plain');
    const baseline = cm.tokenEstimate();
    cm.addUser('with attachments', [IMAGE, FILE]);
    const msg = cm.messages[cm.messages.length - 1];
    expect(msg.attachments).toEqual([IMAGE, FILE]);
    expect(cm.tokenEstimate()).toBeGreaterThan(baseline + 1500);
  });

  it('OpenAICompatibleProvider maps image + file attachments into multimodal content and picks visionModel', async () => {
    const captured: any[] = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        const parsed = JSON.parse(body);
        captured.push(parsed);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: parsed.model,
            choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port;
    try {
      const provider = new OpenAICompatibleProvider({
        name: 'stub',
        apiKey: 'test',
        baseUrl: `http://127.0.0.1:${port}`,
        defaultModel: 'text-model',
        visionModel: 'vision-model',
      });

      await provider.complete({
        model: 'requested-model',
        messages: [
          { role: 'system', content: 'sys' },
          { role: 'user', content: 'look at this', attachments: [IMAGE, FILE] },
          { role: 'user', content: 'plain follow-up' },
        ],
        tools: [],
      });

      const body = captured[0];
      expect(body.model).toBe('vision-model');
      expect(body.messages[0].content).toBe('sys');
      expect(Array.isArray(body.messages[1].content)).toBe(true);
      expect(body.messages[1].content[0]).toEqual({
        type: 'text',
        text: 'look at this\n\n--- FILE: notes.txt ---\nwheel radius 32mm',
      });
      expect(body.messages[1].content[1]).toEqual({ type: 'image_url', image_url: { url: IMAGE.dataUrl } });
      expect(body.messages[1].attachments).toBeUndefined();
      expect(body.messages[2].content).toBe('plain follow-up');

      // A file-only message keeps multimodal text mapping but does not force the vision model.
      await provider.complete({
        model: 'requested-model',
        messages: [{ role: 'user', content: 'read this', attachments: [FILE] }],
        tools: [],
      });
      const body2 = captured[1];
      expect(body2.model).toBe('requested-model');
      expect(body2.messages[0].content).toEqual([
        { type: 'text', text: 'read this\n\n--- FILE: notes.txt ---\nwheel radius 32mm' },
      ]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Agent attachments — AgentRunner seeding & tool loop', () => {
  it('attaches images/files only to the new user message while preserving history and tool loop', async () => {
    const provider = new ScriptedProvider([
      () => toolCallResponse([{ name: 'get_project_summary' }]),
      () => textResponse('Inspected the attached references.'),
    ]);
    const proposal = await runBreadboxAgent({
      prompt: 'Compare with this reference photo',
      snapshot: snapshotFromTemplate(),
      catalog,
      provider,
      mode: 'guide',
      history: [
        { role: 'user', content: 'earlier question' },
        { role: 'assistant', content: 'earlier answer' },
      ],
      attachments: [IMAGE, FILE],
      skipVerifiers: SKIP_ALL,
    });

    expect(proposal.stopReason).toBe('completed');
    expect(provider.requests.length).toBeGreaterThanOrEqual(2);

    const first = provider.requests[0];
    const userMessages = first.messages.filter((m) => m.role === 'user');
    expect(userMessages.length).toBe(2);
    expect(userMessages[0].content).toBe('earlier question');
    expect(userMessages[0].attachments).toBeUndefined();
    expect(userMessages[1].content).toBe('Compare with this reference photo');
    expect(userMessages[1].attachments).toEqual([IMAGE, FILE]);

    const second = provider.requests[1];
    expect(second.messages.some((m) => m.role === 'tool' && m.name === 'get_project_summary')).toBe(true);
    const lastUser = second.messages.filter((m) => m.role === 'user').pop();
    expect(lastUser?.attachments).toEqual([IMAGE, FILE]);
  });
});

describe('Agent attachments — runtime sanitization', () => {
  function makeApp() {
    const app = Fastify();
    registerAgentRuntime(app, {
      env: { AGENT_PROVIDER: 'local' } as NodeJS.ProcessEnv,
      getUser: () => ({ id: 'guest_1', email: null, verifiedEmail: false }),
    });
    return app;
  }

  it('rejects malformed attachments with INVALID_ATTACHMENTS and accepts valid ones', async () => {
    const app = makeApp();
    await app.ready();
    try {
      const malformed = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        payload: {
          prompt: 'Inspect this',
          snapshot: { doc: snapshotFromTemplate().doc },
          provider: 'local',
          stream: false,
          attachments: [{ kind: 'image', name: 'bad.png', mime: 'image/png', dataUrl: 'not-a-data-url' }],
        },
      });
      expect(malformed.statusCode).toBe(400);
      expect(malformed.json().code).toBe('INVALID_ATTACHMENTS');

      const tooMany = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        payload: {
          prompt: 'Inspect this',
          snapshot: { doc: snapshotFromTemplate().doc },
          provider: 'local',
          stream: false,
          attachments: Array.from({ length: 5 }, (_, i) => ({ ...FILE, name: `f${i}.txt` })),
        },
      });
      expect(tooMany.statusCode).toBe(400);
      expect(tooMany.json().code).toBe('INVALID_ATTACHMENTS');

      const valid = await app.inject({
        method: 'POST',
        url: '/api/agent/run',
        payload: {
          prompt: 'Inspect this',
          snapshot: { doc: snapshotFromTemplate().doc },
          provider: 'local',
          stream: false,
          maxTurns: 1,
          sessionId: 'sess_attach_valid',
          attachments: [IMAGE, FILE],
        },
      });
      expect(valid.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  }, 20_000);
});
