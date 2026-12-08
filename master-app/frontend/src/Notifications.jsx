import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch } from './api';
import { formatDistanceToNow } from 'date-fns';
import {
  Box, Card, CardContent, Typography, Button, TextField, Paper,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Grid, Alert, CircularProgress, Chip, Switch, FormControlLabel,
  FormGroup, Select, MenuItem, InputLabel, FormControl, Stack,
  Tooltip, useTheme, useMediaQuery
} from '@mui/material';
import {
  NotificationsActive as NotificationsIcon,
  Email as EmailIcon,
  Telegram as TelegramIcon,
  CheckCircle as CheckCircleIcon,
  Error as ErrorIcon,
  Refresh as RefreshIcon,
  DeleteSweep as ClearIcon,
  Storage as StorageIcon,
  Speed as SpeedIcon,
  Tune as TuneIcon
} from '@mui/icons-material';

const API_URL = '/api';

const EVENT_TRIGGERS = [
  {
    key: 'notify_on_downtime',
    label: 'Server Downtime & Recovery',
    description: 'Alert when a server goes offline beyond the grace window and again when it comes back online.',
  },
  {
    key: 'notify_on_backup_failed',
    label: 'Backup Failures',
    description: 'Immediate alert with log output whenever a scheduled or manual backup fails.',
  },
  {
    key: 'notify_on_backup_success',
    label: 'Successful Backups',
    description: 'Confirmation alert with archive name and file size once a backup completes.',
  },
  {
    key: 'notify_on_backup_started',
    label: 'Backup Job Started',
    description: 'Alert when a backup begins running (off by default to reduce alert noise).',
  },
  {
    key: 'notify_on_destination_error',
    label: 'Destination Connection Health',
    description: 'Alert once if an S3, SFTP, or FTP backup destination becomes unreachable and once when it recovers.',
  },
  {
    key: 'notify_on_telemetry',
    label: 'CPU & RAM Thresholds',
    description: 'Alert when server CPU load or RAM usage crosses configured thresholds and on recovery.',
  },
];

const EVENT_LABELS = {
  downtime: 'Downtime',
  backup_failed: 'Backup Failed',
  backup_success: 'Backup Success',
  backup_started: 'Backup Started',
  destination: 'Destination',
  telemetry: 'Telemetry',
  test: 'Test Alert',
};

function parseUtcDate(ts) {
  if (!ts || typeof ts !== 'string') return null;
  const normalized = ts.includes('T') ? (ts.endsWith('Z') ? ts : `${ts}Z`) : `${ts.replace(' ', 'T')}Z`;
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? date : null;
}

