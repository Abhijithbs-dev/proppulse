/**
 * PropPulse Design System Tokens — Midnight Archive / Editorial Folio & Ivory Ledger
 * Deep Wine Folio chrome & primary actions (#35151F / #1B090F) paired with
 * Warm Ivory Ledger surfaces (#F3EBDD / #FAF5EC) and Burnished Brass rules (#B99A63 / #735728).
 * Typography: Baskervville (editorial serif headings) + Hanken Grotesk (UI sans) + JetBrains Mono
 */

export type ThemeMode = 'light' | 'dark';

export const PropPulseColorsLight = {
  // Warm Ivory Ledger Canvas & Surfaces
  bgCanvas: '#F3EBDD',
  bgRail: '#35151F',
  bgRailDeep: '#1B090F',
  bgRailHover: '#461E2B',
  bgSurfaceOuter: 'rgba(243, 235, 221, 0.78)',
  bgSurface: 'rgba(250, 245, 236, 0.94)',
  bgSurfaceElevated: '#E7DCC8',
  bgInput: '#FAF5EC',

  // Burnished Brass & Archival Hairline Borders
  borderSubtle: 'rgba(115, 87, 40, 0.22)',
  borderDefault: 'rgba(115, 87, 40, 0.36)',
  borderFocus: '#8C6D38',
  borderBrassOnWine: 'rgba(185, 154, 99, 0.28)',

  // Deep Wine Inks for High Contrast on Ivory
  textPrimary: '#220C13',
  textSecondary: '#35151F',
  textMuted: '#5A3340',
  textPlaceholder: '#724E59',
  textInverse: '#F3EBDD',
  textOnWineMuted: '#E7DCC8',

  // Burnished Brass & Deep Wine Accents
  accent: '#735728',
  accentBrass: '#B99A63',
  accentBrassLight: '#D2B682',
  accentSolid: '#35151F',
  accentSubtle: 'rgba(185, 154, 99, 0.16)',
  accentBorder: 'rgba(115, 87, 40, 0.42)',

  // Archival Semantic Washes + Ink Text
  success: '#276749',
  successSubtle: '#E3EFE8',
  successText: '#276749',

  warning: '#8C6D38',
  warningSubtle: '#F6EBD6',
  warningText: '#735728',

  danger: '#9E1C28',
  dangerSolid: '#9E1C28',
  dangerSubtle: '#F8E3E2',
  dangerText: '#9E1C28',
} as const;

export const PropPulseColorsDark = {
  bgCanvas: '#1B090F',
  bgRail: '#15070B',
  bgRailDeep: '#100508',
  bgRailHover: '#35151F',
  bgSurfaceOuter: 'rgba(53, 21, 31, 0.72)',
  bgSurface: '#220C13',
  bgSurfaceElevated: '#35151F',
  bgInput: '#2B1019',

  borderSubtle: 'rgba(185, 154, 99, 0.2)',
  borderDefault: 'rgba(185, 154, 99, 0.34)',
  borderFocus: '#D2B682',
  borderBrassOnWine: 'rgba(185, 154, 99, 0.32)',

  textPrimary: '#F3EBDD',
  textSecondary: '#E7DCC8',
  textMuted: '#D6C6AC',
  textPlaceholder: '#B99A63',
  textInverse: '#1B090F',
  textOnWineMuted: '#E7DCC8',

  accent: '#D2B682',
  accentBrass: '#B99A63',
  accentBrassLight: '#D2B682',
  accentSolid: '#B99A63',
  accentSubtle: 'rgba(185, 154, 99, 0.16)',
  accentBorder: 'rgba(210, 182, 130, 0.4)',

  success: '#48BB78',
  successSubtle: 'rgba(39, 103, 73, 0.25)',
  successText: '#9AE6B4',

  warning: '#D2B682',
  warningSubtle: 'rgba(185, 154, 99, 0.2)',
  warningText: '#F3EBDD',

  danger: '#E53E3E',
  dangerSolid: '#9E1C28',
  dangerSubtle: 'rgba(158, 28, 40, 0.24)',
  dangerText: '#FEB2B2',
} as const;

export const PropPulseTypography = {
  serifFamily: 'Baskervville, Georgia, serif',
  sansFamily:
    "'Hanken Grotesk', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  monoFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
} as const;

const sharedMetrics = {
  radii: {
    bezelOuter: 14,
    bezelInner: 12,
    card: 12,
    control: 10,
    pill: 999,
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 20,
    xxl: 24,
  },
  breakpoints: {
    mobileMax: 639,
    tabletMax: 1023,
    desktopMin: 1024,
    contentMaxWidth: 1320,
  },
  touch: {
    minHeight: 44,
  },
  typography: PropPulseTypography,
} as const;

export const PropPulseThemes = {
  light: { colors: PropPulseColorsLight, ...sharedMetrics },
  dark: { colors: PropPulseColorsDark, ...sharedMetrics },
} as const;

// Default theme: Editorial Folio & Ivory Ledger
export const PropPulseTheme = PropPulseThemes.light;

export type ScreenClass = 'mobile' | 'tablet' | 'desktop';

export function getScreenClass(width: number): ScreenClass {
  if (width >= PropPulseTheme.breakpoints.desktopMin) return 'desktop';
  if (width > PropPulseTheme.breakpoints.mobileMax) return 'tablet';
  return 'mobile';
}
