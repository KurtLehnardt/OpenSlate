'use client'

import { useEffect, useState } from 'react'

interface CompletionAnimationProps {
  starValue: number
  onComplete?: () => void
}

export function CompletionAnimation({ starValue, onComplete }: CompletionAnimationProps) {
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
      {/* Checkmark burst */}
      <div className="animate-task-check flex items-center justify-center rounded-full bg-green-500 text-white size-10">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="20 6 9 17 4 12" />
        </svg>
      </div>

      {/* Star float */}
      <div className="animate-star-float absolute text-lg font-bold text-yellow-500">
        +{starValue} ⭐
      </div>

      {/* Confetti particles */}
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className="animate-confetti absolute size-2 rounded-full"
          style={{
            backgroundColor: ['#FF6B6B', '#4ECDC4', '#45B7D1', '#FFA07A', '#98D8C8', '#F7DC6F', '#BB8FCE', '#85C1E9'][i],
            animationDelay: `${i * 50}ms`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--confetti-x' as any]: `${Math.cos((i * Math.PI * 2) / 8) * 60}px`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--confetti-y' as any]: `${Math.sin((i * Math.PI * 2) / 8) * 60}px`,
          }}
        />
      ))}

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes task-check {
          0% { transform: scale(0); opacity: 0; }
          50% { transform: scale(1.3); opacity: 1; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes star-float {
          0% { transform: translateY(0); opacity: 1; }
          100% { transform: translateY(-50px); opacity: 0; }
        }
        @keyframes confetti {
          0% { transform: translate(0, 0) scale(1); opacity: 1; }
          100% { transform: translate(var(--confetti-x), var(--confetti-y)) scale(0); opacity: 0; }
        }
        .animate-task-check {
          animation: task-check 0.4s ease-out forwards;
        }
        .animate-star-float {
          animation: star-float 1.2s ease-out 0.3s forwards;
          opacity: 0;
          animation-fill-mode: backwards;
        }
        .animate-confetti {
          animation: confetti 0.6s ease-out forwards;
        }
      ` }} />
    </div>
  )
}
