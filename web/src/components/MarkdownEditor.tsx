import { useEffect, useLayoutEffect, useRef, useCallback, useState, useMemo } from 'react';
import { EditorState, Compartment, RangeSetBuilder } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  Decoration,
  ViewPlugin,
} from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { syntaxHighlighting, HighlightStyle, bracketMatching } from '@codemirror/language';
import { tags } from '@lezer/highlight';
import { Box, IconButton, Tooltip, Divider, Snackbar, Alert, CircularProgress, useTheme } from '@mui/material';
import {
  FormatBold,
  FormatItalic,
  StrikethroughS,
  Code,
  FormatQuote,
  FormatListBulleted,
  FormatListNumbered,
  Link,
  Image,
  AttachFile,
} from '@mui/icons-material';
import { attachmentApi } from '../services/api';
import { useSettingsStore } from '../stores/settingsStore';

interface Props {
  value: string;
  onChange: (value: string) => void;
  notePath?: string;
}

const frontmatterStartLine = Decoration.line({ attributes: { class: 'cm-frontmatter-line cm-frontmatter-start cm-frontmatter-delim' } });
const frontmatterBodyLine = Decoration.line({ attributes: { class: 'cm-frontmatter-line' } });
const frontmatterEndLine = Decoration.line({ attributes: { class: 'cm-frontmatter-line cm-frontmatter-end cm-frontmatter-delim' } });

function buildFrontmatterDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  if (doc.lines < 2) return builder.finish();
  if (doc.line(1).text.trim() !== '---') return builder.finish();

  let endLine = -1;
  const maxScan = Math.min(doc.lines, 50);
  for (let lineNumber = 2; lineNumber <= maxScan; lineNumber++) {
    const text = doc.line(lineNumber).text.trim();
    if (text === '---' || text === '...') {
      endLine = lineNumber;
      break;
    }
  }
  if (endLine === -1) return builder.finish();

  for (let lineNumber = 1; lineNumber <= endLine; lineNumber++) {
    const line = doc.line(lineNumber);
    const deco =
      lineNumber === 1
        ? frontmatterStartLine
        : lineNumber === endLine
          ? frontmatterEndLine
          : frontmatterBodyLine;
    builder.add(line.from, line.from, deco);
  }
  return builder.finish();
}

const frontmatterPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildFrontmatterDecorations(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged) {
        this.decorations = buildFrontmatterDecorations(update.view);
      }
    }
  },
  {
    decorations: (value) => value.decorations,
  },
);

const createEditorTheme = (isDark: boolean, fontSize: number) => EditorView.theme({
  '&': {
    height: '100%',
    fontSize: `${fontSize}px`,
    backgroundColor: isDark ? '#141619' : '#ffffff',
    color: isDark ? '#e6edf3' : '#1f2328',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    fontFamily: 'var(--vn-doc-font-family, var(--vn-font-sans))',
    lineHeight: '1.75',
    justifyContent: 'center',
    padding: '0 20px',
  },
  '.cm-content': {
    width: '100%',
    maxWidth: '760px',
    flex: '0 1 760px',
    padding: '28px 16px 96px 12px',
    caretColor: isDark ? '#e6edf3' : '#1f2328',
  },
  '.cm-line': {
    padding: '1px 6px',
    borderRadius: '4px',
  },
  '.cm-frontmatter-line': {
    fontFamily: 'var(--vn-font-mono)',
    fontSize: '0.84em',
    lineHeight: '1.65',
    color: isDark ? '#8b949e' : '#59636e',
    backgroundColor: isDark ? 'rgba(240, 246, 252, 0.035)' : '#f8f9fa',
    padding: '1px 12px',
    borderRadius: '0',
  },
  '.cm-frontmatter-line span': {
    fontFamily: 'inherit !important',
    fontSize: 'inherit !important',
    fontWeight: '400 !important',
    color: 'inherit !important',
    letterSpacing: '0 !important',
    lineHeight: 'inherit !important',
  },
  '.cm-frontmatter-start': {
    borderTopLeftRadius: '6px',
    borderTopRightRadius: '6px',
    paddingTop: '6px',
  },
  '.cm-frontmatter-end': {
    borderBottomLeftRadius: '6px',
    borderBottomRightRadius: '6px',
    paddingBottom: '6px',
  },
  '.cm-frontmatter-delim': {
    opacity: '0.55',
  },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: isDark ? 'rgba(240, 246, 252, 0.24)' : 'rgba(15, 23, 42, 0.26)',
    border: 'none',
    fontFamily: 'var(--vn-font-mono)',
    fontSize: '12px',
    paddingRight: '8px',
    userSelect: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    minWidth: '28px',
    padding: '0 6px 0 0',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'transparent',
    color: isDark ? 'rgba(240, 246, 252, 0.65)' : 'rgba(15, 23, 42, 0.62)',
  },
  '.cm-activeLine': {
    backgroundColor: isDark ? 'rgba(240, 246, 252, 0.03)' : 'rgba(15, 23, 42, 0.028)',
  },
  '.cm-selectionBackground': {
    backgroundColor: isDark ? 'rgba(82, 156, 202, 0.28) !important' : 'rgba(35, 131, 226, 0.18) !important',
  },
  '&.cm-focused .cm-selectionBackground': {
    backgroundColor: isDark ? 'rgba(82, 156, 202, 0.32) !important' : 'rgba(35, 131, 226, 0.22) !important',
  },
  '.cm-cursor': {
    borderLeftColor: isDark ? '#e6edf3' : '#1f2328',
    borderLeftWidth: '1.5px',
  },
}, { dark: isDark });

