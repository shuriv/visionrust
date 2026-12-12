'use client'

// Vision VPN — Responsive Dock navigation.
// Mouse pointers get smooth macOS-style magnification; touch taps (Android/mobile)
// briefly highlight and automatically settle back to the calm resting state.

import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  AnimatePresence,
  type MotionValue,
} from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface DockItemData {
  id: string
  icon: ReactNode
  label: string
}

export interface DockProps {
  items: DockItemData[]
  activeId?: string
  onSelect?: (id: string) => void
  panelHeight?: number
  baseItemSize?: number
  magnification?: number
}

function DockItem({
  mouseX,
  item,
  active,
  hovered,
  onHoverChange,
  onActivate,
  baseItemSize,
  magnification,
}: {
  mouseX: MotionValue<number>
  item: DockItemData
  active: boolean
  hovered: boolean
  onHoverChange: (id: string | null) => void
  onActivate: (id: string, isTouch: boolean, centerX: number) => void
  baseItemSize: number
  magnification: number
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const lastPointerTypeRef = useRef<string>('mouse')

  const distance = useTransform(mouseX, (val) => {
    const bounds = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 }
    return val - bounds.x - bounds.width / 2
  })

  const sizeSync = useTransform(
    distance,
    [-130, 0, 130],
    [baseItemSize, baseItemSize + magnification, baseItemSize],
  )
  const size = useSpring(sizeSync, { mass: 0.12, stiffness: 190, damping: 16 })

  return (
    <div className="relative flex flex-col items-center">
      <AnimatePresence>
        {hovered && (
          <motion.div
            initial={{ opacity: 0, y: 4, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.94 }}
            transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="glass-panel pointer-events-none absolute -top-9 z-20 whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-medium text-foreground shadow-sm"
          >
            {item.label}
          </motion.div>
        )}
      </AnimatePresence>

      <motion.button
        ref={ref}
        type="button"
        aria-label={item.label}
        aria-current={active ? 'page' : undefined}
        onPointerDown={(e) => {
          lastPointerTypeRef.current = e.pointerType
        }}
        onPointerEnter={(e) => {
          if (e.pointerType === 'mouse') onHoverChange(item.id)
        }}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') onHoverChange(null)
        }}
        onClick={() => {
          const rect = ref.current?.getBoundingClientRect()
          const centerX = rect ? rect.x + rect.width / 2 : Infinity
          const isTouch =
            lastPointerTypeRef.current !== 'mouse' ||
            (typeof window !== 'undefined' &&
              window.matchMedia('(hover: none)').matches)
          onActivate(item.id, isTouch, centerX)
        }}
        whileTap={{ scale: 0.96 }}
        style={{ width: size, height: size }}
        className={
          'relative flex shrink-0 items-center justify-center rounded-xl border outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-vision/60 ' +
          (active
            ? 'border-vision/35 bg-vision/12 text-vision'
            : 'border-border/50 bg-secondary/50 text-foreground/70 hover:bg-secondary hover:text-foreground')
        }
      >
        <span className="flex items-center justify-center">{item.icon}</span>
      </motion.button>

      <div className="mt-1.5 flex h-1 w-4 items-center justify-center">
        {active && (
          <motion.span
            layoutId="dock-active-dot"
            className="block h-1 w-1 rounded-full"
            style={{ background: 'var(--vision)' }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
          />
        )}
      </div>
    </div>
  )
}

export function Dock({
  items,
  activeId,
  onSelect = () => {},
  panelHeight = 60,
  baseItemSize = 44,
  magnification = 20,
}: DockProps) {
  const mouseX = useMotionValue(Infinity)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current)
    }
  }, [])

  function clearSettleTimer() {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current)
      settleTimerRef.current = null
    }
  }

  function handleActivate(id: string, isTouch: boolean, centerX: number) {
    onSelect(id)
    if (isTouch) {
      clearSettleTimer()
      // Show a brief highlight/label on tap, then smoothly return to calm resting state.
      mouseX.set(centerX)
      setHoveredId(id)
      settleTimerRef.current = setTimeout(() => {
        mouseX.set(Infinity)
        setHoveredId(null)
        settleTimerRef.current = null
      }, 1400)
    }
  }

  return (
    <motion.div
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse') return
        clearSettleTimer()
        mouseX.set(e.clientX)
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== 'mouse') return
        clearSettleTimer()
        mouseX.set(Infinity)
        setHoveredId(null)
      }}
      className="glass-strong pointer-events-auto relative flex items-end gap-2 rounded-2xl border px-3 pb-2 pt-2.5"
      style={{ minHeight: panelHeight }}
    >
      {items.map((item) => (
        <DockItem
          key={item.id}
          mouseX={mouseX}
          item={item}
          active={item.id === activeId}
          hovered={hoveredId === item.id}
          onHoverChange={setHoveredId}
          onActivate={handleActivate}
          baseItemSize={baseItemSize}
          magnification={magnification}
        />
      ))}
    </motion.div>
  )
}
