'use client'

import { useEffect, useState } from 'react'

interface TreasureAnimationProps {
  rewardTitle: string
  onComplete?: () => void
}

/**
 * Full-screen treasure chest redemption animation.
 * - Treasure chest opens with stars flying out
 * - Reward title revealed
 * - "Congratulations!" text
 * - Auto-dismisses after 3s or tap to dismiss
 * - All CSS keyframes
 */
export function TreasureAnimation({ rewardTitle, onComplete }: TreasureAnimationProps) {
  const [visible, setVisible] = useState(true)

  useEffect(() => {
    const timer = setTimeout(() => {
      setVisible(false)
      onComplete?.()
    }, 3000)
    return () => clearTimeout(timer)
  }, [onComplete])

  function handleDismiss() {
    setVisible(false)
    onComplete?.()
  }

  if (!visible) return null

  return (
    <div
      className="fixed inset-0 z-[9999] flex flex-col items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={handleDismiss}
    >
      {/* Stars flying out of chest */}
      {Array.from({ length: 12 }).map((_, i) => (
        <div
          key={i}
          className="treasure-star absolute text-2xl"
          style={{
            animationDelay: `${0.4 + i * 0.08}s`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--fly-x' as any]: `${Math.cos((i * Math.PI * 2) / 12) * (100 + Math.random() * 80)}px`,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ['--fly-y' as any]: `${Math.sin((i * Math.PI * 2) / 12) * (100 + Math.random() * 80) - 60}px`,
          }}
        >
          ⭐
        </div>
      ))}

      {/* Treasure chest */}
      <div className="treasure-chest text-8xl mb-4">
        🎁
      </div>

      {/* Congratulations text */}
      <div className="treasure-congrats text-3xl font-extrabold text-white drop-shadow-lg mb-2">
        Congratulations!
      </div>

      {/* Reward title */}
      <div className="treasure-title text-xl font-bold text-yellow-300 drop-shadow-md text-center px-8 max-w-sm">
        {rewardTitle}
      </div>

      {/* Tap to dismiss hint */}
      <div className="treasure-hint text-sm text-white/60 mt-6">
        Tap anywhere to dismiss
      </div>

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes chest-appear {
          0% {
            transform: scale(0) rotate(-10deg);
            opacity: 0;
          }
          50% {
            transform: scale(1.3) rotate(5deg);
            opacity: 1;
          }
          70% {
            transform: scale(0.9) rotate(-2deg);
          }
          100% {
            transform: scale(1) rotate(0deg);
            opacity: 1;
          }
        }
        @keyframes chest-shake {
          0%, 100% { transform: rotate(0deg) scale(1); }
          20% { transform: rotate(-8deg) scale(1.05); }
          40% { transform: rotate(8deg) scale(1.05); }
          60% { transform: rotate(-5deg) scale(1.02); }
          80% { transform: rotate(5deg) scale(1.02); }
        }
        @keyframes star-fly {
          0% {
            transform: translate(0, 0) scale(0);
            opacity: 0;
          }
          30% {
            transform: translate(
                calc(var(--fly-x) * 0.3),
                calc(var(--fly-y) * 0.3)
              )
              scale(1.2);
            opacity: 1;
          }
          100% {
            transform: translate(var(--fly-x), var(--fly-y)) scale(0.3);
            opacity: 0;
          }
        }
        @keyframes text-reveal {
          0% {
            transform: translateY(20px) scale(0.8);
            opacity: 0;
          }
          100% {
            transform: translateY(0) scale(1);
            opacity: 1;
          }
        }
        @keyframes hint-fade {
          0% { opacity: 0; }
          100% { opacity: 1; }
        }
        .treasure-chest {
          animation: chest-appear 0.5s ease-out forwards,
            chest-shake 0.6s ease-in-out 0.5s forwards;
        }
        .treasure-star {
          animation: star-fly 1s ease-out forwards;
          opacity: 0;
        }
        .treasure-congrats {
          animation: text-reveal 0.4s ease-out 0.8s forwards;
          opacity: 0;
        }
        .treasure-title {
          animation: text-reveal 0.4s ease-out 1s forwards;
          opacity: 0;
        }
        .treasure-hint {
          animation: hint-fade 0.5s ease-out 1.5s forwards;
          opacity: 0;
        }
      ` }} />
    </div>
  )
}
