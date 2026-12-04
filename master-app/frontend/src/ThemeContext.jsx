import React, { useMemo, useState } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import { ThemeModeContext } from './themeModeContext';

export const ThemeContextProvider = ({ children }) => {
  const [mode, setMode] = useState(() => localStorage.getItem('theme_mode') || 'system');
  const prefersDarkMode = useMediaQuery('(prefers-color-scheme: dark)');

  const resolvedMode = useMemo(() => {
    if (mode === 'system') return prefersDarkMode ? 'dark' : 'light';
    return mode === 'light' ? 'light' : 'dark';
  }, [mode, prefersDarkMode]);

  const contextValue = useMemo(
    () => ({
      mode,
      resolvedMode,
      setThemeMode: (newMode) => {
        localStorage.setItem('theme_mode', newMode);
        setMode(newMode);
      },
      toggleColorMode: () => {
        const next = resolvedMode === 'dark' ? 'light' : 'dark';
        localStorage.setItem('theme_mode', next);
        setMode(next);
      },
    }),
    [mode, resolvedMode]
  );

  const theme = useMemo(() => {
    const isDark = resolvedMode === 'dark';

    const surfaceBg = isDark ? 'rgba(17, 25, 40, 0.72)' : 'rgba(255, 255, 255, 0.78)';
    const surfaceElevatedBg = isDark ? 'rgba(23, 33, 52, 0.88)' : 'rgba(255, 255, 255, 0.94)';
    const borderHairline = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.09)';
    const accentGlow = isDark ? 'rgba(56, 189, 248, 0.16)' : 'rgba(14, 165, 233, 0.14)';

    return createTheme({
      palette: {
        mode: resolvedMode,
        primary: {
          main: isDark ? '#38bdf8' : '#0284c7',
          light: '#7dd3fc',
          dark: '#0369a1',
        },
        secondary: {
          main: isDark ? '#2dd4bf' : '#0d9488',
        },
        success: {
          main: isDark ? '#34d399' : '#059669',
        },
        warning: {
          main: isDark ? '#fbbf24' : '#d97706',
        },
        error: {
          main: isDark ? '#fb7185' : '#e11d48',
        },
        background: {
          default: isDark ? '#070b14' : '#f1f5f9',
          paper: surfaceBg,
        },
        text: {
          primary: isDark ? '#f1f5f9' : '#0f172a',
          secondary: isDark ? '#94a3b8' : '#475569',
        },
        divider: borderHairline,
      },
      shape: {
        borderRadius: 12,
      },
      typography: {
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        fontSize: 13.5,
        h4: {
          fontFamily: "'Outfit', sans-serif",
          fontWeight: 700,
          letterSpacing: '-0.02em',
        },
        h5: {
          fontFamily: "'Outfit', sans-serif",
          fontWeight: 700,
          letterSpacing: '-0.02em',
        },
        h6: {
          fontFamily: "'Outfit', sans-serif",
          fontWeight: 700,
          letterSpacing: '-0.015em',
        },
        button: {
          textTransform: 'none',
          fontWeight: 600,
        },
      },
      components: {
        MuiCssBaseline: {
          styleOverrides: {
            body: {
              backgroundColor: isDark ? '#070b14' : '#f1f5f9',
              backgroundImage: isDark
                ? 'radial-gradient(900px 420px at 8% -10%, rgba(56, 189, 248, 0.14), transparent 60%), radial-gradient(700px 380px at 95% 0%, rgba(45, 212, 191, 0.11), transparent 60%)'
                : 'radial-gradient(900px 420px at 8% -10%, rgba(14, 165, 233, 0.12), transparent 60%), radial-gradient(700px 380px at 95% 0%, rgba(20, 184, 166, 0.09), transparent 60%)',
              backgroundAttachment: 'fixed',
            },
          },
        },
        MuiCard: {
          defaultProps: {
            elevation: 0,
          },
          styleOverrides: {
            root: {
              backgroundColor: surfaceBg,
              backdropFilter: 'blur(16px) saturate(150%)',
              WebkitBackdropFilter: 'blur(16px) saturate(150%)',
              border: `1px solid ${borderHairline}`,
              borderRadius: 14,
              boxShadow: isDark
                ? '0 8px 30px -12px rgba(2, 6, 23, 0.65), inset 0 1px 0 0 rgba(255, 255, 255, 0.06)'
                : '0 8px 28px -12px rgba(15, 23, 42, 0.08), inset 0 1px 0 0 rgba(255, 255, 255, 0.85)',
              transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
            },
          },
        },
        MuiPaper: {
          defaultProps: {
            elevation: 0,
          },
          styleOverrides: {
            root: {
              backgroundImage: 'none',
            },
          },
        },
        MuiDialog: {
          styleOverrides: {
            paper: {
              backgroundColor: surfaceElevatedBg,
              backdropFilter: 'blur(20px) saturate(170%)',
              WebkitBackdropFilter: 'blur(20px) saturate(170%)',
              border: `1px solid ${borderHairline}`,
              borderRadius: 16,
              boxShadow: isDark
                ? '0 24px 60px rgba(0, 0, 0, 0.7)'
                : '0 24px 60px rgba(15, 23, 42, 0.16)',
            },
          },
        },
        MuiDrawer: {
          styleOverrides: {
            paper: {
              backgroundColor: isDark ? 'rgba(11, 17, 30, 0.86)' : 'rgba(255, 255, 255, 0.86)',
              backdropFilter: 'blur(20px) saturate(160%)',
              WebkitBackdropFilter: 'blur(20px) saturate(160%)',
              borderRight: `1px solid ${borderHairline}`,
            },
          },
        },
        MuiAppBar: {
          styleOverrides: {
            root: {
              backgroundColor: isDark ? 'rgba(11, 17, 30, 0.78)' : 'rgba(255, 255, 255, 0.8)',
              backdropFilter: 'blur(18px) saturate(160%)',
              WebkitBackdropFilter: 'blur(18px) saturate(160%)',
              borderBottom: `1px solid ${borderHairline}`,
              color: isDark ? '#f1f5f9' : '#0f172a',
              boxShadow: 'none',
            },
          },
        },
        MuiTableCell: {
          styleOverrides: {
            root: {
              padding: '9px 10px',
              borderBottom: `1px solid ${borderHairline}`,
              fontSize: '0.84rem',
            },
            head: {
              fontWeight: 600,
              fontSize: '0.75rem',
              textTransform: 'uppercase',
              letterSpacing: '0.04em',
              paddingTop: 10,
              paddingBottom: 10,
              color: isDark ? '#94a3b8' : '#475569',
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.35)' : 'rgba(241, 245, 249, 0.7)',
            },
          },
        },
        MuiChip: {
          styleOverrides: {
            root: {
              borderRadius: 8,
              fontWeight: 600,
              fontSize: '0.73rem',
              height: 24,
            },
          },
        },
        MuiButton: {
          styleOverrides: {
            root: {
              borderRadius: 10,
              fontWeight: 600,
              paddingLeft: 14,
              paddingRight: 14,
            },
            containedPrimary: {
              boxShadow: `0 4px 14px 0 ${accentGlow}`,
              '&:hover': {
                boxShadow: `0 6px 20px 0 ${accentGlow}`,
              },
            },
          },
        },
        MuiOutlinedInput: {
          styleOverrides: {
            root: {
              borderRadius: 10,
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.45)' : 'rgba(255, 255, 255, 0.65)',
            },
          },
        },
      },
    });
  }, [resolvedMode]);

  return (
    <ThemeModeContext.Provider value={contextValue}>
      <ThemeProvider theme={theme}>{children}</ThemeProvider>
    </ThemeModeContext.Provider>
  );
};
