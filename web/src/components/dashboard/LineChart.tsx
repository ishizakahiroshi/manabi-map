/**
 * 日次推移の折れ線。値が null の日は「欠測」として線を切り、点も置かない（0 として描かない）。
 * Search Console は確定した日しか返さないため、末尾の数日が null で届く。
 */
interface LineChartProps { dates: string[]; values: (number | null)[]; unit?: string }
export function LineChart({ dates, values, unit = '' }: LineChartProps) {
  if (!values.length) return <p>データなし</p>

  const width = 520
  const height = 170
  const left = 34
  const right = 8
  const top = 12
  const bottom = 22
  const known = values.filter((value): value is number => value != null)
  const max = Math.max(1, ...known)
  const chartWidth = width - left - right
  const chartHeight = height - top - bottom
  const point = (value: number, index: number) => ({
    x: left + chartWidth * (index / Math.max(1, values.length - 1)),
    y: top + chartHeight * (1 - value / max),
  })
  // 欠測で切れた連続区間ごとに線と塗りを描く。
  const segments: { x: number; y: number }[][] = []
  let segment: { x: number; y: number }[] = []
  values.forEach((value, index) => {
    if (value == null) {
      if (segment.length) segments.push(segment)
      segment = []
      return
    }
    segment.push(point(value, index))
  })
  if (segment.length) segments.push(segment)
  const lastIndex = values.findLastIndex((value) => value != null)
  const lastValue = lastIndex >= 0 ? values[lastIndex] as number : null
  const lastPoint = lastValue != null ? point(lastValue, lastIndex) : null
  const missing = values.length - known.length

  return (
    <svg viewBox={`0 0 ${width} ${height}`} width="100%" role="img" aria-label={missing > 0 ? `日次推移（${missing} 日は未確定のため欠測）` : '日次推移'}>
      {[0.25, 0.5, 0.75, 1].map((ratio) => (
        <line key={ratio} x1={left} x2={width - right} y1={top + chartHeight * ratio} y2={top + chartHeight * ratio} stroke="rgba(36,31,26,0.12)" strokeWidth="1" />
      ))}
      {segments.map((points) => {
        const polyline = points.map(({ x, y }) => `${x},${y}`).join(' ')
        const area = `${points[0].x},${height - bottom} ${polyline} ${points.at(-1)?.x ?? left},${height - bottom}`
        return (
          <g key={`${points[0].x}`}>
            <polygon points={area} fill="rgba(232,98,42,0.10)" />
            <polyline points={polyline} fill="none" stroke="#e8622a" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          </g>
        )
      })}
      {values.map((value, index) => {
        if (value == null) return null
        const current = point(value, index)
        return (
          <circle key={`${dates[index] ?? 'point'}-${index}`} cx={current.x} cy={current.y} r="3" fill="#e8622a">
            <title>{dates[index] ?? '日付不明'}: {value.toLocaleString()}{unit}</title>
          </circle>
        )
      })}
      {lastPoint && lastValue != null && (
        <text x={Math.min(width - right, lastPoint.x)} y={Math.max(top + 10, lastPoint.y - 8)} textAnchor="end" fill="#241f1a" fontSize="11" fontWeight="700" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {lastValue.toLocaleString()}{unit}
        </text>
      )}
      <text x={left} y={height - 4} fill="#837a6c" fontSize="10">{dates[0]}</text>
      <text x={width - right} y={height - 4} textAnchor="end" fill="#837a6c" fontSize="10">{dates.at(-1)}</text>
    </svg>
  )
}
