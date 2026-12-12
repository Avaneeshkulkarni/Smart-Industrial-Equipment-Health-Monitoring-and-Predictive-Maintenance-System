import type { ResolvedTheme } from '../store/appStore';

// =============================================================================
// PredictX V4.1 — Shared Theme & Chart Token Definitions
// Single source of truth: resolves live CSS custom properties from index.css
// when running in the browser, with verified fallback constants for SSR/tests.
// =============================================================================

export interface ChartThemePalette {
  vibration: string;
  temperature: string;
  current: string;
  speed: string;
  pressure: string;
  power: string;
  warning: string;
  critical: string;
  grid: string;
  axis: string;
  tick: string;
  tooltipBg: string;
  tooltipBorder: string;
  tooltipLabel: string;
  tooltipText: string;
  areaTopOpacity: number;
  areaBottomOpacity: number;
}

export const V4_CHART_PALETTE: Record<ResolvedTheme, ChartThemePalette> = {
  dark: {
    vibration: '#60a5fa',
    temperature: '#a78bfa',
    current: '#2dd4bf',
    speed: '#cbd5e1',
    pressure: '#38bdf8',
    power: '#818cf8',
    warning: '#fbbf24',
    critical: '#fca5a5',
    grid: '#2e2e2e',
    axis: '#737373',
    tick: '#a3a3a3',
    tooltipBg: '#171717',
    tooltipBorder: '#737373',
    tooltipLabel: '#a3a3a3',
    tooltipText: '#fafafa',
    areaTopOpacity: 0.24,
    areaBottomOpacity: 0.02,
  },
  light: {
    vibration: '#2563eb',
    temperature: '#7c3aed',
    current: '#0f766e',
    speed: '#475569',
    pressure: '#0284c7',
    power: '#4f46e5',
    warning: '#a16207',
    critical: '#b91c1c',
    grid: '#e5e5e5',
    axis: '#858585',
    tick: '#525252',
    tooltipBg: '#ffffff',
    tooltipBorder: '#858585',
    tooltipLabel: '#737373',
    tooltipText: '#171717',
    areaTopOpacity: 0.16,
    areaBottomOpacity: 0.01,
  },
};

function readCssToken(styles: CSSStyleDeclaration, varName: string, fallback: string): string {
  const val = styles.getPropertyValue(varName).trim();
  return val || fallback;
}

function readCssNumber(styles: CSSStyleDeclaration, varName: string, fallback: number): number {
  const val = Number.parseFloat(styles.getPropertyValue(varName).trim());
  return Number.isFinite(val) ? val : fallback;
}

export function getChartPalette(theme: ResolvedTheme): ChartThemePalette {
  const fallback = V4_CHART_PALETTE[theme];
  if (typeof document === 'undefined' || typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return fallback;
  }

  const root = document.documentElement;
  const isDocDark = root.classList.contains('dark');
  if ((theme === 'dark') !== isDocDark) {
    return fallback;
  }

  const styles = window.getComputedStyle(root);
  return {
    vibration: readCssToken(styles, '--chart-vibration', fallback.vibration),
    temperature: readCssToken(styles, '--chart-temperature', fallback.temperature),
    current: readCssToken(styles, '--chart-current', fallback.current),
    speed: readCssToken(styles, '--chart-speed', fallback.speed),
    pressure: readCssToken(styles, '--chart-pressure', fallback.pressure),
    power: readCssToken(styles, '--chart-power', fallback.power),
    warning: readCssToken(styles, '--chart-warning', fallback.warning),
    critical: readCssToken(styles, '--chart-critical', fallback.critical),
    grid: readCssToken(styles, '--chart-grid', fallback.grid),
    axis: readCssToken(styles, '--chart-axis', fallback.axis),
    tick: readCssToken(styles, '--chart-tick', fallback.tick),
    tooltipBg: readCssToken(styles, '--bg-card', fallback.tooltipBg),
    tooltipBorder: readCssToken(styles, '--border-interactive', fallback.tooltipBorder),
    tooltipLabel: readCssToken(styles, '--text-secondary', fallback.tooltipLabel),
    tooltipText: readCssToken(styles, '--text-primary', fallback.tooltipText),
    areaTopOpacity: readCssNumber(styles, '--chart-area-top-opacity', fallback.areaTopOpacity),
    areaBottomOpacity: readCssNumber(styles, '--chart-area-bottom-opacity', fallback.areaBottomOpacity),
  };
}

export function getSeriesColorForKey(paramKey: string, theme: ResolvedTheme): string {
  const p = getChartPalette(theme);
  const key = paramKey.toLowerCase();
  if (key.includes('vib')) return p.vibration;
  if (key.includes('temp')) return p.temperature;
  if (key.includes('curr')) return p.current;
  if (key.includes('rpm') || key.includes('speed')) return p.speed;
  if (key.includes('press')) return p.pressure;
  if (key.includes('power') || key.includes('volt')) return p.power;
  if (key.includes('wear') || key.includes('flow')) return p.current;
  return p.vibration;
}
