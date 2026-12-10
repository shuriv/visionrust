'use client'

// Vision VPN — macOS-style magnifying Dock navigation.
// react-bits Dock adapted to TypeScript and wired to a string-id active/onSelect API.
// Uses `motion` (motion/react) for distance-based magnification, spring smoothing,
// shared-layout active indicator, and AnimatePresence tooltip enter/exit.

import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  AnimatePresence,
  type MotionValue,
} from 'motion/react'
import { useRef, useState, type ReactNode } from 'react'

export interface DockItemData {
  id: string
  icon: ReactNode
  label: string
}

export interface DockProps {
  items: DockItemData[]
  /** id of the currently active item; gets highlight + sliding dot */
  activeId?: string
  /** called with the item id when an item is clicked/activated */
  onSelect?: (id: string) => void
  /** panel min height in px (default 64) */
  panelHeight?: number
  /** resting item size in px (default 48) */
  baseItemSize?: number
  /** extra px added at magnification peak (default 64) */
  magnification?: number
}

// Per-item distance-based sizing, classic macOS dock effect.
function DockItem({
  mouseX,
  item,
  active,
  onSelect,
  baseItemSize,
  magnification,
}: {
  mouseX: MotionValue<number>
  item: DockItemData
  active: boolean
  onSelect: (id: string) => void
  baseItemSize: number
  magnification: number
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const [hovered, setHovered] = useState(false)

  // Distance from cursor to this item's center.
  // getBoundingClientRect().x is viewport-relative, so we read clientX (also viewport-relative).
  // Infinity => cursor left the panel => clamps to base size.
  const distance = useTransform(mouseX, (val) => {
    const bounds = ref.current?.getBoundingClientRect() ?? { x: 0, width: 0 }
    return val - bounds.x - bounds.width / 2
  })

  // Map distance [-150, 0, 150] -> size [base, base+mag, base].
  const sizeSync = useTransform(
    distance,
    [-150, 0, 150],
    [baseItemSize, baseItemSize + magnification, baseItemSize],
  )
  // Smooth the size with a light spring for that liquid dock feel.
  const size = useSpring(sizeSync, { mass: 0.1, stiffness: 150, damping: 12 })

  return (
    <div className="relative flex flex-col items-center">
      {/* Tooltip pill — fades + lifts in on hover, sits above the icon */}
      <AnimatePresence>
        {hovered && (
          <motion.div
            initial={{ opacity: 0, y: 6, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.92 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="glass-panel pointer-events-none absolute -top-9 z-20 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium text-foreground shadow-lg"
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
        onClick={() => onSelect(item.id)}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        whileTap={{ scale: 0.88 }}
        style={{ width: size, height: size }}
        className={
          'relative flex shrink-0 items-center justify-center rounded-xl border outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-vision/60 ' +
          (active
            ? 'border-vision/30 bg-vision/10 text-vision'
            : 'border-border/40 bg-card/40 text-foreground/70 hover:bg-card/70 hover:text-foreground')
        }
      >
        <span className="flex items-center justify-center">{item.icon}</span>
      </motion.button>

      {/* Active dot slot — fixed height so layout never shifts when the dot slides between items */}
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
  panelHeight = 64,
  baseItemSize = 48,
  magnification = 64,
}: DockProps) {
  const mouseX = useMotionValue(Infinity)

  return (
    // Outer wrapper: fixed to bottom-center, floats above page content.
    // NOTE: page layout should reserve ~96px bottom padding on the footer / main
    // so content never sits behind the dock.
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <motion.div
        onMouseMove={(e) => mouseX.set(e.clientX)}
        onMouseLeave={() => mouseX.set(Infinity)}
        className="glass-strong pointer-events-auto relative flex items-end gap-2 rounded-2xl border px-3 pb-2 pt-3 shadow-lg"
        style={{ minHeight: panelHeight }}
      >
        {items.map((item) => (
          <DockItem
            key={item.id}
            mouseX={mouseX}
            item={item}
            active={item.id === activeId}
            onSelect={onSelect}
            baseItemSize={baseItemSize}
            magnification={magnification}
          />
        ))}
      </motion.div>
    </div>
  )
}
