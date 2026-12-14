export const extOf = (name) => (name.match(/\.([^.]+)$/) || [, ''])[1].toLowerCase();
export const baseName = (name) => name.replace(/\.[^.]+$/, '') || 'file';
export const withExt = (name, ext) => `${baseName(name)}.${ext}`;
export function formatBytes(n) {
  if (n == null || isNaN(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB']; let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n < 10 && i ? n.toFixed(2) : n < 100 && i ? n.toFixed(1) : Math.round(n)} ${u[i]}`;
}
export function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '';
  if (sec < 1) return `${Math.round(sec * 1000)} ms`;
  if (sec < 60) return `${sec.toFixed(1)} s`;
  const m = Math.floor(sec / 60), s = Math.round(sec % 60); return `${m}m ${s}s`;
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export class UserError extends Error {}
