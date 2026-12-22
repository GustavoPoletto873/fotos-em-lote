const paths = {
  search: 'M10.500 17a6.500 6.500 0 1 0 0-13 6.500 6.500 0 0 0 0 13ZM15.500 15.500 20 20',
  paste: 'M9 5H6v15h12V5h-3M9 3.500h6v3H9z',
  arrow: 'M4 12h15M13 6l6 6-6 6',
  down: 'M12 4v11M7 10.500l5 5 5-5M5 20h14',
  x: 'M6 6l12 12M18 6 6 18',
  left: 'M15 5l-7 7 7 7',
  right: 'M9 5l7 7-7 7',
  out: 'M14 5h5v5M19 5l-8 8M10 6H5v13h13v-5',
  copy: 'M9 9h10v10H9zM15 9V5H5v10h4',
  check: 'M5 12.500l4.500 4.500L19 7',
  layers: 'M12 4l8 4.500-8 4.500-8-4.500zM4 13l8 4.500 8-4.500',
} as const;

export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

/* Voltas de lápis de cera, desenhadas à mão. Uma por foto, alternando. */
const rings = [
  'M78 9C52 0 13 8 7 40c-6 34 22 53 48 51 30-2 42-28 38-52C89 15 62 3 35 9',
  'M24 14C46 1 88 6 93 41c4 32-20 52-46 51C17 91 2 66 7 41 12 17 41 4 70 12',
  'M88 24C74 2 27 1 11 28-4 56 15 92 50 93c33 1 48-28 42-54C87 16 60 5 40 7',
  'M14 30C24 6 66 1 85 22c19 23 7 62-22 69C32 98 4 78 6 48 8 24 28 8 52 6',
];

export function Ring({ seed }: { seed: number }) {
  return (
    <svg className="ring" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <path d={rings[seed % rings.length]} />
    </svg>
  );
}
