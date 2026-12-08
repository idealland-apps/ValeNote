import { useState, useEffect, useCallback, useRef } from 'react';
import { Box, Typography, IconButton, Tabs, Tab, Chip, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Button, Tooltip } from '@mui/material';
import { Save as SaveIcon, Edit as EditIcon, Visibility as ViewIcon, History as HistoryIcon, AttachFile as AttachFileIcon, FileDownload as ExportIcon, Menu as MenuIcon, CheckCircle as CheckCircleIcon, Error as ErrorIcon, ContentCopy as ContentCopyIcon, Check as CheckIcon } from '@mui/icons-material';
import { useNoteStore, ConflictError } from '../stores/noteStore';
import type { Note, ConflictDetail } from '../services/api';
import MarkdownRenderer from './MarkdownRenderer';
import MarkdownEditor from './MarkdownEditor';
import VersionHistoryDialog from './VersionHistoryDialog';
import AttachmentManagerDialog from './AttachmentManagerDialog';
import ExportDialog from './ExportDialog';
import TableOfContents from './TableOfContents';
import { formatTimestamp } from '../utils/time';
import { copyTextToClipboard, normalizeNotePath } from '../utils/clipboard';

interface Props {
  note: Note;
  sidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
}

const EDITOR_MODE_KEY = 'valenote-editor-mode';

function getInitialMode(): 'edit' | 'preview' {
  const saved = localStorage.getItem(EDITOR_MODE_KEY);
  return saved === 'preview' ? 'preview' : 'edit';
}

interface ConflictDialogProps {
  open: boolean;
  onClose: () => void;
  detail: ConflictDetail | null;
  onForceOverwrite: () => void;
  onDiscard: () => void;
}

