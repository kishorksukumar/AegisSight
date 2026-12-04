import React, { useState, useEffect, useRef, useCallback } from 'react';
import { apiFetch } from './api';
import {
  Box, Card, CardContent, Typography, Button, TextField, Paper,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Grid, Alert, CircularProgress, Divider, Chip, Switch, FormControlLabel,
  FormGroup, useTheme, useMediaQuery, Stack, Dialog, DialogTitle,
  DialogContent, DialogActions
} from '@mui/material';
import {
  Language as GlobeIcon,
  Shield as ShieldIcon,
  Info as InfoIcon,
  CheckCircle as CheckCircleIcon,
  Warning as WarningIcon,
  Terminal as TerminalIcon,
  Refresh as RefreshIcon,
  Backup as BackupIcon,
  SystemUpdate as UpdateIcon,
  Notifications as NotificationsIcon,
  Email as EmailIcon,
  Telegram as TelegramIcon
} from '@mui/icons-material';

const API_URL = '/api';

function SettingSection({ icon, title, children }) {
  const theme = useTheme();
  return (
    <Card sx={{ mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 2.5, pb: 1.5, borderBottom: `1px solid ${theme.palette.divider}` }}>
          {icon}
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {title}
          </Typography>
        </Box>
        {children}
      </CardContent>
    </Card>
  );
}

function StatusBadge({ ok, label }) {
  return (
    <Chip
      icon={ok ? <CheckCircleIcon sx={{ fontSize: '15px !important' }} /> : <WarningIcon sx={{ fontSize: '15px !important' }} />}
      label={label}
      color={ok ? 'success' : 'warning'}
      size="small"
      variant="outlined"
    />
  );
}

