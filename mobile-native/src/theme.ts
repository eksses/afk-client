/**
 * One palette, one accent, no decoration.
 *
 * The same tokens as the web app, so a bot looks identical on the phone and on
 * the desktop. If a screen needs a new colour, that is a sign it needs less.
 */
export const theme = {
  color: {
    canvas: '#FAFAFA',
    surface: '#FFFFFF',
    surface2: '#F6F7F9',
    line: '#E5E7EB',
    ink: '#111827',
    muted: '#6B7280',
    brand: '#2563EB',
    brandWash: '#EFF4FF',
    live: '#059669',
    liveWash: '#ECFDF5',
    wait: '#B45309',
    waitWash: '#FFFBEB',
    stop: '#BE123C',
    stopWash: '#FFF1F2'
  },
  space: (n: number) => n * 4,
  radius: { sm: 8, md: 12, lg: 16, pill: 999 },
  /** Every tappable thing is at least this tall. */
  touch: 44,
  type: {
    title: { fontSize: 26, fontWeight: '600' as const, letterSpacing: -0.4, color: '#111827' },
    heading: { fontSize: 17, fontWeight: '600' as const, letterSpacing: -0.2, color: '#111827' },
    body: { fontSize: 15, color: '#111827' },
    small: { fontSize: 13, color: '#6B7280' },
    mono: { fontSize: 12.5, fontFamily: 'monospace', color: '#111827' }
  }
};