function SectionCard({ id, icon, title, subtitle, action, children }) {
  const theme = useTheme();
  return (
    <Card sx={{ mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: { xs: 'flex-start', sm: 'center' },
            flexDirection: { xs: 'column', sm: 'row' },
            gap: 1.5,
            mb: 2.5,
            pb: 1.5,
            borderBottom: `1px solid ${theme.palette.divider}`,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            {icon}
            <Box>
              <Typography id={id} variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                {title}
              </Typography>
              {subtitle && (
                <Typography variant="caption" color="text.secondary">
                  {subtitle}
                </Typography>
              )}
            </Box>
          </Box>
          {action}
        </Box>
        {children}
      </CardContent>
    </Card>
  );
}

function StatusChip({ ok, okLabel = 'Enabled', offLabel = 'Disabled' }) {
  return (
    <Chip
      size="small"
      variant="outlined"
      color={ok ? 'success' : 'default'}
      icon={ok ? <CheckCircleIcon sx={{ fontSize: '15px !important' }} /> : undefined}
      label={ok ? okLabel : offLabel}
    />
  );
}

export default function Notifications() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('587');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [smtpTo, setSmtpTo] = useState('');
  const [smtpEnabled, setSmtpEnabled] = useState(false);

  const [telegramToken, setTelegramToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [telegramEnabled, setTelegramEnabled] = useState(false);

  const [triggers, setTriggers] = useState({
    notify_on_downtime: true,
    notify_on_backup_failed: true,
    notify_on_backup_success: true,
    notify_on_backup_started: false,
    notify_on_destination_error: true,
    notify_on_telemetry: true,
  });

  const [destInterval, setDestInterval] = useState('10');
  const [cpuThreshold, setCpuThreshold] = useState('2.0');
  const [ramThreshold, setRamThreshold] = useState('80');

  const [testingSmtp, setTestingSmtp] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const [logs, setLogs] = useState([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);

  const fetchSettings = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_URL}/settings`);
      if (res.ok) {
        const data = await res.json();
        setSmtpHost(data.notification_smtp_host || '');
        setSmtpPort(data.notification_smtp_port || '587');
        setSmtpUser(data.notification_smtp_user || '');
        setSmtpPass(data.notification_smtp_pass || '');
        setSmtpFrom(data.notification_smtp_from || '');
        setSmtpTo(data.notification_smtp_to || '');
        setSmtpEnabled(data.notification_enabled_smtp === 'true');
        setTelegramToken(data.notification_telegram_bot_token || '');
        setTelegramChatId(data.notification_telegram_chat_id || '');
        setTelegramEnabled(data.notification_enabled_telegram === 'true');

        setTriggers({
          notify_on_downtime: data.notify_on_downtime !== 'false',
          notify_on_backup_failed: data.notify_on_backup_failed !== 'false',
          notify_on_backup_success: data.notify_on_backup_success !== 'false',
          notify_on_backup_started: data.notify_on_backup_started === 'true',
          notify_on_destination_error: data.notify_on_destination_error !== 'false',
          notify_on_telemetry: data.notify_on_telemetry !== 'false',
        });

        setDestInterval(data.destination_check_interval_minutes ?? '10');
        setCpuThreshold(data.notification_cpu_threshold || '2.0');
        setRamThreshold(data.notification_ram_threshold || '80');
      }
    } catch (err) {
      console.error('Failed to load notification settings:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await apiFetch(`${API_URL}/notifications/logs`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setLogs(data);
      }
    } catch (err) {
      console.error('Failed to load notification logs:', err);
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        fetchSettings();
        fetchLogs();
      }
    });
    return () => {
      active = false;
    };
  }, [fetchSettings, fetchLogs]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const payload = {
        notification_smtp_host: smtpHost,
        notification_smtp_port: smtpPort,
        notification_smtp_user: smtpUser,
        notification_smtp_pass: smtpPass,
        notification_smtp_from: smtpFrom,
        notification_smtp_to: smtpTo,
        notification_enabled_smtp: String(smtpEnabled),
        notification_telegram_bot_token: telegramToken,
        notification_telegram_chat_id: telegramChatId,
        notification_enabled_telegram: String(telegramEnabled),
        notification_cpu_threshold: cpuThreshold,
        notification_ram_threshold: ramThreshold,
        destination_check_interval_minutes: Number(destInterval),
        notify_on_downtime: String(triggers.notify_on_downtime),
        notify_on_backup_failed: String(triggers.notify_on_backup_failed),
        notify_on_backup_success: String(triggers.notify_on_backup_success),
        notify_on_backup_started: String(triggers.notify_on_backup_started),
        notify_on_destination_error: String(triggers.notify_on_destination_error),
        notify_on_telemetry: String(triggers.notify_on_telemetry),
      };

      const res = await apiFetch(`${API_URL}/settings/notifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        setFeedback({ ok: true, text: 'Notification settings and alert rules saved.' });
        fetchSettings();
      } else {
        const d = await res.json();
        setFeedback({ ok: false, text: d.error || 'Failed to save notification settings.' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Request failed while saving settings.' });
    } finally {
      setSaving(false);
    }
  };

  const testSmtp = async () => {
    setTestingSmtp(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`${API_URL}/settings/notifications/test-smtp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          host: smtpHost,
          port: smtpPort,
          user: smtpUser,
          pass: smtpPass,
          from: smtpFrom,
          to: smtpTo,
        }),
      });
      if (res.ok) {
        setFeedback({ ok: true, text: 'Test SMTP email sent successfully!' });
      } else {
        const d = await res.json();
        setFeedback({ ok: false, text: `SMTP Test failed: ${d.error}` });
      }
    } catch {
      setFeedback({ ok: false, text: 'SMTP test request failed.' });
    } finally {
      setTestingSmtp(false);
      fetchLogs();
    }
  };

  const testTelegram = async () => {
    setTestingTelegram(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`${API_URL}/settings/notifications/test-telegram`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: telegramToken, chatId: telegramChatId }),
      });
      if (res.ok) {
        setFeedback({ ok: true, text: 'Test Telegram message sent successfully!' });
      } else {
        const d = await res.json();
        setFeedback({ ok: false, text: `Telegram Test failed: ${d.error}` });
      }
    } catch {
      setFeedback({ ok: false, text: 'Telegram test request failed.' });
    } finally {
      setTestingTelegram(false);
      fetchLogs();
    }
  };

  const runDestinationHealthNow = async () => {
    setCheckingHealth(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`${API_URL}/destinations/check-health`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setFeedback({
          ok: data.unreachable === 0,
          text: `Checked ${data.checked} destination(s): ${data.healthy} healthy, ${data.unreachable} unreachable.`,
        });
        fetchLogs();
      } else {
        setFeedback({ ok: false, text: data.error || 'Health check failed.' });
      }
    } catch {
      setFeedback({ ok: false, text: 'Failed to run destination health check.' });
    } finally {
      setCheckingHealth(false);
    }
  };

  const clearLogs = async () => {
    setClearingLogs(true);
    try {
      const res = await apiFetch(`${API_URL}/notifications/logs`, { method: 'DELETE' });
      if (res.ok) {
        setLogs([]);
      }
    } catch {
      /* ignore clear errors */
    } finally {
      setClearingLogs(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 260, gap: 1.5 }}>
        <CircularProgress size={30} />
        <Typography variant="body2" color="text.secondary">
          Loading notification settings...
        </Typography>
      </Box>
    );
  }

  return (
    <Box>
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          Notifications &amp; Alerting
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Configure SMTP Email and Telegram alert channels, choose which events notify you, and inspect recent deliveries.
        </Typography>
      </Box>

      <Box component="form" onSubmit={handleSave} aria-labelledby="channels-heading">
        {/* Channels Section */}
        <SectionCard
          id="channels-heading"
          icon={<NotificationsIcon color="primary" fontSize="small" />}
          title="Delivery Channels (SMTP &amp; Telegram)"
          subtitle="Credentials are encrypted at rest with AES-256-GCM."
        >
          <Grid container spacing={3}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Paper
                sx={{
                  p: 2,
                  height: '100%',
                  borderRadius: 2.5,
                  border: `1px solid ${theme.palette.divider}`,
                  bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.4)' : 'rgba(248,250,252,0.75)',
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
                    <EmailIcon fontSize="small" color="primary" /> SMTP Email Alerts
                  </Typography>
                  <StatusChip ok={smtpEnabled} okLabel="Active" offLabel="Off" />
                </Box>
                <FormGroup sx={{ mb: 1.5 }}>
                  <FormControlLabel
                    control={<Switch checked={smtpEnabled} onChange={(e) => setSmtpEnabled(e.target.checked)} />}
                    label="Enable Email Alerts"
                  />
                </FormGroup>
                <Grid container spacing={1.5}>
                  <Grid size={{ xs: 8 }}>
                    <TextField
                      label="SMTP Host"
                      size="small"
                      fullWidth
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                      disabled={!smtpEnabled}
                      inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                    />
                  </Grid>
                  <Grid size={{ xs: 4 }}>
                    <TextField
                      label="Port"
                      size="small"
                      fullWidth
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(e.target.value)}
                      disabled={!smtpEnabled}
                      inputProps={{ inputMode: 'numeric' }}
                    />
                  </Grid>
                  <Grid size={{ xs: 12 }}>
                    <TextField
                      label="SMTP Username"
                      size="small"
                      fullWidth
                      value={smtpUser}
                      onChange={(e) => setSmtpUser(e.target.value)}
                      disabled={!smtpEnabled}
                      inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                    />
                  </Grid>
                  <Grid size={{ xs: 12 }}>
                    <TextField
                      label="SMTP Password"
                      type="password"
                      size="small"
                      fullWidth
                      value={smtpPass}
                      onChange={(e) => setSmtpPass(e.target.value)}
                      disabled={!smtpEnabled}
                      helperText="Keep ******** to retain existing password."
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                      label="From Email"
                      size="small"
                      fullWidth
                      value={smtpFrom}
                      onChange={(e) => setSmtpFrom(e.target.value)}
                      disabled={!smtpEnabled}
                      inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 6 }}>
                    <TextField
                      label="Recipient Email"
                      size="small"
                      fullWidth
                      value={smtpTo}
                      onChange={(e) => setSmtpTo(e.target.value)}
                      disabled={!smtpEnabled}
                      inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                    />
                  </Grid>
                </Grid>
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={testSmtp}
                  disabled={!smtpEnabled || testingSmtp}
                  sx={{ mt: 1.5 }}
                >
                  {testingSmtp ? 'Sending...' : 'Test SMTP'}
                </Button>
              </Paper>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Paper
                sx={{
                  p: 2,
                  height: '100%',
                  borderRadius: 2.5,
                  border: `1px solid ${theme.palette.divider}`,
                  bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.4)' : 'rgba(248,250,252,0.75)',
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 1 }}>
                    <TelegramIcon fontSize="small" color="primary" /> Telegram Bot Alerts
                  </Typography>
                  <StatusChip ok={telegramEnabled} okLabel="Active" offLabel="Off" />
                </Box>
                <FormGroup sx={{ mb: 1.5 }}>
                  <FormControlLabel
                    control={<Switch checked={telegramEnabled} onChange={(e) => setTelegramEnabled(e.target.checked)} />}
                    label="Enable Telegram Alerts"
                  />
                </FormGroup>
                <Grid container spacing={1.5}>
                  <Grid size={{ xs: 12 }}>
                    <TextField
                      label="Bot Token"
                      type="password"
                      size="small"
                      fullWidth
                      value={telegramToken}
                      onChange={(e) => setTelegramToken(e.target.value)}
                      disabled={!telegramEnabled}
                      helperText="Keep ******** to retain existing bot token."
                    />
                  </Grid>
                  <Grid size={{ xs: 12 }}>
                    <TextField
                      label="Chat ID"
                      size="small"
                      fullWidth
                      value={telegramChatId}
                      onChange={(e) => setTelegramChatId(e.target.value)}
                      disabled={!telegramEnabled}
                      helperText="Group chat ID (e.g. -100...) or personal user ID"
                      inputProps={{ autoCorrect: 'off', autoCapitalize: 'none', spellCheck: 'false' }}
                    />
                  </Grid>
                </Grid>
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={testTelegram}
                  disabled={!telegramEnabled || testingTelegram}
                  sx={{ mt: 1.5 }}
                >
                  {testingTelegram ? 'Sending...' : 'Test Telegram Bot'}
                </Button>
              </Paper>
            </Grid>
          </Grid>
        </SectionCard>

        {/* Event Triggers Section */}
        <SectionCard
          icon={<TuneIcon color="primary" fontSize="small" />}
          title="Event Notification Triggers"
          subtitle="Choose which events dispatch alerts across your enabled channels."
        >
          <Grid container spacing={1.5}>
            {EVENT_TRIGGERS.map((item) => {
              const checked = Boolean(triggers[item.key]);
              return (
                <Grid key={item.key} size={{ xs: 12, md: 6 }}>
                  <Paper
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      border: `1px solid ${theme.palette.divider}`,
                      bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.35)' : 'rgba(248,250,252,0.7)',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 1.5,
                    }}
                  >
                    <Box sx={{ minWidth: 0 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {item.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                        {item.description}
                      </Typography>
                    </Box>
                    <Switch
                      checked={checked}
                      onChange={(e) => setTriggers((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                      inputProps={{ 'aria-label': item.label }}
                    />
                  </Paper>
                </Grid>
              );
            })}
          </Grid>
        </SectionCard>

        {/* Health Check Interval & Telemetry Thresholds */}
        <SectionCard
          icon={<SpeedIcon color="primary" fontSize="small" />}
          title="Monitoring Cadence &amp; Thresholds"
          subtitle="Controls periodic destination reachability checks and server load limits."
        >
          <Grid container spacing={2} alignItems="flex-start">
            <Grid size={{ xs: 12, sm: 6, md: 4 }}>
              <FormControl fullWidth size="small">
                <InputLabel id="dest-check-interval-label">Destination Health Check</InputLabel>
                <Select
                  labelId="dest-check-interval-label"
                  label="Destination Health Check"
                  value={String(destInterval)}
                  onChange={(e) => setDestInterval(String(e.target.value))}
                >
                  <MenuItem value="0">Disabled (Manual Only)</MenuItem>
                  <MenuItem value="5">Every 5 minutes</MenuItem>
                  <MenuItem value="10">Every 10 minutes</MenuItem>
                  <MenuItem value="15">Every 15 minutes</MenuItem>
                  <MenuItem value="30">Every 30 minutes</MenuItem>
                  <MenuItem value="60">Every 60 minutes</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 4 }}>
              <TextField
                label="CPU Load Average (1m)"
                type="number"
                size="small"
                fullWidth
                disabled={!triggers.notify_on_telemetry}
                inputProps={{ step: 0.1, min: 0.1 }}
                value={cpuThreshold}
                onChange={(e) => setCpuThreshold(e.target.value)}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6, md: 4 }}>
              <TextField
                label="RAM Usage Threshold (%)"
                type="number"
                size="small"
                fullWidth
                disabled={!triggers.notify_on_telemetry}
                inputProps={{ min: 1, max: 100 }}
                value={ramThreshold}
                onChange={(e) => setRamThreshold(e.target.value)}
              />
            </Grid>
            <Grid size={{ xs: 12 }}>
              <Button
                type="button"
                variant="outlined"
                color="secondary"
                size="small"
                startIcon={checkingHealth ? <CircularProgress size={14} color="inherit" /> : <StorageIcon fontSize="small" />}
                onClick={runDestinationHealthNow}
                disabled={checkingHealth}
              >
                {checkingHealth ? 'Checking Destinations...' : 'Check Destinations Now'}
              </Button>
            </Grid>
          </Grid>

          {feedback && (
            <Alert role={feedback.ok ? 'status' : 'alert'} severity={feedback.ok ? 'success' : 'error'} sx={{ mt: 2 }}>
              {feedback.text}
            </Alert>
          )}

          <Box sx={{ mt: 2.5 }}>
            <Button type="submit" variant="contained" color="primary" disabled={saving}>
              {saving ? 'Saving...' : 'Save Notification Settings'}
            </Button>
          </Box>
        </SectionCard>
      </Box>

      {/* Delivery Log */}
      <SectionCard
        icon={<NotificationsIcon color="primary" fontSize="small" />}
        title="Recent Alert Deliveries"
        subtitle="Audit log of dispatched SMTP and Telegram alerts (most recent 100)."
        action={
          <Stack direction="row" spacing={1}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              startIcon={<RefreshIcon fontSize="small" />}
              onClick={fetchLogs}
              disabled={logsLoading}
            >
              Refresh
            </Button>
            {logs.length > 0 && (
              <Button
                type="button"
                variant="outlined"
                color="inherit"
                size="small"
                startIcon={<ClearIcon fontSize="small" />}
                onClick={clearLogs}
                disabled={clearingLogs}
              >
                Clear
              </Button>
            )}
          </Stack>
        }
      >
        {logsLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress size={24} />
          </Box>
        ) : logs.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>
            No notifications have been dispatched yet.
          </Typography>
        ) : isMobile ? (
          <Stack spacing={1.25}>
            {logs.map((row) => (
              <Paper
                key={row.id}
                sx={{
                  p: 1.5,
                  borderRadius: 2,
                  border: `1px solid ${theme.palette.divider}`,
                  bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                }}
              >
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.75 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                    {row.subject}
                  </Typography>
                  <Chip
                    size="small"
                    color={row.status === 'sent' ? 'success' : 'error'}
                    label={row.status.toUpperCase()}
                    variant="outlined"
                  />
                </Box>
                <Stack direction="row" spacing={0.75} flexWrap="wrap" sx={{ mb: row.error ? 0.75 : 0 }}>
                  <Chip size="small" label={EVENT_LABELS[row.event_type] || row.event_type} variant="outlined" />
                  <Chip size="small" label={String(row.channel).toUpperCase()} color="primary" variant="outlined" />
                  <Typography variant="caption" color="text.secondary" sx={{ alignSelf: 'center' }}>
                    {(() => {
                      const d = parseUtcDate(row.created_at);
                      return d ? formatDistanceToNow(d, { addSuffix: true }) : '';
                    })()}
                  </Typography>
                </Stack>
                {row.error && (
                  <Typography variant="caption" color="error.main" sx={{ display: 'block', wordBreak: 'break-word' }}>
                    {row.error}
                  </Typography>
                )}
              </Paper>
            ))}
          </Stack>
        ) : (
          <TableContainer
            component={Paper}
            elevation={0}
            tabIndex={0}
            role="region"
            aria-label="Recent notification delivery log"
            sx={{ bgcolor: 'transparent', maxHeight: 420 }}
          >
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell>Subject</TableCell>
                  <TableCell>Event</TableCell>
                  <TableCell>Channel</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Time</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {logs.map((row) => (
                  <TableRow key={row.id} hover>
                    <TableCell component="th" scope="row" sx={{ maxWidth: 360 }}>
                      <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap title={row.subject}>
                        {row.subject}
                      </Typography>
                      {row.error && (
                        <Typography variant="caption" color="error.main" sx={{ display: 'block' }} noWrap title={row.error}>
                          {row.error}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Chip size="small" label={EVENT_LABELS[row.event_type] || row.event_type} variant="outlined" />
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        color="primary"
                        variant="outlined"
                        icon={row.channel === 'smtp' ? <EmailIcon sx={{ fontSize: '14px !important' }} /> : <TelegramIcon sx={{ fontSize: '14px !important' }} />}
                        label={String(row.channel).toUpperCase()}
                      />
                    </TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        variant="outlined"
                        color={row.status === 'sent' ? 'success' : 'error'}
                        icon={row.status === 'sent' ? <CheckCircleIcon sx={{ fontSize: '14px !important' }} /> : <ErrorIcon sx={{ fontSize: '14px !important' }} />}
                        label={row.status.toUpperCase()}
                      />
                    </TableCell>
                    <TableCell sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>
                      {(() => {
                        const d = parseUtcDate(row.created_at);
                        if (!d) return '';
                        return (
                          <Tooltip title={d.toLocaleString()}>
                            <span>{formatDistanceToNow(d, { addSuffix: true })}</span>
                          </Tooltip>
                        );
                      })()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </SectionCard>
    </Box>
  );
}
