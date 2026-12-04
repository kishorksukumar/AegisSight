import React, { useEffect, useState, useCallback } from 'react';
import { apiFetch } from './api';
import { io } from 'socket.io-client';
import { formatDistanceToNow } from 'date-fns';
import {
  Box, Card, CardContent, Typography, Chip, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, CircularProgress,
  Paper, Grid, useTheme, useMediaQuery, Stack, Divider
} from '@mui/material';
import {
  EventNote as EventsIcon,
  Warning as OutageIcon,
  CheckCircle as ResolvedIcon
} from '@mui/icons-material';

function formatDuration(startTime, endTime) {
  if (!startTime) return 'N/A';
  const start = new Date(startTime + 'Z');
  const end = endTime ? new Date(endTime + 'Z') : new Date();
  const diffSeconds = Math.max(0, Math.floor((end - start) / 1000));

  if (diffSeconds < 60) return `${diffSeconds}s`;
  const mins = Math.floor(diffSeconds / 60);
  if (mins < 60) return `${mins}m ${diffSeconds % 60}s`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export default function Events() {
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));

  const fetchEvents = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const res = await apiFetch('/api/downtime');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data)) setEvents(data);
      }
    } catch (err) {
      console.error('Failed to fetch downtime events:', err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) fetchEvents();
    });
    const socket = io({ withCredentials: true });
    socket.on('dashboard:agents_updated', () => fetchEvents(true));
    return () => {
      active = false;
      socket.disconnect();
    };
  }, [fetchEvents]);

  if (loading) {
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: 260, gap: 1.5 }}>
        <CircularProgress size={30} />
        <Typography variant="body2" color="text.secondary">
          Loading system events...
        </Typography>
      </Box>
    );
  }

  const activeOutages = events.filter((e) => !e.end_time).length;
  const resolvedOutages = events.length - activeOutages;

  return (
    <Box>
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="h5" sx={{ fontWeight: 700 }}>
          System Outage Events
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Historical log of server connectivity interruptions, recovery timestamps, and outage durations.
        </Typography>
      </Box>

      {/* Summary KPI Row */}
      <Grid container spacing={2} sx={{ mb: 2.5 }}>
        <Grid size={{ xs: 6, sm: 4 }}>
          <Card>
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'block', mb: 0.5 }}>
                Active Outages
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 800, color: activeOutages > 0 ? 'error.main' : 'success.main' }}>
                {activeOutages}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid size={{ xs: 6, sm: 4 }}>
          <Card>
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'block', mb: 0.5 }}>
                Resolved
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 800, color: 'text.primary' }}>
                {resolvedOutages}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
        <Grid size={{ xs: 12, sm: 4 }}>
          <Card>
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'block', mb: 0.5 }}>
                Total Events
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 800, color: 'primary.main' }}>
                {events.length}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      <Card>
        <CardContent sx={{ p: { xs: 2, sm: 2.5 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
            <EventsIcon color="primary" fontSize="small" />
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              Server Connectivity &amp; Downtime Log
            </Typography>
          </Box>

          {events.length === 0 ? (
            <Box sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>
              <ResolvedIcon sx={{ fontSize: 36, color: 'success.main', mb: 1, opacity: 0.85 }} />
              <Typography variant="body1" sx={{ fontWeight: 600 }}>
                No outage events logged
              </Typography>
              <Typography variant="caption" color="text.secondary">
                All connected servers have maintained stable connectivity.
              </Typography>
            </Box>
          ) : isMobile ? (
            <Stack spacing={1.5}>
              {events.map((ev) => {
                const isActive = !ev.end_time;
                return (
                  <Paper
                    key={ev.id}
                    sx={{
                      p: 1.75,
                      borderRadius: 2.5,
                      border: `1px solid ${theme.palette.divider}`,
                      bgcolor: theme.palette.mode === 'dark' ? 'rgba(15,23,42,0.45)' : 'rgba(255,255,255,0.65)',
                    }}
                  >
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, mb: 1 }}>
                      <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                          {ev.agent_name || ev.agent_hostname || ev.agent_id}
                        </Typography>
                        <Typography variant="caption" sx={{ fontFamily: "'JetBrains Mono', monospace", color: 'text.secondary' }}>
                          {ev.agent_id}
                        </Typography>
                      </Box>
                      <Chip
                        icon={isActive ? <OutageIcon sx={{ fontSize: '14px !important' }} /> : <ResolvedIcon sx={{ fontSize: '14px !important' }} />}
                        label={isActive ? 'ACTIVE' : 'RESOLVED'}
                        color={isActive ? 'error' : 'success'}
                        size="small"
                        variant="outlined"
                      />
                    </Box>

                    <Divider sx={{ my: 1 }} />

                    <Grid container spacing={1}>
                      <Grid size={{ xs: 6 }}>
                        <Typography variant="caption" color="text.secondary" display="block">
                          Started
                        </Typography>
                        <Typography variant="caption" sx={{ fontWeight: 600 }}>
                          {formatDistanceToNow(new Date(ev.start_time + 'Z'), { addSuffix: true })}
                        </Typography>
                      </Grid>
                      <Grid size={{ xs: 6 }}>
                        <Typography variant="caption" color="text.secondary" display="block">
                          Duration
                        </Typography>
                        <Typography variant="caption" sx={{ fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>
                          {formatDuration(ev.start_time, ev.end_time)}
                        </Typography>
                      </Grid>
                      <Grid size={{ xs: 12 }}>
                        <Typography variant="caption" color="text.secondary" display="block">
                          Recovered
                        </Typography>
                        <Typography variant="caption" sx={{ fontWeight: 500 }}>
                          {ev.end_time ? new Date(ev.end_time + 'Z').toLocaleString() : 'Waiting for reconnection'}
                        </Typography>
                      </Grid>
                    </Grid>
                  </Paper>
                );
              })}
            </Stack>
          ) : (
            <TableContainer component={Paper} elevation={0} sx={{ bgcolor: 'transparent' }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Server Name &amp; ID</TableCell>
                    <TableCell>Status</TableCell>
                    <TableCell>Downtime Started</TableCell>
                    <TableCell>Recovered At</TableCell>
                    <TableCell>Duration</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {events.map((ev) => {
                    const isActive = !ev.end_time;
                    return (
                      <TableRow key={ev.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            {ev.agent_name || ev.agent_hostname || ev.agent_id}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: "'JetBrains Mono', monospace" }}>
                            {ev.agent_id}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip
                            icon={isActive ? <OutageIcon sx={{ fontSize: '14px !important' }} /> : <ResolvedIcon sx={{ fontSize: '14px !important' }} />}
                            label={isActive ? 'ACTIVE OUTAGE' : 'RESOLVED'}
                            color={isActive ? 'error' : 'success'}
                            size="small"
                            variant="outlined"
                          />
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">{new Date(ev.start_time + 'Z').toLocaleString()}</Typography>
                          <Typography variant="caption" color="text.secondary">
                            {formatDistanceToNow(new Date(ev.start_time + 'Z'), { addSuffix: true })}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          {ev.end_time ? (
                            <>
                              <Typography variant="body2">{new Date(ev.end_time + 'Z').toLocaleString()}</Typography>
                              <Typography variant="caption" color="text.secondary">
                                {formatDistanceToNow(new Date(ev.end_time + 'Z'), { addSuffix: true })}
                              </Typography>
                            </>
                          ) : (
                            <Typography variant="body2" color="error.main" sx={{ fontWeight: 600 }}>
                              Waiting for connection...
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell>
                          <Chip
                            label={formatDuration(ev.start_time, ev.end_time)}
                            size="small"
                            variant="outlined"
                            sx={{ fontFamily: "'JetBrains Mono', monospace" }}
                          />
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
    </Box>
  );
}
