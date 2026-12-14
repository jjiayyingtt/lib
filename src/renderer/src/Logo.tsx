// The Lib mark: books on a shelf. Source art: resources/logo-dark.svg and resources/logo-light.svg.
// Plain books take currentColor; the two green books take --accent, so the mark follows the theme.
const PLAIN: [number, number, number, number][] = [
  [0, 0, 28, 300], [40, 0, 28, 300],
  [160, 0, 28, 180], [200, 0, 28, 180],
  [160, 192, 140, 28], [160, 232, 124, 28], [160, 272, 136, 28]
]
const GREEN = [80, 120]

export function Logo({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 300 300" fill="currentColor" aria-hidden="true">
      {PLAIN.map(([x, y, w, h]) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} rx="6" />)}
      {GREEN.map((x) => <rect key={x} x={x} y="110" width="28" height="190" rx="6" fill="var(--accent)" />)}
    </svg>
  )
}
