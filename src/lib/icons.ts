/** Small line icons used across the course pages (one stroke weight, drawn on a 24-unit grid). */
const svg = (d: string, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="ic">${d}</svg>`;
export const ICONS = {
  check: (s?: number) => svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>', s),
  arrowLeft: (s?: number) => svg('<path d="M19 12H5M11 6l-6 6 6 6"/>', s),
  arrowRight: (s?: number) => svg('<path d="M5 12h14M13 6l6 6-6 6"/>', s),
  up: (s?: number) => svg('<path d="m6 15 6-6 6 6"/>', s),
  down: (s?: number) => svg('<path d="m6 9 6 6 6-6"/>', s),
  pencil: (s?: number) => svg('<path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="m14 8 3 3"/>', s),
  chevron: (s?: number) => svg('<path d="m9 6 6 6-6 6"/>', s),
  close: (s?: number) => svg('<path d="M7 7l10 10M17 7 7 17"/>', s),
  info: (s?: number) => svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>', s),
  alert: (s?: number) => svg('<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4M12 17h.01"/>', s),
  radar: (s?: number) => svg('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4"/><path d="M12 12 18 6"/>', s),
  calendar: (s?: number) => svg('<rect x="3.5" y="5" width="17" height="15" rx="1.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>', s),
  quiz: (s?: number) => svg('<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.9.7c0 1.7-2.5 2.2-2.5 3.5M12 17h.01"/>', s),
  eye: (s?: number) => svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>', s),
  eyeOff: (s?: number) => svg('<path d="M10.6 6.1A9.9 9.9 0 0 1 12 6c6 0 9.5 6 9.5 6a17 17 0 0 1-2.6 3.3M6.4 7.6A16.7 16.7 0 0 0 2.5 12S6 18 12 18a9.4 9.4 0 0 0 4.4-1.1M3 3l18 18M9.9 10a3 3 0 0 0 4.2 4.2"/>', s),
  lock: (s?: number) => svg('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>', s),
  plus: (s?: number) => svg('<path d="M12 5v14M5 12h14"/>', s),
  trash: (s?: number) => svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5L18 7M9 7V4.5h6V7"/>', s),
  grip: (s?: number) => `<svg viewBox="0 0 24 24" width="${s ?? 18}" height="${s ?? 18}" fill="currentColor" aria-hidden="true" class="ic">${[6, 12, 18].map((y) => `<circle cx="9" cy="${y}" r="1.6"/><circle cx="15" cy="${y}" r="1.6"/>`).join('')}</svg>`,
};
