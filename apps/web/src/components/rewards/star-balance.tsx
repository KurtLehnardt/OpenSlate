'use client'

import { useEffect, useRef, useState } from 'react'

interface StarBalanceProps {
  balance: number
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export function StarBalance({ balance, size = 'md', className = '' }: StarBalanceProps) {
  const [displayValue, setDisplayValue] = useState(balance)
  const [isGlowing, setIsGlowing] = useState(false)
  const prevBalance = useRef(balance)

  useEffect(() => {
    if (prevBalance.current === balance) return

    // Trigger glow/sparkle effect on change
    setIsGlowing(true)
    const glowTimer = setTimeout(() => setIsGlowing(false), 800)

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

    return () => clearTimeout(glowTimer)
  }, [balance])

  const sizeClasses = {
    sm: 'text-sm gap-1',
    md: 'text-lg gap-1.5',
    lg: 'text-2xl gap-2 font-bold',
  }

  return (
    <span className={`inline-flex items-center ${sizeClasses[size]} ${className} relative`}>
      <span
        className={`text-yellow-500 transition-transform duration-300 ${
          isGlowing ? 'star-balance-sparkle scale-125' : ''
        }`}
      >
        &#11088;
      </span>
      <span
        className={`tabular-nums font-semibold transition-all duration-300 ${
          isGlowing ? 'text-yellow-500 star-balance-glow' : ''
        }`}
      >
        {displayValue}
      </span>

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes sparkle-pulse {
          0% {
            filter: drop-shadow(0 0 2px #fbbf24) drop-shadow(0 0 6px #f59e0b);
          }
          50% {
            filter: drop-shadow(0 0 6px #fbbf24) drop-shadow(0 0 12px #f59e0b);
          }
          100% {
            filter: drop-shadow(0 0 2px #fbbf24) drop-shadow(0 0 6px #f59e0b);
          }
        }
        @keyframes glow-text {
          0% {
            text-shadow: 0 0 4px rgba(251, 191, 36, 0.6);
          }
          50% {
            text-shadow: 0 0 12px rgba(251, 191, 36, 0.9), 0 0 20px rgba(245, 158, 11, 0.4);
          }
          100% {
            text-shadow: 0 0 4px rgba(251, 191, 36, 0.6);
          }
        }
        .star-balance-sparkle {
          animation: sparkle-pulse 0.4s ease-in-out 2;
        }
        .star-balance-glow {
          animation: glow-text 0.4s ease-in-out 2;
        }
      ` }} />
    </span>
  )
}
