export const COLORS = {
  // Outdoor Cartographic surfaces (warm basalt / charcoal)
  bgPrimary: '#121412',
  bgSecondary: '#1A1D1B',
  bgSegmentTrack: 'rgba(255, 255, 255, 0.06)',
  bgSegmentActive: '#2C312D',

  // Hairlines & borders
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.15)',

  // Typography
  textPrimary: '#F3F4F1',
  textSecondary: '#B3B8B2',
  textMuted: '#7E847E',

  // Primary accent (Forest Moss / Pine Sage)
  accent: '#3D7A52',
  accentLight: '#63A676',
  accentSoft: 'rgba(61, 122, 82, 0.18)',

  // Map routes & markers (Warm Trail Terracotta + Moss Saved)
  route: '#E3643B',
  routeCasingDark: 'rgba(12, 14, 13, 0.88)',
  routeCasingLight: 'rgba(255, 255, 255, 0.92)',
  routeOutline: 'rgba(227, 100, 59, 0.18)',
  routeSparkline: 'rgba(227, 100, 59, 0.78)',

  routeSaved: '#4E9465',
  routeSavedOutline: 'rgba(78, 148, 101, 0.18)',
  routeSavedSparkline: 'rgba(78, 148, 101, 0.78)',

  markerWaypoint: '#E5A037',

  // Warsaw Metro M1 / M2 (official Warsaw Metro colors)
  metroM1: '#0052A5',
  metroM2: '#D52B1E',
  metroM1Soft: 'rgba(0, 82, 165, 0.18)',
  metroM2Soft: 'rgba(213, 43, 30, 0.18)',

  // Waterfront / Riverside accent (Natural River Slate Blue)
  water: '#5BA4C9',
  waterSoft: 'rgba(91, 164, 201, 0.16)',

  // Semantic status
  error: '#D65A52',
  errorBg: 'rgba(214, 90, 82, 0.14)',
  success: '#4E9465',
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
