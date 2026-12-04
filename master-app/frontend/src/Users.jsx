import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch } from './api';
import { formatDistanceToNow } from 'date-fns';
import {
  Box, Card, CardContent, Typography, Button, TextField, Paper,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Alert, Dialog, DialogTitle, DialogContent, DialogActions, Grid, Snackbar,
  Chip, useTheme, useMediaQuery, Stack
} from '@mui/material';
import {
  Add as AddIcon,
  Close as CloseIcon,
  VpnKey as KeyIcon,
  Delete as DeleteIcon,
  AdminPanelSettings as AdminIcon
} from '@mui/icons-material';

const API_URL = '/api';

export default function Users() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const [users, setUsers] = useState([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [resetId, setResetId] = useState(null);
  const [resetPassword, setResetPassword] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [toast, setToast] = useState({ open: false, message: '', severity: 'success' });

  const showToast = (message, severity = 'success') => {
    setToast({ open: true, message, severity });
  };

  const fetchUsers = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_URL}/users`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setUsers(data);
      }
    } catch (e) {
      console.error('Failed to fetch users:', e);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchUsers();
    });
    return () => {
      active = false;
    };
  }, [fetchUsers]);

  const handleAddUser = async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch(`${API_URL}/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: newUsername, password: newPassword }),
      });
      const data = await res.json();
      if (res.ok) {
        setShowAddForm(false);
        setNewUsername('');
        setNewPassword('');
        showToast('Administrator created successfully!');
        fetchUsers();
      } else {
        showToast(data.error || 'Failed to create user', 'error');
      }
    } catch {
      showToast('Failed to add user', 'error');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    try {
      const res = await apiFetch(`${API_URL}/users/${deleteTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        setDeleteTarget(null);
        showToast('User deleted successfully.');
        fetchUsers();
      } else {
        const data = await res.json();
        showToast(data.error || 'Failed to delete user', 'error');
      }
    } catch {
      showToast('Delete request failed.', 'error');
    }
  };

  const handleResetPassword = async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch(`${API_URL}/users/${resetId}/reset`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPassword: resetPassword }),
      });
      const data = await res.json();
      if (res.ok) {
        setResetId(null);
        setResetPassword('');
        showToast('Password reset successful! Active sessions terminated.');
      } else {
        showToast(data.error || 'Failed to reset password.', 'error');
      }
    } catch {
      showToast('Request failed', 'error');
    }
  };

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: { xs: 'stretch', sm: 'center' },
          flexDirection: { xs: 'column', sm: 'row' },
          gap: 1.5,
          mb: 2.5,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            User Management
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Manage dashboard administrator accounts and credentials
          </Typography>
        </Box>
        <Button
          variant="contained"
          color={showAddForm ? 'secondary' : 'primary'}
          startIcon={showAddForm ? <CloseIcon /> : <AddIcon />}
          onClick={() => setShowAddForm((prev) => !prev)}
        >
          {showAddForm ? 'Cancel' : 'Add User'}
        </Button>
      </Box>

      {showAddForm && (
        <Card sx={{ mb: 3, borderColor: 'primary.main' }}>
          <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
            <Typography variant="subtitle1" sx={{ color: 'primary.main', fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
              <AdminIcon fontSize="small" /> Create Administrator Account
            </Typography>

            <Box component="form" onSubmit={handleAddUser}>
              <Grid container spacing={2} alignItems="center">
                <Grid size={{ xs: 12, sm: 5 }}>
                  <TextField
                    label="Username"
                    size="small"
                    fullWidth
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 5 }}>
                  <TextField
                    label="Initial Password (min 8 chars)"
                    type="password"
                    size="small"
                    fullWidth
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </Grid>
                <Grid size={{ xs: 12, sm: 2 }}>
                  <Button type="submit" variant="contained" color="primary" fullWidth>
                    Create
                  </Button>
                </Grid>
              </Grid>
            </Box>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          {isMobile ? (
            <Stack spacing={1.25}>
              {users.map((u) => (
                <Paper
                  key={u.id}
                  sx={{
                    p: 1.75,
                    borderRadius: 2.5,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <AdminIcon fontSize="small" color="primary" />
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>{u.username}</Typography>
                    </Box>
                    <Chip label={(u.role || 'admin').toUpperCase()} size="small" color="primary" variant="outlined" />
                  </Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25 }}>
                    Created {u.created_at ? formatDistanceToNow(new Date(u.created_at + 'Z'), { addSuffix: true }) : 'Unknown'}
                  </Typography>
                  <Box sx={{ display: 'flex', gap: 1 }}>
                    <Button variant="outlined" color="warning" size="small" startIcon={<KeyIcon />} onClick={() => setResetId(u.id)}>
                      Reset Password
                    </Button>
                    <Button variant="outlined" color="error" size="small" startIcon={<DeleteIcon />} onClick={() => setDeleteTarget(u)}>
                      Delete
                    </Button>
                  </Box>
                </Paper>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Username</TableCell>
                    <TableCell>Role</TableCell>
                    <TableCell>Created</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {users.map((u) => (
                    <TableRow key={u.id} hover>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <AdminIcon sx={{ fontSize: 18, color: 'primary.main' }} />
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>{u.username}</Typography>
                        </Box>
                      </TableCell>
                      <TableCell>
                        <Chip label={(u.role || 'admin').toUpperCase()} size="small" color="primary" variant="outlined" />
                      </TableCell>
                      <TableCell sx={{ color: 'text.secondary' }}>
                        {u.created_at ? formatDistanceToNow(new Date(u.created_at + 'Z'), { addSuffix: true }) : 'Unknown'}
                      </TableCell>
                      <TableCell align="right">
                        <Box sx={{ display: 'inline-flex', gap: 1 }}>
                          <Button variant="outlined" color="warning" size="small" startIcon={<KeyIcon />} onClick={() => setResetId(u.id)}>
                            Reset Password
                          </Button>
                          <Button variant="outlined" color="error" size="small" startIcon={<DeleteIcon />} onClick={() => setDeleteTarget(u)}>
                            Delete
                          </Button>
                        </Box>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      {/* Password Reset Dialog */}
      <Dialog open={Boolean(resetId)} onClose={() => setResetId(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
          <KeyIcon color="warning" /> Reset User Password
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Set a new password (min 8 characters). All existing login sessions for this user will be invalidated.
          </Typography>
          <Box component="form" onSubmit={handleResetPassword}>
            <TextField
              label="New Password"
              type="password"
              size="small"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
              fullWidth
              required
              autoFocus
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setResetId(null)} color="inherit">Cancel</Button>
          <Button onClick={handleResetPassword} variant="contained" color="warning">
            Confirm Reset
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Delete User Account</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Permanently remove user <strong>{deleteTarget?.username}</strong>?
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteTarget(null)} color="inherit">Cancel</Button>
          <Button onClick={handleDeleteConfirm} variant="contained" color="error">Delete</Button>
        </DialogActions>
      </Dialog>

      <Snackbar open={toast.open} autoHideDuration={5000} onClose={() => setToast({ ...toast, open: false })}>
        <Alert onClose={() => setToast({ ...toast, open: false })} severity={toast.severity} sx={{ width: '100%' }}>
          {toast.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