export default function Settings() {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const [settings, setSettings] = useState({});
  const [loading, setLoading] = useState(true);

  const [domain, setDomain] = useState('');
  const [email, setEmail] = useState('');
  const [domainSaving, setDomainSaving] = useState(false);
  const [domainMsg, setDomainMsg] = useState(null);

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

  const [cpuThreshold, setCpuThreshold] = useState('2.0');
  const [ramThreshold, setRamThreshold] = useState('80');

  const [notifSaving, setNotifSaving] = useState(false);
  const [notifMsg, setNotifMsg] = useState(null);
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);

  const [sslConfirmOpen, setSslConfirmOpen] = useState(false);
  const [sslLoading, setSslLoading] = useState(false);
  const [sslLogs, setSslLogs] = useState('');
  const logsRef = useRef(null);

  const [updateConfirmOpen, setUpdateConfirmOpen] = useState(false);
  const [updateStatus, setUpdateStatus] = useState(null);
  const [updateLoading, setUpdateLoading] = useState(false);
  const [updateLogs, setUpdateLogs] = useState('');
  const [updateLogsVisible, setUpdateLogsVisible] = useState(false);
  const updateLogsRef = useRef(null);

  const [backups, setBackups] = useState([]);
  const [backupsLoading, setBackupsLoading] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [snapshotMsg, setSnapshotMsg] = useState(null);

  const [rollbackConfirmFile, setRollbackConfirmFile] = useState(null);
  const [rollbackTarget, setRollbackTarget] = useState(null);
  const [rollbackLogs, setRollbackLogs] = useState('');
  const rollbackLogsRef = useRef(null);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch(`${API_URL}/settings`);
      if (res.ok) {
        const data = await res.json();
        setSettings(data);
        setDomain(data.domain || '');
        setEmail(data.letsencrypt_email || '');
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
        setCpuThreshold(data.notification_cpu_threshold || '2.0');
        setRamThreshold(data.notification_ram_threshold || '80');
      }
    } catch (e) {
      console.error('Failed to load settings:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchUpdateStatus = useCallback(async () => {
    try {
      const res = await apiFetch(`${API_URL}/update/status`);
      if (res.ok) setUpdateStatus(await res.json());
    } catch {
      /* ignore unreachable update check */
    }
  }, []);

  const fetchBackups = useCallback(async () => {
    setBackupsLoading(true);
    try {
      const res = await apiFetch(`${API_URL}/update/backups`);
      if (res.ok) setBackups(await res.json());
    } catch {
      /* ignore snapshot list error */
    } finally {
      setBackupsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) {
        fetchSettings();
        fetchUpdateStatus();
        fetchBackups();
      }
    });
    return () => {
      active = false;
    };
  }, [fetchSettings, fetchUpdateStatus, fetchBackups]);

  useEffect(() => {
    if (logsRef.current) logsRef.current.scrollTop = logsRef.current.scrollHeight;
  }, [sslLogs]);

  useEffect(() => {
    if (updateLogsRef.current) updateLogsRef.current.scrollTop = updateLogsRef.current.scrollHeight;
  }, [updateLogs]);

  useEffect(() => {
    if (rollbackLogsRef.current) rollbackLogsRef.current.scrollTop = rollbackLogsRef.current.scrollHeight;
  }, [rollbackLogs]);

  const saveNotifications = async (e) => {
    e.preventDefault();
    setNotifSaving(true);
    setNotifMsg(null);
    try {
      const res = await apiFetch(`${API_URL}/settings/notifications`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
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
        }),
      });
      if (res.ok) {
        setNotifMsg({ ok: true, text: 'Notification settings saved.' });
        fetchSettings();
      } else {
        const d = await res.json();
        setNotifMsg({ ok: false, text: d.error || 'Failed to save notification settings.' });
      }
    } catch {
      setNotifMsg({ ok: false, text: 'Request failed.' });
    } finally {
      setNotifSaving(false);
    }
  };

  const testSmtp = async () => {
    setTestingSmtp(true);
    setNotifMsg(null);
    try {
      const res = await apiFetch(`${API_URL}/settings/notifications/test-smtp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ host: smtpHost, port: smtpPort, user: smtpUser, pass: smtpPass, from: smtpFrom, to: smtpTo }),
      });
      if (res.ok) {
        setNotifMsg({ ok: true, text: 'Test SMTP email sent successfully!' });
      } else {
        const d = await res.json();
        setNotifMsg({ ok: false, text: `SMTP Test failed: ${d.error}` });
      }
    } catch {
      setNotifMsg({ ok: false, text: 'SMTP test request failed.' });
    } finally {
      setTestingSmtp(false);
    }
  };

  const testTelegram = async () => {
    setTestingTelegram(true);
    setNotifMsg(null);
    try {
      const res = await apiFetch(`${API_URL}/settings/notifications/test-telegram`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: telegramToken, chatId: telegramChatId }),
      });
      if (res.ok) {
        setNotifMsg({ ok: true, text: 'Test Telegram message sent successfully!' });
      } else {
        const d = await res.json();
        setNotifMsg({ ok: false, text: `Telegram Test failed: ${d.error}` });
      }
    } catch {
      setNotifMsg({ ok: false, text: 'Telegram test request failed.' });
    } finally {
      setTestingTelegram(false);
    }
  };

  const saveDomain = async (e) => {
    e.preventDefault();
    setDomainSaving(true);
    setDomainMsg(null);
    try {
      const res = await apiFetch(`${API_URL}/settings/domain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
      });
      if (res.ok) {
        const emailRes = await apiFetch(`${API_URL}/settings/email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email }),
        });
        if (emailRes.ok) {
          setDomainMsg({ ok: true, text: 'Domain & email saved.' });
          fetchSettings();
        } else {
          const d = await emailRes.json();
          setDomainMsg({ ok: false, text: d.error || 'Failed to save email' });
        }
      } else {
        const d = await res.json();
        setDomainMsg({ ok: false, text: d.error || 'Failed to save domain' });
      }
    } catch {
      setDomainMsg({ ok: false, text: 'Request failed.' });
    } finally {
      setDomainSaving(false);
    }
  };

  const runStreamEndpoint = async (url, bodyObj, setLogFn) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      ...(bodyObj ? { body: JSON.stringify(bodyObj) } : {}),
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      setLogFn((prev) => prev + decoder.decode(value));
    }
  };

  const enableSSL = async () => {
    setSslConfirmOpen(false);
    setSslLoading(true);
    setSslLogs('');
    try {
      await runStreamEndpoint(`${API_URL}/settings/ssl`, null, setSslLogs);
      fetchSettings();
    } catch (e) {
      setSslLogs((prev) => `${prev}\nError: ${e.message}`);
    } finally {
      setSslLoading(false);
    }
  };

  const applyUpdate = async () => {
    setUpdateConfirmOpen(false);
    setUpdateLoading(true);
    setUpdateLogs('');
    setUpdateLogsVisible(true);
    try {
      await runStreamEndpoint(`${API_URL}/update/apply`, null, setUpdateLogs);
      fetchUpdateStatus();
      fetchBackups();
      fetchSettings();
    } catch (e) {
      setUpdateLogs((prev) => `${prev}\nError: ${e.message}`);
    } finally {
      setUpdateLoading(false);
    }
  };

  const takeSnapshot = async () => {
    setSnapshotting(true);
    setSnapshotMsg(null);
    try {
      const res = await apiFetch(`${API_URL}/update/snapshot`, { method: 'POST' });
      const d = await res.json();
      if (res.ok) {
        setSnapshotMsg({ ok: true, text: `Snapshot saved: ${d.filename}` });
        fetchBackups();
      } else {
        setSnapshotMsg({ ok: false, text: d.error || 'Failed to create snapshot' });
      }
    } catch {
      setSnapshotMsg({ ok: false, text: 'Snapshot request failed.' });
    } finally {
      setSnapshotting(false);
    }
  };

  const confirmRollback = async () => {
    const filename = rollbackConfirmFile;
    if (!filename) return;
    setRollbackConfirmFile(null);
    setRollbackTarget(filename);
    setRollbackLogs('');
    try {
      await runStreamEndpoint(`${API_URL}/update/rollback`, { filename }, setRollbackLogs);
      fetchBackups();
    } catch (e) {
      setRollbackLogs((prev) => `${prev}\nError: ${e.message}`);
    } finally {
      setRollbackTarget(null);
    }
  };

  const formatBytes = (bytes) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 260, gap: 1.5 }}>
        <CircularProgress size={30} />
        <Typography variant="body2" color="text.secondary">Loading settings...</Typography>
      </Box>
    );
  }

  const sslEnabled = settings.ssl_enabled === 'true';
  const hasValidDomain = Boolean(settings.domain && settings.domain !== 'localhost');

  return (
    <Box sx={{ maxWidth: 1040 }}>
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          System Settings
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Deployment configuration, SSL certificates, alert channels, and snapshot recovery
        </Typography>
      </Box>

      {/* General Info */}
      <SettingSection icon={<InfoIcon color="primary" fontSize="small" />} title="General Information">
        <Grid container spacing={2}>
          <Grid size={{ xs: 6, sm: 4 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: 'uppercase', display: 'block' }}>
              App Version
            </Typography>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, color: 'primary.main', mt: 0.5 }}>
              v{settings.app_version || '0.7.3'}
            </Typography>
          </Grid>
          <Grid size={{ xs: 6, sm: 4 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: 'uppercase', display: 'block' }}>
              Active Domain
            </Typography>
            <Typography variant="subtitle1" sx={{ fontWeight: 600, mt: 0.5 }} noWrap>
              {settings.domain || 'Not configured'}
            </Typography>
          </Grid>
          <Grid size={{ xs: 12, sm: 4 }}>
            <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, textTransform: 'uppercase', display: 'block', mb: 0.5 }}>
              SSL Status
            </Typography>
            <StatusBadge ok={sslEnabled} label={sslEnabled ? 'HTTPS Enabled' : 'HTTP Only'} />
          </Grid>
        </Grid>
      </SettingSection>

      {/* Domain Config */}
      <SettingSection icon={<GlobeIcon color="primary" fontSize="small" />} title="Domain Configuration">
        <Box component="form" onSubmit={saveDomain}>
          <Grid container spacing={2} sx={{ mb: 2 }}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label="Public Domain"
                size="small"
                fullWidth
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="e.g. aegis.yourcompany.com"
                helperText="DNS A-record must point to this server before provisioning SSL."
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                label="Let's Encrypt Email"
                type="email"
                size="small"
                fullWidth
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@yourcompany.com"
              />
            </Grid>
          </Grid>
          {domainMsg && <Alert severity={domainMsg.ok ? 'success' : 'error'} sx={{ mb: 2 }}>{domainMsg.text}</Alert>}
          <Button type="submit" variant="contained" color="primary" disabled={domainSaving}>
            {domainSaving ? 'Saving...' : 'Save Domain Settings'}
          </Button>
        </Box>
      </SettingSection>

      {/* SSL Card */}
      <SettingSection icon={<ShieldIcon color={sslEnabled ? 'success' : 'warning'} fontSize="small" />} title="SSL / HTTPS Security">
        {sslEnabled ? (
          <Alert severity="success">
            HTTPS encryption is active for <strong>{settings.domain}</strong>.
          </Alert>
        ) : (
          <Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Enable automated HTTPS certificates via Let&apos;s Encrypt and Nginx.
            </Typography>
            {!hasValidDomain && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                Configure and save a valid public domain above before enabling SSL.
              </Alert>
            )}
            <Button variant="contained" color="success" onClick={() => setSslConfirmOpen(true)} disabled={sslLoading || !hasValidDomain}>
              {sslLoading ? 'Provisioning SSL...' : "Enable SSL (Let's Encrypt)"}
            </Button>
          </Box>
        )}
        {sslLogs && (
          <Box sx={{ mt: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, mb: 0.75, color: 'text.secondary' }}>
              <TerminalIcon fontSize="small" />
              <Typography variant="caption" sx={{ fontWeight: 600 }}>CERTBOT OUTPUT</Typography>
            </Box>
            <Paper ref={logsRef} sx={{ bgcolor: '#080a0d', p: 2, maxHeight: 260, overflowY: 'auto', borderRadius: 2 }}>
              <Typography component="pre" sx={{ color: '#34d399', fontFamily: "'JetBrains Mono', monospace", fontSize: '0.78rem', whiteSpace: 'pre-wrap', wordBreak: 'break-all', m: 0 }}>
                {sslLogs}
              </Typography>
            </Paper>
          </Box>
        )}
      </SettingSection>

      {/* Notification System */}
      <SettingSection icon={<NotificationsIcon color="primary" fontSize="small" />} title="Notification Channels">
        <Box component="form" onSubmit={saveNotifications}>
          <Grid container spacing={3}>
            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                <EmailIcon fontSize="small" color="primary" /> SMTP Email Alerts
              </Typography>
              <FormGroup sx={{ mb: 1.5 }}>
                <FormControlLabel
                  control={<Switch checked={smtpEnabled} onChange={(e) => setSmtpEnabled(e.target.checked)} />}
                  label="Enable Email Alerts"
                />
              </FormGroup>
              <Grid container spacing={1.5}>
                <Grid size={{ xs: 8 }}>
                  <TextField label="SMTP Host" size="small" fullWidth value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} disabled={!smtpEnabled} />
                </Grid>
                <Grid size={{ xs: 4 }}>
                  <TextField label="Port" size="small" fullWidth value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} disabled={!smtpEnabled} />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <TextField label="SMTP Username" size="small" fullWidth value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} disabled={!smtpEnabled} />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <TextField label="SMTP Password" type="password" size="small" fullWidth value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} disabled={!smtpEnabled} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField label="From Email" size="small" fullWidth value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} disabled={!smtpEnabled} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField label="Recipient Email" size="small" fullWidth value={smtpTo} onChange={(e) => setSmtpTo(e.target.value)} disabled={!smtpEnabled} />
                </Grid>
              </Grid>
              <Button variant="outlined" size="small" onClick={testSmtp} disabled={!smtpEnabled || testingSmtp} sx={{ mt: 1.5 }}>
                {testingSmtp ? 'Sending...' : 'Test SMTP'}
              </Button>
            </Grid>

            <Grid size={{ xs: 12, md: 6 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5, display: 'flex', alignItems: 'center', gap: 1 }}>
                <TelegramIcon fontSize="small" color="primary" /> Telegram Alerts
              </Typography>
              <FormGroup sx={{ mb: 1.5 }}>
                <FormControlLabel
                  control={<Switch checked={telegramEnabled} onChange={(e) => setTelegramEnabled(e.target.checked)} />}
                  label="Enable Telegram Alerts"
                />
              </FormGroup>
              <Grid container spacing={1.5}>
                <Grid size={{ xs: 12 }}>
                  <TextField label="Bot Token" type="password" size="small" fullWidth value={telegramToken} onChange={(e) => setTelegramToken(e.target.value)} disabled={!telegramEnabled} />
                </Grid>
                <Grid size={{ xs: 12 }}>
                  <TextField label="Chat ID" size="small" fullWidth value={telegramChatId} onChange={(e) => setTelegramChatId(e.target.value)} disabled={!telegramEnabled} helperText="Group or direct chat ID" />
                </Grid>
              </Grid>
              <Button variant="outlined" size="small" onClick={testTelegram} disabled={!telegramEnabled || testingTelegram} sx={{ mt: 1.5 }}>
                {testingTelegram ? 'Sending...' : 'Test Telegram Bot'}
              </Button>
            </Grid>

            <Grid size={{ xs: 12 }}>
              <Divider sx={{ mb: 2 }} />
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5 }}>
                Telemetry Alert Thresholds
              </Typography>
              <Grid container spacing={2}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField label="CPU Load Average (1m)" type="number" size="small" fullWidth inputProps={{ step: 0.1, min: 0.1 }} value={cpuThreshold} onChange={(e) => setCpuThreshold(e.target.value)} />
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <TextField label="RAM Usage Threshold (%)" type="number" size="small" fullWidth inputProps={{ min: 10, max: 100 }} value={ramThreshold} onChange={(e) => setRamThreshold(e.target.value)} />
                </Grid>
              </Grid>
            </Grid>
          </Grid>

          {notifMsg && <Alert severity={notifMsg.ok ? 'success' : 'error'} sx={{ mt: 2 }}>{notifMsg.text}</Alert>}
          <Box sx={{ mt: 2.5 }}>
            <Button type="submit" variant="contained" color="primary" disabled={notifSaving}>
              {notifSaving ? 'Saving...' : 'Save Notification Settings'}
            </Button>
          </Box>
        </Box>
      </SettingSection>

      {/* Updates & Recovery */}
      <SettingSection icon={<UpdateIcon color="primary" fontSize="small" />} title="System Updates &amp; Snapshots">
        <Grid container spacing={2} sx={{ mb: 2.5 }}>
          <Grid size={{ xs: 6, sm: 4 }}>
            <Paper sx={{ p: 1.75, textAlign: 'center', border: `1px solid ${theme.palette.divider}`, borderRadius: 2 }}>
              <Typography variant="caption" color="text.secondary" display="block">Local Version</Typography>
              <Typography variant="h6" sx={{ fontWeight: 700, color: 'primary.main' }}>
                v{updateStatus?.currentVersion || settings.app_version || '0.7.3'}
              </Typography>
              {updateStatus?.currentCommit && (
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                  {updateStatus.currentCommit.slice(0, 7)}
                </Typography>
              )}
            </Paper>
          </Grid>

          <Grid size={{ xs: 6, sm: 4 }}>
            <Paper sx={{ p: 1.75, textAlign: 'center', border: `1px solid ${theme.palette.divider}`, borderRadius: 2 }}>
              <Typography variant="caption" color="text.secondary" display="block">Latest Release</Typography>
              {updateStatus?.latestRelease ? (
                <>
                  <Typography variant="h6" sx={{ fontWeight: 700, color: updateStatus.updateAvailable ? 'primary.main' : 'success.main' }}>
                    v{updateStatus.latestRelease.version}
                  </Typography>
                  <Typography variant="caption" sx={{ color: updateStatus.updateAvailable ? 'primary.main' : 'success.main', fontWeight: 600 }}>
                    {updateStatus.updateAvailable ? 'Update Available' : 'Up to Date'}
                  </Typography>
                </>
              ) : (
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>Offline</Typography>
              )}
            </Paper>
          </Grid>

          <Grid size={{ xs: 12, sm: 4 }}>
            <Paper sx={{ p: 1.75, textAlign: 'center', border: `1px solid ${theme.palette.divider}`, borderRadius: 2 }}>
              <Typography variant="caption" color="text.secondary" display="block">DB Snapshots</Typography>
              <Typography variant="h6" sx={{ fontWeight: 700 }}>{backups.length}</Typography>
              <Typography variant="caption" color="text.secondary">Stored locally</Typography>
            </Paper>
          </Grid>
        </Grid>

        <Box sx={{ display: 'flex', gap: 1.5, mb: 2, flexWrap: 'wrap' }}>
          <Button variant="contained" color="primary" onClick={() => setUpdateConfirmOpen(true)} disabled={updateLoading}>
            {updateLoading ? 'Updating...' : updateStatus?.updateAvailable ? 'Apply System Update' : 'Rebuild Containers'}
          </Button>
          <Button variant="outlined" color="inherit" onClick={fetchUpdateStatus} startIcon={<RefreshIcon />}>
            Refresh Status
          </Button>
          <Button variant="outlined" color="success" onClick={takeSnapshot} disabled={snapshotting} startIcon={<BackupIcon />}>
            {snapshotting ? 'Saving...' : 'Take Snapshot'}
          </Button>
        </Box>

        {snapshotMsg && <Alert severity={snapshotMsg.ok ? 'success' : 'error'} sx={{ mb: 2 }}>{snapshotMsg.text}</Alert>}

        {updateLogsVisible && (
          <Paper ref={updateLogsRef} sx={{ bgcolor: '#080a0d', p: 2, mb: 2.5, maxHeight: 240, overflowY: 'auto', borderRadius: 2 }}>
            <Typography component="pre" sx={{ color: '#34d399', fontFamily: "'JetBrains Mono', monospace", fontSize: '0.78rem', whiteSpace: 'pre-wrap', wordBreak: 'break-all', m: 0 }}>
              {updateLogs || 'Waiting for stream output...'}
            </Typography>
          </Paper>
        )}

        <Divider sx={{ my: 2 }} />

        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
            Database Snapshots
          </Typography>
          <Button onClick={fetchBackups} size="small" startIcon={<RefreshIcon />}>
            Refresh
          </Button>
        </Box>

        {backupsLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', p: 2 }}>
            <CircularProgress size={24} />
          </Box>
        ) : backups.length === 0 ? (
          <Paper sx={{ p: 3, textAlign: 'center', border: `1px dashed ${theme.palette.divider}`, borderRadius: 2 }}>
            <Typography variant="body2" color="text.secondary">
              No snapshots saved yet. Click &quot;Take Snapshot&quot; above.
            </Typography>
          </Paper>
        ) : isMobile ? (
          <Stack spacing={1.25}>
            {backups.map((b) => (
              <Paper
                key={b.filename}
                sx={{
                  p: 1.5,
                  borderRadius: 2,
                  border: `1px solid ${theme.palette.divider}`,
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 1.5,
                }}
              >
                <Box sx={{ minWidth: 0 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                    <Chip label={b.label} size="small" color={b.label === 'pre-update' ? 'primary' : 'success'} />
                    <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                      {b.commit.slice(0, 7)}
                    </Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {new Date(b.createdAt).toLocaleString()} · {formatBytes(b.sizeBytes)}
                  </Typography>
                </Box>
                <Button
                  variant="outlined"
                  color="warning"
                  size="small"
                  onClick={() => setRollbackConfirmFile(b.filename)}
                  disabled={rollbackTarget === b.filename}
                >
                  {rollbackTarget === b.filename ? '...' : 'Restore'}
                </Button>
              </Paper>
            ))}
          </Stack>
        ) : (
          <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Label</TableCell>
                  <TableCell>Commit</TableCell>
                  <TableCell>Created</TableCell>
                  <TableCell>Size</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {backups.map((b) => (
                  <TableRow key={b.filename} hover>
                    <TableCell>
                      <Chip label={b.label} size="small" color={b.label === 'pre-update' ? 'primary' : b.label === 'pre-rollback' ? 'warning' : 'success'} />
                    </TableCell>
                    <TableCell sx={{ fontFamily: "'JetBrains Mono', monospace" }}>{b.commit.slice(0, 7)}</TableCell>
                    <TableCell>{new Date(b.createdAt).toLocaleString()}</TableCell>
                    <TableCell>{formatBytes(b.sizeBytes)}</TableCell>
                    <TableCell align="right">
                      <Button
                        variant="outlined"
                        color="warning"
                        size="small"
                        onClick={() => setRollbackConfirmFile(b.filename)}
                        disabled={rollbackTarget === b.filename}
                      >
                        {rollbackTarget === b.filename ? 'Rolling back...' : 'Restore'}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}

        {rollbackLogs && (
          <Paper ref={rollbackLogsRef} sx={{ bgcolor: '#080a0d', p: 2, mt: 2, maxHeight: 200, overflowY: 'auto', borderRadius: 2 }}>
            <Typography component="pre" sx={{ color: '#fbbf24', fontFamily: "'JetBrains Mono', monospace", fontSize: '0.78rem', whiteSpace: 'pre-wrap', wordBreak: 'break-all', m: 0 }}>
              {rollbackLogs}
            </Typography>
          </Paper>
        )}
      </SettingSection>

      {/* Dialogs */}
      <Dialog open={sslConfirmOpen} onClose={() => setSslConfirmOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Provision SSL Certificate</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Request a Let&apos;s Encrypt certificate for <strong>{settings.domain}</strong>? Make sure DNS points to this server.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setSslConfirmOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={enableSSL} variant="contained" color="success">Proceed</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={updateConfirmOpen} onClose={() => setUpdateConfirmOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Update AegisSight</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Create an automatic database snapshot and trigger container update?
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setUpdateConfirmOpen(false)} color="inherit">Cancel</Button>
          <Button onClick={applyUpdate} variant="contained" color="primary">Start Update</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(rollbackConfirmFile)} onClose={() => setRollbackConfirmFile(null)} fullWidth maxWidth="xs">
        <DialogTitle sx={{ fontWeight: 700 }}>Restore Database Snapshot</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary">
            Restore database from <strong>{rollbackConfirmFile}</strong>? A safety snapshot of the current database will be taken first.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setRollbackConfirmFile(null)} color="inherit">Cancel</Button>
          <Button onClick={confirmRollback} variant="contained" color="warning">Restore</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
