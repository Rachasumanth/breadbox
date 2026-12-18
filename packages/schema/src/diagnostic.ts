import { z } from 'zod';
import { vec3Schema } from './project.js';

export const diagnosticAnchorSchema = z.object({
  componentId: z.string().optional(),
  pinId: z.string().optional(),
  netId: z.string().optional(),
  wireId: z.string().optional(),
  position: vec3Schema.optional(),
});
export type DiagnosticAnchor = z.infer<typeof diagnosticAnchorSchema>;

export const diagnosticFixSchema = z.object({
  kind: z.enum(['deterministic', 'agent', 'manual']),
  label: z.string(),
  /** JSON Patch (RFC 6902) applied to the ProjectDoc when deterministic. */
  patch: z.array(z.record(z.string(), z.unknown())).optional(),
});
export type DiagnosticFix = z.infer<typeof diagnosticFixSchema>;

export const diagnosticSchema = z.object({
  code: z.string().min(1),
  severity: z.enum(['error', 'warning', 'info']),
  title: z.string(),
  message: z.string(),
  why: z.string().optional(),
  anchors: z.array(diagnosticAnchorSchema).default([]),
  fix: diagnosticFixSchema.optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type Diagnostic = z.infer<typeof diagnosticSchema>;

export function makeDiagnostic(d: Diagnostic): Diagnostic {
  return diagnosticSchema.parse(d);
}
