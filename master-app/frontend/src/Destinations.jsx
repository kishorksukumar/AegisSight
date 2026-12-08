import React, { useEffect, useState, useCallback, useRef } from 'react';
import { apiFetch } from './api';
import { io } from 'socket.io-client';
import {
  Box, Card, CardContent, Typography, Button, TextField, MenuItem,
  Select, InputLabel, FormControl, Grid, Paper, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Chip, Alert, CircularProgress,
  IconButton, Dialog, DialogTitle, DialogContent, DialogActions,
  useTheme, useMediaQuery, Stack, Snackbar, Tooltip
} from '@mui/material';
import {
  Add as AddIcon,
  Close as CloseIcon,
  Check as CheckIcon,
  Cloud as CloudIcon,
  Storage as StorageIcon,
  Power as PowerIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
  CheckCircle as HealthyIcon,
  Error as UnreachableIcon,
  Info as UnknownIcon,
  Refresh as RefreshIcon
} from '@mui/icons-material';

function parseUtcDate(ts) {
  if (!ts || typeof ts !== 'string') return null;
  const normalized = ts.includes('T') ? (ts.endsWith('Z') ? ts : `${ts}Z`) : `${ts.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

function DestinationHealthChip({ dest }) {
  const status = dest.health_status || 'unknown';
  if (status === 'healthy') {
    const checkedAt = parseUtcDate(dest.last_health_check);
    return (
      <Tooltip title={checkedAt ? `Verified ${checkedAt.toLocaleString()}` : 'Reachable'}>
        <Chip icon={<HealthyIcon sx={{ fontSize: '15px !important' }} />} label="HEALTHY" color="success" variant="outlined" size="small" />
      </Tooltip>
    );
  }
  if (status === 'unreachable') {
    return (
      <Tooltip title={dest.health_error || 'Destination unreachable'}>
        <Chip icon={<UnreachableIcon sx={{ fontSize: '15px !important' }} />} label="UNREACHABLE" color="error" variant="outlined" size="small" />
      </Tooltip>
    );
  }
  return (
    <Tooltip title="Not checked in background yet">
      <Chip icon={<UnknownIcon sx={{ fontSize: '15px !important' }} />} label="UNCHECKED" variant="outlined" size="small" />
    </Tooltip>
  );
}

const API_URL = '/api';

const DEFAULT_S3 = { endpoint: '', bucket: '', region: 'us-east-1', accessKeyId: '', secretAccessKey: '' };
const DEFAULT_FTP = { host: '', user: '', password: '' };
const DEFAULT_SFTP = { host: '', port: '22', user: '', password: '', hostFingerprint: '' };

function getDefaultFields(type, config = {}) {
  if (type === 's3') return { ...DEFAULT_S3, ...config };
  if (type === 'ftp') return { ...DEFAULT_FTP, ...config };
  return { ...DEFAULT_SFTP, ...config };
}

export default function Destinations() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const nameInputRef = useRef(null);

  const [destinations, setDestinations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editingOriginalType, setEditingOriginalType] = useState(null);
  const [connectionDirty, setConnectionDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [formData, setFormData] = useState({ name: '', type: 's3' });
  const [fields, setFields] = useState(DEFAULT_S3);
  const [verifyStatus, setVerifyStatus] = useState('idle');
  const [verifyError, setVerifyError] = useState('');

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteError, setDeleteError] = useState('');
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [toast, setToast] = useState({ open: false, message: '', severity: 'success' });

  const fetchDestinations = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await apiFetch(`${API_URL}/destinations`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setDestinations(data);
      }
    } catch (e) {
      console.error('Failed to fetch destinations:', e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchDestinations();
    });
    const socket = io({ withCredentials: true });
    socket.on('dashboard:destinations_updated', () => fetchDestinations(true));
    return () => {
      active = false;
      socket.disconnect();
    };
  }, [fetchDestinations]);

  const handleCheckHealth = async () => {
    setCheckingHealth(true);
    try {
      const res = await apiFetch(`${API_URL}/destinations/check-health`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setToast({
          open: true,
          message: `Checked ${data.checked} destination(s): ${data.healthy} healthy, ${data.unreachable} unreachable.`,
          severity: data.unreachable > 0 ? 'warning' : 'success',
        });
        fetchDestinations(true);
      } else {
        setToast({ open: true, message: data.error || 'Health check failed.', severity: 'error' });
      }
    } catch {
      setToast({ open: true, message: 'Failed to check destination health.', severity: 'error' });
    } finally {
      setCheckingHealth(false);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setEditingOriginalType(null);
    setConnectionDirty(false);
    setFormData({ name: '', type: 's3' });
    setFields(DEFAULT_S3);
    setVerifyStatus('idle');
    setVerifyError('');
  };

  const handleOpenCreate = () => {
    if (showForm) {
      setShowForm(false);
      resetForm();
      return;
    }
    resetForm();
    setShowForm(true);
    setTimeout(() => nameInputRef.current?.focus(), 0);
  };

  const handleEdit = (dest) => {
    const destType = dest.type || 's3';
    setEditingId(dest.id);
    setEditingOriginalType(destType);
    setConnectionDirty(false);
    setFormData({ name: dest.name || '', type: destType });
    setFields(getDefaultFields(destType, dest.config || {}));
    setVerifyStatus('idle');
    setVerifyError('');
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setTimeout(() => nameInputRef.current?.focus(), 50);
  };

  const openDeleteDialog = (dest) => {
    setDeleteTarget({ id: dest.id, name: dest.name || dest.id });
    setDeleteError('');
  };

  const handleDeleteSubmit = async () => {
    if (!deleteTarget) return;
    setDeleteError('');
    try {
      const res = await apiFetch(`${API_URL}/destinations/${deleteTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        if (editingId === deleteTarget.id) {
          setShowForm(false);
          resetForm();
        }
        setDeleteTarget(null);
        setToast({ open: true, message: 'Destination deleted.', severity: 'success' });
        fetchDestinations();
      } else {
        const data = await res.json();
        setDeleteError(data.error || 'Failed to delete storage destination.');
      }
    } catch {
      setDeleteError('Network error while deleting destination.');
    }
  };

  const handleVerify = async () => {
    setVerifyStatus('verifying');
    setVerifyError('');
    try {
      const res = await apiFetch(`${API_URL}/destinations/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(editingId ? { id: editingId } : {}),
          type: formData.type,
          config: fields,
        }),
      });
      const data = await res.json();
      if (data.success) {
        setVerifyStatus('success');
      } else {
        setVerifyStatus('error');
        setVerifyError(data.error || 'Verification failed');
      }
    } catch (err) {
      setVerifyStatus('error');
      setVerifyError(err.message);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const needsVerification = !editingId || connectionDirty;
    if (needsVerification && verifyStatus !== 'success') {
      const msg = 'Verify the connection before saving.';
      setVerifyStatus('error');
      setVerifyError(msg);
      setToast({ open: true, message: msg, severity: 'warning' });
      return;
    }

    setSaving(true);
    try {
      const isEditing = Boolean(editingId);
      const res = await apiFetch(
        isEditing ? `${API_URL}/destinations/${editingId}` : `${API_URL}/destinations`,
        {
          method: isEditing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            isEditing
              ? { name: formData.name, type: formData.type, config: fields }
              : { ...formData, config: fields }
          ),
        }
      );
      if (res.ok) {
        setShowForm(false);
        resetForm();
        setToast({
          open: true,
          message: isEditing ? 'Storage destination updated!' : 'Storage destination saved!',
          severity: 'success',
        });
        fetchDestinations();
      } else {
        const d = await res.json();
        setToast({ open: true, message: d.error || 'Failed to save destination', severity: 'error' });
      }
    } catch {
      setToast({ open: true, message: 'Failed to save destination!', severity: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleTypeChange = (e) => {
    const type = e.target.value;
    setFormData({ ...formData, type });
    setConnectionDirty(true);
    setVerifyStatus('idle');
    setVerifyError('');
    setFields(getDefaultFields(type));
  };

  const handleFieldChange = (key, value) => {
    setFields({ ...fields, [key]: value });
    setConnectionDirty(true);
    setVerifyStatus('idle');
    setVerifyError('');
  };

  const secretRequired = !editingId || formData.type !== editingOriginalType;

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
            Storage Destinations
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure encrypted offsite targets (AWS S3, MinIO, SFTP, FTP)
          </Typography>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
          <Button
            type="button"
            variant="outlined"
            color="secondary"
            startIcon={checkingHealth ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}
            onClick={handleCheckHealth}
            disabled={checkingHealth}
          >
            {checkingHealth ? 'Checking...' : 'Check Health'}
          </Button>
          <Button
            variant="contained"
            color={showForm ? 'secondary' : 'primary'}
            startIcon={showForm ? <CloseIcon /> : <AddIcon />}
            onClick={handleOpenCreate}
          >
            {showForm ? 'Close Form' : 'Add Destination'}
          </Button>
        </Stack>
      </Box>

      {showForm && (
        <Card sx={{ mb: 3, borderColor: 'primary.main' }}>
          <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
              <Typography id="destination-form-heading" variant="subtitle1" sx={{ color: 'primary.main', fontWeight: 700 }}>
                {editingId ? 'Edit Storage Destination' : 'Create Storage Destination'}
              </Typography>
              {editingId && (
                <Chip
                  label={editingId}
                  size="small"
                  variant="outlined"
                  sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.72rem' }}
                />
              )}
            </Box>

            <Box component="form" onSubmit={handleSubmit} aria-labelledby="destination-form-heading">
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
                    inputRef={nameInputRef}
                    label="Destination Name"
                    size="small"
                    fullWidth
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g. Offsite S3 Vault"
                  />
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel id="type-label">Storage Type</InputLabel>
                    <Select labelId="type-label" label="Storage Type" value={formData.type} onChange={handleTypeChange}>
                      <MenuItem value="s3">S3 / MinIO Bucket</MenuItem>
                      <MenuItem value="sftp">SFTP (SSH)</MenuItem>
                      <MenuItem value="ftp">FTP / FTPS</MenuItem>
                      <MenuItem value="scp">SCP</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12 }}>
                  <Paper
                    sx={{
                      p: 2,
                      borderRadius: 2.5,
                      border: `1px solid ${theme.palette.divider}`,
                      bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.4)' : 'rgba(241,245,249,0.65)',
                    }}
                  >
                    <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                      <StorageIcon fontSize="small" color="primary" /> Connection Details
                    </Typography>

                    <Grid container spacing={2}>
                      {formData.type === 's3' && (
                        <>
                          <Grid size={{ xs: 12 }}>
                            <TextField
                              label="Endpoint URL (Optional for Custom S3 / MinIO)"
                              size="small"
                              fullWidth
                              value={fields.endpoint || ''}
                              onChange={(e) => handleFieldChange('endpoint', e.target.value)}
                              placeholder="e.g. hel1.your-objectstorage.com"
                              helperText="Leave blank for standard AWS S3."
                              inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Bucket Name"
                              size="small"
                              fullWidth
                              required
                              value={fields.bucket || ''}
                              onChange={(e) => handleFieldChange('bucket', e.target.value)}
                              inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Region"
                              size="small"
                              fullWidth
                              required
                              value={fields.region || ''}
                              onChange={(e) => handleFieldChange('region', e.target.value)}
                              inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Access Key ID"
                              size="small"
                              fullWidth
                              required
                              value={fields.accessKeyId || ''}
                              onChange={(e) => handleFieldChange('accessKeyId', e.target.value)}
                              inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Secret Access Key"
                              type="password"
                              size="small"
                              fullWidth
                              required={secretRequired}
                              value={fields.secretAccessKey || ''}
                              onChange={(e) => handleFieldChange('secretAccessKey', e.target.value)}
                              helperText={!secretRequired ? 'Keep ******** to retain existing secret key.' : undefined}
                            />
                          </Grid>
                        </>
                      )}

                      {['ftp', 'sftp', 'scp'].includes(formData.type) && (
                        <>
                          <Grid size={{ xs: 12, sm: formData.type === 'ftp' ? 12 : 8 }}>
                            <TextField
                              label="Host URL / IP"
                              size="small"
                              fullWidth
                              required
                              value={fields.host || ''}
                              onChange={(e) => handleFieldChange('host', e.target.value)}
                              inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                            />
                          </Grid>
                          {(formData.type === 'sftp' || formData.type === 'scp') && (
                            <Grid size={{ xs: 12, sm: 4 }}>
                              <TextField
                                label="Port"
                                size="small"
                                fullWidth
                                required
                                value={fields.port || ''}
                                onChange={(e) => handleFieldChange('port', e.target.value)}
                                inputProps={{ inputMode: 'numeric' }}
                              />
                            </Grid>
                          )}
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Username"
                              size="small"
                              fullWidth
                              required
                              value={fields.user || ''}
                              onChange={(e) => handleFieldChange('user', e.target.value)}
                              inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Password / Private Key"
                              type="password"
                              size="small"
                              fullWidth
                              required={secretRequired}
                              value={fields.password || ''}
                              onChange={(e) => handleFieldChange('password', e.target.value)}
                              helperText={!secretRequired ? 'Keep ******** to retain existing password.' : undefined}
                            />
                          </Grid>
                          {formData.type === 'sftp' && (
                            <Grid size={{ xs: 12 }}>
                              <TextField
                                label="SSH Host SHA256 Fingerprint (Optional)"
                                size="small"
                                fullWidth
                                value={fields.hostFingerprint || ''}
                                onChange={(e) => handleFieldChange('hostFingerprint', e.target.value)}
                                placeholder="e.g. SHA256:..."
                                helperText="Recommended: Pin the SSH host public key fingerprint to prevent MITM attacks."
                                inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                              />
                            </Grid>
                          )}
                        </>
                      )}
                    </Grid>
                  </Paper>
                </Grid>

                <Grid size={{ xs: 12 }} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                  <Button type="button" variant="contained" color="secondary" onClick={handleVerify} disabled={verifyStatus === 'verifying'}>
                    {verifyStatus === 'verifying' ? <CircularProgress size={20} color="inherit" /> : 'Verify Connection'}
                  </Button>
                  {verifyStatus === 'success' && (
                    <Alert role="status" severity="success" icon={<CheckIcon fontSize="inherit" />} sx={{ py: 0.25, borderRadius: 2 }}>
                      Connection verified!
                    </Alert>
                  )}
                  {verifyStatus === 'error' && (
                    <Alert role="alert" severity="error" sx={{ py: 0.25, borderRadius: 2 }}>
                      {verifyError}
                    </Alert>
                  )}
                  {editingId && !connectionDirty && verifyStatus === 'idle' && (
                    <Typography variant="caption" color="text.secondary">
                      Connection settings unchanged — you can save directly or click Verify Connection to re-test.
                    </Typography>
                  )}
                </Grid>

                <Grid size={{ xs: 12 }} sx={{ display: 'flex', gap: 1.5 }}>
                  <Button type="submit" variant="contained" color="primary" disabled={saving}>
                    {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Save Destination'}
                  </Button>
                  <Button
                    type="button"
                    variant="outlined"
                    color="inherit"
                    onClick={() => {
                      setShowForm(false);
                      resetForm();
                    }}
                  >
                    Cancel
                  </Button>
                </Grid>
              </Grid>
            </Box>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          {loading ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 4, gap: 1.5 }}>
              <CircularProgress size={28} />
              <Typography variant="body2" color="text.secondary">
                Loading storage destinations...
              </Typography>
            </Box>
          ) : destinations.length === 0 ? (
            <Box sx={{ py: 4, textAlign: 'center', color: 'text.secondary' }}>
              <Typography variant="body2">No storage destinations configured yet.</Typography>
            </Box>
          ) : isMobile ? (
            <Stack spacing={1.25}>
              {destinations.map((d) => (
                <Paper
                  key={d.id}
                  sx={{
                    p: 1.75,
                    borderRadius: 2.5,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 1.5,
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                      {d.name}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace", display: 'block', mb: 0.75 }} noWrap>
                      {d.id}
                    </Typography>
                    <Stack direction="row" spacing={0.75} flexWrap="wrap">
                      <Chip
                        icon={d.type === 's3' ? <CloudIcon /> : <PowerIcon />}
                        label={d.type.toUpperCase()}
                        color="primary"
                        variant="outlined"
                        size="small"
                      />
                      <DestinationHealthChip dest={d} />
                    </Stack>
                  </Box>
                  <Stack direction="row" spacing={0.5} sx={{ flexShrink: 0 }}>
                    <Tooltip title="Edit Destination">
                      <IconButton
                        color="primary"
                        size="small"
                        aria-label={`Edit ${d.name}`}
                        onClick={() => handleEdit(d)}
                      >
                        <EditIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete Destination">
                      <IconButton
                        color="error"
                        size="small"
                        aria-label={`Delete ${d.name}`}
                        onClick={() => openDeleteDialog(d)}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </Stack>
                </Paper>
              ))}
            </Stack>
          ) : (
            <TableContainer
              component={Paper}
              elevation={0}
              tabIndex={0}
              role="region"
              aria-label="Storage destinations list"
              sx={{ bgcolor: 'transparent' }}
            >
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Health</TableCell>
                    <TableCell>ID</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {destinations.map((d) => (
                    <TableRow key={d.id} hover>
                      <TableCell component="th" scope="row" sx={{ fontWeight: 600 }}>
                        {d.name}
                      </TableCell>
                      <TableCell>
                        <Chip
                          icon={d.type === 's3' ? <CloudIcon /> : <PowerIcon />}
                          label={d.type.toUpperCase()}
                          color="primary"
                          variant="outlined"
                          size="small"
                        />
                      </TableCell>
                      <TableCell>
                        <DestinationHealthChip dest={d} />
                      </TableCell>
                      <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary' }}>{d.id}</TableCell>
                      <TableCell align="right">
                        <Tooltip title="Edit Destination">
                          <IconButton
                            color="primary"
                            size="small"
                            aria-label={`Edit ${d.name}`}
                            onClick={() => handleEdit(d)}
                          >
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete Destination">
                          <IconButton
                            color="error"
                            size="small"
                            aria-label={`Delete ${d.name}`}
                            onClick={() => openDeleteDialog(d)}
                          >
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      <Dialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Storage Destination</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Are you sure you want to permanently delete destination <strong>{deleteTarget?.name}</strong>{' '}
            <Typography component="span" variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
              ({deleteTarget?.id})
            </Typography>
            ?
          </Typography>
          {deleteError && <Alert severity="error" sx={{ mt: 2 }}>{deleteError}</Alert>}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteTarget(null)} color="inherit">Cancel</Button>
          <Button onClick={handleDeleteSubmit} variant="contained" color="error">Delete</Button>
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
