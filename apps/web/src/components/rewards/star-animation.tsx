'use client'

import { useEffect, useState } from 'react'

interface StarAnimationProps {
  starValue: number
  onComplete?: () => void
}

/**
 * Reusable star float-up animation.
 * Shows "+N" with a star that rises and fades out over 1.5s.
 * Pure CSS keyframes — no JS animation loop.
 */
export function StarAnimation({ starValue, onComplete }: StarAnimationProps) {
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    const timer = setTimeout(() => {
      setVisible(false)
      onComplete?.()
    }, 1500)
    return () => clearTimeout(timer)
  }, [onComplete])

  if (!visible) return null

  return (
    <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center overflow-hidden">
      {/* Main star float */}
      <div className="star-float-up text-2xl font-extrabold text-yellow-500 drop-shadow-lg">
        +{starValue} ⭐
      </div>

      {/* Small sparkle particles */}
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="star-sparkle absolute text-yellow-400"
          style={{
            animationDelay: `${i * 100 + 200}ms`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--sparkle-x' as any]: `${Math.cos((i * Math.PI * 2) / 6) * 40}px`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--sparkle-y' as any]: `${Math.sin((i * Math.PI * 2) / 6) * 40 - 20}px`,
          }}
        >
          ✦
        </div>
      ))}

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes star-float-up {
          0% {
            transform: translateY(0) scale(0.5);
            opacity: 0;
          }
          15% {
            transform: translateY(-5px) scale(1.2);
            opacity: 1;
          }
          30% {
            transform: translateY(-15px) scale(1);
            opacity: 1;
          }
          100% {
            transform: translateY(-80px) scale(0.8);
            opacity: 0;
          }
        }
        @keyframes star-sparkle {
          0% {
            transform: translate(0, 0) scale(0);
            opacity: 0;
          }
          40% {
            transform: translate(
                calc(var(--sparkle-x) * 0.5),
                calc(var(--sparkle-y) * 0.5)
              )
              scale(1);
            opacity: 1;
          }
          100% {
            transform: translate(var(--sparkle-x), var(--sparkle-y)) scale(0);
            opacity: 0;
          }
        }
        .star-float-up {
          animation: star-float-up 1.5s ease-out forwards;
        }
        .star-sparkle {
          animation: star-sparkle 0.8s ease-out forwards;
          opacity: 0;
        }
      ` }} />
    </div>
  )
}
