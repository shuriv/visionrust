'use client'

import { useSyncExternalStore } from 'react'
import { useTheme } from 'next-themes'
import { useQuery } from '@tanstack/react-query'
import { getAppSettings, DEFAULT_APP_SETTINGS } from '@/lib/tauri-bridge'
import PrismaticBurst from './prismatic-burst'

export interface VisionBackgroundProps {
  connected: boolean
}

const emptySubscribe = () => () => {}

/**
 * Vision VPN full-bleed background for the Connect screen.
 *
 * - Dark mode (GPU enabled): deep obsidian canvas + the signature PrismaticBurst shader.
 * - Dark mode (GPU disabled): lightweight pure-CSS ambient gradient with zero WebGL load.
 * - Light mode: calm alabaster canvas with a subtle, warm vermilion ambient aura.
 */
export function VisionBackground({ connected }: VisionBackgroundProps) {
  const { resolvedTheme } = useTheme()
  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  )

  const { data: settings = DEFAULT_APP_SETTINGS } = useQuery({
    queryKey: ['app-settings'],
    queryFn: getAppSettings,
    staleTime: 60_000,
  })

  const isLight = mounted && resolvedTheme === 'light'
  const hwAccel = settings.hardware_acceleration ?? true
  const reduceMotion = settings.reduce_motion ?? false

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

  if (!hwAccel) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 -z-10 overflow-hidden bg-[#09090b]"
      >
        <div
          className="absolute inset-0 transition-opacity duration-700"
          style={{
            background: connected
              ? 'radial-gradient(circle at 50% 44%, rgba(255, 99, 51, 0.24) 0%, rgba(255, 121, 6, 0.08) 32%, transparent 68%)'
              : 'radial-gradient(circle at 50% 44%, rgba(255, 99, 51, 0.1) 0%, rgba(255, 255, 255, 0.02) 34%, transparent 68%)',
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
          paused={reduceMotion}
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
          paused={reduceMotion}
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