function ConflictDialog({ open, onClose, detail, onForceOverwrite, onDiscard }: ConflictDialogProps) {
  if (!detail) return null;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Edit Conflict</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          This note has been modified elsewhere while you were editing. Please choose how to proceed:
        </DialogContentText>
        <Box sx={{ bgcolor: 'action.hover', p: 2, borderRadius: 1, mb: 2 }}>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            Server version info:
          </Typography>
          <Typography variant="body2">
            Modified at: {formatTimestamp(detail.modified_at)}
          </Typography>
          <Typography variant="body2">
            File size: {detail.size} bytes
          </Typography>
          {detail.preview && (
            <Typography variant="body2" sx={{ mt: 1, fontFamily: 'var(--vn-font-mono)', whiteSpace: 'pre-wrap' }}>
              Preview: {detail.preview}
            </Typography>
          )}
        </Box>
        <DialogContentText variant="body2" color="text.secondary">
          Note: If you choose "Force Overwrite", the server version being overwritten can be recovered from version history.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button onClick={onDiscard} color="warning">
          Discard My Changes
        </Button>
        <Button onClick={onForceOverwrite} color="error" variant="contained">
          Force Overwrite
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function NoteEditor({ note, sidebarCollapsed, onExpandSidebar }: Props) {
  const [draft, setDraft] = useState({ path: note.path, base: note.content || '', content: note.content || '' });
  // Adjust only when the document snapshot changes. Ordinary renders and local
  // keystrokes retain the same editor instance and draft.
  if (draft.path !== note.path || draft.base !== (note.content || '')) {
    setDraft({ path: note.path, base: note.content || '', content: note.content || '' });
  }
  const content = draft.content;
  const setContent = useCallback((next: string | ((previous: string) => string)) => {
    setDraft(previous => ({ ...previous, content: typeof next === 'function' ? next(previous.content) : next }));
  }, []);
  const [mode, setMode] = useState<'edit' | 'preview'>(getInitialMode);
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [saveToast, setSaveToast] = useState<{ show: boolean; success: boolean; message: string }>({ show: false, success: true, message: '' });
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [conflictDialog, setConflictDialog] = useState<{ open: boolean; detail: ConflictDetail | null }>({ open: false, detail: null });
  const { updateNote, forceUpdateNote, loadNote, setDirtyChecker, clearDirtyChecker } = useNoteStore();
  const previewContainerRef = useRef<HTMLDivElement>(null);
  const saveButtonRef = useRef<HTMLButtonElement>(null);
  const saveToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fullNotePath = normalizeNotePath(note.path);
  const isPathCopied = copiedPath === fullNotePath;
  const isDirty = content !== (note.content || '');

  useEffect(() => {
    setDirtyChecker(() => isDirty);
    return () => clearDirtyChecker();
  }, [isDirty, setDirtyChecker, clearDirtyChecker]);

  useEffect(() => {
    return () => {
      if (saveToastTimerRef.current !== null) {
        clearTimeout(saveToastTimerRef.current);
      }
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty]);

  const showSaveToast = useCallback((success: boolean, message: string) => {
    setSaveToast({ show: true, success, message });
    if (saveToastTimerRef.current !== null) {
      clearTimeout(saveToastTimerRef.current);
    }
    saveToastTimerRef.current = setTimeout(() => {
      setSaveToast(prev => ({ ...prev, show: false }));
      saveToastTimerRef.current = null;
    }, 2000);
  }, []);

  const handleCopyPath = useCallback(async () => {
    try {
      await copyTextToClipboard(fullNotePath);
      setCopiedPath(fullNotePath);
      if (copyResetTimerRef.current !== null) {
        clearTimeout(copyResetTimerRef.current);
      }
      copyResetTimerRef.current = setTimeout(() => {
        setCopiedPath(null);
        copyResetTimerRef.current = null;
      }, 2000);
    } catch {
      showSaveToast(false, 'Failed to copy path');
    }
  }, [fullNotePath, showSaveToast]);

  const handleSave = useCallback(async () => {
    setSaving(true);
    try {
      await updateNote(note.path, content);
      showSaveToast(true, 'Saved');
    } catch (error) {
      if (error instanceof ConflictError) {
        setConflictDialog({ open: true, detail: error.detail });
      } else {
        showSaveToast(false, 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  }, [note.path, content, updateNote, showSaveToast]);

  const handleForceOverwrite = async () => {
    setConflictDialog({ open: false, detail: null });
    setSaving(true);
    try {
      await forceUpdateNote(note.path, content);
      showSaveToast(true, 'Force overwritten');
    } catch {
      showSaveToast(false, 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleDiscardChanges = () => {
    setConflictDialog({ open: false, detail: null });
    loadNote(note.path);
    showSaveToast(true, 'Loaded server version');
  };

  const handleVersionRestore = () => {
    loadNote(note.path);
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave]);

  return (
    <Box sx={{
      height: '100vh',
      display: 'flex',
      flexDirection: 'column',
      bgcolor: 'background.paper',
    }}>
      <Box
        sx={{
          px: 2,
          height: 44,
          flexShrink: 0,
          borderBottom: 1,
          borderColor: 'divider',
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
        }}
      >
        {sidebarCollapsed && (
          <Tooltip title="Expand sidebar">
            <IconButton onClick={onExpandSidebar} size="small">
              <MenuIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        )}
        <Box sx={{ flexGrow: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Typography variant="subtitle1" noWrap>
            {note.title || fullNotePath.split('/').pop()}
          </Typography>
          <Tooltip title={isPathCopied ? 'Copied!' : `Copy full path (${fullNotePath})`}>
            <IconButton
              aria-label="Copy full path"
              onClick={handleCopyPath}
              size="small"
              sx={{
                p: 0.375,
                color: isPathCopied ? 'success.main' : 'text.disabled',
                '&:hover': { color: isPathCopied ? 'success.main' : 'text.secondary' },
              }}
            >
              {isPathCopied ? <CheckIcon sx={{ fontSize: 15 }} /> : <ContentCopyIcon sx={{ fontSize: 15 }} />}
            </IconButton>
          </Tooltip>
          {isDirty && (
            <Chip
              label="Unsaved"
              size="small"
              color="warning"
              variant="outlined"
              sx={{ fontSize: '0.75rem', height: 20, flexShrink: 0 }}
            />
          )}
        </Box>
        <Tabs
          value={mode}
          onChange={(_, v) => { setMode(v); localStorage.setItem(EDITOR_MODE_KEY, v); }}
          sx={{
            minHeight: 32,
            mr: 0.5,
            '& .MuiTab-root': { minHeight: 32, minWidth: 36, p: 0.625 },
          }}
        >
          <Tab
            icon={
              <Tooltip title="Edit">
                <EditIcon sx={{ fontSize: 18 }} />
              </Tooltip>
            }
            value="edit"
          />
          <Tab
            icon={
              <Tooltip title="Preview">
                <ViewIcon sx={{ fontSize: 18 }} />
              </Tooltip>
            }
            value="preview"
          />
        </Tabs>
        <Tooltip title="Version History">
          <IconButton onClick={() => setHistoryOpen(true)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <HistoryIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Attachments">
          <IconButton onClick={() => setAttachmentOpen(true)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <AttachFileIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        <Tooltip title="Export">
          <IconButton onClick={() => setExportOpen(true)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
            <ExportIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        <Box sx={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Box
            role="status"
            aria-live="polite"
            data-testid="save-toast"
            sx={{
              position: 'absolute',
              top: 'calc(100% + 10px)',
              right: 0,
              zIndex: 1200,
              px: 1.5,
              py: 0.5,
              borderRadius: '999px',
              bgcolor: (theme) =>
                theme.palette.mode === 'dark' ? 'rgba(30, 32, 36, 0.92)' : 'rgba(255, 255, 255, 0.94)',
              backdropFilter: 'blur(8px)',
              border: '1px solid',
              borderColor: saveToast.success ? 'success.light' : 'error.light',
              color: 'text.primary',
              fontSize: '0.8125rem',
              fontWeight: 500,
              whiteSpace: 'nowrap',
              boxShadow: '0 6px 20px rgba(0, 0, 0, 0.08)',
              pointerEvents: 'none',
              transformOrigin: 'top right',
              transform: saveToast.show ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(0.96)',
              opacity: saveToast.show ? 1 : 0,
              transition: 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease-out',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 0.625,
            }}
          >
            {saveToast.success ? (
              <CheckCircleIcon sx={{ fontSize: 16, color: 'success.main' }} />
            ) : (
              <ErrorIcon sx={{ fontSize: 16, color: 'error.main' }} />
            )}
            {saveToast.message}
          </Box>
          <Tooltip title="Save">
            <span>
              <IconButton ref={saveButtonRef} onClick={handleSave} disabled={saving} color="primary" size="small">
                <SaveIcon sx={{ fontSize: 18 }} />
              </IconButton>
            </span>
          </Tooltip>
        </Box>
      </Box>
      <Box sx={{ flexGrow: 1, overflow: 'hidden' }}>
        {mode === 'edit' ? (
          <MarkdownEditor
            value={content}
            onChange={setContent}
            notePath={note.path}
          />
        ) : (
          <Box sx={{ height: '100%', display: 'flex' }}>
            <Box ref={previewContainerRef} sx={{ flexGrow: 1, overflow: 'auto' }}>
              <Box sx={{ maxWidth: 780, mx: 'auto', px: { xs: 2.5, sm: 5 }, py: 4 }}>
                <MarkdownRenderer content={content} notePath={note.path} />
              </Box>
            </Box>
            <TableOfContents containerRef={previewContainerRef} />
          </Box>
        )}
      </Box>
      <VersionHistoryDialog
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        notePath={note.path}
        onRestore={handleVersionRestore}
      />
      <AttachmentManagerDialog
        open={attachmentOpen}
        onClose={() => setAttachmentOpen(false)}
        notePath={note.path}
        markdownContent={content}
        onInsert={(link) => setContent((prev) => prev + '\n' + link)}
      />
      <ExportDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        notePath={note.path}
        noteTitle={note.title || note.path.split('/').pop() || 'note'}
        content={content}
      />
      <ConflictDialog
        open={conflictDialog.open}
        onClose={() => setConflictDialog({ open: false, detail: null })}
        detail={conflictDialog.detail}
        onForceOverwrite={handleForceOverwrite}
        onDiscard={handleDiscardChanges}
      />
    </Box>
  );
}
