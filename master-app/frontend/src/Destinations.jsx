import React, { useEffect, useState, useCallback } from 'react';
import { apiFetch } from './api';
import {
  Box, Card, CardContent, Typography, Button, TextField, MenuItem,
  Select, InputLabel, FormControl, Grid, Paper, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Chip, Alert, CircularProgress,
  IconButton, Dialog, DialogTitle, DialogContent, DialogActions,
  useTheme, useMediaQuery, Stack, Snackbar
} from '@mui/material';
import {
  Add as AddIcon,
  Close as CloseIcon,
  Check as CheckIcon,
  Cloud as CloudIcon,
  Storage as StorageIcon,
  Power as PowerIcon,
  Delete as DeleteIcon
} from '@mui/icons-material';

const API_URL = '/api';

export default function Destinations() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const [destinations, setDestinations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);

  const defaultS3 = { endpoint: '', bucket: '', region: 'us-east-1', accessKeyId: '', secretAccessKey: '' };
  const defaultFtp = { host: '', user: '', password: '' };
  const defaultSftp = { host: '', port: '22', user: '', password: '', hostFingerprint: '' };

  const [formData, setFormData] = useState(() => ({ id: `dest_${Date.now()}`, name: '', type: 's3' }));
  const [fields, setFields] = useState(defaultS3);
  const [verifyStatus, setVerifyStatus] = useState('idle');
  const [verifyError, setVerifyError] = useState('');

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [toast, setToast] = useState({ open: false, message: '', severity: 'success' });

  const fetchDestinations = useCallback(async () => {
    try {
      setLoading(true);
      const res = await apiFetch(`${API_URL}/destinations`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setDestinations(data);
      }
    } catch (e) {
      console.error('Failed to fetch destinations:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchDestinations();
    });
    return () => {
      active = false;
    };
  }, [fetchDestinations]);

  const resetForm = () => {
    setFormData({ id: `dest_${Date.now()}`, name: '', type: 's3' });
    setFields(defaultS3);
    setVerifyStatus('idle');
    setVerifyError('');
  };

  const handleDeleteSubmit = async () => {
    setDeleteError('');
    try {
      const res = await apiFetch(`${API_URL}/destinations/${deleteTargetId}`, { method: 'DELETE' });
      if (res.ok) {
        setDeleteOpen(false);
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
        body: JSON.stringify({ type: formData.type, config: fields }),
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
    if (verifyStatus !== 'success') {
      setToast({ open: true, message: 'Verify the connection before saving.', severity: 'warning' });
      return;
    }
    try {
      const res = await apiFetch(`${API_URL}/destinations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, config: fields }),
      });
      if (res.ok) {
        setShowForm(false);
        resetForm();
        setToast({ open: true, message: 'Storage destination saved!', severity: 'success' });
        fetchDestinations();
      } else {
        const d = await res.json();
        setToast({ open: true, message: d.error || 'Failed to save destination', severity: 'error' });
      }
    } catch {
      setToast({ open: true, message: 'Failed to save destination!', severity: 'error' });
    }
  };

  const handleTypeChange = (e) => {
    const type = e.target.value;
    setFormData({ ...formData, type });
    setVerifyStatus('idle');
    setVerifyError('');
    if (type === 's3') setFields(defaultS3);
    if (type === 'ftp') setFields(defaultFtp);
    if (type === 'sftp' || type === 'scp') setFields(defaultSftp);
  };

  const handleFieldChange = (key, value) => {
    setFields({ ...fields, [key]: value });
    setVerifyStatus('idle');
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
            Storage Destinations
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Configure encrypted offsite targets (AWS S3, MinIO, SFTP, FTP)
          </Typography>
        </Box>
        <Button
          variant="contained"
          color={showForm ? 'secondary' : 'primary'}
          startIcon={showForm ? <CloseIcon /> : <AddIcon />}
          onClick={() => {
            setShowForm((prev) => !prev);
            resetForm();
          }}
        >
          {showForm ? 'Close Form' : 'Add Destination'}
        </Button>
      </Box>

      {showForm && (
        <Card sx={{ mb: 3, borderColor: 'primary.main' }}>
          <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
            <Typography variant="subtitle1" sx={{ color: 'primary.main', fontWeight: 700, mb: 2 }}>
              Create Storage Destination
            </Typography>

            <Box component="form" onSubmit={handleSubmit}>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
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
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Secret Access Key"
                              type="password"
                              size="small"
                              fullWidth
                              required
                              value={fields.secretAccessKey || ''}
                              onChange={(e) => handleFieldChange('secretAccessKey', e.target.value)}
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
                            />
                          </Grid>
                          <Grid size={{ xs: 12, sm: 6 }}>
                            <TextField
                              label="Password / Private Key"
                              type="password"
                              size="small"
                              fullWidth
                              required
                              value={fields.password || ''}
                              onChange={(e) => handleFieldChange('password', e.target.value)}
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
                              />
                            </Grid>
                          )}
                        </>
                      )}
                    </Grid>
                  </Paper>
                </Grid>

                <Grid size={{ xs: 12 }} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                  <Button variant="contained" color="secondary" onClick={handleVerify} disabled={verifyStatus === 'verifying'}>
                    {verifyStatus === 'verifying' ? <CircularProgress size={20} color="inherit" /> : 'Verify Connection'}
                  </Button>
                  {verifyStatus === 'success' && (
                    <Alert severity="success" icon={<CheckIcon fontSize="inherit" />} sx={{ py: 0.25, borderRadius: 2 }}>
                      Connection verified!
                    </Alert>
                  )}
                  {verifyStatus === 'error' && (
                    <Alert severity="error" sx={{ py: 0.25, borderRadius: 2 }}>
                      {verifyError}
                    </Alert>
                  )}
                </Grid>

                <Grid size={{ xs: 12 }} sx={{ display: 'flex', gap: 1.5 }}>
                  <Button type="submit" variant="contained" color="primary" disabled={verifyStatus !== 'success'}>
                    Save Destination
                  </Button>
                  <Button variant="outlined" color="inherit" onClick={() => setShowForm(false)}>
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
                    <Chip
                      icon={d.type === 's3' ? <CloudIcon /> : <PowerIcon />}
                      label={d.type.toUpperCase()}
                      color="primary"
                      variant="outlined"
                      size="small"
                    />
                  </Box>
                  <IconButton
                    color="error"
                    size="small"
                    aria-label="Delete destination"
                    onClick={() => {
                      setDeleteTargetId(d.id);
                      setDeleteError('');
                      setDeleteOpen(true);
                    }}
                  >
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Paper>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>ID</TableCell>
                    <TableCell>Name</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {destinations.map((d) => (
                    <TableRow key={d.id} hover>
                      <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary' }}>{d.id}</TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>{d.name}</TableCell>
                      <TableCell>
                        <Chip
                          icon={d.type === 's3' ? <CloudIcon /> : <PowerIcon />}
                          label={d.type.toUpperCase()}
                          color="primary"
                          variant="outlined"
                          size="small"
                        />
                      </TableCell>
                      <TableCell align="right">
                        <IconButton
                          color="error"
                          size="small"
                          aria-label="Delete destination"
                          onClick={() => {
                            setDeleteTargetId(d.id);
                            setDeleteError('');
                            setDeleteOpen(true);
                          }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Storage Destination</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Are you sure you want to permanently delete destination <strong>{deleteTargetId}</strong>?
          </Typography>
          {deleteError && <Alert severity="error" sx={{ mt: 2 }}>{deleteError}</Alert>}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteOpen(false)} color="inherit">Cancel</Button>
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
