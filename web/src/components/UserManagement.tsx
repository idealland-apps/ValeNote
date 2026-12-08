import { useState, useEffect } from 'react';
import {
  Box, List, ListItem, ListItemText, ListItemSecondaryAction, IconButton,
  Button, Dialog, DialogTitle, DialogContent, DialogActions, TextField,
  Switch, FormControlLabel, Typography, Alert, Chip, CircularProgress, Tooltip
} from '@mui/material';
import { Edit as EditIcon, Delete as DeleteIcon, Add as AddIcon } from '@mui/icons-material';
import { userApi, type User } from '../services/api';
import { useAuthStore } from '../stores/authStore';

interface UserDialogProps {
  open: boolean;
  user: User | null;
  currentUserId: number | undefined;
  onClose: () => void;
  onSave: () => void;
}

function UserDialog(props: UserDialogProps) {
  return <UserForm key={JSON.stringify([props.open, props.user])} {...props} />;
}

function UserForm({ open, user, currentUserId, onClose, onSave }: UserDialogProps) {
  const [username, setUsername] = useState(user?.username || '');
  const [email, setEmail] = useState(user?.email || '');
  const [password, setPassword] = useState('');
  const [isAdmin, setIsAdmin] = useState(user?.is_admin || false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [showAdminWarning, setShowAdminWarning] = useState(false);

  const isEditingSelf = user?.id === currentUserId;
  const isRemovingOwnAdmin = isEditingSelf && user?.is_admin && !isAdmin;

  const handleSubmit = async () => {
    setError('');

    if (username.length < 3) {
      setError('Username must be at least 3 characters');
      return;
    }
    if (!user && password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }
    if (user && password && password.length < 6) {
      setError('Password must be at least 6 characters');
      return;
    }

    if (isRemovingOwnAdmin && !showAdminWarning) {
      setShowAdminWarning(true);
      return;
    }

    setSaving(true);

    try {
      if (user) {
        await userApi.update(user.id, { username, email: email || undefined, is_admin: isAdmin });
        if (password) {
          await userApi.updatePassword(user.id, password);
        }
      } else {
        await userApi.create({ username, password, email: email || undefined, is_admin: isAdmin });
      }

      if (isRemovingOwnAdmin) {
        window.location.reload();
        return;
      }

      onSave();
      onClose();
    } catch (err: unknown) {
      const error = err as { response?: { data?: { error?: string } } };
      const msg = error.response?.data?.error || 'Failed to save user';
      if (msg.includes('Username') && msg.includes('min')) {
        setError('Username must be at least 3 characters');
      } else if (msg.includes('Password') && msg.includes('min')) {
        setError('Password must be at least 6 characters');
      } else {
        setError(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{user ? 'Edit User' : 'Create User'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {showAdminWarning && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            You are about to remove your own admin privileges. You will immediately lose access to user management and cannot undo this action yourself. Are you sure you want to continue?
          </Alert>
        )}
        <TextField
          fullWidth
          label="Username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          margin="normal"
          required
        />
        <TextField
          fullWidth
          label="Email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          margin="normal"
        />
        <TextField
          fullWidth
          label={user ? 'New Password (leave empty to keep current)' : 'Password'}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          margin="normal"
          required={!user}
        />
        <FormControlLabel
          control={
            <Switch
              checked={isAdmin}
              onChange={(e) => {
                setIsAdmin(e.target.checked);
                if (e.target.checked) setShowAdminWarning(false);
              }}
            />
          }
          label="Administrator"
          sx={{ mt: 1 }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={saving}
          color={showAdminWarning ? 'warning' : 'primary'}
        >
          {showAdminWarning ? 'Confirm Remove Admin' : (user ? 'Save' : 'Create')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export default function UserManagement() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<User | null>(null);
  const currentUser = useAuthStore((s) => s.user);

  const loadUsers = async () => {
    try {
      const { data } = await userApi.list();
      setUsers(data);
    } catch {
      setError('Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    async function fetchUsers() {
      try {
        const { data } = await userApi.list();
        if (active) setUsers(data);
      } catch {
        if (active) setError('Failed to load users');
      } finally {
        if (active) setLoading(false);
      }
    }
    void fetchUsers();
    return () => { active = false; };
  }, []);

  const handleEdit = (user: User) => {
    setSelectedUser(user);
    setDialogOpen(true);
  };

  const handleCreate = () => {
    setSelectedUser(null);
    setDialogOpen(true);
  };

  const handleDelete = async (user: User) => {
    try {
      await userApi.delete(user.id);
      setDeleteConfirm(null);
      loadUsers();
    } catch (err: unknown) {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to delete user');
      setDeleteConfirm(null);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', p: 4 }}>
        <CircularProgress size={24} />
      </Box>
    );
  }

  return (
    <Box>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
        <Typography variant="body2" color="text.secondary">
          Manage users who can access this ValeNote instance.
        </Typography>
        <Button startIcon={<AddIcon sx={{ fontSize: 16 }} />} variant="outlined" onClick={handleCreate}>
          Add User
        </Button>
      </Box>

      <List disablePadding>
        {users.map((user, index) => (
          <ListItem key={user.id} divider={index < users.length - 1} sx={{ px: 0, py: 1.25, pr: 10 }}>
            <ListItemText
              primary={
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Typography variant="body1" sx={{ fontWeight: 500 }}>{user.username}</Typography>
                  {user.is_admin && <Chip label="Admin" size="small" color="primary" variant="outlined" />}
                  {user.id === currentUser?.id && <Chip label="You" size="small" variant="outlined" />}
                </Box>
              }
              secondary={user.email || 'No email'}
            />
            <ListItemSecondaryAction sx={{ right: 0, display: 'flex', alignItems: 'center', gap: 0.25 }}>
              <Tooltip title="Edit">
                <IconButton onClick={() => handleEdit(user)} size="small" sx={{ color: 'text.secondary', '&:hover': { color: 'text.primary' } }}>
                  <EditIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Tooltip>
              <Tooltip title="Delete">
                <span>
                  <IconButton
                    onClick={() => setDeleteConfirm(user)}
                    size="small"
                    disabled={user.id === currentUser?.id}
                    sx={{ color: 'text.secondary', '&:hover': { color: 'error.main' } }}
                  >
                    <DeleteIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                </span>
              </Tooltip>
            </ListItemSecondaryAction>
          </ListItem>
        ))}
      </List>

      <UserDialog
        open={dialogOpen}
        user={selectedUser}
        currentUserId={currentUser?.id}
        onClose={() => setDialogOpen(false)}
        onSave={loadUsers}
      />

      <Dialog open={!!deleteConfirm} onClose={() => setDeleteConfirm(null)}>
        <DialogTitle>Delete User</DialogTitle>
        <DialogContent>
          Are you sure you want to delete user "{deleteConfirm?.username}"?
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirm(null)}>Cancel</Button>
          <Button onClick={() => deleteConfirm && handleDelete(deleteConfirm)} color="error">
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
