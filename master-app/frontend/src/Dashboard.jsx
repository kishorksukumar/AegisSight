import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from './api';
import { io } from 'socket.io-client';
import { formatDistanceToNow } from 'date-fns';
import {
  Box, Grid, Card, CardContent, Typography, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Chip, LinearProgress,
  Button, Paper, CircularProgress, useTheme, useMediaQuery, Tooltip,
  IconButton, Dialog, DialogTitle, DialogContent, DialogActions, TextField,
  Stack, Divider
} from '@mui/material';
import {
  Dns as ServerIcon,
  CheckCircle as CheckCircleIcon,
  Cancel as CancelIcon,
  Backup as BackupIcon,
  AccessTime as ClockIcon,
  Visibility as ViewIcon,
  Edit as EditIcon,
  Schedule as ScheduleIcon
} from '@mui/icons-material';

function formatUptime(seconds) {
  if (!seconds) return 'N/A';
  const d = Math.floor(seconds / (3600 * 24));
  const h = Math.floor((seconds % (3600 * 24)) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${d > 0 ? `${d}d ` : ''}${h}h ${m}m`;
}

function KpiCard({ title, value, color = 'text.primary', icon }) {
  const theme = useTheme();
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600 }}>
            {title}
          </Typography>
          <Box
            sx={{
              p: 0.65,
              borderRadius: '8px',
              bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
              color,
              display: 'flex',
            }}
          >
            {icon}
          </Box>
        </Box>
        <Typography variant="h4" sx={{ fontWeight: 800, color, lineHeight: 1.1 }}>
          {value}
        </Typography>
      </CardContent>
    </Card>
  );
}

function StatusChip({ status }) {
  const safeStatus = String(status || 'unknown');
  let color = 'default';
  if (safeStatus === 'online' || safeStatus === 'success') color = 'success';
  if (safeStatus === 'offline' || safeStatus === 'failed') color = 'error';
  if (safeStatus === 'running') color = 'primary';

  return <Chip label={safeStatus.toUpperCase()} color={color} size="small" variant="outlined" />;
}

function LivenessBars({ statusHistory = [], compact = false }) {
  const theme = useTheme();
  const totalBlocks = 24;
  const paddingCount = Math.max(0, totalBlocks - statusHistory.length);
  const blocks = [];

  for (let i = 0; i < paddingCount; i++) {
    blocks.push({ hour: 'N/A', status: 'unknown' });
  }
  statusHistory.forEach((h) => {
    let formattedHour = 'Unknown';
    try {
      formattedHour = new Date(h.hour_bucket + 'Z').toLocaleString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      formattedHour = 'Unknown';
    }
    blocks.push({ hour: formattedHour, status: h.status });
  });

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: compact ? 0.35 : 0.25 }}>
      {blocks.map((b, idx) => {
        let color = theme.palette.mode === 'dark' ? '#334155' : '#cbd5e1';
        if (b.status === 'online') color = theme.palette.success.main;
        if (b.status === 'offline') color = theme.palette.error.main;

        return (
          <Tooltip
            key={idx}
            title={b.status === 'unknown' ? 'No data' : `${b.hour}: ${b.status.toUpperCase()}`}
            arrow
          >
            <Box
              sx={{
                flex: compact ? 1 : 'none',
                width: compact ? 'auto' : 4,
                height: compact ? 14 : 16,
                bgcolor: color,
                borderRadius: '2px',
              }}
            />
          </Tooltip>
        );
      })}
    </Box>
  );
}

export default function Dashboard() {
  const [agents, setAgents] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [serverTime, setServerTime] = useState(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState(null);
  const [newName, setNewName] = useState('');

  const navigate = useNavigate();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const fetchTimeoutRef = useRef(null);

  const fetchSummary = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await apiFetch('/api/dashboard/summary');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.agents)) setAgents(data.agents);
        if (Array.isArray(data.history)) setHistory(data.history);
        if (data.server_time) setServerTime(data.server_time);
      }
    } catch (e) {
      console.error('Failed to fetch dashboard summary:', e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      await Promise.resolve();
      if (active) fetchSummary();
    };
    init();
    const socket = io({ withCredentials: true });

    const throttledFetch = () => {
      if (fetchTimeoutRef.current) return;
      fetchSummary(true);
      fetchTimeoutRef.current = setTimeout(() => {
        fetchTimeoutRef.current = null;
      }, 2000);
    };

    socket.on('dashboard:agents_updated', throttledFetch);
    socket.on('dashboard:history_updated', throttledFetch);

    return () => {
      active = false;
      socket.disconnect();
      if (fetchTimeoutRef.current) {
        clearTimeout(fetchTimeoutRef.current);
        fetchTimeoutRef.current = null;
      }
    };
  }, [fetchSummary]);

  const handleRenameClick = (e, agent) => {
    e.stopPropagation();
    setRenameTarget(agent);
    setNewName(agent.name || '');
    setRenameOpen(true);
  };

  const handleRenameSubmit = async (e) => {
    e.preventDefault();
    if (!renameTarget) return;
    try {
      const res = await apiFetch(`/api/agents/${renameTarget.id}/rename`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      });
      if (res.ok) {
        setRenameOpen(false);
        fetchSummary(true);
      }
    } catch (err) {
      console.error('Rename failed:', err);
    }
  };

  const onlineAgents = agents.filter((a) => a.status === 'online').length;
  const offlineAgents = agents.length - onlineAgents;
  const successfulBackups = history.filter((h) => h.status === 'success').length;
  const failedBackups = history.filter((h) => h.status === 'failed').length;

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 260, gap: 1.5 }}>
        <CircularProgress size={30} />
        <Typography variant="body2" color="text.secondary">
          Synchronizing fleet telemetry...
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      {/* Header Row */}
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: { xs: 'flex-start', sm: 'center' },
          flexDirection: { xs: 'column', sm: 'row' },
          gap: 1.5,
          mb: 2.5,
        }}
      >
        <Box>
          <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Infrastructure Overview
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Real-time server health and backup execution status
          </Typography>
        </Box>
        {serverTime && (
          <Chip
            icon={<ScheduleIcon sx={{ fontSize: '15px !important' }} />}
            label={`Server Time: ${new Date(serverTime).toLocaleTimeString()}`}
            variant="outlined"
            sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.75rem' }}
          />
        )}
      </Box>

      {/* KPI Metrics Row */}
      <Grid container spacing={2} sx={{ mb: 3 }}>
        <Grid size={{ xs: 6, sm: 4, md: 2.4 }}>
          <KpiCard
            title="Enrolled Servers"
            value={agents.length}
            color="primary.main"
            icon={<ServerIcon fontSize="small" />}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2.4 }}>
          <KpiCard
            title="Online"
            value={onlineAgents}
            color="success.main"
            icon={<CheckCircleIcon fontSize="small" />}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 4, md: 2.4 }}>
          <KpiCard
            title="Offline"
            value={offlineAgents}
            color="error.main"
            icon={<CancelIcon fontSize="small" />}
          />
        </Grid>
        <Grid size={{ xs: 6, sm: 6, md: 2.4 }}>
          <KpiCard
            title="Completed Runs"
            value={successfulBackups}
            color="success.main"
            icon={<BackupIcon fontSize="small" />}
          />
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 2.4 }}>
          <KpiCard
            title="Failed Runs"
            value={failedBackups}
            color="error.main"
            icon={<CancelIcon fontSize="small" />}
          />
        </Grid>
      </Grid>

      {/* Server Fleet Section */}
      <Card sx={{ mb: 3 }}>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ServerIcon color="primary" fontSize="small" />
              <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
                Server Fleet
              </Typography>
            </Box>
            <Chip
              label={`${onlineAgents} / ${agents.length} Online`}
              color={onlineAgents > 0 ? 'success' : 'default'}
              size="small"
              variant="outlined"
            />
          </Box>

          {agents.length === 0 ? (
            <Box sx={{ py: 4, textAlign: 'center', color: 'text.secondary' }}>
              <Typography variant="body2">
                No server agents connected yet. Go to Server Agents to enroll your first node.
              </Typography>
            </Box>
          ) : isMobile ? (
            <Stack spacing={1.5}>
              {agents.map((agent) => (
                <Paper
                  key={agent.id}
                  onClick={() => navigate(`/agents/${agent.id}`)}
                  sx={{
                    p: 1.75,
                    borderRadius: 2.5,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                    cursor: 'pointer',
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 1 }}>
                    <Box sx={{ minWidth: 0 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }} noWrap>
                          {agent.name || agent.hostname || 'Unnamed Agent'}
                        </Typography>
                        <IconButton size="small" onClick={(e) => handleRenameClick(e, agent)} aria-label="Rename server">
                          <EditIcon sx={{ fontSize: 14 }} />
                        </IconButton>
                      </Box>
                      <Typography variant="caption" sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary' }}>
                        {agent.id}
                      </Typography>
                    </Box>
                    <StatusChip status={agent.status} />
                  </Box>

                  <Grid container spacing={1} sx={{ mb: 1.25 }}>
                    <Grid size={{ xs: 6 }}>
                      <Typography variant="caption" color="text.secondary" display="block">IP / Platform</Typography>
                      <Typography variant="caption" sx={{ fontWeight: 600 }}>
                        {agent.ip_address || '—'} · {agent.platform || '—'}
                      </Typography>
                    </Grid>
                    <Grid size={{ xs: 6 }}>
                      <Typography variant="caption" color="text.secondary" display="block">CPU / RAM</Typography>
                      <Typography variant="caption" sx={{ fontWeight: 600, fontFamily: "'JetBrains Mono', monospace" }}>
                        {agent.cpu_load || '—'} / {agent.ram_usage ? `${agent.ram_usage}%` : '—'}
                      </Typography>
                    </Grid>
                  </Grid>

                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                    24h Liveness
                  </Typography>
                  <LivenessBars statusHistory={agent.status_history} compact />

                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 1.25 }}>
                    <Typography variant="caption" color="text.secondary">
                      Uptime: {formatUptime(agent.uptime)}
                    </Typography>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<ViewIcon sx={{ fontSize: '15px !important' }} />}
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/agents/${agent.id}`);
                      }}
                    >
                      Inspect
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
                    <TableCell>Server Name &amp; ID</TableCell>
                    <TableCell>IP Address</TableCell>
                    <TableCell>Platform</TableCell>
                    <TableCell>Liveness (24h)</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>CPU / RAM</TableCell>
                    <TableCell>Uptime</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {agents.map((agent) => (
                    <TableRow
                      key={agent.id}
                      hover
                      onClick={() => navigate(`/agents/${agent.id}`)}
                      sx={{ cursor: 'pointer' }}
                    >
                      <TableCell>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                          <Typography variant="body2" sx={{ fontWeight: 700, color: 'primary.main' }}>
                            {agent.name || agent.hostname || 'Unnamed Agent'}
                          </Typography>
                          <Tooltip title="Rename Server">
                            <IconButton
                              size="small"
                              aria-label="Rename server"
                              onClick={(e) => handleRenameClick(e, agent)}
                              sx={{ color: 'text.secondary', '&:hover': { color: 'primary.main' } }}
                            >
                              <EditIcon sx={{ fontSize: 15 }} />
                            </IconButton>
                          </Tooltip>
                        </Box>
                        <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                          {agent.id}
                        </Typography>
                      </TableCell>
                      <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace", fontSize: '0.8rem' }}>
                        {agent.ip_address || '—'}
                      </TableCell>
                      <TableCell sx={{ textTransform: 'capitalize' }}>
                        {agent.platform || '—'}
                      </TableCell>
                      <TableCell>
                        <LivenessBars statusHistory={agent.status_history} />
                      </TableCell>
                      <TableCell>
                        <StatusChip status={agent.status} />
                      </TableCell>
                      <TableCell>
                        <Box sx={{ minWidth: 110 }}>
                          <Typography variant="caption" color="text.secondary" display="block">
                            CPU: <strong>{agent.cpu_load || '—'}</strong> · RAM: <strong>{agent.ram_usage ? `${agent.ram_usage}%` : '—'}</strong>
                          </Typography>
                          {agent.ram_usage && (
                            <LinearProgress
                              variant="determinate"
                              value={Math.min(parseFloat(agent.ram_usage) || 0, 100)}
                              sx={{
                                mt: 0.5,
                                height: 4,
                                borderRadius: 2,
                                '& .MuiLinearProgress-bar': {
                                  bgcolor: parseFloat(agent.ram_usage) > 85 ? 'error.main' : 'primary.main',
                                },
                              }}
                            />
                          )}
                        </Box>
                      </TableCell>
                      <TableCell>{formatUptime(agent.uptime)}</TableCell>
                      <TableCell align="right">
                        <Button
                          variant="outlined"
                          size="small"
                          startIcon={<ViewIcon sx={{ fontSize: '16px !important' }} />}
                          onClick={(e) => {
                            e.stopPropagation();
                            navigate(`/agents/${agent.id}`);
                          }}
                        >
                          Details
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      {/* Recent Backup Activity */}
      <Card>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
            <ClockIcon color="primary" fontSize="small" />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              Recent Backup Activity
            </Typography>
          </Box>

          {history.length === 0 ? (
            <Box sx={{ py: 4, textAlign: 'center', color: 'text.secondary' }}>
              <Typography variant="body2">
                No backup runs recorded yet. Schedule a job in Server Agents or Agent Details.
              </Typography>
            </Box>
          ) : isMobile ? (
            <Stack spacing={1.25}>
              {history.slice(0, 15).map((item) => (
                <Paper
                  key={item.id}
                  sx={{
                    p: 1.5,
                    borderRadius: 2.5,
                    border: `1px solid ${theme.palette.divider}`,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                  }}
                >
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.75 }}>
                    <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                      {item.job_name}
                    </Typography>
                    <StatusChip status={item.status} />
                  </Box>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {item.agent_hostname} · {formatDistanceToNow(new Date(item.start_time + 'Z'), { addSuffix: true })}
                  </Typography>
                  {item.status === 'running' && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1 }}>
                      <LinearProgress variant="determinate" value={item.progress || 0} sx={{ flexGrow: 1, height: 5, borderRadius: 2 }} />
                      <Typography variant="caption" sx={{ fontWeight: 700 }}>{item.progress}%</Typography>
                    </Box>
                  )}
                  {item.logs && (
                    <>
                      <Divider sx={{ my: 0.75 }} />
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap>
                        {item.logs}
                      </Typography>
                    </>
                  )}
                </Paper>
              ))}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Backup Job</TableCell>
                    <TableCell>Server</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Progress</TableCell>
                    <TableCell>Started</TableCell>
                    <TableCell>Summary / Logs</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {history.slice(0, 15).map((item) => (
                    <TableRow key={item.id} hover>
                      <TableCell sx={{ fontWeight: 600 }}>{item.job_name}</TableCell>
                      <TableCell>{item.agent_hostname}</TableCell>
                      <TableCell>
                        <StatusChip status={item.status} />
                      </TableCell>
                      <TableCell>
                        {item.status === 'running' ? (
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 110 }}>
                            <LinearProgress variant="determinate" value={item.progress || 0} sx={{ flexGrow: 1, height: 5, borderRadius: 2 }} />
                            <Typography variant="caption" sx={{ fontWeight: 700 }}>{item.progress}%</Typography>
                          </Box>
                        ) : item.status === 'success' ? (
                          <Typography variant="body2" color="success.main" sx={{ fontWeight: 700 }}>100%</Typography>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell color="text.secondary">
                        {formatDistanceToNow(new Date(item.start_time + 'Z'), { addSuffix: true })}
                      </TableCell>
                      <TableCell sx={{ maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'text.secondary' }}>
                        {item.logs || '—'}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>

      {/* Rename Modal */}
      <Dialog open={renameOpen} onClose={() => setRenameOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Rename Server</DialogTitle>
        <DialogContent>
          <Box component="form" onSubmit={handleRenameSubmit} sx={{ pt: 1 }}>
            <TextField
              label="Friendly Display Name"
              size="small"
              fullWidth
              autoFocus
              required
              placeholder="e.g. Primary Web Node"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRenameOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={handleRenameSubmit} variant="contained" color="primary">Save</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
