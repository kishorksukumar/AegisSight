import React, { useState, useEffect, useCallback } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, Link, useLocation } from 'react-router-dom';
import {
  Box, Drawer, AppBar, Toolbar, Typography, List, ListItem, ListItemButton,
  ListItemIcon, ListItemText, Button, IconButton, Tooltip, Chip,
  CircularProgress, Menu, MenuItem, useTheme, useMediaQuery
} from '@mui/material';
import {
  Dashboard as DashboardIcon,
  Dns as ServerIcon,
  Storage as StorageIcon,
  People as PeopleIcon,
  Settings as SettingsIcon,
  Logout as LogoutIcon,
  Security as SecurityIcon,
  LightMode as LightIcon,
  DarkMode as DarkIcon,
  SettingsBrightness as AutoIcon,
  EventNote as EventsIcon,
  NotificationsActive as NotificationsIcon,
  Menu as MenuIcon
} from '@mui/icons-material';
import Dashboard from './Dashboard';
import Agents from './Agents';
import AgentDetails from './AgentDetails';
import Destinations from './Destinations';
import Users from './Users';
import Notifications from './Notifications';
import Settings from './Settings';
import Events from './Events';
import Login from './Login';
import { useThemeMode } from './themeModeContext';
import { apiFetch } from './api';

const DRAWER_WIDTH = 240;

const NAV_ITEMS = [
  { text: 'Dashboard', icon: <DashboardIcon fontSize="small" />, path: '/' },
  { text: 'Server Agents', icon: <ServerIcon fontSize="small" />, path: '/agents' },
  { text: 'Outage Events', icon: <EventsIcon fontSize="small" />, path: '/events' },
  { text: 'Destinations', icon: <StorageIcon fontSize="small" />, path: '/destinations' },
  { text: 'Notifications', icon: <NotificationsIcon fontSize="small" />, path: '/notifications' },
  { text: 'Users', icon: <PeopleIcon fontSize="small" />, path: '/users' },
  { text: 'Settings', icon: <SettingsIcon fontSize="small" />, path: '/settings' },
];

function getPageTitle(pathname) {
  if (pathname === '/') return 'Overview';
  if (pathname.startsWith('/agents/')) return 'Server Telemetry';
  if (pathname.startsWith('/agents')) return 'Server Agents';
  if (pathname.startsWith('/events')) return 'System Outage Events';
  if (pathname.startsWith('/destinations')) return 'Storage Destinations';
  if (pathname.startsWith('/notifications')) return 'Notifications & Alerting';
  if (pathname.startsWith('/users')) return 'User Management';
  if (pathname.startsWith('/settings')) return 'System Settings';
  return 'AegisSight';
}

