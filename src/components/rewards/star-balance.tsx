'use client'

import { useEffect, useRef, useState } from 'react'

interface StarBalanceProps {
  balance: number
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export function StarBalance({ balance, size = 'md', className = '' }: StarBalanceProps) {
  const [displayValue, setDisplayValue] = useState(balance)
  const prevBalance = useRef(balance)

  useEffect(() => {
    if (prevBalance.current === balance) return

    const start = prevBalance.current
    const end = balance
    const diff = end - start
    const duration = 600
    const startTime = Date.now()

    function animate() {
      const elapsed = Date.now() - startTime
      const progress = Math.min(elapsed / duration, 1)
      // ease-out
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplayValue(Math.round(start + diff * eased))

      if (progress < 1) {
        requestAnimationFrame(animate)
      }
    }

    requestAnimationFrame(animate)
    prevBalance.current = balance
  }, [balance])

  const sizeClasses = {
    sm: 'text-sm gap-1',
    md: 'text-lg gap-1.5',
    lg: 'text-2xl gap-2 font-bold',
  }

  return (
    <span className={`inline-flex items-center ${sizeClasses[size]} ${className}`}>
      <span className="text-yellow-500">&#11088;</span>
      <span className="tabular-nums font-semibold">{displayValue}</span>
    </span>
  )
}
