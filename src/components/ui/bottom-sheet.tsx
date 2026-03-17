'use client'

import * as React from 'react'
import { useEffect, useRef, useCallback, useState } from 'react'
import { cn } from '@/lib/utils'

interface BottomSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: React.ReactNode
  className?: string
}

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false)
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])
  return isMobile
}

/**
 * BottomSheet: On mobile (<768px), slides up from bottom with drag-to-dismiss.
 * On desktop, renders as a centered overlay (pass-through children).
 */
export function BottomSheet({ open, onOpenChange, children, className }: BottomSheetProps) {
  const isMobile = useIsMobile()
  const sheetRef = useRef<HTMLDivElement>(null)
  const dragStartY = useRef<number | null>(null)
  const [translateY, setTranslateY] = useState(0)
  const [isAnimating, setIsAnimating] = useState(false)

  // Reset on open
  useEffect(() => {
    if (open) {
      setTranslateY(0)
      setIsAnimating(true)
    }
  }, [open])

  // Prevent body scroll when open on mobile
  useEffect(() => {
    if (open && isMobile) {
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = ''
      }
    }
  }, [open, isMobile])

  const handleTouchStart = useCallback((e: React.TouchEvent) => {
    dragStartY.current = e.touches[0].clientY
  }, [])

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    if (dragStartY.current === null) return
    const dy = e.touches[0].clientY - dragStartY.current
    if (dy > 0) {
      setTranslateY(dy)
    }
  }, [])

  const handleTouchEnd = useCallback(() => {
    if (translateY > 120) {
      onOpenChange(false)
    }
    setTranslateY(0)
    dragStartY.current = null
  }, [translateY, onOpenChange])

  if (!open) return null

  // Desktop: just render children in a centered modal
  if (!isMobile) {
    return <>{children}</>
  }

  // Mobile: bottom sheet
  return (
    <div className="fixed inset-0 z-50">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-[2px]"
        onClick={() => onOpenChange(false)}
      />

      {/* Sheet */}
      <div
        ref={sheetRef}
        className={cn(
          'absolute bottom-0 left-0 right-0 bg-background rounded-t-2xl shadow-2xl max-h-[90vh] flex flex-col',
          isAnimating && translateY === 0 ? 'animate-in slide-in-from-bottom duration-300' : '',
          className
        )}
        style={{
          transform: translateY > 0 ? `translateY(${translateY}px)` : undefined,
          paddingBottom: 'env(safe-area-inset-bottom)',
        }}
      >
        {/* Drag handle */}
        <div
          className="flex items-center justify-center py-3 cursor-grab active:cursor-grabbing shrink-0"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
        >
          <div className="w-10 h-1.5 bg-muted-foreground/30 rounded-full" />
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-4 pb-4">
          {children}
        </div>
      </div>
    </div>
  )
}
