'use client'

import { useSyncExternalStore } from 'react'
import { useTheme } from 'next-themes'
import PrismaticBurst from './prismatic-burst'

export interface VisionBackgroundProps {
  connected: boolean
}

const emptySubscribe = () => () => {}

/**
 * Vision VPN full-bleed background for the Connect screen.
 *
 * - Dark mode: deep obsidian canvas + the signature PrismaticBurst shader.
 * - Light mode: calm alabaster canvas with a subtle, warm vermilion ambient aura
 *   behind the Connect button (avoids black mix-blend-mode artifacts on light surfaces).
 */
export function VisionBackground({ connected }: VisionBackgroundProps) {
  const { resolvedTheme } = useTheme()
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  )

  const isLight = mounted && resolvedTheme === 'light'

  if (isLight) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#f4f4f6] transition-opacity duration-500"
      >
        <div
          className="absolute inset-0 transition-opacity duration-700"
          style={{
            background: connected
              ? 'radial-gradient(circle at 50% 44%, rgba(232, 82, 36, 0.16) 0%, rgba(232, 82, 36, 0.05) 34%, transparent 66%)'
              : 'radial-gradient(circle at 50% 44%, rgba(232, 82, 36, 0.08) 0%, rgba(20, 20, 23, 0.025) 36%, transparent 66%)',
          }}
        />
      </div>
    )
  }

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#09090b]"
    >
      {connected ? (
        <PrismaticBurst
          animationType="rotate3d"
          intensity={3.4}
          speed={1.25}
          distort={0}
          paused={false}
          offset={{ x: 0, y: 0 }}
          hoverDampness={0.25}
          rayCount={0}
          mixBlendMode="lighten"
          colors={['#ff007a', '#4d3dff', '#ffffff']}
          color0="#000000"
          color1="#ff7906"
          color2="#ea880e"
        />
      ) : (
        <PrismaticBurst
          animationType="rotate3d"
          intensity={2.4}
          speed={0.4}
          distort={0}
          paused={false}
          offset={{ x: 0, y: 0 }}
          hoverDampness={0.25}
          rayCount={0}
          mixBlendMode="lighten"
          colors={['#ff007a', '#4d3dff', '#ffffff']}
          color0="#000000"
          color1="#ff7906"
          color2="#000000"
        />
      )}
    </div>
  )
}
