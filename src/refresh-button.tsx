import { useState } from 'react'

export function RefreshButton({ label, refreshing, onRefresh }: {
  label: string
  refreshing: boolean
  onRefresh: () => void
}) {
  const [turn, setTurn] = useState(0)
  const [spinning, setSpinning] = useState(false)

  return (
    <button type="button" className="refresh" aria-label={label} title={label} aria-busy={refreshing}
      disabled={refreshing} onClick={() => {
        setTurn((previous) => previous + 1)
        setSpinning(true)
        onRefresh()
      }}>
      <span key={turn} aria-hidden="true" data-spinning={spinning}
        onAnimationIteration={() => { if (!refreshing) setSpinning(false) }}>↻</span>
    </button>
  )
}