function AppShell({ onLogout, currentUser }) {
  const location = useLocation();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down('md'));
  const { mode, resolvedMode, setThemeMode, toggleColorMode } = useThemeMode();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [anchorEl, setAnchorEl] = useState(null);

  const pageTitle = getPageTitle(location.pathname);

  const drawerContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Brand Header */}
      <Box
        sx={{
          px: 2.25,
          py: 2,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: `1px solid ${theme.palette.divider}`,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          <Box
            sx={{
              width: 34,
              height: 34,
              borderRadius: '10px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, rgba(56,189,248,0.22), rgba(45,212,191,0.18))',
              border: `1px solid ${theme.palette.primary.main}44`,
            }}
          >
            <SecurityIcon sx={{ color: 'primary.main', fontSize: 20 }} />
          </Box>
          <Box>
            <Typography
              variant="subtitle1"
              sx={{
                fontFamily: "'Outfit', sans-serif",
                fontWeight: 800,
                lineHeight: 1.1,
                letterSpacing: '-0.02em',
              }}
            >
              AegisSight
            </Typography>
            <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.7rem' }}>
              Backup Control
            </Typography>
          </Box>
        </Box>
        <Chip label="v0.8.0" size="small" color="primary" variant="outlined" sx={{ height: 20, fontSize: '0.68rem' }} />
      </Box>

      {/* Nav Links */}
      <Box sx={{ px: 1.5, py: 2, flexGrow: 1, overflowY: 'auto' }}>
        <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {NAV_ITEMS.map((item) => {
            const isActive =
              item.path === '/'
                ? location.pathname === '/'
                : location.pathname.startsWith(item.path);

            return (
              <ListItem key={item.text} disablePadding>
                <ListItemButton
                  component={Link}
                  to={item.path}
                  onClick={() => isMobile && setMobileOpen(false)}
                  sx={{
                    borderRadius: '10px',
                    py: 1,
                    px: 1.5,
                    bgcolor: isActive
                      ? resolvedMode === 'dark'
                        ? 'rgba(56, 189, 248, 0.14)'
                        : 'rgba(2, 132, 199, 0.1)'
                      : 'transparent',
                    color: isActive ? 'primary.main' : 'text.secondary',
                    border: isActive ? `1px solid ${theme.palette.primary.main}33` : '1px solid transparent',
                    '&:hover': {
                      bgcolor: resolvedMode === 'dark'
                        ? 'rgba(255, 255, 255, 0.05)'
                        : 'rgba(15, 23, 42, 0.04)',
                      color: isActive ? 'primary.main' : 'text.primary',
                    },
                  }}
                >
                  <ListItemIcon sx={{ color: 'inherit', minWidth: 34 }}>{item.icon}</ListItemIcon>
                  <ListItemText
                    primary={item.text}
                    primaryTypographyProps={{
                      fontSize: '0.86rem',
                      fontWeight: isActive ? 700 : 500,
                    }}
                  />
                </ListItemButton>
              </ListItem>
            );
          })}
        </List>
      </Box>

      {/* Bottom Controls */}
      <Box sx={{ p: 1.75, borderTop: `1px solid ${theme.palette.divider}` }}>
        {currentUser && (
          <Box
            sx={{
              mb: 1.25,
              px: 1.25,
              py: 0.9,
              borderRadius: '10px',
              bgcolor: resolvedMode === 'dark' ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)',
              border: `1px solid ${theme.palette.divider}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="caption" sx={{ fontWeight: 700, display: 'block' }} noWrap>
                {currentUser.username}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.68rem', textTransform: 'capitalize' }}>
                {currentUser.role || 'admin'}
              </Typography>
            </Box>
            <Chip label="Active" size="small" color="success" variant="outlined" sx={{ height: 20, fontSize: '0.65rem' }} />
          </Box>
        )}

        <Button
          fullWidth
          variant="outlined"
          color="error"
          size="small"
          startIcon={<LogoutIcon fontSize="small" />}
          onClick={onLogout}
          sx={{
            justifyContent: 'center',
            py: 0.8,
            borderColor: 'rgba(244, 63, 94, 0.35)',
          }}
        >
          Sign Out
        </Button>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh', width: '100%', overflowX: 'hidden' }}>
      {/* Mobile Temporary Drawer */}
      <Drawer
        variant="temporary"
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        ModalProps={{ keepMounted: true }}
        sx={{
          display: { xs: 'block', md: 'none' },
          '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
        }}
      >
        {drawerContent}
      </Drawer>

      {/* Desktop Permanent Drawer */}
      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: 'none', md: 'block' },
          width: DRAWER_WIDTH,
          flexShrink: 0,
          '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box' },
        }}
      >
        {drawerContent}
      </Drawer>

      {/* Main Layout */}
      <Box sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
        <AppBar position="sticky" color="transparent">
          <Toolbar sx={{ minHeight: { xs: 56, sm: 60 }, px: { xs: 1.5, sm: 2.5 }, gap: 1 }}>
            <IconButton
              aria-label="Open navigation menu"
              edge="start"
              onClick={() => setMobileOpen(true)}
              sx={{ display: { md: 'none' }, color: 'text.primary' }}
            >
              <MenuIcon />
            </IconButton>

            <Typography
              variant="h6"
              noWrap
              sx={{
                flexGrow: 1,
                fontSize: { xs: '1rem', sm: '1.125rem' },
                fontWeight: 700,
              }}
            >
              {pageTitle}
            </Typography>

            <Tooltip title={`Switch to ${resolvedMode === 'dark' ? 'Light' : 'Dark'} mode`} disableFocusListener>
              <IconButton
                aria-label="Toggle light/dark mode"
                size="small"
                onClick={toggleColorMode}
                sx={{
                  border: `1px solid ${theme.palette.divider}`,
                  borderRadius: '10px',
                  p: 0.9,
                  color: 'text.primary',
                }}
              >
                {resolvedMode === 'dark' ? <LightIcon fontSize="small" /> : <DarkIcon fontSize="small" />}
              </IconButton>
            </Tooltip>

            <Tooltip title="Theme preference (Light / Dark / System)">
              <Button
                size="small"
                variant="outlined"
                onClick={(e) => setAnchorEl(e.currentTarget)}
                startIcon={
                  mode === 'light' ? (
                    <LightIcon fontSize="small" />
                  ) : mode === 'dark' ? (
                    <DarkIcon fontSize="small" />
                  ) : (
                    <AutoIcon fontSize="small" />
                  )
                }
                sx={{
                  display: { xs: 'none', sm: 'inline-flex' },
                  borderColor: theme.palette.divider,
                  color: 'text.primary',
                  py: 0.55,
                  textTransform: 'capitalize',
                }}
              >
                {mode}
              </Button>
            </Tooltip>

            <Menu
              anchorEl={anchorEl}
              open={Boolean(anchorEl)}
              onClose={() => setAnchorEl(null)}
              PaperProps={{
                sx: {
                  border: `1px solid ${theme.palette.divider}`,
                  borderRadius: 2,
                  minWidth: 140,
                },
              }}
            >
              <MenuItem
                selected={mode === 'light'}
                onClick={() => { setThemeMode('light'); setAnchorEl(null); }}
              >
                <ListItemIcon><LightIcon fontSize="small" /></ListItemIcon>
                <ListItemText>Light</ListItemText>
              </MenuItem>
              <MenuItem
                selected={mode === 'dark'}
                onClick={() => { setThemeMode('dark'); setAnchorEl(null); }}
              >
                <ListItemIcon><DarkIcon fontSize="small" /></ListItemIcon>
                <ListItemText>Dark</ListItemText>
              </MenuItem>
              <MenuItem
                selected={mode === 'system'}
                onClick={() => { setThemeMode('system'); setAnchorEl(null); }}
              >
                <ListItemIcon><AutoIcon fontSize="small" /></ListItemIcon>
                <ListItemText>System</ListItemText>
              </MenuItem>
            </Menu>
          </Toolbar>
        </AppBar>

        <Box
          component="main"
          sx={{
            flexGrow: 1,
            p: { xs: 1.5, sm: 2.5, lg: 3 },
            width: '100%',
            maxWidth: '1440px',
            mx: 'auto',
          }}
        >
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/agents" element={<Agents />} />
            <Route path="/agents/:id" element={<AgentDetails />} />
            <Route path="/events" element={<Events />} />
            <Route path="/destinations" element={<Destinations />} />
            <Route path="/notifications" element={<Notifications />} />
            <Route path="/users" element={<Users />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Box>
      </Box>
    </Box>
  );
}

export default function App() {
  const [authChecking, setAuthChecking] = useState(true);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [currentUser, setCurrentUser] = useState(null);

  const syncTimezone = useCallback(async () => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (!tz || sessionStorage.getItem('aegissight_tz_synced') === tz) return;
      const res = await apiFetch('/api/settings/timezone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timezone: tz }),
      });
      if (res.ok) {
        sessionStorage.setItem('aegissight_tz_synced', tz);
      }
    } catch {
      /* non-critical timezone sync failure */
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    const verifySession = async () => {
      try {
        const res = await apiFetch('/api/me');
        if (mounted && res.ok) {
          const user = await res.json();
          setCurrentUser(user);
          setIsLoggedIn(true);
          localStorage.setItem('aegissight_loggedIn', 'true');
          syncTimezone();
        } else if (mounted) {
          localStorage.removeItem('aegissight_loggedIn');
          setCurrentUser(null);
          setIsLoggedIn(false);
        }
      } catch {
        if (mounted) {
          setIsLoggedIn(false);
          setCurrentUser(null);
        }
      } finally {
        if (mounted) setAuthChecking(false);
      }
    };

    verifySession();

    const handleStorageChange = () => {
      const hasLogin = !!localStorage.getItem('aegissight_loggedIn');
      setIsLoggedIn(hasLogin);
      if (!hasLogin) setCurrentUser(null);
    };
    window.addEventListener('storage', handleStorageChange);
    return () => {
      mounted = false;
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [syncTimezone]);

  const handleLogin = (userPayload) => {
    localStorage.setItem('aegissight_loggedIn', 'true');
    setCurrentUser(userPayload && typeof userPayload === 'object' ? userPayload : null);
    setIsLoggedIn(true);
    syncTimezone();
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'include' });
    } catch {
      /* clear local session regardless */
    }
    localStorage.removeItem('aegissight_loggedIn');
    setIsLoggedIn(false);
    setCurrentUser(null);
  };

  if (authChecking) {
    return (
      <Box
        sx={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 1.5,
        }}
      >
        <CircularProgress size={32} />
        <Typography variant="body2" color="text.secondary">
          Verifying session...
        </Typography>
      </Box>
    );
  }

  return (
    <Router>
      {isLoggedIn ? (
        <AppShell onLogout={handleLogout} currentUser={currentUser} />
      ) : (
        <Routes>
          <Route path="*" element={<Login onLogin={handleLogin} />} />
        </Routes>
      )}
    </Router>
  );
}
