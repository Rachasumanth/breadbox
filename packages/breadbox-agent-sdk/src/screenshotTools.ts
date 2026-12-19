// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import type { AgentTool } from './types.js';

const ok = (data?: unknown, summary?: string) => ({ ok: true, data, summary });

/**
 * Visual-verification tools.
 *
 * When a live browser client is attached over SSE (`ctx.captureScreenshot`),
 * `capture_screenshot` performs a synchronous mid-run RPC: it requests the
 * requested view/angle, receives the rendered JPEG immediately, and queues it
 * via `ctx.queueImage(...)` so the vision model sees the real pixels on the
 * very next turn inside the SAME run.
 *
 * When running headless (unit tests / non-interactive callers), it falls back
 * gracefully to staging a `capture_screenshot` clientAction for post-run inspection.
 */
export const SCREENSHOT_TOOLS: AgentTool[] = [
  {
    name: 'capture_screenshot',
    description:
      'Capture a live screenshot of the Breadbox viewport so YOU can visually inspect your 3D CAD model, component integration, wiring layout, or simulation scene right now in this run. Use after building CAD/placing components, after wiring, and after setting up simulation. `view`: "design" (3D CAD + components), "wire" (2D wiring), "simulate" (3D physics + wind/water/light), or "auto". `angle`: "iso", "top", "front", "side", or "current".',
    parameters: {
      type: 'object',
      properties: {
        view: {
          type: 'string',
          enum: ['design', 'simulate', 'wire', 'auto'],
          description: 'Which workbench view to capture. Defaults to auto.',
        },
        angle: {
          type: 'string',
          enum: ['current', 'iso', 'top', 'front', 'side'],
          description: 'Camera angle for 3D views (design/simulate). Defaults to iso.',
        },
        note: {
          type: 'string',
          description: 'What to visually verify in this screenshot (e.g. "check drone arms & motor clearance").',
        },
      },
      additionalProperties: false,
    },
    schema: z.object({
      view: z.enum(['design', 'simulate', 'wire', 'auto']).optional(),
      angle: z.enum(['current', 'iso', 'top', 'front', 'side']).optional(),
      note: z.string().optional(),
    }),
    kind: 'inspect',
    mutates: false,
    parallelSafe: false,
    handler: async (ctx, args) => {
      const view = (args.view ?? 'auto') as 'design' | 'simulate' | 'wire' | 'auto';
      const angle = (args.angle ?? 'iso') as 'current' | 'iso' | 'top' | 'front' | 'side';
      const note = typeof args.note === 'string' && args.note.trim() ? args.note.trim() : undefined;

      // Preferred path: live synchronous mid-run screenshot RPC with the attached browser client.
      if (ctx.captureScreenshot && ctx.queueImage) {
        const res = await ctx.captureScreenshot({ view, angle, note });
        if (res.ok && res.dataUrl && res.dataUrl.startsWith('data:image/')) {
          const actualView = res.view ?? view;
          ctx.queueImage(
            {
              kind: 'image',
              name: `${actualView}-${angle}.jpg`,
              mime: 'image/jpeg',
              dataUrl: res.dataUrl,
            },
            `Live screenshot captured from ${actualView.toUpperCase()} (${angle})${note ? ` — Focus: ${note}` : ''}. Inspect carefully for: floating/misplaced/overlapping parts, CAD geometry defects, unattached components, messy wiring, or wrong simulation setup.`,
          );
          return ok(
            { captured: true, midRun: true, view: actualView, angle, ...(note ? { note } : {}) },
            `captured ${actualView} (${angle}) — image attached for visual inspection`,
          );
        }
        return {
          ok: false,
          error: res.error ?? `Live screenshot of "${view}" view could not be captured.`,
          errorCode: 'ERR_SCREENSHOT_FAILED',
          data: { captured: false, view, angle },
          summary: `screenshot failed (${res.error ?? 'unavailable'})`,
        };
      }

      // Fallback path when no live browser client is connected to the SSE RPC.
      return ok(
        { clientAction: { type: 'capture_screenshot', params: { view, angle, note } }, midRun: false },
        'screenshot requested (post-run client action)',
      );
    },
  },
];

export const SCREENSHOT_TOOL_NAMES = SCREENSHOT_TOOLS.map((t) => t.name);
