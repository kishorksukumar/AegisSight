import { createContext, useContext } from 'react';

export const ThemeModeContext = createContext({
  mode: 'system',
  resolvedMode: 'dark',
  toggleColorMode: () => {},
  setThemeMode: () => {},
});

export function useThemeMode() {
  return useContext(ThemeModeContext);
}
