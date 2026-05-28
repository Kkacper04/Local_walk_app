
export const COLORS = {
  bgPrimary: '#09090B',
  bgSecondary: '#18181B',
  bgPanel: '#18181B',
  bgPanelBorder: '#27272A',

  accent: '#6366F1',
  accentLight: '#818CF8',
  accentDark: '#4F46E5',
  accentGlow: 'rgba(99, 102, 241, 0.08)',

  routePrimary: '#6366F1',
  routeOutline: 'rgba(99, 102, 241, 0.15)',

  routeSaved: '#2DD4BF',
  routeSavedOutline: 'rgba(45, 212, 191, 0.12)',

  markerStart: '#EF4444',
  markerWaypoint: '#F59E0B',

  textPrimary: '#FFFFFF',
  textSecondary: '#A1A1AA',
  textMuted: '#71717A',

  error: '#EF4444',
  errorBg: 'rgba(239, 68, 68, 0.1)',
  success: '#10B981',

  dirActive: '#6366F1',
  dirInactive: '#27272A',
  dirText: '#FFFFFF',
  dirTextInactive: '#71717A',
} as const;

export const FONTS = {
  regular: { fontWeight: '400' as const },
  medium: { fontWeight: '500' as const },
  semibold: { fontWeight: '600' as const },
  bold: { fontWeight: '700' as const },
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const RADIUS = {
  sm: 6,
  md: 10,
  lg: 14,
  xl: 18,
  pill: 999,
} as const;
