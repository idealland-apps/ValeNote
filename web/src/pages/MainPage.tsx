import { useState, useEffect, useCallback, useRef } from 'react';
import { Box, Drawer, Typography, IconButton, Divider, TextField, InputAdornment, CircularProgress, useMediaQuery, useTheme, Tooltip, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Button, Alert, Snackbar } from '@mui/material';
import { Menu as MenuIcon, Search as SearchIcon, Logout as LogoutIcon, Settings as AppSettingsIcon, MenuOpen as MenuOpenIcon, Refresh as RefreshIcon, CreateNewFolder as NewNotebookIcon, UnfoldLess as CollapseIcon } from '@mui/icons-material';
import { useAuthStore } from '../stores/authStore';
import { useNoteStore, getSavedNotePath } from '../stores/noteStore';
import { useSiteStore } from '../stores/siteStore';
import NoteEditor from '../components/NoteEditor';
import { FileTree } from '../components/FileTree';
import type { FileTreeHandle } from '../components/FileTree';
import CreateFolderDialog from '../components/CreateFolderDialog';
import CreateFileDialog from '../components/CreateFileDialog';
import CreateNotebookDialog from '../components/CreateNotebookDialog';
import RenameDialog from '../components/RenameDialog';
import DeleteConfirmDialog from '../components/DeleteConfirmDialog';
import NotebookSettingsDialog from '../components/NotebookSettingsDialog';
import SettingsDialog from '../components/SettingsDialog';
import SearchDialog from '../components/SearchDialog';
import type { Notebook } from '../services/api';
import { copyTextToClipboard, normalizeNotePath } from '../utils/clipboard';

const DEFAULT_DRAWER_WIDTH = 280;
const MIN_DRAWER_WIDTH = 180;
const MAX_DRAWER_WIDTH = 500;
const DRAWER_WIDTH_KEY = 'valenote_drawer_width';

function getStoredDrawerWidth(): number {
  const stored = localStorage.getItem(DRAWER_WIDTH_KEY);
  if (stored) {
    const width = parseInt(stored, 10);
    if (!isNaN(width) && width >= MIN_DRAWER_WIDTH && width <= MAX_DRAWER_WIDTH) {
      return width;
    }
  }
  return DEFAULT_DRAWER_WIDTH;
}

