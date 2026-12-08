// User preferences (theme, font size, colours). Kept in localStorage, not in the board file.
import { LAYERS } from './doc.js';

const KEY = 'perfboard-prefs';

// Colour rows that can be customised, in the order shown in the dialog.
export const COLOR_ROWS = [
  { id: 'board', name: '洞洞板' },
  ...LAYERS.map(l => ({ id: l.id, name: l.name })),
  { id: 'comp', name: '元件範圍框' },
];

const LAYER_DEFAULTS = Object.fromEntries(LAYERS.map(l => [l.id, l.color]));

// Canvas colours that follow the theme.
const THEMES = {
  dark: {
    canvas: '#15171c', text: '#f0f2f5', pinText: '#e8ebf0', edge: '#f0d678', hl: '#ffe066',
    sel: '#ffffff', ratsnest: 'rgba(230,230,230,0.55)', pad: '#e3c07a', padBack: '#9fb8de',
    compBack: '#8fb2f0', warn: '#f2994a', short: '#ff4040',
    board: '#c9a36a', comp: '#d0d4dc',
  },
  light: {
    canvas: '#f4f5f7', text: '#1d2027', pinText: '#2a2e36', edge: '#a8820e', hl: '#f5b800',
    sel: '#000000', ratsnest: 'rgba(40,40,40,0.55)', pad: '#c99a3c', padBack: '#6f93cf',
    compBack: '#3c6cc4', warn: '#d9771f', short: '#e02020',
    board: '#b8935a', comp: '#4a5060',
  },
};

export const THEME_NAMES = { dark: '深色', light: '淺色' };
export const FONT_MIN = 10, FONT_MAX = 20;

export const prefs = { theme: 'dark', fontSize: 13, colors: {} };

// Current palette used by the canvas; refreshed by applyPrefs().
export const PAL = { ...THEMES.dark };

export function defaultColor(id, theme = prefs.theme) {
  return LAYER_DEFAULTS[id] || THEMES[theme][id];
}
export function color(id) {
  return prefs.colors[id] || defaultColor(id);
}

export function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (p) {
      if (THEMES[p.theme]) prefs.theme = p.theme;
      if (+p.fontSize >= FONT_MIN && +p.fontSize <= FONT_MAX) prefs.fontSize = +p.fontSize;
      if (p.colors && typeof p.colors === 'object') prefs.colors = { ...p.colors };
    }
  } catch (e) { /* ignore broken prefs */ }
  applyPrefs();
}

export function savePrefs() {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ }
}

export function applyPrefs() {
  Object.assign(PAL, THEMES[prefs.theme]);
  PAL.board = color('board');
  PAL.comp = color('comp');
  for (const l of LAYERS) l.color = color(l.id);
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.style.fontSize = prefs.fontSize + 'px';
}

// '#rrggbb' -> 'rgba(r,g,b,a)', optionally scaled darker/lighter by f (-1..1).
export function rgba(hex, a, f = 0) {
  const n = parseInt(hex.slice(1), 16);
  const ch = k => Math.max(0, Math.min(255, Math.round(((n >> k) & 255) * (1 + f))));
  return `rgba(${ch(16)},${ch(8)},${ch(0)},${a})`;
}
