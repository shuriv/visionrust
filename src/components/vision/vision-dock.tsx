'use client'

import { useEffect, useState } from 'react'
import { Power, Server, Settings2, BarChart3 } from 'lucide-react'
import { Dock, type DockItemData } from './dock'
import { useT } from '@/lib/i18n-react'
import { useVisionStore, type Sector } from '@/lib/store'

export function VisionDock() {
  const { t } = useT()
  const sector = useVisionStore((s) => s.sector)
  const setSector = useVisionStore((s) => s.setSector)
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)')
    const sync = () => setCompact(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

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
      panelHeight={compact ? 58 : 62}
      baseItemSize={compact ? 44 : 46}
      magnification={compact ? 10 : 22}
    />
  )
}
