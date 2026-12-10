'use client'

import PrismaticBurst from './prismatic-burst'

export interface VisionBackgroundProps {
  connected: boolean
}

/**
 * Vision VPN full-bleed background.
 *
 * The PrismaticBurst shader runs raw — no dark overlay on top. The shader's
 * own central darkening (color0=#000000) keeps the connect button readable.
 *
 * - OFF (disconnected): intensity 2.5, speed 0.4 — lively but grounded.
 * - ON (connected): intensity 3.5, speed 1.3 — faster, brighter, alive.
 */
export function VisionBackground({ connected }: VisionBackgroundProps) {
  return (
    <div className="fixed inset-0 -z-10 overflow-hidden pointer-events-none">
      {connected ? (
        <PrismaticBurst
          animationType="rotate3d"
          intensity={3.5}
          speed={1.3}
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
          intensity={2.5}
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
