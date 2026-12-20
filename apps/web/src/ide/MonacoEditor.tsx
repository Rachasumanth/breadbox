import { useEffect, useRef } from 'react';
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/languages/definitions/cpp/register';
import 'monaco-editor/languages/definitions/python/register';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import { MonacoBinding } from 'y-monaco';
import * as Y from 'yjs';

// Configure the Monaco web worker once (bundled locally — no CDN required).
if (typeof self !== 'undefined') {
  (self as any).MonacoEnvironment = {
    getWorker: () => new EditorWorker(),
  };
}

export interface EditorMarker {
  file: string;
  line: number;
  column?: number;
  message: string;
  severity: 'error' | 'warning' | 'info';
}

export interface MonacoEditorProps {
  value: string;
  language: 'cpp' | 'python' | 'json';
  readOnly?: boolean;
  filePath: string;
  onChange: (value: string) => void;
  onCursor?: (line: number, column: number) => void;
  onSave?: () => void;
  markers?: EditorMarker[];
  breakpoints?: number[];
  onToggleBreakpoint?: (line: number) => void;
  revealLine?: number | null;
  activeLine?: number | null;
  collab?: { ydoc: any; awareness: any } | null;
}

export function MonacoEditor({
  value,
  language,
  readOnly,
  filePath,
  onChange,
  onCursor,
  onSave,
  markers,
  breakpoints,
  onToggleBreakpoint,
  revealLine,
  activeLine,
  collab,
}: MonacoEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const modelRef = useRef<monaco.editor.ITextModel | null>(null);
  const suppressRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onCursorRef = useRef(onCursor);
  onCursorRef.current = onCursor;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onToggleBpRef = useRef(onToggleBreakpoint);
  onToggleBpRef.current = onToggleBreakpoint;
  const bpDecoRef = useRef<string[]>([]);
  const lineDecoRef = useRef<string[]>([]);
  const bindingRef = useRef<MonacoBinding | null>(null);
  const boundPathRef = useRef<string | null>(null);
  const filePathRef = useRef(filePath);
  filePathRef.current = filePath;

  useEffect(() => {
    if (!hostRef.current) return;
    const editor = monaco.editor.create(hostRef.current, {
      value,
      language: language === 'cpp' ? 'cpp' : language === 'python' ? 'python' : 'plaintext',
      theme: 'vs',
      readOnly: !!readOnly,
      fontSize: 13,
      lineHeight: 20,
      fontFamily: "'JetBrains Mono', ui-monospace, monospace",
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      automaticLayout: true,
      tabSize: 2,
      insertSpaces: true,
      glyphMargin: true,
      lineNumbersMinChars: 3,
      renderLineHighlight: 'all',
      smoothScrolling: true,
      padding: { top: 8, bottom: 8 },
      wordWrap: 'off',
      scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
    });
    editorRef.current = editor;
    const model = editor.getModel();
    modelRef.current = model;

    const sub = editor.onDidChangeModelContent(() => {
      if (suppressRef.current) return;
      // While bound to a shared Y.Text, collaboration sync is the source of truth for the doc.
      if (bindingRef.current && boundPathRef.current === filePathRef.current) return;
      onChangeRef.current(editor.getValue());
    });
    const cur = editor.onDidChangeCursorPosition((e) => {
      onCursorRef.current?.(e.position.lineNumber, e.position.column);
    });
    const down = editor.onMouseDown((e) => {
      if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && e.target.position) {
        onToggleBpRef.current?.(e.target.position.lineNumber);
      }
    });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => onSaveRef.current?.());
    return () => {
      bindingRef.current?.destroy();
      bindingRef.current = null;
      boundPathRef.current = null;
      sub.dispose();
      cur.dispose();
      down.dispose();
      editor.dispose();
      if (model && !model.isDisposed()) {
        model.dispose();
      }
      editorRef.current = null;
      modelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Switch language when the active file type changes.
  useEffect(() => {
    const model = modelRef.current;
    if (!model || model.isDisposed()) return;
    monaco.editor.setModelLanguage(model, language === 'cpp' ? 'cpp' : language === 'python' ? 'python' : 'plaintext');
  }, [language]);

  // Optional y-monaco binding for live multiplayer editing with remote carets.
  useEffect(() => {
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!editor || !model || model.isDisposed() || !collab || !filePath) {
      bindingRef.current?.destroy();
      bindingRef.current = null;
      boundPathRef.current = null;
      return;
    }
    bindingRef.current?.destroy();
    bindingRef.current = null;
    boundPathRef.current = null;
    try {
      const texts = collab.ydoc.getMap('fileTexts');
      let ytext = texts.get(filePath);
      if (!ytext) {
        ytext = new Y.Text();
        const cur = model.getValue();
        if (cur) ytext.insert(0, cur);
        collab.ydoc.transact(() => texts.set(filePath, ytext));
      }
      if (ytext.toString() !== model.getValue() && ytext.length === 0 && model.getValue()) {
        ytext.insert(0, model.getValue());
      }
      suppressRef.current = true;
      try {
        const binding = new MonacoBinding(ytext, model, new Set([editor]), collab.awareness);
        bindingRef.current = binding;
        boundPathRef.current = filePath;
      } finally {
        suppressRef.current = false;
      }
    } catch {
      /* binding is best-effort */
    }
    return () => {
      bindingRef.current?.destroy();
      bindingRef.current = null;
      boundPathRef.current = null;
    };
  }, [collab?.ydoc, collab?.awareness, filePath]);

  // Sync external value changes (e.g. accepting an AI diff or file switch).
  useEffect(() => {
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!editor || !model || model.isDisposed()) return;
    // While y-monaco is bound to the same file, the shared Y.Text is the source of truth.
    if (bindingRef.current && boundPathRef.current === filePath) return;
    if (model.getValue() !== value) {
      suppressRef.current = true;
      try {
        const pos = editor.getPosition();
        model.setValue(value);
        if (pos) editor.setPosition(pos);
      } finally {
        suppressRef.current = false;
      }
    }
  }, [value, filePath]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.updateOptions({ readOnly: !!readOnly });
  }, [readOnly]);

  // Inline compiler / sync diagnostics as Monaco markers.
  useEffect(() => {
    const model = modelRef.current;
    if (!model || model.isDisposed()) return;
    const relevant = (markers ?? []).filter((m) => !m.file || m.file === filePath || filePath.endsWith('/' + m.file) || m.file === filePath.split('/').pop());
    monaco.editor.setModelMarkers(
      model,
      'breadbox',
      relevant.map((m) => ({
        startLineNumber: Math.max(1, m.line),
        startColumn: Math.max(1, m.column ?? 1),
        endLineNumber: Math.max(1, m.line),
        endColumn: Math.max(2, (m.column ?? 1) + 40),
        message: m.message,
        severity: m.severity === 'error' ? monaco.MarkerSeverity.Error : m.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
      })),
    );
  }, [markers, filePath]);

  // Breakpoint glyph decorations.
  useEffect(() => {
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!editor || !model || model.isDisposed()) return;
    const decos = (breakpoints ?? []).map((line) => ({
      range: new monaco.Range(line, 1, line, 1),
      options: {
        isWholeLine: false,
        glyphMarginClassName: 'ide-bp-glyph',
        glyphMarginHoverMessage: { value: 'Breakpoint — click to remove' },
      },
    }));
    bpDecoRef.current = editor.deltaDecorations(bpDecoRef.current, decos);
  }, [breakpoints, filePath]);

  // Jump to a diagnostic line.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !revealLine) return;
    editor.revealLineInCenter(revealLine);
    editor.setPosition({ lineNumber: revealLine, column: 1 });
    editor.focus();
  }, [revealLine]);

  // Highlight current debug line.
  useEffect(() => {
    const editor = editorRef.current;
    const model = modelRef.current;
    if (!editor || !model || model.isDisposed()) return;
    const decos = activeLine
      ? [
          {
            range: new monaco.Range(activeLine, 1, activeLine, 1),
            options: { isWholeLine: true, className: 'ide-active-debug-line' },
          },
        ]
      : [];
    lineDecoRef.current = editor.deltaDecorations(lineDecoRef.current, decos);
  }, [activeLine]);

  return <div className="monaco-host" ref={hostRef} data-testid="monaco-editor" />;
}
