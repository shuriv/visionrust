'use client'

// Vision VPN — Dock wrapper.
// Pulls the 4 sector items from the i18n dict + lucide icons,
// wires the active sector + setter from the Zustand store, and renders <Dock />.
// This is what the page imports.

import { Power, Server, Settings2, BarChart3 } from 'lucide-react'
import { Dock, type DockItemData } from './dock'
import { useT } from '@/lib/i18n-react'
import { useVisionStore, type Sector } from '@/lib/store'

export function VisionDock() {
  const { t } = useT()
  const sector = useVisionStore((s) => s.sector)
  const setSector = useVisionStore((s) => s.setSector)

  const items: DockItemData[] = [
    { id: 'connect', icon: <Power size={18} />, label: t('nav.connect') },
    { id: 'servers', icon: <Server size={18} />, label: t('nav.servers') },
    { id: 'settings', icon: <Settings2 size={18} />, label: t('nav.settings') },
    { id: 'statistics', icon: <BarChart3 size={18} />, label: t('nav.statistics') },
  ]

  return (
    <Dock
      items={items}
      activeId={sector}
      onSelect={(id) => setSector(id as Sector)}
      panelHeight={64}
      baseItemSize={48}
      magnification={56}
    />
  )
}
