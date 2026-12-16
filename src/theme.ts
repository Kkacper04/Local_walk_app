export const COLORS = {
  // Outdoor Cartographic surfaces
  bgPrimary: '#111312',
  bgSecondary: '#191C1A',
  bgPanel: '#191C1A',
  bgPanelBorder: 'rgba(255, 255, 255, 0.08)',
  bgCard: '#222623',
  bgSegmentTrack: 'rgba(255, 255, 255, 0.06)',
  bgSegmentActive: '#2D322F',

  // Hairlines & borders
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.15)',

  // Typography
  textPrimary: '#F4F5F3',
  textSecondary: '#B5BBB6',
  textMuted: '#7E8580',

  // Primary accent (Alpine Emerald)
  accent: '#1E9E68',
  accentLight: '#34C786',
  accentDark: '#178054',
  accentSoft: 'rgba(30, 158, 104, 0.15)',
  accentGlow: 'rgba(30, 158, 104, 0.15)',

  // Map routes & markers (Trail Coral / Terracotta + Saved Emerald)
  route: '#EF5B35',
  routePrimary: '#EF5B35',
  routeCasing: 'rgba(12, 14, 13, 0.88)',
  routeCasingDark: 'rgba(12, 14, 13, 0.88)',
  routeCasingLight: 'rgba(255, 255, 255, 0.92)',
  routeOutline: 'rgba(239, 91, 53, 0.18)',

  routeSaved: '#22B573',
  routeSavedCasing: 'rgba(12, 14, 13, 0.88)',
  routeSavedOutline: 'rgba(34, 181, 115, 0.16)',

  markerStart: '#EF5B35',
  markerWaypoint: '#F59E0B',

  // Warsaw Metro M1 / M2
  metroM1: '#0052A5',
  metroM2: '#D52B1E',
  metroM1Soft: 'rgba(0, 82, 165, 0.18)',
  metroM2Soft: 'rgba(213, 43, 30, 0.18)',

  // Waterfront / Riverside accent
  water: '#38BDF8',
  waterSoft: 'rgba(56, 189, 248, 0.14)',

  // Semantic status
  error: '#E5534B',
  errorBg: 'rgba(229, 83, 75, 0.12)',
  danger: '#E5534B',
  success: '#22B573',
  green: '#22B573',

  // Backward-compatible segmented control aliases
  dirActive: '#2D322F',
  dirInactive: 'transparent',
  dirText: '#F4F5F3',
  dirTextInactive: '#B5BBB6',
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
  sm: 8,
  md: 12,
  lg: 14,
  xl: 22,
  pill: 999,
} as const;
