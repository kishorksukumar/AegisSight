import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from './api';
import {
  Box, Card, CardContent, Typography, Button, TextField, MenuItem,
  Select, InputLabel, FormControl, Grid, Paper, IconButton, Alert, Snackbar,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Dialog, DialogTitle, DialogContent, DialogActions, Chip, CircularProgress,
  useTheme, useMediaQuery, Stack, Divider
} from '@mui/material';
import {
  Add as AddIcon,
  Close as CloseIcon,
  ContentCopy as CopyIcon,
  Check as CheckIcon,
  Schedule as ScheduleIcon,
  Dns as ServerIcon,
  Edit as EditIcon,
  Visibility as ViewIcon,
  Delete as DeleteIcon
} from '@mui/icons-material';

const API_URL = '/api';

export default function Agents() {
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const [showInstall, setShowInstall] = useState(false);
  const [agentId, setAgentId] = useState(() => `agent_${Math.floor(Math.random() * 10000)}`);
  const [agentToken, setAgentToken] = useState('');
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState({ open: false, message: '', severity: 'success' });

  const [agents, setAgents] = useState([]);
  const [destinations, setDestinations] = useState([]);
  const [loading, setLoading] = useState(true);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTargetId, setRenameTargetId] = useState('');
  const [newName, setNewName] = useState('');

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTargetId, setDeleteTargetId] = useState('');

  const [jobForm, setJobForm] = useState(() => ({
    id: `job_${Date.now()}`,
    name: 'Daily Backup',
    agent_id: '',
    destination_id: '',
    source_paths: '["/var/www/html", "/etc"]',
    exclude_paths: '["/proc", "/sys", "/dev", "/run", "/mnt", "/tmp"]',
    backup_type: 'full',
    cron_schedule: '0 2 * * *',
    schedule_type: 'daily',
    start_time: '02:00',
    weekly_day: '1',
    monthly_day: '1',
    retention_days: '0',
  }));
  const [dbConfig, setDbConfig] = useState({
    host: 'localhost',
    port: '',
    user: 'root',
    password: '',
    database: '',
  });

  const curlCommand = agentToken
    ? `export AGENT_ID=${agentId}\nexport AGENT_TOKEN=${agentToken}\ncurl -fsSL ${window.location.protocol}//${window.location.host}/api/install.sh | bash`
    : '';

  const showToast = (message, severity = 'success') => {
    setToast({ open: true, message, severity });
  };

  const fetchData = useCallback(async () => {
    try {
      setLoading(true);
      const [aRes, dRes] = await Promise.all([
        apiFetch(`${API_URL}/agents`),
        apiFetch(`${API_URL}/destinations`),
      ]);
      if (aRes.ok) {
        const aData = await aRes.json();
        if (Array.isArray(aData)) {
          setAgents(aData);
          if (aData.length > 0) {
            setJobForm((f) => (f.agent_id ? f : { ...f, agent_id: aData[0].id }));
          }
        }
      }
      if (dRes.ok) {
        const dData = await dRes.json();
        if (Array.isArray(dData)) {
          setDestinations(dData);
          if (dData.length > 0) {
            setJobForm((f) => (f.destination_id ? f : { ...f, destination_id: dData[0].id }));
          }
        }
      }
    } catch (err) {
      console.error('Failed to load agents/destinations:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchData();
    });
    return () => {
      active = false;
    };
  }, [fetchData]);

  const handleRenameSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch(`${API_URL}/agents/${renameTargetId}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      });
      if (res.ok) {
        setRenameOpen(false);
        showToast('Server renamed successfully');
        fetchData();
      } else {
        showToast('Failed to rename server', 'error');
      }
    } catch {
      showToast('Rename request failed', 'error');
    }
  };

  const handleDeleteSubmit = async () => {
    try {
      const res = await apiFetch(`${API_URL}/agents/${deleteTargetId}`, { method: 'DELETE' });
      if (res.ok) {
        setDeleteOpen(false);
        showToast('Server deleted successfully');
        fetchData();
      } else {
        showToast('Failed to delete server', 'error');
      }
    } catch {
      showToast('Delete request failed', 'error');
    }
  };

  const getStatusChip = (status) => {
    let color = 'default';
    if (status === 'online' || status === 'success' || status === 'active') color = 'success';
    if (status === 'offline' || status === 'failed' || status === 'paused') color = 'error';
    if (status === 'running' || status === 'starting') color = 'primary';

    return <Chip label={String(status || 'unknown').toUpperCase()} color={color} size="small" variant="outlined" />;
  };

  const handleEnrollment = async () => {
    try {
      const res = await apiFetch(`${API_URL}/agents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: agentId }),
      });
      const data = await res.json();
      if (res.ok) {
        setAgentToken(data.token);
        showToast('Agent enrolled. Run the install command on your server.');
        fetchData();
      } else {
        showToast(data.error || 'Enrollment failed', 'error');
      }
    } catch {
      showToast('Failed to enroll agent.', 'error');
    }
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(curlCommand);
    setCopied(true);
    showToast('Installation command copied to clipboard!');
    setTimeout(() => setCopied(false), 2000);
  };

  const handleJobSubmit = async (e) => {
    e.preventDefault();
    try {
      const isDb = jobForm.backup_type === 'mysql' || jobForm.backup_type === 'postgres';
      let parsedSources;
      if (isDb) {
        if (!dbConfig.database) {
          throw new Error('Database name is required for database backups');
        }
        parsedSources = dbConfig;
      } else {
        const rawValue = jobForm.source_paths.trim();
        if (rawValue.startsWith('[') && rawValue.endsWith(']')) {
          parsedSources = JSON.parse(rawValue);
        } else {
          parsedSources = [rawValue];
        }
      }

      let parsedExcludes = [];
      if (!isDb && jobForm.exclude_paths) {
        const rawExclude = jobForm.exclude_paths.trim();
        if (rawExclude !== '') {
          if (rawExclude.startsWith('[') && rawExclude.endsWith(']')) {
            try {
              parsedExcludes = JSON.parse(rawExclude);
            } catch {
              throw new Error('Exclude paths must be a valid JSON array or empty like []');
            }
          } else {
            parsedExcludes = rawExclude.split(',').map((p) => p.trim()).filter(Boolean);
          }
        }
      }

      let finalCron = jobForm.cron_schedule;
      if (jobForm.schedule_type === 'daily') {
        const [hours, minutes] = jobForm.start_time.split(':');
        finalCron = `${parseInt(minutes, 10)} ${parseInt(hours, 10)} * * *`;
      } else if (jobForm.schedule_type === 'weekly') {
        const [hours, minutes] = jobForm.start_time.split(':');
        finalCron = `${parseInt(minutes, 10)} ${parseInt(hours, 10)} * * ${jobForm.weekly_day}`;
      } else if (jobForm.schedule_type === 'monthly') {
        const [hours, minutes] = jobForm.start_time.split(':');
        finalCron = `${parseInt(minutes, 10)} ${parseInt(hours, 10)} ${jobForm.monthly_day} * *`;
      }

      const res = await apiFetch(`${API_URL}/jobs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: jobForm.id,
          agent_id: jobForm.agent_id,
          name: jobForm.name,
          source_paths: parsedSources,
          exclude_paths: parsedExcludes,
          destination_id: jobForm.destination_id,
          backup_type: jobForm.backup_type,
          cron_schedule: finalCron,
          retention_days: parseInt(jobForm.retention_days, 10) || 0,
        }),
      });
      if (res.ok) {
        showToast('Job scheduled successfully!');
        setJobForm((prev) => ({ ...prev, id: `job_${Date.now()}` }));
      } else {
        const errData = await res.json();
        showToast(errData.error || 'Failed to schedule job.', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Source paths must be a valid JSON array like ["/etc", "/var/log"]', 'error');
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
            Server Agent Manager
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Enroll Linux servers and schedule encrypted backup jobs
          </Typography>
        </Box>
        <Button
          variant="contained"
          color={showInstall ? 'secondary' : 'primary'}
          startIcon={showInstall ? <CloseIcon /> : <AddIcon />}
          onClick={() => {
            setShowInstall((prev) => !prev);
            setAgentToken('');
          }}
        >
          {showInstall ? 'Close Installer' : 'Add New Server'}
        </Button>
      </Box>

      {/* Enroll/Install Card */}
      {showInstall && (
        <Card sx={{ mb: 3, borderColor: 'primary.main' }}>
          <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
            <Typography variant="subtitle1" sx={{ color: 'primary.main', fontWeight: 700, mb: 0.75 }}>
              Enroll &amp; Install New Agent
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Generate an enrollment token for this host and execute the setup script on your Linux server.
            </Typography>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: agentToken ? 2.5 : 0, flexWrap: 'wrap' }}>
              <TextField
                label="Agent Identifier"
                size="small"
                value={agentId}
                onChange={(e) => setAgentId(e.target.value.replace(/\s+/g, '-'))}
                disabled={Boolean(agentToken)}
                sx={{ minWidth: { xs: '100%', sm: 240 } }}
              />
              {!agentToken && (
                <Button variant="contained" color="primary" onClick={handleEnrollment}>
                  Generate Token
                </Button>
              )}
            </Box>

            {agentToken && (
              <Paper
                sx={{
                  p: 2,
                  borderRadius: 2,
                  bgcolor: theme.palette.mode === 'dark' ? 'rgba(2, 6, 23, 0.75)' : 'rgba(15, 23, 42, 0.92)',
                  color: '#e2e8f0',
                  position: 'relative',
                }}
              >
                <Typography variant="caption" display="block" sx={{ color: '#94a3b8', mb: 1, fontWeight: 600 }}>
                  Run as root/sudo on the destination host:
                </Typography>
                <Box
                  component="code"
                  sx={{
                    display: 'block',
                    color: '#34d399',
                    fontFamily: "'JetBrains Mono', monospace",
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-all',
                    pr: 5,
                    fontSize: '0.8rem',
                  }}
                >
                  {curlCommand}
                </Box>
                <IconButton
                  onClick={handleCopy}
                  aria-label="Copy install command"
                  sx={{ position: 'absolute', right: 8, top: 8, color: '#cbd5e1' }}
                >
                  {copied ? <CheckIcon color="success" fontSize="small" /> : <CopyIcon fontSize="small" />}
                </IconButton>
              </Paper>
            )}
          </CardContent>
        </Card>
      )}

      {/* Enrolled Agents List */}
      <Card sx={{ mb: 3 }}>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
            <ServerIcon color="primary" fontSize="small" /> Enrolled Server Agents
          </Typography>

          {loading ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 4, gap: 1.5 }}>
              <CircularProgress size={30} />
              <Typography variant="body2" color="text.secondary">
                Retrieving server agents...
              </Typography>
            </Box>
          ) : agents.length === 0 ? (
            <Alert severity="info">
              No servers enrolled yet. Click &quot;Add New Server&quot; above to generate an installation command.
            </Alert>
          ) : isMobile ? (
            <Stack spacing={1.5}>
              {agents.map((a) => (
                <Paper
                  key={a.id}
                  sx={{
                    p: 1.75,
                    borderRadius: 2.5,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }} noWrap>
                          {a.name || a.hostname || 'Unnamed Server'}
                        </Typography>
                        <IconButton
                          size="small"
                          aria-label="Rename server"
                          onClick={() => {
                            setRenameTargetId(a.id);
                            setNewName(a.name || '');
                            setRenameOpen(true);
                          }}
                        >
                          <EditIcon sx={{ fontSize: 15 }} />
                        </IconButton>
                      </Box>
                      <Typography variant="caption" sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary' }}>
                        {a.id}
                      </Typography>
                    </Box>
                    {getStatusChip(a.status)}
                  </Box>

                  <Divider sx={{ my: 1 }} />

                  <Grid container spacing={1} sx={{ mb: 1.25 }}>
                    <Grid size={{ xs: 6 }}>
                      <Typography variant="caption" color="text.secondary" display="block">Hostname</Typography>
                      <Typography variant="caption" sx={{ fontWeight: 600 }}>{a.hostname || '—'}</Typography>
                    </Grid>
                    <Grid size={{ xs: 6 }}>
                      <Typography variant="caption" color="text.secondary" display="block">IP Address</Typography>
                      <Typography variant="caption" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>{a.ip_address || '—'}</Typography>
                    </Grid>
                  </Grid>

                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                    <Button
                      variant="outlined"
                      size="small"
                      startIcon={<ViewIcon />}
                      onClick={() => navigate(`/agents/${a.id}`)}
                    >
                      Details
                    </Button>
                    <IconButton
                      color="error"
                      size="small"
                      aria-label="Delete server"
                      onClick={() => {
                        setDeleteTargetId(a.id);
                        setDeleteOpen(true);
                      }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </Paper>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Display Name / ID</TableCell>
                    <TableCell>Hostname</TableCell>
                    <TableCell>IP Address</TableCell>
                    <TableCell>Platform</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {agents.map((a) => (
                    <TableRow key={a.id} hover>
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }}>
                            {a.name || 'Set Friendly Name'}
                          </Typography>
                          <IconButton
                            size="small"
                            aria-label="Rename server"
                            onClick={() => {
                              setRenameTargetId(a.id);
                              setNewName(a.name || '');
                              setRenameOpen(true);
                            }}
                          >
                            <EditIcon sx={{ fontSize: 15 }} />
                          </IconButton>
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                          {a.id}
                        </Typography>
                      </TableCell>
                      <TableCell>{a.hostname || '—'}</TableCell>
                      <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' }}>
                        {a.ip_address || '—'}
                      </TableCell>
                      <TableCell sx={{ textTransform: 'capitalize' }}>{a.platform || '—'}</TableCell>
                      <TableCell>{getStatusChip(a.status)}</TableCell>
                      <TableCell align="right">
                        <Box sx={{ display: 'inline-flex', gap: 1 }}>
                          <Button
                            variant="outlined"
                            size="small"
                            startIcon={<ViewIcon />}
                            onClick={() => navigate(`/agents/${a.id}`)}
                          >
                            Details
                          </Button>
                          <IconButton
                            color="error"
                            size="small"
                            aria-label="Delete server"
                            onClick={() => {
                              setDeleteTargetId(a.id);
                              setDeleteOpen(true);
                            }}
                          >
                            <DeleteIcon fontSize="small" />
                          </IconButton>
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

      {/* Schedule Backup Form */}
      <Card>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
            <ScheduleIcon color="primary" fontSize="small" /> Schedule Backup Job
          </Typography>

          {agents.length === 0 ? (
            <Alert severity="warning">No agents available. Enroll an agent first.</Alert>
          ) : destinations.length === 0 ? (
            <Alert severity="warning">No storage destinations available. Configure a destination first.</Alert>
          ) : (
            <Box component="form" onSubmit={handleJobSubmit}>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel id="agent-select-label">Select Agent</InputLabel>
                    <Select
                      labelId="agent-select-label"
                      label="Select Agent"
                      value={jobForm.agent_id}
                      onChange={(e) => setJobForm({ ...jobForm, agent_id: e.target.value })}
                    >
                      {agents.map((a) => (
                        <MenuItem key={a.id} value={a.id}>
                          {a.name || a.hostname || a.id} ({a.id})
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField
                    label="Job Name"
                    size="small"
                    fullWidth
                    required
                    value={jobForm.name}
                    onChange={(e) => setJobForm({ ...jobForm, name: e.target.value })}
                  />
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel id="dest-select-label">Target Destination</InputLabel>
                    <Select
                      labelId="dest-select-label"
                      label="Target Destination"
                      value={jobForm.destination_id}
                      onChange={(e) => setJobForm({ ...jobForm, destination_id: e.target.value })}
                    >
                      {destinations.map((d) => (
                        <MenuItem key={d.id} value={d.id}>
                          {d.name} [{d.type.toUpperCase()}]
                        </MenuItem>
                      ))}
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel id="type-select-label">Backup Type</InputLabel>
                    <Select
                      labelId="type-select-label"
                      label="Backup Type"
                      value={jobForm.backup_type}
                      onChange={(e) => setJobForm({ ...jobForm, backup_type: e.target.value })}
                    >
                      <MenuItem value="full">Full Archive (Files/Folders)</MenuItem>
                      <MenuItem value="incremental">Incremental (Files/Folders)</MenuItem>
                      <MenuItem value="mysql">MySQL Database Dump</MenuItem>
                      <MenuItem value="postgres">PostgreSQL Database Dump</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                <Grid size={{ xs: 12, sm: 4 }}>
                  <TextField
                    label="Retention (Days, 0 = forever)"
                    type="number"
                    size="small"
                    fullWidth
                    inputProps={{ min: 0 }}
                    value={jobForm.retention_days}
                    onChange={(e) => setJobForm({ ...jobForm, retention_days: e.target.value })}
                  />
                </Grid>

                {jobForm.backup_type === 'mysql' || jobForm.backup_type === 'postgres' ? (
                  <>
                    <Grid size={{ xs: 12, sm: 4 }}>
                      <TextField
                        label="DB Host"
                        size="small"
                        fullWidth
                        required
                        value={dbConfig.host}
                        onChange={(e) => setDbConfig({ ...dbConfig, host: e.target.value })}
                      />
                    </Grid>
                    <Grid size={{ xs: 6, sm: 2 }}>
                      <TextField
                        label="DB Port"
                        size="small"
                        placeholder={jobForm.backup_type === 'mysql' ? '3306' : '5432'}
                        fullWidth
                        value={dbConfig.port}
                        onChange={(e) => setDbConfig({ ...dbConfig, port: e.target.value })}
                      />
                    </Grid>
                    <Grid size={{ xs: 6, sm: 3 }}>
                      <TextField
                        label="DB Username"
                        size="small"
                        fullWidth
                        required
                        value={dbConfig.user}
                        onChange={(e) => setDbConfig({ ...dbConfig, user: e.target.value })}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 3 }}>
                      <TextField
                        label="DB Password"
                        type="password"
                        size="small"
                        fullWidth
                        value={dbConfig.password}
                        onChange={(e) => setDbConfig({ ...dbConfig, password: e.target.value })}
                      />
                    </Grid>
                    <Grid size={{ xs: 12 }}>
                      <TextField
                        label="Database Name"
                        size="small"
                        fullWidth
                        required
                        value={dbConfig.database}
                        onChange={(e) => setDbConfig({ ...dbConfig, database: e.target.value })}
                      />
                    </Grid>
                  </>
                ) : (
                  <>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        label="Source Paths (JSON Array)"
                        size="small"
                        fullWidth
                        required
                        value={jobForm.source_paths}
                        onChange={(e) => setJobForm({ ...jobForm, source_paths: e.target.value })}
                        helperText='e.g. ["/var/www/html", "/etc"]'
                        inputProps={{ style: { fontFamily: "'JetBrains Mono', monospace" } }}
                      />
                    </Grid>
                    <Grid size={{ xs: 12, sm: 6 }}>
                      <TextField
                        label="Exclude Paths (JSON Array)"
                        size="small"
                        fullWidth
                        value={jobForm.exclude_paths}
                        onChange={(e) => setJobForm({ ...jobForm, exclude_paths: e.target.value })}
                        helperText='e.g. ["/proc", "/sys", "/dev", "/tmp"]'
                        inputProps={{ style: { fontFamily: "'JetBrains Mono', monospace" } }}
                      />
                    </Grid>
                  </>
                )}

                <Grid size={{ xs: 12, sm: 4 }}>
                  <FormControl fullWidth size="small">
                    <InputLabel id="freq-select-label">Schedule Frequency</InputLabel>
                    <Select
                      labelId="freq-select-label"
                      label="Schedule Frequency"
                      value={jobForm.schedule_type}
                      onChange={(e) => setJobForm({ ...jobForm, schedule_type: e.target.value })}
                    >
                      <MenuItem value="daily">Daily</MenuItem>
                      <MenuItem value="weekly">Weekly</MenuItem>
                      <MenuItem value="monthly">Monthly</MenuItem>
                      <MenuItem value="custom">Custom (Cron)</MenuItem>
                    </Select>
                  </FormControl>
                </Grid>

                {jobForm.schedule_type !== 'custom' && (
                  <Grid size={{ xs: 12, sm: 4 }}>
                    <TextField
                      label="Start Time"
                      type="time"
                      size="small"
                      fullWidth
                      value={jobForm.start_time}
                      onChange={(e) => setJobForm({ ...jobForm, start_time: e.target.value })}
                      InputLabelProps={{ shrink: true }}
                    />
                  </Grid>
                )}

                {jobForm.schedule_type === 'weekly' && (
                  <Grid size={{ xs: 12, sm: 4 }}>
                    <FormControl fullWidth size="small">
                      <InputLabel id="weekday-select-label">Day of Week</InputLabel>
                      <Select
                        labelId="weekday-select-label"
                        label="Day of Week"
                        value={jobForm.weekly_day}
                        onChange={(e) => setJobForm({ ...jobForm, weekly_day: e.target.value })}
                      >
                        <MenuItem value="1">Monday</MenuItem>
                        <MenuItem value="2">Tuesday</MenuItem>
                        <MenuItem value="3">Wednesday</MenuItem>
                        <MenuItem value="4">Thursday</MenuItem>
                        <MenuItem value="5">Friday</MenuItem>
                        <MenuItem value="6">Saturday</MenuItem>
                        <MenuItem value="0">Sunday</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                )}

                {jobForm.schedule_type === 'monthly' && (
                  <Grid size={{ xs: 12, sm: 4 }}>
                    <FormControl fullWidth size="small">
                      <InputLabel id="monthday-select-label">Day of Month</InputLabel>
                      <Select
                        labelId="monthday-select-label"
                        label="Day of Month"
                        value={jobForm.monthly_day}
                        onChange={(e) => setJobForm({ ...jobForm, monthly_day: e.target.value })}
                      >
                        {Array.from({ length: 28 }, (_, i) => i + 1).map((day) => (
                          <MenuItem key={day} value={String(day)}>
                            {day}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                )}

                {jobForm.schedule_type === 'custom' && (
                  <Grid size={{ xs: 12, sm: 8 }}>
                    <TextField
                      label="Cron Schedule (e.g. 0 2 * * *)"
                      size="small"
                      fullWidth
                      required
                      value={jobForm.cron_schedule}
                      onChange={(e) => setJobForm({ ...jobForm, cron_schedule: e.target.value })}
                    />
                  </Grid>
                )}

                <Grid size={{ xs: 12 }}>
                  <Button type="submit" variant="contained" color="primary">
                    Schedule Job
                  </Button>
                </Grid>
              </Grid>
            </Box>
          )}
        </CardContent>
      </Card>

      <Snackbar open={toast.open} autoHideDuration={5000} onClose={() => setToast({ ...toast, open: false })}>
        <Alert onClose={() => setToast({ ...toast, open: false })} severity={toast.severity} sx={{ width: '100%', borderRadius: 2 }}>
          {toast.message}
        </Alert>
      </Snackbar>

      {/* Rename Dialog */}
      <Dialog open={renameOpen} onClose={() => setRenameOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Rename Server Agent</DialogTitle>
        <DialogContent>
          <Box component="form" onSubmit={handleRenameSubmit} sx={{ pt: 1 }}>
            <TextField
              label="Friendly Display Name"
              size="small"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Database Server"
              fullWidth
              autoFocus
              required
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRenameOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={handleRenameSubmit} variant="contained" color="primary">Save</Button>
        </DialogActions>
      </Dialog>

      {/* Delete Dialog */}
      <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Server Agent</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Permanently delete agent <strong>{deleteTargetId}</strong> along with its scheduled jobs, backup history, and metrics?
          </Typography>
          <Typography variant="body2" color="error.main" sx={{ mt: 1.5, fontWeight: 600 }}>
            This action cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={handleDeleteSubmit} variant="contained" color="error">Delete</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
