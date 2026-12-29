import { HighlightStyle, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags as t } from '@lezer/highlight';
import { basicSetup } from 'codemirror';
import { useEffect, useRef } from 'react';

const colors = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: 'var(--ask)' },
  { tag: [t.string, t.special(t.string), t.regexp], color: 'var(--deliver)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--revise)' },
  { tag: [t.typeName, t.className, t.tagName, t.namespace], color: 'var(--petrol)' },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.attributeName], color: 'var(--assign)' },
  { tag: [t.comment, t.meta], color: 'var(--soft)', fontStyle: 'italic' },
  { tag: t.heading, fontWeight: 'bold' },
  { tag: t.link, textDecoration: 'underline' },
]);

const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--ground)', color: 'var(--ink)', fontSize: '13px' },
  '.cm-scroller': { fontFamily: "'Cascadia Code', Consolas, monospace", lineHeight: '1.6' },
  '.cm-gutters': { backgroundColor: 'var(--ground)', color: 'var(--soft)', border: 'none' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'color-mix(in srgb, var(--raised) 60%, transparent)' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'color-mix(in srgb, var(--assign) 30%, transparent) !important' },
  '.cm-panels, .cm-tooltip': { backgroundColor: 'var(--raised)', color: 'var(--ink)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--raised)', color: 'var(--soft)', border: 'none' },
});

export interface Target { line: number }

export default function CodeEditor({ path, content, target }: { path: string; content: string; target: Target | null }) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);

  useEffect(() => {
    const language = new Compartment();
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        extensions: [
          basicSetup, theme, syntaxHighlighting(colors), language.of([]),
          EditorState.readOnly.of(true), EditorView.contentAttributes.of({ 'aria-label': path }),
        ],
      }),
    });
    editor.current = view;
    let alive = true;
    void LanguageDescription.matchFilename(languages, path.split('/').at(-1)!)?.load().then((support) => {
      if (alive) view.dispatch({ effects: language.reconfigure(support) });
    });
    return () => {
      alive = false;
      editor.current = null;
      view.destroy();
    };
  }, [path]);

  // Dosya diskte değişince kaydırma konumu korunur.
  useEffect(() => {
    const view = editor.current;
    if (!view || view.state.doc.toString() === content) return;
    const top = view.scrollDOM.scrollTop;
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: content } });
    view.scrollDOM.scrollTop = top;
  }, [path, content]);

  useEffect(() => {
    const view = editor.current;
    if (!view || !target || target.line > view.state.doc.lines) return;
    const { from } = view.state.doc.line(target.line);
    view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: 'start', yMargin: 40 }) });
  }, [target]);

  return <div ref={host} className="size-full overflow-hidden" />;
}
