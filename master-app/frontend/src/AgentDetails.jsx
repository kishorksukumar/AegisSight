import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { apiFetch } from './api';
import { io } from 'socket.io-client';
import { formatDistanceToNow } from 'date-fns';
import {
  Box, Grid, Card, CardContent, Typography, Button, Paper,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Chip, LinearProgress, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, Alert, CircularProgress, useTheme, useMediaQuery, Tooltip,
  MenuItem, FormControl, InputLabel, Select, IconButton, Stack, Divider, Snackbar
} from '@mui/material';
import {
  ArrowBack as ArrowBackIcon,
  Dns as ServerIcon,
  DeveloperBoard as CpuIcon,
  Memory as MemoryIcon,
  AccessTime as ClockIcon,
  CheckCircle as CheckCircleIcon,
  Cancel as CancelIcon,
  Settings as SettingsIcon,
  History as HistoryIcon,
  SettingsBackupRestore as RestoreIcon,
  Edit as EditIcon,
  Add as AddIcon,
  Delete as DeleteIcon,
  PlayArrow as PlayIcon,
  Folder as FolderIcon,
  Storage as StorageIcon
} from '@mui/icons-material';

const API_URL = '/api';

function formatUptime(seconds) {
  if (!seconds) return 'N/A';
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d > 0 ? `${d}d ` : ''}${h}h ${m}m`;
}

function MetricGauge({ label, value, unit, color = 'primary.main', icon }) {
  const pct = parseFloat(value) || 0;
  const isPercentage = unit === '%';
  const theme = useTheme();

  return (
    <Card sx={{ height: '100%' }}>
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, color: 'text.secondary', mb: 1 }}>
          {icon}
          <Typography variant="caption" sx={{ fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {label}
          </Typography>
        </Box>
        <Typography variant="h5" sx={{ fontWeight: 800, mb: isPercentage ? 1 : 0 }}>
          {value !== null && value !== undefined ? `${value}${unit}` : 'N/A'}
        </Typography>
        {isPercentage && (
          <LinearProgress
            variant="determinate"
            value={Math.min(pct, 100)}
            sx={{
              height: 5,
              borderRadius: 3,
              bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.06)',
              '& .MuiLinearProgress-bar': {
                bgcolor: pct > 85 ? 'error.main' : pct > 65 ? 'warning.main' : color,
              },
            }}
          />
        )}
      </CardContent>
    </Card>
  );
}

function StatusChip({ status }) {
  const safe = String(status || 'unknown');
  let color = 'default';
  if (safe === 'online' || safe === 'success' || safe === 'active') color = 'success';
  if (safe === 'offline' || safe === 'failed' || safe === 'paused') color = 'error';
  if (safe === 'running' || safe === 'starting') color = 'primary';
  return <Chip label={safe.toUpperCase()} color={color} size="small" variant="outlined" />;
}

export default function AgentDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const fullScreenDialog = useMediaQuery(theme.breakpoints.down('sm'));

  const [agent, setAgent] = useState(null);
  const [history, setHistory] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [destinations, setDestinations] = useState([]);
  const [statusHistory, setStatusHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [serverTime, setServerTime] = useState(null);
  const [toast, setToast] = useState({ open: false, message: '', severity: 'success' });

  const [renameOpen, setRenameOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteJobTarget, setDeleteJobTarget] = useState(null);

  const [jobOpen, setJobOpen] = useState(false);
  const [jobForm, setJobForm] = useState({
    id: '',
    name: 'Scheduled Backup',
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
  });
  const [dbConfig, setDbConfig] = useState({
    host: 'localhost',
    port: '',
    user: 'root',
    password: '',
    database: '',
  });

  const [restoreModal, setRestoreModal] = useState(null);
  const [restoreForm, setRestoreForm] = useState({
    target_paths: '',
    restore_dir: '',
    db_host: 'localhost',
    db_port: '',
    db_user: 'root',
    db_password: '',
    db_database: '',
  });
  const [activeRestores, setActiveRestores] = useState({});
  const socketRef = useRef(null);
  const fetchTimeoutRef = useRef(null);

  const showToast = (message, severity = 'success') => {
    setToast({ open: true, message, severity });
  };

  const fetchAll = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await apiFetch(`${API_URL}/agents/${id}/summary`);
      if (res.ok) {
        const data = await res.json();
        if (data.server_time) setServerTime(data.server_time);
        if (data.agent) {
          setAgent(data.agent);
          setNewName(data.agent.name || '');
          if (Array.isArray(data.agent.status_history)) {
            setStatusHistory(data.agent.status_history);
          }
        }
        if (Array.isArray(data.history)) setHistory(data.history);
        if (Array.isArray(data.jobs)) setJobs(data.jobs);
        if (Array.isArray(data.destinations)) {
          setDestinations(data.destinations);
          if (data.destinations.length > 0) {
            setJobForm((f) => (f.destination_id ? f : { ...f, destination_id: data.destinations[0].id }));
          }
        }
      }
    } catch (e) {
      console.error('Failed to fetch agent summary:', e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchAll();
    });
    const socket = io({ withCredentials: true });
    socketRef.current = socket;

    const throttledFetch = () => {
      if (fetchTimeoutRef.current) return;
      fetchAll(true);
      fetchTimeoutRef.current = setTimeout(() => {
        fetchTimeoutRef.current = null;
      }, 2000);
    };

    socket.on('dashboard:agents_updated', throttledFetch);
    socket.on('dashboard:history_updated', throttledFetch);
    socket.on('dashboard:restore_status', (data) => {
      setActiveRestores((prev) => ({ ...prev, [data.restore_id]: data }));
    });

    return () => {
      active = false;
      socket.disconnect();
      socketRef.current = null;
      if (fetchTimeoutRef.current) {
        clearTimeout(fetchTimeoutRef.current);
        fetchTimeoutRef.current = null;
      }
    };
  }, [fetchAll]);

  const handleRenameSubmit = async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch(`${API_URL}/agents/${id}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      });
      if (res.ok) {
        setRenameOpen(false);
        showToast('Server renamed successfully');
        fetchAll(true);
      } else {
        showToast('Failed to rename server', 'error');
      }
    } catch {
      showToast('Failed to rename server', 'error');
    }
  };

  const handleDeleteSubmit = async () => {
    try {
      const res = await apiFetch(`${API_URL}/agents/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setDeleteOpen(false);
        navigate('/agents');
      } else {
        showToast('Failed to delete server agent', 'error');
      }
    } catch {
      showToast('Delete request failed', 'error');
    }
  };

  const handleNewJobClick = () => {
    setJobForm({
      id: '',
      name: 'Scheduled Backup',
      destination_id: destinations[0]?.id || '',
      source_paths: '["/var/www/html", "/etc"]',
      exclude_paths: '["/proc", "/sys", "/dev", "/run", "/mnt", "/tmp"]',
      backup_type: 'full',
      cron_schedule: '0 2 * * *',
      schedule_type: 'daily',
      start_time: '02:00',
      weekly_day: '1',
      monthly_day: '1',
      retention_days: '0',
    });
    setDbConfig({ host: 'localhost', port: '', user: 'root', password: '', database: '' });
    setJobOpen(true);
  };

  const handleEditJob = (job) => {
    const isDb = job.backup_type === 'mysql' || job.backup_type === 'postgres';
    let dbConf = { host: 'localhost', port: '', user: 'root', password: '', database: '' };
    let sources = '';

    if (isDb) {
      try {
        dbConf = JSON.parse(job.source_paths);
      } catch {
        /* ignore parse errors on legacy configs */
      }
    } else {
      sources = job.source_paths;
    }

    const cronParts = String(job.cron_schedule || '').split(' ');
    let schedType = 'custom';
    let startTime = '02:00';
    let weeklyDay = '1';
    let monthlyDay = '1';

    if (cronParts.length === 5) {
      const [min, hour, dom, mon, dow] = cronParts;
      const pad = (n) => String(n).padStart(2, '0');
      if (dom === '*' && mon === '*' && dow === '*') {
        schedType = 'daily';
        startTime = `${pad(hour)}:${pad(min)}`;
      } else if (dom === '*' && mon === '*' && dow !== '*') {
        schedType = 'weekly';
        startTime = `${pad(hour)}:${pad(min)}`;
        weeklyDay = dow;
      } else if (dom !== '*' && mon === '*' && dow === '*') {
        schedType = 'monthly';
        startTime = `${pad(hour)}:${pad(min)}`;
        monthlyDay = dom;
      }
    }

    setJobForm({
      id: job.id,
      name: job.name,
      destination_id: job.destination_id,
      source_paths: sources,
      exclude_paths: job.exclude_paths || '',
      backup_type: job.backup_type || 'full',
      cron_schedule: job.cron_schedule,
      schedule_type: schedType,
      start_time: startTime,
      weekly_day: weeklyDay,
      monthly_day: monthlyDay,
      retention_days: String(job.retention_days || 0),
    });

    if (isDb) setDbConfig(dbConf);
    setJobOpen(true);
  };

  const handleDeleteJobConfirm = async () => {
    if (!deleteJobTarget) return;
    try {
      const res = await apiFetch(`${API_URL}/jobs/${deleteJobTarget.id}`, { method: 'DELETE' });
      if (res.ok) {
        setDeleteJobTarget(null);
        showToast('Backup job deleted');
        fetchAll(true);
      } else {
        showToast('Failed to delete backup job', 'error');
      }
    } catch {
      showToast('Error deleting job', 'error');
    }
  };

  const handleRunJob = async (jobId) => {
    try {
      const res = await apiFetch(`${API_URL}/jobs/${jobId}/run`, { method: 'POST' });
      if (res.ok) {
        showToast('Backup job triggered! Progress will appear shortly.');
        fetchAll(true);
      } else {
        const d = await res.json();
        showToast(d.error || 'Failed to trigger backup job', 'error');
      }
    } catch {
      showToast('Error triggering job', 'error');
    }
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
        parsedSources = rawValue.startsWith('[') && rawValue.endsWith(']') ? JSON.parse(rawValue) : [rawValue];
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
          id: jobForm.id || `job_${Date.now()}`,
          agent_id: id,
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
        setJobOpen(false);
        showToast('Backup job saved!');
        fetchAll(true);
      } else {
        const err = await res.json();
        showToast(err.error || 'Failed to schedule job', 'error');
      }
    } catch (err) {
      showToast(err.message || 'Source paths must be a valid JSON array', 'error');
    }
  };

  const handleOpenRestoreModal = (item) => {
    setRestoreModal(item);
    const isDb = item.backup_type === 'mysql' || item.backup_type === 'postgres';
    let dbConf = { host: 'localhost', port: '', user: 'root', password: '', database: '' };
    if (isDb && item.source_paths) {
      try {
        dbConf = JSON.parse(item.source_paths);
      } catch {
        /* ignore parse errors */
      }
    }

    setRestoreForm({
      target_paths: '',
      restore_dir: '',
      db_host: dbConf.host || 'localhost',
      db_port: dbConf.port || '',
      db_user: dbConf.user || 'root',
      db_password: dbConf.password || '',
      db_database: dbConf.database || '',
    });
  };

  const handleRestoreClickForJob = (job) => {
    const jobHistory = history.filter((h) => h.job_id === job.id && h.status === 'success');
    if (jobHistory.length === 0) {
      showToast('No successful backups found for this job yet.', 'warning');
      return;
    }
    handleOpenRestoreModal(jobHistory[0]);
  };

  const handleRestoreSubmit = async (e) => {
    e.preventDefault();
    if (!restoreModal) return;
    try {
      const paths = restoreForm.target_paths.split(',').map((p) => p.trim()).filter(Boolean);
      const isDb = restoreModal.backup_type === 'mysql' || restoreModal.backup_type === 'postgres';
      const socketId = socketRef.current?.id;

      const payload = {
        history_id: restoreModal.id,
        target_paths: paths,
        restore_dir: restoreForm.restore_dir,
      };

      if (isDb) {
        payload.db_config = {
          host: restoreForm.db_host,
          port: restoreForm.db_port,
          user: restoreForm.db_user,
          password: restoreForm.db_password,
          database: restoreForm.db_database,
        };
      }

      const res = await apiFetch(`${API_URL}/agents/${id}/restore`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(socketId ? { 'x-socket-id': socketId } : {}),
        },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = await res.json();
        setActiveRestores((prev) => ({
          ...prev,
          [data.restore_id]: {
            restore_id: data.restore_id,
            status: 'starting',
            progress: 0,
            logs: 'Initializing restore...',
          },
        }));
        setRestoreModal(null);
        showToast('Restore started!');
      } else {
        const err = await res.json();
        showToast(`Restore failed: ${err.error}`, 'error');
      }
    } catch {
      showToast('Network error while triggering restore.', 'error');
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 260, gap: 1.5 }}>
        <CircularProgress size={30} />
        <Typography variant="body2" color="text.secondary">
          Loading agent telemetry...
        </Typography>
      </Box>
    );
  }

  if (!agent) {
    return (
      <Box>
        <Button variant="outlined" onClick={() => navigate('/')} startIcon={<ArrowBackIcon />} sx={{ mb: 2 }}>
          Back to Dashboard
        </Button>
        <Alert severity="error">Agent details could not be found or loaded.</Alert>
      </Box>
    );
  }

  const successCount = history.filter((h) => h.status === 'success').length;
  const failedCount = history.filter((h) => h.status === 'failed').length;

  const totalBlocks = 24;
  const paddingCount = Math.max(0, totalBlocks - statusHistory.length);
  const timelineBlocks = [];
  for (let i = 0; i < paddingCount; i++) timelineBlocks.push({ hour: 'N/A', status: 'unknown' });
  statusHistory.forEach((h) => {
    let formattedHour = 'Unknown';
    try {
      formattedHour = new Date(h.hour_bucket + 'Z').toLocaleString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      formattedHour = 'Unknown';
    }
    timelineBlocks.push({ hour: formattedHour, status: h.status });
  });

  return (
    <Box>
      {/* Header & Action Buttons */}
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
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
          <Button variant="outlined" size="small" onClick={() => navigate('/')} startIcon={<ArrowBackIcon />}>
            Back
          </Button>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            <ServerIcon color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              {agent.name || agent.hostname || 'Enrolled Server'}
            </Typography>
            <IconButton size="small" aria-label="Rename server" onClick={() => { setNewName(agent.name || ''); setRenameOpen(true); }}>
              <EditIcon fontSize="small" />
            </IconButton>
            <StatusChip status={agent.status} />
          </Box>
        </Box>

        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button variant="outlined" color="error" size="small" startIcon={<DeleteIcon />} onClick={() => setDeleteOpen(true)}>
            Delete
          </Button>
          <Button variant="contained" color="primary" size="small" startIcon={<AddIcon />} onClick={handleNewJobClick}>
            Schedule Job
          </Button>
        </Box>
      </Box>

      {/* Specs & 24h Liveness Card */}
      <Card sx={{ mb: 2.5 }}>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Grid container spacing={2.5} alignItems="center">
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: 'primary.main', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'block', mb: 1.5 }}>
                Server Specifications
              </Typography>
              <Grid container spacing={1.5}>
                <Grid size={{ xs: 6 }}>
                  <Typography variant="caption" color="text.secondary" display="block">Agent ID</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }} noWrap>{agent.id}</Typography>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Typography variant="caption" color="text.secondary" display="block">IP Address</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main', fontFamily: "'JetBrains Mono', monospace" }}>
                    {agent.ip_address || 'Unknown'}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Typography variant="caption" color="text.secondary" display="block">Platform</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, textTransform: 'capitalize' }}>{agent.platform || 'N/A'}</Typography>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Typography variant="caption" color="text.secondary" display="block">Last Heartbeat</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {agent.last_seen ? formatDistanceToNow(new Date(agent.last_seen + 'Z'), { addSuffix: true }) : 'Never seen'}
                  </Typography>
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <Typography variant="caption" color="text.secondary" display="block">Master Server Time</Typography>
                  <Typography variant="caption" sx={{ fontWeight: 600, fontFamily: "'JetBrains Mono', monospace", color: 'primary.main' }}>
                    {serverTime ? new Date(serverTime).toLocaleString() : '—'}
                  </Typography>
                </Grid>
              </Grid>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700, textTransform: 'uppercase' }}>
                  Liveness Timeline (Last 24h)
                </Typography>
                <Typography variant="caption" sx={{ fontWeight: 700, color: agent.status === 'online' ? 'success.main' : 'error.main' }}>
                  {agent.status === 'online' ? 'ONLINE' : 'OFFLINE'}
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.4 }}>
                {timelineBlocks.map((b, idx) => {
                  let color = theme.palette.mode === 'dark' ? '#334155' : '#cbd5e1';
                  if (b.status === 'online') color = theme.palette.success.main;
                  if (b.status === 'offline') color = theme.palette.error.main;
                  return (
                    <Tooltip key={idx} title={b.status === 'unknown' ? 'No history recorded' : `${b.hour}: ${b.status.toUpperCase()}`} arrow>
                      <Box sx={{ flex: 1, height: 22, bgcolor: color, borderRadius: '4px' }} />
                    </Tooltip>
                  );
                })}
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.75, color: 'text.secondary' }}>
                <Typography variant="caption">24h ago</Typography>
                <Typography variant="caption">Now</Typography>
              </Box>
            </Grid>
          </Grid>
        </CardContent>
      </Card>

      {/* Telemetry Gauges */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid size={{ xs: 6, sm: 4, md: 2 }}>
          <MetricGauge label="CPU Load" value={agent.cpu_load} unit="" color="warning.main" icon={<CpuIcon fontSize="small" />} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2 }}>
          <MetricGauge label="RAM" value={agent.ram_usage} unit="%" color="primary.main" icon={<MemoryIcon fontSize="small" />} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2 }}>
          <MetricGauge label="Uptime" value={formatUptime(agent.uptime)} unit="" color="success.main" icon={<ClockIcon fontSize="small" />} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2 }}>
          <MetricGauge label="Succeeded" value={successCount} unit="" color="success.main" icon={<CheckCircleIcon fontSize="small" />} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2 }}>
          <MetricGauge label="Failed" value={failedCount} unit="" color="error.main" icon={<CancelIcon fontSize="small" />} />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2 }}>
          <MetricGauge label="Jobs" value={jobs.length} unit="" color="primary.main" icon={<SettingsIcon fontSize="small" />} />
        </Grid>
      </Grid>

      {/* Active Restores */}
      {Object.values(activeRestores).length > 0 && (
        <Card sx={{ mb: 2.5 }}>
          <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
              <RestoreIcon color="primary" fontSize="small" /> Active Restores
            </Typography>
            <Stack spacing={1.25}>
              {Object.values(activeRestores).map((restore) => (
                <Paper
                  key={restore.restore_id}
                  sx={{
                    p: 1.5,
                    borderRadius: 2,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.75 }}>
                    <StatusChip status={restore.status} />
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>
                      {restore.progress ?? 0}%
                    </Typography>
                  </Box>
                  <LinearProgress variant="determinate" value={restore.progress || 0} sx={{ height: 5, borderRadius: 2, mb: 0.75 }} />
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    {restore.logs}
                  </Typography>
                </Paper>
              ))}
            </Stack>
          </CardContent>
        </Card>
      )}

      {/* Scheduled Jobs */}
      <Card sx={{ mb: 2.5 }}>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
            <SettingsIcon color="primary" fontSize="small" /> Scheduled Jobs
          </Typography>

          {jobs.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
              No jobs scheduled for this agent.
            </Typography>
          ) : isMobile ? (
            <Stack spacing={1.5}>
              {jobs.map((job) => {
                const isDb = job.backup_type === 'mysql' || job.backup_type === 'postgres';
                let targetSummary = `Sources: ${job.source_paths}`;
                if (isDb) {
                  try {
                    const conf = JSON.parse(job.source_paths);
                    targetSummary = `DB "${conf.database}" @ ${conf.host}`;
                  } catch {
                    targetSummary = 'Database Config';
                  }
                }
                return (
                  <Paper
                    key={job.id}
                    sx={{
                      p: 1.75,
                      borderRadius: 2.5,
                      border: `1px solid ${theme.palette.divider}`,
                      bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                    }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.75 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                        {isDb ? <StorageIcon fontSize="small" color="secondary" /> : <FolderIcon fontSize="small" color="primary" />}
                        <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{job.name}</Typography>
                      </Box>
                      <StatusChip status={job.is_active ? 'active' : 'paused'} />
                    </Box>

                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, flexWrap: 'wrap' }}>
                      <Chip label={(job.backup_type || 'full').toUpperCase()} size="small" color={isDb ? 'secondary' : 'default'} />
                      <Typography variant="caption" sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'primary.main' }}>
                        {job.cron_schedule}
                      </Typography>
                    </Box>

                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25, wordBreak: 'break-word' }}>
                      {targetSummary}
                    </Typography>

                    <Divider sx={{ mb: 1 }} />
                    <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 0.75 }}>
                      <Button size="small" variant="outlined" color="success" startIcon={<PlayIcon />} onClick={() => handleRunJob(job.id)}>
                        Run
                      </Button>
                      <IconButton size="small" color="primary" aria-label="Restore from job" onClick={() => handleRestoreClickForJob(job)}>
                        <RestoreIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" color="primary" aria-label="Edit job" onClick={() => handleEditJob(job)}>
                        <EditIcon fontSize="small" />
                      </IconButton>
                      <IconButton size="small" color="error" aria-label="Delete job" onClick={() => setDeleteJobTarget(job)}>
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </Paper>
                );
              })}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Name</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Schedule</TableCell>
                    <TableCell>Targets</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {jobs.map((job) => {
                    const isDb = job.backup_type === 'mysql' || job.backup_type === 'postgres';
                    return (
                      <TableRow key={job.id} hover>
                        <TableCell sx={{ fontWeight: 600 }}>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                            {isDb ? <StorageIcon sx={{ fontSize: 17, color: 'secondary.main' }} /> : <FolderIcon sx={{ fontSize: 17, color: 'primary.main' }} />}
                            {job.name}
                          </Box>
                        </TableCell>
                        <TableCell>
                          <Chip label={(job.backup_type || 'full').toUpperCase()} size="small" color={isDb ? 'secondary' : 'default'} />
                        </TableCell>
                        <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'primary.main' }}>{job.cron_schedule}</TableCell>
                        <TableCell sx={{ fontSize: '0.8rem', color: 'text.secondary', maxWidth: 320 }}>
                          {isDb
                            ? (() => {
                                try {
                                  const conf = JSON.parse(job.source_paths);
                                  return `Database "${conf.database}" @ ${conf.host}`;
                                } catch {
                                  return 'Database Config';
                                }
                              })()
                            : `Sources: ${job.source_paths}`}
                        </TableCell>
                        <TableCell><StatusChip status={job.is_active ? 'active' : 'paused'} /></TableCell>
                        <TableCell align="right">
                          <Tooltip title="Run Backup Now">
                            <IconButton size="small" color="success" aria-label="Run job now" onClick={() => handleRunJob(job.id)}>
                              <PlayIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Restore from Latest Backup">
                            <IconButton size="small" color="primary" aria-label="Restore job" onClick={() => handleRestoreClickForJob(job)}>
                              <RestoreIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Edit Job">
                            <IconButton size="small" color="primary" aria-label="Edit job" onClick={() => handleEditJob(job)}>
                              <EditIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Delete Job">
                            <IconButton size="small" color="error" aria-label="Delete job" onClick={() => setDeleteJobTarget(job)}>
                              <DeleteIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      {/* Backup History */}
      <Card>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
            <HistoryIcon color="primary" fontSize="small" /> Backup History
          </Typography>

          {history.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
              No backup history recorded for this agent yet.
            </Typography>
          ) : isMobile ? (
            <Stack spacing={1.5}>
              {history.map((item) => {
                const isDb = item.backup_type === 'mysql' || item.backup_type === 'postgres';
                return (
                  <Paper
                    key={item.id}
                    sx={{
                      p: 1.75,
                      borderRadius: 2.5,
                      border: `1px solid ${theme.palette.divider}`,
                      bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                    }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.75 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>{item.job_name}</Typography>
                      <StatusChip status={item.status} />
                    </Box>
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 1 }}>
                      <Chip label={(item.backup_type || 'full').toUpperCase()} size="small" color={isDb ? 'secondary' : 'default'} />
                      <Typography variant="caption" color="text.secondary">
                        {formatDistanceToNow(new Date(item.start_time + 'Z'), { addSuffix: true })}
                      </Typography>
                    </Box>
                    {item.logs && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, wordBreak: 'break-word' }}>
                        {item.logs}
                      </Typography>
                    )}
                    {item.status === 'success' && (
                      <Button variant="contained" size="small" fullWidth onClick={() => handleOpenRestoreModal(item)}>
                        Restore Backup
                      </Button>
                    )}
                  </Paper>
                );
              })}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Job Name</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Progress</TableCell>
                    <TableCell>Started</TableCell>
                    <TableCell>Log</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {history.map((item) => {
                    const isDb = item.backup_type === 'mysql' || item.backup_type === 'postgres';
                    return (
                      <TableRow key={item.id} hover>
                        <TableCell sx={{ fontWeight: 600 }}>{item.job_name}</TableCell>
                        <TableCell>
                          <Chip label={(item.backup_type || 'full').toUpperCase()} size="small" color={isDb ? 'secondary' : 'default'} />
                        </TableCell>
                        <TableCell><StatusChip status={item.status} /></TableCell>
                        <TableCell>
                          {item.status === 'running' ? (
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 100 }}>
                              <LinearProgress variant="determinate" value={item.progress || 0} sx={{ flexGrow: 1, height: 5, borderRadius: 2 }} />
                              <Typography variant="caption">{item.progress}%</Typography>
                            </Box>
                          ) : item.status === 'success' ? (
                            <Typography variant="body2" color="success.main" sx={{ fontWeight: 700 }}>100%</Typography>
                          ) : '—'}
                        </TableCell>
                        <TableCell color="text.secondary">
                          {formatDistanceToNow(new Date(item.start_time + 'Z'), { addSuffix: true })}
                        </TableCell>
                        <TableCell sx={{ maxWidth: 240, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'text.secondary' }}>
                          {item.logs || '—'}
                        </TableCell>
                        <TableCell align="right">
                          {item.status === 'success' && (
                            <Button variant="contained" size="small" onClick={() => handleOpenRestoreModal(item)}>
                              Restore
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      {/* Restore Modal */}
      <Dialog open={Boolean(restoreModal)} onClose={() => setRestoreModal(null)} fullScreen={fullScreenDialog} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 700 }}>Restore Backup</DialogTitle>
        <DialogContent>
          {restoreModal && (
            <Box component="form" sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
              <FormControl fullWidth size="small">
                <InputLabel id="restore-point-label">Backup Snapshot Point</InputLabel>
                <Select
                  labelId="restore-point-label"
                  label="Backup Snapshot Point"
                  value={restoreModal.id}
                  onChange={(e) => {
                    const selected = history.find((h) => h.id === e.target.value);
                    if (selected) handleOpenRestoreModal(selected);
                  }}
                >
                  {history
                    .filter((h) => h.job_id === restoreModal.job_id && h.status === 'success')
                    .map((h) => (
                      <MenuItem key={h.id} value={h.id}>
                        {new Date(h.start_time + 'Z').toLocaleString()} [{(h.backup_type || 'full').toUpperCase()}]
                      </MenuItem>
                    ))}
                </Select>
              </FormControl>

              {restoreModal.backup_type === 'mysql' || restoreModal.backup_type === 'postgres' ? (
                <>
                  <Typography variant="body2" color="secondary.main" sx={{ fontWeight: 600 }}>
                    Database Restore Parameters ({restoreModal.backup_type.toUpperCase()})
                  </Typography>
                  <TextField label="DB Host" size="small" value={restoreForm.db_host} onChange={(e) => setRestoreForm({ ...restoreForm, db_host: e.target.value })} fullWidth required />
                  <TextField label="DB Port" size="small" value={restoreForm.db_port} onChange={(e) => setRestoreForm({ ...restoreForm, db_port: e.target.value })} fullWidth />
                  <TextField label="DB Username" size="small" value={restoreForm.db_user} onChange={(e) => setRestoreForm({ ...restoreForm, db_user: e.target.value })} fullWidth required />
                  <TextField label="DB Password" type="password" size="small" value={restoreForm.db_password} onChange={(e) => setRestoreForm({ ...restoreForm, db_password: e.target.value })} fullWidth helperText="Keep ******** to use stored password." />
                  <TextField label="Target Database Name" size="small" value={restoreForm.db_database} onChange={(e) => setRestoreForm({ ...restoreForm, db_database: e.target.value })} fullWidth required />
                </>
              ) : (
                <>
                  <TextField
                    label="Restore Directory (Optional)"
                    size="small"
                    value={restoreForm.restore_dir}
                    onChange={(e) => setRestoreForm({ ...restoreForm, restore_dir: e.target.value })}
                    placeholder="e.g. /opt/aegissight-restore"
                    fullWidth
                    helperText="Leave blank to restore to / (original locations)."
                  />
                  <TextField
                    label="Specific Relative Paths (Optional)"
                    size="small"
                    value={restoreForm.target_paths}
                    onChange={(e) => setRestoreForm({ ...restoreForm, target_paths: e.target.value })}
                    placeholder="e.g. var/www/html/index.php"
                    fullWidth
                    helperText="Comma separated archive member paths without leading /."
                  />
                </>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRestoreModal(null)} color="inherit">Cancel</Button>
          <Button onClick={handleRestoreSubmit} variant="contained" color="primary">Trigger Restore</Button>
        </DialogActions>
      </Dialog>

      {/* Schedule Backup Job Modal */}
      <Dialog open={jobOpen} onClose={() => setJobOpen(false)} fullScreen={fullScreenDialog} fullWidth maxWidth="sm">
        <DialogTitle sx={{ fontWeight: 700 }}>{jobForm.id ? 'Edit Backup Job' : 'Schedule Backup Job'}</DialogTitle>
        <DialogContent>
          {destinations.length === 0 ? (
            <Alert severity="warning" sx={{ mt: 1 }}>
              No storage destinations configured. Add a destination first.
            </Alert>
          ) : (
            <Box component="form" onSubmit={handleJobSubmit} sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
              <TextField label="Job Name" size="small" value={jobForm.name} onChange={(e) => setJobForm({ ...jobForm, name: e.target.value })} fullWidth required />
              <TextField
                label="Retention Period (Days)"
                type="number"
                size="small"
                inputProps={{ min: 0 }}
                value={jobForm.retention_days}
                onChange={(e) => setJobForm({ ...jobForm, retention_days: e.target.value })}
                fullWidth
                helperText="0 = keep indefinitely."
              />
              <FormControl fullWidth size="small">
                <InputLabel id="modal-dest-label">Target Destination</InputLabel>
                <Select labelId="modal-dest-label" label="Target Destination" value={jobForm.destination_id} onChange={(e) => setJobForm({ ...jobForm, destination_id: e.target.value })}>
                  {destinations.map((d) => (
                    <MenuItem key={d.id} value={d.id}>{d.name} [{d.type.toUpperCase()}]</MenuItem>
                  ))}
                </Select>
              </FormControl>
              <FormControl fullWidth size="small">
                <InputLabel id="modal-type-label">Backup Type</InputLabel>
                <Select labelId="modal-type-label" label="Backup Type" value={jobForm.backup_type} onChange={(e) => setJobForm({ ...jobForm, backup_type: e.target.value })}>
                  <MenuItem value="full">Full Archive (Files/Folders)</MenuItem>
                  <MenuItem value="incremental">Incremental (Files/Folders)</MenuItem>
                  <MenuItem value="mysql">MySQL Database Dump</MenuItem>
                  <MenuItem value="postgres">PostgreSQL Database Dump</MenuItem>
                </Select>
              </FormControl>

              {jobForm.backup_type === 'mysql' || jobForm.backup_type === 'postgres' ? (
                <>
                  <TextField label="DB Host" size="small" fullWidth value={dbConfig.host} onChange={(e) => setDbConfig({ ...dbConfig, host: e.target.value })} required />
                  <TextField label="DB Port" size="small" fullWidth value={dbConfig.port} onChange={(e) => setDbConfig({ ...dbConfig, port: e.target.value })} />
                  <TextField label="DB Username" size="small" fullWidth value={dbConfig.user} onChange={(e) => setDbConfig({ ...dbConfig, user: e.target.value })} required />
                  <TextField label="DB Password" type="password" size="small" fullWidth value={dbConfig.password} onChange={(e) => setDbConfig({ ...dbConfig, password: e.target.value })} helperText="Keep ******** to retain existing password." />
                  <TextField label="Database Name" size="small" fullWidth value={dbConfig.database} onChange={(e) => setDbConfig({ ...dbConfig, database: e.target.value })} required />
                </>
              ) : (
                <>
                  <TextField label="Source Paths (JSON Array)" size="small" fullWidth value={jobForm.source_paths} onChange={(e) => setJobForm({ ...jobForm, source_paths: e.target.value })} required inputProps={{ style: { fontFamily: "'JetBrains Mono', monospace" } }} />
                  <TextField label="Exclude Paths (JSON Array)" size="small" fullWidth value={jobForm.exclude_paths} onChange={(e) => setJobForm({ ...jobForm, exclude_paths: e.target.value })} inputProps={{ style: { fontFamily: "'JetBrains Mono', monospace" } }} />
                </>
              )}

              <FormControl fullWidth size="small">
                <InputLabel id="modal-freq-label">Schedule Frequency</InputLabel>
                <Select labelId="modal-freq-label" label="Schedule Frequency" value={jobForm.schedule_type} onChange={(e) => setJobForm({ ...jobForm, schedule_type: e.target.value })}>
                  <MenuItem value="daily">Daily</MenuItem>
                  <MenuItem value="weekly">Weekly</MenuItem>
                  <MenuItem value="monthly">Monthly</MenuItem>
                  <MenuItem value="custom">Custom (Cron)</MenuItem>
                </Select>
              </FormControl>

              {jobForm.schedule_type !== 'custom' && (
                <TextField label="Start Time" type="time" size="small" fullWidth value={jobForm.start_time} onChange={(e) => setJobForm({ ...jobForm, start_time: e.target.value })} InputLabelProps={{ shrink: true }} />
              )}

              {jobForm.schedule_type === 'weekly' && (
                <FormControl fullWidth size="small">
                  <InputLabel id="modal-weekday-label">Day of Week</InputLabel>
                  <Select labelId="modal-weekday-label" label="Day of Week" value={jobForm.weekly_day} onChange={(e) => setJobForm({ ...jobForm, weekly_day: e.target.value })}>
                    <MenuItem value="1">Monday</MenuItem>
                    <MenuItem value="2">Tuesday</MenuItem>
                    <MenuItem value="3">Wednesday</MenuItem>
                    <MenuItem value="4">Thursday</MenuItem>
                    <MenuItem value="5">Friday</MenuItem>
                    <MenuItem value="6">Saturday</MenuItem>
                    <MenuItem value="0">Sunday</MenuItem>
                  </Select>
                </FormControl>
              )}

              {jobForm.schedule_type === 'monthly' && (
                <FormControl fullWidth size="small">
                  <InputLabel id="modal-monthday-label">Day of Month</InputLabel>
                  <Select labelId="modal-monthday-label" label="Day of Month" value={jobForm.monthly_day} onChange={(e) => setJobForm({ ...jobForm, monthly_day: e.target.value })}>
                    {Array.from({ length: 28 }, (_, i) => i + 1).map((day) => (
                      <MenuItem key={day} value={String(day)}>{day}</MenuItem>
                    ))}
                  </Select>
                </FormControl>
              )}

              {jobForm.schedule_type === 'custom' && (
                <TextField label="Cron Schedule" size="small" value={jobForm.cron_schedule} onChange={(e) => setJobForm({ ...jobForm, cron_schedule: e.target.value })} fullWidth required />
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setJobOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={handleJobSubmit} variant="contained" color="primary" disabled={destinations.length === 0}>Save Job</Button>
        </DialogActions>
      </Dialog>

      {/* Rename Agent Modal */}
      <Dialog open={renameOpen} onClose={() => setRenameOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Rename Server Agent</DialogTitle>
        <DialogContent>
          <Box component="form" onSubmit={handleRenameSubmit} sx={{ pt: 1 }}>
            <TextField label="Friendly Display Name" size="small" value={newName} onChange={(e) => setNewName(e.target.value)} fullWidth autoFocus required />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRenameOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={handleRenameSubmit} variant="contained" color="primary">Save</Button>
        </DialogActions>
      </Dialog>

      {/* Delete Server Modal */}
      <Dialog open={deleteOpen} onClose={() => setDeleteOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Server Agent</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Permanently delete server <strong>{id}</strong> and all scheduled jobs and metrics?
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={handleDeleteSubmit} variant="contained" color="error">Delete</Button>
        </DialogActions>
      </Dialog>

      {/* Delete Job Modal */}
      <Dialog open={Boolean(deleteJobTarget)} onClose={() => setDeleteJobTarget(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Delete Backup Job</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Permanently delete scheduled job <strong>{deleteJobTarget?.name}</strong>?
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setDeleteJobTarget(null)} color="inherit">Cancel</Button>
          <Button onClick={handleDeleteJobConfirm} variant="contained" color="error">Delete</Button>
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