const createHighlightStyle = (isDark: boolean) => HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.6em', fontWeight: '700', lineHeight: '1.35', letterSpacing: '-0.025em', color: isDark ? '#f0f6fc' : '#111827' },
  { tag: tags.heading2, fontSize: '1.35em', fontWeight: '650', lineHeight: '1.4', letterSpacing: '-0.02em', color: isDark ? '#f0f6fc' : '#111827' },
  { tag: tags.heading3, fontSize: '1.15em', fontWeight: '600', lineHeight: '1.45', letterSpacing: '-0.01em', color: isDark ? '#e6edf3' : '#1f2328' },
  { tag: tags.heading4, fontSize: '1.05em', fontWeight: '600', color: isDark ? '#e6edf3' : '#1f2328' },
  { tag: tags.heading5, fontWeight: '600', color: isDark ? '#c9d1d9' : '#374151' },
  { tag: tags.heading6, fontWeight: '600', color: isDark ? '#8b949e' : '#59636e' },
  { tag: tags.strong, fontWeight: '650' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through', opacity: '0.65' },
  { tag: tags.link, color: isDark ? '#6cb4ff' : '#2383e2', textDecoration: 'underline', textUnderlineOffset: '2px' },
  { tag: tags.url, color: isDark ? 'rgba(108, 180, 255, 0.72)' : 'rgba(35, 131, 226, 0.75)', fontFamily: 'var(--vn-font-mono)', fontSize: '0.88em' },
  { tag: tags.monospace, fontFamily: 'var(--vn-font-mono)', fontSize: '0.88em', color: isDark ? '#f08c9a' : '#c43e52' },
  { tag: tags.quote, color: isDark ? '#8b949e' : '#59636e', fontStyle: 'italic' },
  { tag: tags.meta, color: isDark ? 'rgba(240, 246, 252, 0.34)' : 'rgba(15, 23, 42, 0.34)', fontWeight: '400' },
  { tag: tags.processingInstruction, color: isDark ? 'rgba(240, 246, 252, 0.34)' : 'rgba(15, 23, 42, 0.34)', fontWeight: '400' },
  { tag: tags.comment, color: isDark ? '#7d8590' : '#6e7781' },
  { tag: tags.keyword, color: isDark ? '#7aa2f7' : '#2f65a5' },
  { tag: tags.string, color: isDark ? '#9ece6a' : '#3d7a4a' },
  { tag: tags.number, color: isDark ? '#e0af68' : '#a05a2c' },
]);

const themeCompartment = new Compartment();