export default function MainPage() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const [drawerOpen, setDrawerOpen] = useState(!isMobile);
  const [drawerWidth, setDrawerWidth] = useState(getStoredDrawerWidth);
  const [isResizing, setIsResizing] = useState(false);

  const [previousMobile, setPreviousMobile] = useState(isMobile);
  if (previousMobile !== isMobile) {
    setPreviousMobile(isMobile);
    setDrawerOpen(!isMobile);
  }

  const handleMouseDown = useCallback(() => {
    setIsResizing(true);
  }, []);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing) return;
      const newWidth = Math.max(MIN_DRAWER_WIDTH, Math.min(MAX_DRAWER_WIDTH, e.clientX));
      setDrawerWidth(newWidth);
    };

    const handleMouseUp = () => {
      if (isResizing) {
        setIsResizing(false);
        localStorage.setItem(DRAWER_WIDTH_KEY, drawerWidth.toString());
      }
    };

    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing, drawerWidth]);
  const [searchDialogOpen, setSearchDialogOpen] = useState(false);
  const [appSettingsOpen, setAppSettingsOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [createFolderParent, setCreateFolderParent] = useState('');
  const [createFileOpen, setCreateFileOpen] = useState(false);
  const [createFileParent, setCreateFileParent] = useState('');
  const [createNotebookOpen, setCreateNotebookOpen] = useState(false);
  const [notebookSettingsOpen, setNotebookSettingsOpen] = useState(false);
  const [selectedNotebook, setSelectedNotebook] = useState<Notebook | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ path: string; name: string; type: 'file' | 'folder'; isNotebook: boolean } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ path: string; name: string; type: 'file' | 'folder'; isNotebook: boolean } | null>(null);
  const [clipboardPath, setClipboardPath] = useState<string | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ open: boolean; message: string; severity: 'success' | 'error' }>({
    open: false,
    message: '',
    severity: 'success',
  });
  const [fileTreeError, setFileTreeError] = useState<string | null>(null);
  const fileTreeRef = useRef<FileTreeHandle>(null);

  const { user, logout } = useAuthStore();
  const { notebooks, fileItems, currentNote, isLoading, isFileTreeRefreshing, refreshFileTree, loadNotebooks, loadFiles, loadNote, createNote, deleteNote, createFolder, deleteFolder, moveFile, copyFile, checkDirty } = useNoteStore();
  const { siteName } = useSiteStore();

  useEffect(() => {
    loadNotebooks();
    loadFiles();
  }, [loadNotebooks, loadFiles]);

  useEffect(() => {
    // Restore once on mount, not again whenever a note is closed or deleted.
    const { currentNote, loadNote } = useNoteStore.getState();
    const savedPath = getSavedNotePath();
    if (savedPath && !currentNote) {
      loadNote(savedPath).catch(() => {
        // Note may have been deleted, ignore
      });
    }
  }, []);

  const handleFileSelect = useCallback((path: string) => {
    if (path.endsWith('.md')) {
      if (checkDirty()) {
        if (!window.confirm('当前笔记有未保存的修改，确定要离开吗？')) {
          return;
        }
      }
      loadNote(path);
    }
  }, [loadNote, checkDirty]);

  const handleRefreshFileTree = useCallback(async () => {
    setFileTreeError(null);
    try {
      await refreshFileTree();
    } catch {
      setFileTreeError('Failed to refresh file tree. Please try again.');
    }
  }, [refreshFileTree]);

  const handleCreateNotebook = useCallback(() => {
    setCreateNotebookOpen(true);
  }, []);

  const handleCreateFolder = useCallback((parentPath: string) => {
    setCreateFolderParent(parentPath);
    setCreateFolderOpen(true);
  }, []);

  const handleCreateFolderConfirm = useCallback(async (name: string) => {
    const path = createFolderParent ? `${createFolderParent}/${name}` : name;
    await createFolder(path);
    setCreateFolderOpen(false);
  }, [createFolderParent, createFolder]);

  const handleCreateFile = useCallback((parentPath: string) => {
    setCreateFileParent(parentPath);
    setCreateFileOpen(true);
  }, []);

  const handleCreateFileConfirm = useCallback(async (name: string) => {
    const path = createFileParent ? `${createFileParent}/${name}` : name;
    await createNote({ path, content: '', title: name.replace(/\.[^.]+$/, '') });
    await loadFiles();
    setCreateFileOpen(false);
  }, [createFileParent, createNote, loadFiles]);

  const handleRename = useCallback((path: string, type: 'file' | 'folder', isNotebook: boolean) => {
    const name = path.split('/').pop() || '';
    setRenameTarget({ path, name, type, isNotebook });
    setRenameOpen(true);
  }, []);

  const handleRenameConfirm = useCallback(async (newName: string) => {
    if (!renameTarget) return;
    if (renameTarget.isNotebook) {
      const { notebookApi } = await import('../services/api');
      await notebookApi.update(renameTarget.path, { name: newName });
      await loadNotebooks();
      await loadFiles();
      setRenameOpen(false);
      setRenameTarget(null);
      return;
    }
    const parentPath = renameTarget.path.split('/').slice(0, -1).join('/');
    const newPath = parentPath ? `${parentPath}/${newName}` : newName;
    await moveFile(renameTarget.path, newPath);
    setRenameOpen(false);
    setRenameTarget(null);
  }, [renameTarget, moveFile, loadNotebooks, loadFiles]);

  const handleDelete = useCallback((path: string, type: 'file' | 'folder', isNotebook: boolean) => {
    const name = path.split('/').pop() || '';
    setDeleteTarget({ path, name, type, isNotebook });
    setDeleteOpen(true);
  }, []);

  const handleDeleteConfirm = useCallback(async () => {
    if (!deleteTarget) return;
    if (deleteTarget.isNotebook) {
      // Use notebook delete API
      await deleteFolder(deleteTarget.path);
      await loadNotebooks();
    } else if (deleteTarget.type === 'folder') {
      await deleteFolder(deleteTarget.path);
    } else {
      await deleteNote(deleteTarget.path);
      await loadFiles();
    }
    setDeleteOpen(false);
    setDeleteTarget(null);
  }, [deleteTarget, deleteFolder, deleteNote, loadFiles, loadNotebooks]);

  const handleCopy = useCallback((path: string) => {
    setClipboardPath(path);
  }, []);

  const handleCopyPath = useCallback(async (path: string) => {
    const fullPath = normalizeNotePath(path);
    try {
      await copyTextToClipboard(fullPath);
      setCopyFeedback({ open: true, message: `Copied path: ${fullPath}`, severity: 'success' });
    } catch {
      setCopyFeedback({ open: true, message: 'Failed to copy path', severity: 'error' });
    }
  }, []);

  const handlePaste = useCallback(async (targetPath: string) => {
    if (!clipboardPath) return;
    const name = clipboardPath.split('/').pop() || '';
    const newPath = targetPath ? `${targetPath}/${name}` : name;
    await copyFile(clipboardPath, newPath);
  }, [clipboardPath, copyFile]);

  const handleMove = useCallback(async (source: string, target: string) => {
    await moveFile(source, target);
  }, [moveFile]);

  const handleNotebookSettings = useCallback((notebookName: string) => {
    const notebook = notebooks.find(n => n.name === notebookName);
    if (notebook) {
      setSelectedNotebook(notebook);
      setNotebookSettingsOpen(true);
    }
  }, [notebooks]);

  const handleSearchSelect = useCallback((path: string) => {
    if (checkDirty()) {
      if (!window.confirm('当前笔记有未保存的修改，确定要离开吗？')) {
        return;
      }
    }
    loadNote(path);
  }, [loadNote, checkDirty]);

  return (
    <Box sx={{ display: 'flex', height: '100vh' }}>
      <Drawer
        variant="persistent"
        anchor="left"
        open={drawerOpen}
        sx={{
          width: drawerOpen ? drawerWidth : 0,
          flexShrink: 0,
          transition: isResizing ? 'none' : 'width 0.2s',
          '& .MuiDrawer-paper': {
            width: drawerWidth,
            boxSizing: 'border-box',
            transition: isResizing ? 'none' : 'width 0.2s',
            borderRight: '1px solid',
            borderColor: 'divider',
            display: 'flex',
            flexDirection: 'column',
            bgcolor: 'background.default',
          },
        }}
      >
        {/* Header: Logo + Site Name + Collapse Button */}
        <Box
          sx={{
            px: 1.5,
            height: 44,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          <Box component="img" src="/favicon.svg" sx={{ width: 20, height: 20, minWidth: 20, minHeight: 20, maxWidth: 20, maxHeight: 20, flexShrink: 0, borderRadius: '4px' }} />
          <Typography variant="subtitle1" noWrap sx={{ flexGrow: 1 }}>
            {siteName}
          </Typography>
          <Tooltip title="Collapse sidebar">
            <IconButton onClick={() => setDrawerOpen(false)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
              <MenuOpenIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        </Box>

        {/* Search */}
        <Box sx={{ px: 1.5, pt: 1.25, pb: 1 }}>
          <TextField
            fullWidth
            placeholder="Search..."
            onClick={() => setSearchDialogOpen(true)}
            slotProps={{
              input: {
                readOnly: true,
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                  </InputAdornment>
                ),
                sx: {
                  cursor: 'pointer',
                  fontSize: '0.8125rem',
                  height: 32,
                  bgcolor: 'background.paper',
                },
              },
            }}
            sx={{
              '& input': { cursor: 'pointer', py: 0.5 },
              '& .MuiOutlinedInput-root': {
                py: 0,
                '& fieldset': { borderColor: 'divider' },
                '&:hover fieldset': { borderColor: 'text.disabled' },
              },
            }}
          />
        </Box>

        {/* File Tree */}
        <Box
          sx={{
            px: 1.5,
            height: 32,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 0.25,
            borderTop: 1,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          <Tooltip title="Create notebook">
            <IconButton aria-label="Create notebook" onClick={handleCreateNotebook} size="small" sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
              <NewNotebookIcon sx={{ fontSize: 16 }} />
            </IconButton>
          </Tooltip>
          <Box sx={{ flexGrow: 1 }} />
          <Tooltip title="Collapse all notebooks">
            <span>
              <IconButton
                aria-label="Collapse all notebooks"
                onClick={() => fileTreeRef.current?.collapseNotebooks()}
                disabled={isLoading || fileItems.length === 0}
                size="small"
                sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}
              >
                <CollapseIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </span>
          </Tooltip>
          <Tooltip title="Refresh file tree">
            <span>
              <IconButton
                aria-label="Refresh file tree"
                onClick={handleRefreshFileTree}
                disabled={isLoading || isFileTreeRefreshing}
                size="small"
                sx={{ width: 26, height: 26, color: 'text.secondary', '&:hover': { color: 'text.primary' } }}
              >
                {isFileTreeRefreshing ? <CircularProgress size={15} /> : <RefreshIcon sx={{ fontSize: 16 }} />}
              </IconButton>
            </span>
          </Tooltip>
        </Box>
        {fileTreeError && (
          <Alert severity="error" onClose={() => setFileTreeError(null)} sx={{ mx: 1, mb: 1 }}>
            {fileTreeError}
          </Alert>
        )}
        {isLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 3 }}>
            <CircularProgress />
          </Box>
        ) : (
          <Box sx={{ flexGrow: 1, overflow: 'hidden' }}>
            <FileTree
              ref={fileTreeRef}
              items={fileItems}
              notebooks={notebooks}
              currentNotePath={currentNote?.path}
              onFileSelect={handleFileSelect}
              onCreateNotebook={handleCreateNotebook}
              onCreateFolder={handleCreateFolder}
              onCreateFile={handleCreateFile}
              onRename={handleRename}
              onDelete={handleDelete}
              onCopy={handleCopy}
              onCopyPath={handleCopyPath}
              onPaste={handlePaste}
              onMove={handleMove}
              onNotebookSettings={handleNotebookSettings}
              clipboardPath={clipboardPath}
            />
          </Box>
        )}

        {/* Bottom Actions: Settings + User + Logout */}
        <Divider />
        <Box sx={{ px: 1.5, height: 44, flexShrink: 0, display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Tooltip title="Settings">
            <IconButton onClick={() => setAppSettingsOpen(true)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
              <AppSettingsIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
          <Typography variant="body2" sx={{ flexGrow: 1, color: 'text.secondary' }} noWrap>
            {user?.username}
          </Typography>
          <Tooltip title="Logout">
            <IconButton onClick={() => setLogoutConfirmOpen(true)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
              <LogoutIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Tooltip>
        </Box>

        {/* Resize handle */}
        <Box
          onMouseDown={handleMouseDown}
          sx={{
            position: 'absolute',
            top: 0,
            right: 0,
            width: 4,
            height: '100%',
            cursor: 'col-resize',
            bgcolor: 'transparent',
            '&:hover': { bgcolor: 'primary.main' },
            transition: 'background-color 0.2s',
            zIndex: 1,
          }}
        />
      </Drawer>

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          transition: 'width 0.2s',
          height: '100vh',
          overflow: 'auto',
        }}
      >
        {currentNote ? (
          <NoteEditor note={currentNote} sidebarCollapsed={!drawerOpen} onExpandSidebar={() => setDrawerOpen(true)} />
        ) : (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', bgcolor: 'background.paper', color: 'text.secondary' }}>
            {!drawerOpen && (
              <Tooltip title="Expand sidebar">
                <IconButton onClick={() => setDrawerOpen(true)} size="small" sx={{ position: 'absolute', top: 8, left: 8 }}>
                  <MenuIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
            )}
            <Typography variant="body1" color="text.secondary">Select a note or create a new one</Typography>
          </Box>
        )}
      </Box>

      <CreateFolderDialog
        open={createFolderOpen}
        onClose={() => setCreateFolderOpen(false)}
        onConfirm={handleCreateFolderConfirm}
        parentPath={createFolderParent}
      />

      <CreateFileDialog
        open={createFileOpen}
        onClose={() => setCreateFileOpen(false)}
        onConfirm={handleCreateFileConfirm}
        parentPath={createFileParent}
      />

      <CreateNotebookDialog
        open={createNotebookOpen}
        onClose={() => setCreateNotebookOpen(false)}
        onCreated={() => {
          loadNotebooks();
          loadFiles();
        }}
      />

      <RenameDialog
        open={renameOpen}
        onClose={() => { setRenameOpen(false); setRenameTarget(null); }}
        onConfirm={handleRenameConfirm}
        currentName={renameTarget?.name || ''}
        type={renameTarget?.type || 'file'}
      />

      <DeleteConfirmDialog
        open={deleteOpen}
        onClose={() => { setDeleteOpen(false); setDeleteTarget(null); }}
        onConfirm={handleDeleteConfirm}
        name={deleteTarget?.name || ''}
        type={deleteTarget?.isNotebook ? 'folder' : (deleteTarget?.type || 'file')}
      />

      <NotebookSettingsDialog
        open={notebookSettingsOpen}
        onClose={() => setNotebookSettingsOpen(false)}
        notebook={selectedNotebook}
        onSave={() => {
          loadNotebooks();
          loadFiles();
        }}
      />

      <SettingsDialog
        open={appSettingsOpen}
        onClose={() => setAppSettingsOpen(false)}
        notebooks={notebooks}
      />

      <SearchDialog
        open={searchDialogOpen}
        onClose={() => setSearchDialogOpen(false)}
        onSelect={handleSearchSelect}
        fileItems={fileItems}
      />

      <Dialog open={logoutConfirmOpen} onClose={() => setLogoutConfirmOpen(false)}>
        <DialogTitle>Confirm Logout</DialogTitle>
        <DialogContent>
          <DialogContentText>Are you sure you want to logout?</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setLogoutConfirmOpen(false)}>Cancel</Button>
          <Button onClick={() => { setLogoutConfirmOpen(false); logout(); }} color="error">Logout</Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={copyFeedback.open}
        autoHideDuration={2000}
        onClose={() => setCopyFeedback(prev => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity={copyFeedback.severity}
          onClose={() => setCopyFeedback(prev => ({ ...prev, open: false }))}
        >
          {copyFeedback.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
