// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api';

function langOf(path: string): string {
  if (/\.(cpp|cc|cxx|hpp|h)$/i.test(path)) return 'cpp';
  if (/\.py$/i.test(path)) return 'python';
  if (/\.json$/i.test(path)) return 'json';
  return 'plaintext';
}

let diffInstanceCounter = 0;

/** Read-only side-by-side Monaco diff editor used by the Agent proposal diff modal. */
export function MonacoDiffView({ path, before, after }: { path: string; before: string; after: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneDiffEditor | null>(null);
  const modelsRef = useRef<Array<monaco.editor.ITextModel>>([]);

  useEffect(() => {
    if (!hostRef.current) return;
    const lang = langOf(path);
    const safe = path.replace(/[^a-zA-Z0-9._-]+/g, '_');
    const instanceId = ++diffInstanceCounter;
    const original = monaco.editor.createModel(before ?? '', lang, monaco.Uri.parse(`inmemory://agent-diff/${instanceId}/${safe}.before`));
    const modified = monaco.editor.createModel(after ?? '', lang, monaco.Uri.parse(`inmemory://agent-diff/${instanceId}/${safe}.after`));
    const editor = monaco.editor.createDiffEditor(hostRef.current, {
      readOnly: true,
      originalEditable: false,
      renderSideBySide: true,
      useInlineViewWhenSpaceIsLimited: false,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 11,
      lineHeight: 16,
      scrollBeyondLastLine: false,
      renderOverviewRuler: false,
      scrollbar: { verticalScrollbarSize: 7, horizontalScrollbarSize: 7 },
      padding: { top: 6, bottom: 6 },
    });
    editor.setModel({ original, modified });
    editorRef.current = editor;
    modelsRef.current = [original, modified];
    return () => {
      try {
        editor.setModel(null);
      } catch {
        /* ignore */
      }
      editor.dispose();
      if (!original.isDisposed()) original.dispose();
      if (!modified.isDisposed()) modified.dispose();
      editorRef.current = null;
      modelsRef.current = [];
    };
  }, [path, before, after]);

  return <div className="agent-monaco-diff" ref={hostRef} data-testid="agent-monaco-diff" />;
}
