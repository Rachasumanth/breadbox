import type { ProjectDoc, Diagnostic } from '@breadbox/schema';
import type { Catalog } from '@breadbox/catalog';

export interface ToolContext {
  doc: ProjectDoc;
  catalog: Catalog;
}

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  diagnostics?: Diagnostic[];
  error?: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  /** JSON Schema for the arguments object (OpenAI function-calling compatible). */
  parameters: Record<string, unknown>;
  mutates: boolean;
  handler: (ctx: ToolContext, args: any) => Promise<ToolResult> | ToolResult;
}

export interface OpenAITool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export function toOpenAITools(tools: ToolDefinition[]): OpenAITool[] {
  return tools.map((t) => ({
    type: 'function',
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

/** Compact diagnostic view for LLM context (no huge payloads). */
export function compactDiagnostic(d: Diagnostic) {
  return {
    code: d.code,
    severity: d.severity,
    message: d.message,
    anchors: d.anchors.map((a) => ({ componentId: a.componentId, pinId: a.pinId, netId: a.netId })),
    ...(d.fix ? { fix: { kind: d.fix.kind, label: d.fix.label, hasPatch: !!d.fix.patch } } : {}),
    ...(d.data ? { data: d.data } : {}),
  };
}