export default function MarkdownEditor({ value, onChange, notePath }: Props) {
  const editorRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const notePathRef = useRef(notePath);
  const smartPasteLink = useSettingsStore((s) => s.smartPasteLink);
  const smartPasteLinkRef = useRef(smartPasteLink);
  const editorFontSize = useSettingsStore((s) => s.editorFontSize);
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const editorThemeExtension = useMemo(
    () => [createEditorTheme(isDark, editorFontSize), syntaxHighlighting(createHighlightStyle(isDark))],
    [isDark, editorFontSize]
  );

  // The view lives for the mount; callbacks are refreshed on commit rather than
  // captured by its one-time CodeMirror listener.
  const onChangeRef = useRef(onChange);
  const initialConfigRef = useRef({ value, editorThemeExtension });
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    smartPasteLinkRef.current = smartPasteLink;
  }, [smartPasteLink]);

  useEffect(() => {
    notePathRef.current = notePath;
  }, [notePath]);

  const uploadFile = useCallback(async (file: File): Promise<string | null> => {
    const currentNotePath = notePathRef.current;
    if (!currentNotePath) {
      setError('Please save the note before uploading files');
      return null;
    }
    if (file.size > 50 * 1024 * 1024) {
      setError('File too large (max 50MB)');
      return null;
    }
    try {
      setUploading(true);
      const res = await attachmentApi.upload(currentNotePath, file);
      return res.data.path;
    } catch {
      setError('Upload failed');
      return null;
    } finally {
      setUploading(false);
    }
  }, []);

  const insertText = useCallback((text: string, selectFrom?: number, selectTo?: number) => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: selectFrom !== undefined ? { anchor: from + selectFrom, head: from + (selectTo ?? selectFrom) } : undefined,
    });
    view.focus();
  }, []);

  const wrapSelection = useCallback((prefix: string, suffix: string) => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    const wrapped = `${prefix}${selected}${suffix}`;
    view.dispatch({
      changes: { from, to, insert: wrapped },
      selection: { anchor: from + prefix.length, head: from + prefix.length + selected.length },
    });
    view.focus();
  }, []);

  const insertAtLineStart = useCallback((prefix: string) => {
    const view = viewRef.current;
    if (!view) return;
    const { from } = view.state.selection.main;
    const line = view.state.doc.lineAt(from);
    view.dispatch({
      changes: { from: line.from, to: line.from, insert: prefix },
    });
    view.focus();
  }, []);

  const handleBold = useCallback(() => wrapSelection('**', '**'), [wrapSelection]);
  const handleItalic = useCallback(() => wrapSelection('*', '*'), [wrapSelection]);
  const handleStrikethrough = useCallback(() => wrapSelection('~~', '~~'), [wrapSelection]);
  const handleCode = useCallback(() => wrapSelection('`', '`'), [wrapSelection]);
  const handleQuote = useCallback(() => insertAtLineStart('> '), [insertAtLineStart]);
  const handleBulletList = useCallback(() => insertAtLineStart('- '), [insertAtLineStart]);
  const handleNumberedList = useCallback(() => insertAtLineStart('1. '), [insertAtLineStart]);

  const handleLink = useCallback(() => {
    const view = viewRef.current;
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const selected = view.state.sliceDoc(from, to);
    if (selected) {
      const text = `[${selected}](url)`;
      view.dispatch({
        changes: { from, to, insert: text },
        selection: { anchor: from + selected.length + 3, head: from + selected.length + 6 },
      });
    } else {
      insertText('[Link text](url)', 1, 10);
    }
    view.focus();
  }, [insertText]);

  const handleHeading = useCallback((level: number) => {
    const prefix = '#'.repeat(level) + ' ';
    insertAtLineStart(prefix);
  }, [insertAtLineStart]);

  const insertImageMarkdown = useCallback((path: string, filename: string) => {
    const isImage = /\.(jpg|jpeg|png|gif|webp|svg|bmp)$/i.test(filename);
    const mdText = isImage ? `![${filename}](${path})` : `[${filename}](${path})`;
    insertText('\n' + mdText + '\n');
  }, [insertText]);

  const handleImageUpload = useCallback(async (file: File) => {
    const path = await uploadFile(file);
    if (path) {
      insertImageMarkdown(path, file.name);
    }
  }, [uploadFile, insertImageMarkdown]);

  const handleImageClick = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleAttachmentClick = useCallback(() => {
    attachmentInputRef.current?.click();
  }, []);

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    for (const file of files) {
      await handleImageUpload(file);
    }
    e.target.value = '';
  }, [handleImageUpload]);

  useEffect(() => {
    if (!editorRef.current) return;

    const updateListener = EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        onChangeRef.current(update.state.doc.toString());
      }
    });

    const handlePaste = EditorView.domEventHandlers({
      paste: (event, view) => {
        const items = event.clipboardData?.items;
        if (!items) return false;

        for (const item of items) {
          if (item.type.startsWith('image/')) {
            event.preventDefault();
            const file = item.getAsFile();
            if (file) handleImageUpload(file);
            return true;
          }
        }

        if (smartPasteLinkRef.current) {
          const html = event.clipboardData?.getData('text/html');
          if (html) {
            const doc = new DOMParser().parseFromString(html, 'text/html');
            const link = doc.querySelector('a');
            if (link?.href && link.textContent?.trim()) {
              const title = link.textContent.trim();
              const url = link.href;
              if (title !== url) {
                event.preventDefault();
                const mdLink = `[${title}](${url})`;
                const { from, to } = view.state.selection.main;
                view.dispatch({
                  changes: { from, to, insert: mdLink },
                  selection: { anchor: from + mdLink.length },
                });
                return true;
              }
            }
          }
        }

        return false;
      },
      drop: (event) => {
        const files = event.dataTransfer?.files;
        if (!files || files.length === 0) return false;
        for (const file of files) {
          if (file.type.startsWith('image/') || file.type.startsWith('application/') || file.type.startsWith('text/')) {
            event.preventDefault();
            handleImageUpload(file);
            return true;
          }
        }
        return false;
      },
    });

    const state = EditorState.create({
      doc: initialConfigRef.current.value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        dropCursor(),
        bracketMatching(),
        history(),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        markdown({ base: markdownLanguage, codeLanguages: languages }),
        frontmatterPlugin,
        themeCompartment.of(initialConfigRef.current.editorThemeExtension),
        updateListener,
        handlePaste,
        EditorView.lineWrapping,
      ],
    });

    const view = new EditorView({
      state,
      parent: editorRef.current,
    });

    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [handleImageUpload]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartment.reconfigure(editorThemeExtension),
    });
  }, [editorThemeExtension]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentValue = view.state.doc.toString();
    if (currentValue !== value) {
      view.dispatch({
        changes: { from: 0, to: currentValue.length, insert: value },
      });
    }
  }, [value]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 0.375,
          minHeight: 36,
          px: 1.5,
          py: 0.5,
          borderBottom: 1,
          borderColor: 'divider',
          backgroundColor: 'background.paper',
          flexWrap: 'wrap',
        }}
      >
        <Tooltip title="Heading 1">
          <IconButton size="small" onClick={() => handleHeading(1)} sx={{ minWidth: 26, height: 26, px: 0.5, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <Box component="span" sx={{ fontSize: '12px', fontWeight: 600, lineHeight: 1 }}>H1</Box>
          </IconButton>
        </Tooltip>
        <Tooltip title="Heading 2">
          <IconButton size="small" onClick={() => handleHeading(2)} sx={{ minWidth: 26, height: 26, px: 0.5, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <Box component="span" sx={{ fontSize: '12px', fontWeight: 600, lineHeight: 1 }}>H2</Box>
          </IconButton>
        </Tooltip>
        <Tooltip title="Heading 3">
          <IconButton size="small" onClick={() => handleHeading(3)} sx={{ minWidth: 26, height: 26, px: 0.5, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <Box component="span" sx={{ fontSize: '12px', fontWeight: 600, lineHeight: 1 }}>H3</Box>
          </IconButton>
        </Tooltip>
        <Divider orientation="vertical" sx={{ mx: 0.5, height: 16, alignSelf: 'center' }} />
        <Tooltip title="Bold (Ctrl+B)">
          <IconButton size="small" onClick={handleBold} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <FormatBold sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Italic (Ctrl+I)">
          <IconButton size="small" onClick={handleItalic} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <FormatItalic sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Strikethrough">
          <IconButton size="small" onClick={handleStrikethrough} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <StrikethroughS sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Code">
          <IconButton size="small" onClick={handleCode} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <Code sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Divider orientation="vertical" sx={{ mx: 0.5, height: 16, alignSelf: 'center' }} />
        <Tooltip title="Quote">
          <IconButton size="small" onClick={handleQuote} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <FormatQuote sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Bullet List">
          <IconButton size="small" onClick={handleBulletList} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <FormatListBulleted sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Numbered List">
          <IconButton size="small" onClick={handleNumberedList} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <FormatListNumbered sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Divider orientation="vertical" sx={{ mx: 0.5, height: 16, alignSelf: 'center' }} />
        <Tooltip title="Link">
          <IconButton size="small" onClick={handleLink} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <Link sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Upload Image">
          <IconButton size="small" onClick={handleImageClick} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <Image sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Upload Attachment">
          <IconButton size="small" onClick={handleAttachmentClick} sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <AttachFile sx={{ fontSize: 16 }} />
          </IconButton>
        </Tooltip>
        {uploading && <CircularProgress size={16} sx={{ ml: 0.5 }} />}
      </Box>
      <Box
        ref={editorRef}
        sx={{
          flexGrow: 1,
          overflow: 'auto',
          '& .cm-editor': {
            height: '100%',
          },
        }}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handleFileSelect}
        multiple
      />
      <input
        ref={attachmentInputRef}
        type="file"
        style={{ display: 'none' }}
        onChange={handleFileSelect}
        multiple
      />
      <Snackbar
        open={!!error}
        autoHideDuration={4000}
        onClose={() => setError(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      </Snackbar>
    </Box>
  );
}
