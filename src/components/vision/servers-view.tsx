'use client'

// Vision VPN — Servers sector view.
// VLESS key quick-import, manual add dialog, server card list with
// activate / ping / configure actions, per-server config management
// using the transitions.dev `.t-acc` accordion markup.

import { useState } from 'react'
import Image from 'next/image'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { motion, AnimatePresence } from 'motion/react'
import {
  Plus,
  Download,
  ClipboardPaste,
  MoreVertical,
  Pencil,
  Trash2,
  Star,
  Settings2,
  Activity,
  ChevronDown,
  Loader2,
  Zap,
  ListPlus,
} from 'lucide-react'

import { useT } from '@/lib/i18n-react'
import { useVisionStore } from '@/lib/store'
import {
  listServers as bridgeListServers,
  importVlessKey as bridgeImportVless,
  activateServer as bridgeActivateServer,
  deleteServer as bridgeDeleteServer,
  createServer as bridgeCreateServer,
  updateServer as bridgeUpdateServer,
  importSubscription as bridgeImportSubscription,
  pingServer as bridgePingServer,
  listServerConfigs as bridgeListServerConfigs,
  saveServerConfig as bridgeSaveServerConfig,
  deleteServerConfig as bridgeDeleteServerConfig,
  makeServer,
  type VlessServer,
  type ServerConfig,
} from '@/lib/tauri-bridge'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Badge } from '@/components/ui/badge'
import { Separator } from '@/components/ui/separator'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu'
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/**
 * Canonical server/config shapes come from the bridge — one model for both
 * backends (Tauri/Rust snake_case fields; the browser Prisma rows are
 * adapted at the bridge boundary). No local duplicate interfaces.
 */
type Server = VlessServer
type Config = ServerConfig

/** Editable form state shared by the add + edit forms. Covers the full
 * canonical server model so editing never drops transport/TLS fields. */
interface ServerFormValues {
  name: string
  address: string
  port: string
  uuid: string
  protocol: string
  encryption: string
  network: string
  flow: string
  sni: string
  security: string
  ws_path: string
  ws_host: string
  grpc_service_name: string
  reality_public_key: string
  reality_short_id: string
  tls_insecure: boolean
  alpn: string
  utls_fingerprint: string
  routing: string
  dns_servers: string
  mtu: string
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const NETWORKS = ['tcp', 'ws', 'grpc', 'http', 'httpupgrade'] as const

const PROTOCOLS = ['vless', 'vmess', 'shadowsocks', 'trojan', 'hysteria2'] as const

const SECURITIES = ['none', 'tls', 'reality'] as const

const ROUTINGS = [
  { value: 'bypass-lan', labelKey: 'servers.routingBypassLan' },
  { value: 'global', labelKey: 'servers.routingGlobal' },
  { value: 'bypass-cn', labelKey: 'servers.routingBypassCn' },
] as const

const EMPTY_FORM: ServerFormValues = {
  name: '',
  address: '',
  port: '443',
  uuid: '',
  protocol: 'vless',
  encryption: 'none',
  network: 'tcp',
  flow: '',
  sni: '',
  security: 'none',
  ws_path: '',
  ws_host: '',
  grpc_service_name: '',
  reality_public_key: '',
  reality_short_id: '',
  tls_insecure: false,
  alpn: '',
  utls_fingerprint: 'chrome',
  routing: 'bypass-lan',
  dns_servers: '1.1.1.1,8.8.8.8',
  mtu: '1420',
}

/** Map form values to canonical server fields (shared by add + edit, so
 * the edit dialog preserves every field it does not render — obfs, plugin,
 * pin, counts, subscription provenance — via the surrounding spread). */
function formFields(form: ServerFormValues): Partial<VlessServer> {
  const mtuNum = Number(form.mtu)
  return {
    name: form.name.trim(),
    address: form.address.trim(),
    port: Number(form.port),
    uuid: form.uuid.trim(),
    protocol: form.protocol,
    encryption: form.encryption,
    network: form.network,
    flow: form.flow,
    sni: form.sni,
    // Trojan/Hysteria2 are always over TLS in sing-box.
    security:
      form.protocol === 'trojan' || form.protocol === 'hysteria2'
        ? 'tls'
        : form.security,
    ws_path: form.ws_path,
    ws_host: form.ws_host,
    grpc_service_name: form.grpc_service_name,
    reality_public_key: form.reality_public_key,
    reality_short_id: form.reality_short_id,
    tls_insecure: form.tls_insecure,
    alpn: form.alpn,
    utls_fingerprint: form.utls_fingerprint.trim() || 'chrome',
    routing: form.routing,
    dns_servers: form.dns_servers.trim() || '1.1.1.1,8.8.8.8',
    mtu: Number.isFinite(mtuNum) && mtuNum >= 576 && mtuNum <= 9000 ? mtuNum : 1420,
  }
}

/** Short label for a protocol (shown on server cards). */
function protocolLabel(protocol?: string): string {
  switch ((protocol ?? 'vless').toLowerCase()) {
    case 'vmess': return 'VMess'
    case 'shadowsocks':
    case 'ss': return 'SS'
    case 'trojan': return 'Trojan'
    case 'hysteria2':
    case 'hy2': return 'HY2'
    default: return 'VLESS'
  }
}

/** Brand color for a protocol badge. */
function protocolColor(protocol?: string): string {
  switch ((protocol ?? 'vless').toLowerCase()) {
    case 'vmess': return '#6366f1'   // indigo
    case 'shadowsocks':
    case 'ss': return '#0ea5e9'      // sky
    case 'trojan': return '#a855f7'  // purple
    case 'hysteria2':
    case 'hy2': return '#f59e0b'     // amber
    default: return '#ff6333'        // vision orange (VLESS)
  }
}

// ---------------------------------------------------------------------------
// ServersView (default export)
// ---------------------------------------------------------------------------

export function ServersView() {
  const { t } = useT()
  const qc = useQueryClient()
  const activeServerId = useVisionStore((s) => s.activeServerId)
  const setActiveServerId = useVisionStore((s) => s.setActiveServerId)
  const pingMs = useVisionStore((s) => s.pingMs)
  const setPing = useVisionStore((s) => s.setPing)
  const removePing = useVisionStore((s) => s.removePing)

  const [keyInput, setKeyInput] = useState('')
  const [subInput, setSubInput] = useState('')
  const [subLoading, setSubLoading] = useState(false)
  const [addOpen, setAddOpen] = useState(false)
  const [configureServer, setConfigureServer] = useState<Server | null>(null)
  const [deleteServer, setDeleteServer] = useState<Server | null>(null)
  const [pinging, setPinging] = useState<Set<string>>(() => new Set())

  // --- data: server list (Tauri bridge in desktop, HTTP API in browser) --
  const { data: servers, isLoading } = useQuery({
    queryKey: ['servers'],
    queryFn: bridgeListServers,
  })

  // --- mutations ---------------------------------------------------------
  const importMut = useMutation({
    mutationFn: bridgeImportVless,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.imported'))
      setKeyInput('')
    },
    onError: () => toast.error(t('servers.parseError')),
  })

  const activateMut = useMutation({
    mutationFn: bridgeActivateServer,
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: ['servers'] })
      setActiveServerId(id)
    },
  })

  const deleteMut = useMutation({
    mutationFn: bridgeDeleteServer,
    onSuccess: (_data, id) => {
      // Never leave the store pointing at a deleted server.
      if (id === activeServerId) setActiveServerId(null)
      removePing(id)
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.deleted'))
      setDeleteServer(null)
    },
    onError: () => toast.error(t('common.error')),
  })

  // --- handlers ----------------------------------------------------------
  function handleImport() {
    const key = keyInput.trim()
    if (!key) return
    importMut.mutate(key)
  }

  async function handlePaste() {
    try {
      const text = await navigator.clipboard.readText()
      if (text) {
        setKeyInput(text.trim())
      } else {
        toast.error(t('servers.parseError'))
      }
    } catch {
      // clipboard read can throw (permissions / insecure context)
      toast.error(t('servers.parseError'))
    }
  }

  async function handleSubscription() {
    const url = subInput.trim()
    if (!url) return
    setSubLoading(true)
    try {
      const result = await bridgeImportSubscription(url)
      qc.invalidateQueries({ queryKey: ['servers'] })
      if (result.imported > 0) {
        toast.success(`${t('servers.subscriptionImported')} (${result.imported})`)
        setSubInput('')
      } else {
        toast.error(t('servers.subscriptionNone'))
      }
      if (result.failed > 0) {
        toast.error(`${result.failed} ${t('servers.subscriptionFailedCount')}`)
      }
      for (const w of result.warnings ?? []) {
        toast.warning(w)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('servers.subscriptionFailed'))
    } finally {
      setSubLoading(false)
    }
  }

  function handlePing(id: string) {
    setPinging((prev) => new Set(prev).add(id))
    bridgePingServer(id)
      .then((ms) => setPing(id, ms))
      .catch(() => toast.error(t('common.error')))
      .finally(() => {
        setPinging((prev) => {
          const next = new Set(prev)
          next.delete(id)
          return next
        })
      })
  }

  function handleConfirmDelete() {
    if (!deleteServer) return
    deleteMut.mutate(deleteServer.id)
  }

  const list = servers ?? []

  // --- render ------------------------------------------------------------
  return (
    <div className="vision-sector-in mx-auto w-full max-w-4xl px-4 pb-32 pt-6 sm:px-6">
      {/* ── Header ──────────────────────────────────────────────────── */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-display text-4xl leading-none tracking-tight sm:text-5xl">
            {t('servers.title')}
          </h1>
          <p className="mt-2 text-sm text-foreground/55">
            {t('servers.subtitle')}
          </p>
        </div>
        <Button onClick={() => setAddOpen(true)} className="gap-2">
          <Plus size={16} />
          {t('servers.add')}
        </Button>
      </header>

      {/* ── Quick import bar ────────────────────────────────────────── */}
      <div className="glass-panel mt-6 rounded-xl p-3">
        {/* VLESS key import bar */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleImport()
            }}
            placeholder="vless://uuid@host:port?..."
            className="flex-1 font-mono text-xs sm:text-sm"
            aria-label={t('servers.addKey')}
          />
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handlePaste}
              className="gap-2"
            >
              <ClipboardPaste size={14} />
              <span className="hidden sm:inline">
                {t('servers.importFromClipboard')}
              </span>
            </Button>
            <Button
              size="sm"
              onClick={handleImport}
              disabled={!keyInput.trim() || importMut.isPending}
              className="gap-2"
            >
              {importMut.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Download size={14} />
              )}
              {t('servers.save')}
            </Button>
          </div>
        </div>
        <p className="mt-2 px-1 text-xs text-foreground/45">
          {t('servers.emptyHint')}
        </p>

        {/* Divider */}
        <div className="my-3 flex items-center gap-3">
          <Separator className="flex-1" />
          <span className="text-[10px] uppercase tracking-widest text-foreground/40">
            {t('servers.orSubscription')}
          </span>
          <Separator className="flex-1" />
        </div>

        {/* Subscription URL import bar */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            value={subInput}
            onChange={(e) => setSubInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSubscription()
            }}
            placeholder="https://example.com/subscription..."
            className="flex-1 font-mono text-xs sm:text-sm"
            aria-label={t('servers.orSubscription')}
          />
          <Button
            size="sm"
            onClick={handleSubscription}
            disabled={!subInput.trim() || subLoading}
            className="gap-2"
          >
            {subLoading ? (
              <Loader2 size={14} className="animate-spin" />
            ) : (
              <ListPlus size={14} />
            )}
            {t('servers.importSubscription')}
          </Button>
        </div>
        <p className="mt-2 px-1 text-xs text-foreground/45">
          {t('servers.subscriptionHint')}
        </p>
      </div>

      {/* ── List / loading / empty ──────────────────────────────────── */}
      {isLoading ? (
        <div className="mt-12 flex justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-foreground/40" />
        </div>
      ) : list.length === 0 ? (
        <EmptyState onAdd={() => setAddOpen(true)} />
      ) : (
        <div className="vision-scroll mt-6 max-h-[calc(100vh-340px)] space-y-3 overflow-y-auto pr-1">
          <AnimatePresence initial={false}>
            {list.map((s) => (
              <motion.div
                key={s.id}
                layout
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8, scale: 0.98 }}
                transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              >
                <ServerCard
                  server={s}
                  pingMs={pingMs[s.id]}
                  pinging={pinging.has(s.id)}
                  activating={activateMut.isPending && activateMut.variables === s.id}
                  onActivate={() => activateMut.mutate(s.id)}
                  onConfigure={() => setConfigureServer(s)}
                  onPing={() => handlePing(s.id)}
                  onEdit={() => setConfigureServer(s)}
                  onDelete={() => setDeleteServer(s)}
                />
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      )}

      {/* ── Add server dialog ───────────────────────────────────────── */}
      <AddServerDialog open={addOpen} onOpenChange={setAddOpen} />

      {/* ── Configure dialog ────────────────────────────────────────── */}
      <ConfigureDialog
        server={configureServer}
        onOpenChange={(o) => {
          if (!o) setConfigureServer(null)
        }}
      />

      {/* ── Delete confirmation ─────────────────────────────────────── */}
      <AlertDialog
        open={!!deleteServer}
        onOpenChange={(o) => {
          if (!o) setDeleteServer(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('servers.deleteConfirm')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('servers.deleteConfirmHint')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteMut.isPending}>
              {t('common.cancel')}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                handleConfirmDelete()
              }}
              disabled={deleteMut.isPending}
              className="gap-2 bg-destructive text-white hover:bg-destructive/90"
            >
              {deleteMut.isPending ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Trash2 size={14} />
              )}
              {t('common.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ServerCard
// ---------------------------------------------------------------------------

interface ServerCardProps {
  server: Server
  pingMs?: number
  pinging: boolean
  activating: boolean
  onActivate: () => void
  onConfigure: () => void
  onPing: () => void
  onEdit: () => void
  onDelete: () => void
}

function ServerCard({
  server,
  pingMs,
  pinging,
  activating,
  onActivate,
  onConfigure,
  onPing,
  onEdit,
  onDelete,
}: ServerCardProps) {
  const { t } = useT()
  const connState = useVisionStore((s) => s.connState)
  const busy = connState === 'connected' || connState === 'connecting'
  const active = server.is_active

  return (
    <div
      className={cn(
        'glass-panel rounded-2xl p-5 transition-all duration-300',
        active && 'vision-glow border-vision/40',
      )}
    >
      {/* Row 1: dot + name + menu */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={cn(
              'h-2.5 w-2.5 shrink-0 rounded-full transition-colors duration-300',
              !active && 'border border-foreground/30',
            )}
            style={active ? { background: 'var(--vision)' } : undefined}
            aria-label={active ? t('servers.active') : t('servers.inactive')}
          />
          <div className="min-w-0">
            <h3 className="truncate font-display text-lg leading-tight tracking-tight">
              {server.name}
            </h3>
            <p className="truncate font-mono text-xs text-foreground/50">
              {server.address}:{server.port}
            </p>
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              aria-label="more"
            >
              <MoreVertical size={16} />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={onEdit}>
              <Pencil size={14} /> {t('servers.edit')}
            </DropdownMenuItem>
            {!(server.is_active) && (
              <DropdownMenuItem onClick={onActivate} disabled={busy}>
                <Star size={14} /> {t('servers.makeActive')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onConfigure}>
              <Settings2 size={14} /> {t('servers.configure')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onClick={onDelete}
              disabled={active && busy}
            >
              <Trash2 size={14} /> {t('servers.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Row 3: badges */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {/* Protocol badge — the primary indicator (VLESS / VMess / SS / Trojan / HY2) */}
        <Badge
          className="font-mono text-[10px]"
          style={{
            background: protocolColor(server.protocol),
            color: '#fff',
            border: 'none',
          }}
        >
          {protocolLabel(server.protocol)}
        </Badge>
        {server.network && server.network !== 'tcp' && (
          <Badge variant="secondary" className="font-mono text-[10px]">
            {server.network}
          </Badge>
        )}
        {server.flow && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {server.flow}
          </Badge>
        )}
        {server.security && server.security !== 'none' && (
          <Badge variant="outline" className="font-mono text-[10px]">
            {server.security}
          </Badge>
        )}
      </div>

      {/* Row 4: counts + latency */}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground/55">
        <span>
          {server.configs_count} {t('servers.configs').toLowerCase()}
        </span>
        <span className="text-foreground/20">·</span>
        <span>
          {server.sessions_count} {t('statistics.sessions').toLowerCase()}
        </span>
        <span className="text-foreground/20">·</span>
        <span className="flex items-center gap-1">
          <Activity size={11} />
          {pingMs != null ? `${pingMs}${t('servers.ms')}` : '—'}
        </span>
      </div>

      {/* Row 5: actions */}
      <div className="mt-4 flex flex-wrap gap-2">
        {!(server.is_active) && (
          <Button
            size="sm"
            variant="outline"
            onClick={onActivate}
            disabled={activating || busy}
            className="gap-1.5"
          >
            {activating ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Star size={13} />
            )}
            {t('servers.makeActive')}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={onConfigure}
          className="gap-1.5"
        >
          <Settings2 size={13} /> {t('servers.configure')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onPing}
          disabled={pinging}
          className="gap-1.5"
        >
          {pinging ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Zap size={13} />
          )}
          {t('servers.testLatency')}
        </Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

function EmptyState({ onAdd }: { onAdd: () => void }) {
  const { t } = useT()
  return (
    <div className="mt-12 flex flex-col items-center justify-center gap-4 px-4 text-center">
      <div className="relative h-16 w-16 opacity-40">
        <Image
          src="/logo/vision-logo-white-transparent-bg.png"
          alt=""
          fill
          sizes="64px"
          className="object-contain"
        />
      </div>
      <div className="max-w-sm space-y-1">
        <p className="text-sm text-foreground/60">{t('servers.empty')}</p>
        <p className="text-xs text-foreground/40">{t('servers.emptyHint')}</p>
      </div>
      <Button onClick={onAdd} className="gap-2">
        <Plus size={16} /> {t('servers.add')}
      </Button>
    </div>
  )
}

// ---------------------------------------------------------------------------
// AddServerDialog
// ---------------------------------------------------------------------------

function AddServerDialog({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [pending, setPending] = useState(false)

  async function handleSubmit(form: ServerFormValues) {
    if (!form.name.trim() || !form.address.trim() || !form.uuid.trim()) {
      toast.error(t('common.error'))
      return
    }
    const port = Number(form.port)
    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      toast.error(t('common.error'))
      return
    }
    setPending(true)
    try {
      await bridgeCreateServer({
        ...makeServer({ id: crypto.randomUUID() }),
        ...formFields(form),
      })
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.saved'))
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('servers.add')}</DialogTitle>
          <DialogDescription>{t('servers.subtitle')}</DialogDescription>
        </DialogHeader>
        <ServerForm
          key="add"
          initial={EMPTY_FORM}
          onSubmit={handleSubmit}
          pending={pending}
          submitLabel={t('common.save')}
          onCancel={() => onOpenChange(false)}
          cancelLabel={t('common.cancel')}
        />
      </DialogContent>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// ConfigureDialog (edit server + manage configs)
// ---------------------------------------------------------------------------

function ConfigureDialog({
  server,
  onOpenChange,
}: {
  server: Server | null
  onOpenChange: (o: boolean) => void
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [pending, setPending] = useState(false)

  async function handleSubmit(form: ServerFormValues) {
    if (!server) return
    const port = Number(form.port)
    if (!Number.isFinite(port) || port <= 0 || port > 65535) {
      toast.error(t('common.error'))
      return
    }
    setPending(true)
    try {
      // Spread the original server first: fields the form does not render
      // (obfs, plugin, pin, port ranges, counters, provenance) survive the
      // edit instead of being wiped to defaults.
      await bridgeUpdateServer({
        ...server,
        ...formFields(form),
      })
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.updated'))
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog open={!!server} onOpenChange={onOpenChange}>
      <DialogContent className="vision-scroll max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('servers.configure')}</DialogTitle>
          <DialogDescription>{server?.name ?? ''}</DialogDescription>
        </DialogHeader>

        {server && (
          <ServerForm
            key={server.id}
            initial={toForm(server)}
            onSubmit={handleSubmit}
            pending={pending}
            submitLabel={t('servers.save')}
          />
        )}

        <Separator />

        {server && <ConfigsSection serverId={server.id} />}
      </DialogContent>
    </Dialog>
  )
}

/** Map a canonical server row to form values for the edit form. */
function toForm(s: Server): ServerFormValues {
  return {
    name: s.name,
    address: s.address,
    port: String(s.port),
    uuid: s.uuid,
    protocol: s.protocol || 'vless',
    encryption: s.encryption || 'none',
    network: s.network || 'tcp',
    flow: s.flow ?? '',
    sni: s.sni ?? '',
    security: s.security || 'none',
    ws_path: s.ws_path ?? '',
    ws_host: s.ws_host ?? '',
    grpc_service_name: s.grpc_service_name ?? '',
    reality_public_key: s.reality_public_key ?? '',
    reality_short_id: s.reality_short_id ?? '',
    tls_insecure: !!s.tls_insecure,
    alpn: s.alpn ?? '',
    utls_fingerprint: s.utls_fingerprint ?? 'chrome',
    routing: s.routing || 'bypass-lan',
    dns_servers: s.dns_servers || '1.1.1.1,8.8.8.8',
    mtu: String(s.mtu || 1420),
  }
}

// ---------------------------------------------------------------------------
// ServerForm (shared by add + edit)
// ---------------------------------------------------------------------------

interface ServerFormProps {
  initial: ServerFormValues
  onSubmit: (v: ServerFormValues) => void
  pending?: boolean
  submitLabel: string
  onCancel?: () => void
  cancelLabel?: string
}

function ServerForm({
  initial,
  onSubmit,
  pending,
  submitLabel,
  onCancel,
  cancelLabel,
}: ServerFormProps) {
  const { t } = useT()
  const [form, setForm] = useState<ServerFormValues>(initial)
  const set = (k: keyof ServerFormValues, v: string) =>
    setForm((f) => ({ ...f, [k]: v }))

  const showSecurity = form.protocol === 'vless' || form.protocol === 'vmess'
  const showWs =
    form.network === 'ws' || form.network === 'http' || form.network === 'httpupgrade'
  const showGrpc = form.network === 'grpc'
  const isReality = showSecurity && form.security === 'reality'
  const showTls =
    form.security !== 'none' ||
    form.protocol === 'trojan' ||
    form.protocol === 'hysteria2'

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    onSubmit(form)
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('servers.name')} className="sm:col-span-2">
          <Input
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            placeholder="My server"
          />
        </Field>
        <Field label={t('servers.address')}>
          <Input
            value={form.address}
            onChange={(e) => set('address', e.target.value)}
            placeholder="example.com"
          />
        </Field>
        <Field label={t('servers.port')}>
          <Input
            type="number"
            value={form.port}
            onChange={(e) => set('port', e.target.value)}
            placeholder="443"
          />
        </Field>
        <Field label={t('servers.userId')} className="sm:col-span-2">
          <Input
            value={form.uuid}
            onChange={(e) => set('uuid', e.target.value)}
            className="font-mono text-xs"
            placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          />
        </Field>
        <Field label={t('servers.protocol')}>
          <Select value={form.protocol} onValueChange={(v) => set('protocol', v)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROTOCOLS.map((p) => (
                <SelectItem key={p} value={p}>
                  {protocolLabel(p)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t('servers.encryption')}>
          <Input
            value={form.encryption}
            onChange={(e) => set('encryption', e.target.value)}
            placeholder="none"
          />
        </Field>
        <Field label={t('servers.network')}>
          <Select value={form.network} onValueChange={(v) => set('network', v)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {NETWORKS.map((n) => (
                <SelectItem key={n} value={n}>
                  {n}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {showSecurity && (
          <Field label={t('servers.security')}>
            <Select value={form.security} onValueChange={(v) => set('security', v)}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SECURITIES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {s}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
        <Field label={t('servers.flow')}>
          <Input
            value={form.flow}
            onChange={(e) => set('flow', e.target.value)}
            placeholder="xtls-rprx-vision"
          />
        </Field>
        <Field label={t('servers.sni')}>
          <Input
            value={form.sni}
            onChange={(e) => set('sni', e.target.value)}
            placeholder="example.com"
          />
        </Field>
        <Field label={t('servers.routing')}>
          <Select value={form.routing} onValueChange={(v) => set('routing', v)}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROUTINGS.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {t(r.labelKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label={t('servers.mtu')}>
          <Input
            type="number"
            value={form.mtu}
            onChange={(e) => set('mtu', e.target.value)}
          />
        </Field>
        <Field label={t('servers.dnsServers')} className="sm:col-span-2">
          <Input
            value={form.dns_servers}
            onChange={(e) => set('dns_servers', e.target.value)}
            placeholder="1.1.1.1,8.8.8.8"
            className="font-mono text-xs"
          />
        </Field>
        {showWs && (
          <>
            <Field label={t('servers.wsPath')}>
              <Input
                value={form.ws_path}
                onChange={(e) => set('ws_path', e.target.value)}
                placeholder="/"
                className="font-mono text-xs"
              />
            </Field>
            <Field label={t('servers.wsHost')}>
              <Input
                value={form.ws_host}
                onChange={(e) => set('ws_host', e.target.value)}
                placeholder="cdn.example.com"
                className="font-mono text-xs"
              />
            </Field>
          </>
        )}
        {showGrpc && (
          <Field label={t('servers.grpcService')} className="sm:col-span-2">
            <Input
              value={form.grpc_service_name}
              onChange={(e) => set('grpc_service_name', e.target.value)}
              className="font-mono text-xs"
            />
          </Field>
        )}
        {isReality && (
          <>
            <Field label={t('servers.realityPublicKey')}>
              <Input
                value={form.reality_public_key}
                onChange={(e) => set('reality_public_key', e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
            <Field label={t('servers.realityShortId')}>
              <Input
                value={form.reality_short_id}
                onChange={(e) => set('reality_short_id', e.target.value)}
                className="font-mono text-xs"
              />
            </Field>
          </>
        )}
        {showTls && (
          <>
            <Field label={t('servers.alpn')}>
              <Input
                value={form.alpn}
                onChange={(e) => set('alpn', e.target.value)}
                placeholder="h2,http/1.1"
                className="font-mono text-xs"
              />
            </Field>
            <Field label={t('servers.utlsFingerprint')}>
              <Input
                value={form.utls_fingerprint}
                onChange={(e) => set('utls_fingerprint', e.target.value)}
                placeholder="chrome"
                className="font-mono text-xs"
              />
            </Field>
            <div className="sm:col-span-2">
              <SwitchRow
                label={t('servers.allowInsecure')}
                checked={form.tls_insecure}
                onCheckedChange={(v) =>
                  setForm((f) => ({ ...f, tls_insecure: v }))
                }
              />
            </div>
          </>
        )}
      </div>
      <div className="flex justify-end gap-2">
        {onCancel && (
          <Button type="button" variant="outline" onClick={onCancel}>
            {cancelLabel ?? t('common.cancel')}
          </Button>
        )}
        <Button type="submit" disabled={pending}>
          {pending && <Loader2 size={14} className="animate-spin" />}
          {submitLabel}
        </Button>
      </div>
    </form>
  )
}

function Field({
  label,
  children,
  className,
}: {
  label: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label className="text-xs text-foreground/60">{label}</Label>
      {children}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ConfigsSection — list configs as t-acc accordions + new-config form
// ---------------------------------------------------------------------------

function ConfigsSection({ serverId }: { serverId: string }) {
  const { t } = useT()
  const [openAcc, setOpenAcc] = useState<Set<string>>(() => new Set())
  const [showNew, setShowNew] = useState(false)

  const { data: configs } = useQuery({
    queryKey: ['server', serverId, 'configs'],
    queryFn: () => bridgeListServerConfigs(serverId),
    enabled: !!serverId,
  })

  function toggle(id: string) {
    setOpenAcc((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const list = configs ?? []

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-display text-sm tracking-tight text-foreground/70">
          {t('servers.configs')} ({list.length})
        </h4>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setShowNew((s) => !s)}
          className="gap-1.5"
        >
          <Plus size={13} /> {t('servers.newConfig')}
        </Button>
      </div>

      {showNew && (
        <NewConfigForm
          serverId={serverId}
          onDone={() => setShowNew(false)}
        />
      )}

      {list.length === 0 && !showNew ? (
        <p className="rounded-lg border border-dashed border-foreground/15 px-4 py-6 text-center text-xs text-foreground/45">
          {t('servers.noConfigs')}
        </p>
      ) : (
        <div className="space-y-2">
          {list.map((c) => (
            <ConfigAccordionItem
              key={c.id}
              config={c}
              serverId={serverId}
              open={openAcc.has(c.id)}
              onToggle={() => toggle(c.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// ConfigAccordionItem — uses transitions.dev .t-acc markup
// ---------------------------------------------------------------------------

function ConfigAccordionItem({
  config,
  serverId,
  open,
  onToggle,
}: {
  config: Config
  serverId: string
  open: boolean
  onToggle: () => void
}) {
  return (
    <div className="t-acc glass-panel rounded-lg" data-open={open}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="t-acc-head flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors hover:bg-foreground/5"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Settings2 size={14} className="shrink-0 text-foreground/50" />
          <span className="truncate font-display text-sm tracking-tight">
            {config.name}
          </span>
        </span>
        <span className="t-acc-chevron text-foreground/40">
          <ChevronDown size={14} />
        </span>
      </button>
      <div className="t-acc-panel">
        <div className="t-acc-panel-inner">
          <div className="px-4 pb-4 pt-1">
            <ConfigForm key={config.id} config={config} serverId={serverId} />
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// ConfigForm — edit a single config (name, mtu, dns, routing, switches)
// ---------------------------------------------------------------------------

function ConfigForm({ config, serverId }: { config: Config; serverId: string }) {
  const { t } = useT()
  const qc = useQueryClient()

  const [name, setName] = useState(config.name)
  const [mtu, setMtu] = useState(String(config.mtu))
  const [dnsServers, setDnsServers] = useState(config.dns_servers)
  const [routing, setRouting] = useState(config.routing)
  const [autoConnect, setAutoConnect] = useState(config.auto_connect)
  const [killSwitch, setKillSwitch] = useState(config.kill_switch)
  const [splitTunnel, setSplitTunnel] = useState(config.split_tunnel)
  const [pending, setPending] = useState(false)
  const [delPending, setDelPending] = useState(false)

  function invalidateAll() {
    qc.invalidateQueries({ queryKey: ['server', serverId, 'configs'] })
    qc.invalidateQueries({ queryKey: ['server', serverId] })
    qc.invalidateQueries({ queryKey: ['servers'] })
  }

  async function handleSave() {
    if (!name.trim()) {
      toast.error(t('common.error'))
      return
    }
    setPending(true)
    try {
      const mtuNum = Number(mtu)
      await bridgeSaveServerConfig({
        ...config,
        name: name.trim(),
        mtu: Number.isFinite(mtuNum) && mtuNum > 0 ? Math.trunc(mtuNum) : 1420,
        dns_servers: dnsServers,
        routing,
        auto_connect: autoConnect,
        kill_switch: killSwitch,
        split_tunnel: splitTunnel,
      })
      invalidateAll()
      toast.success(t('servers.saved'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  async function handleDelete() {
    setDelPending(true)
    try {
      await bridgeDeleteServerConfig(config.id, serverId)
      invalidateAll()
      toast.success(t('servers.deleted'))
    } catch {
      toast.error(t('common.error'))
    } finally {
      setDelPending(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label={t('servers.configName')}>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('servers.mtu')}>
          <Input
            type="number"
            value={mtu}
            onChange={(e) => setMtu(e.target.value)}
          />
        </Field>
        <Field label={t('servers.dnsServers')} className="sm:col-span-2">
          <Input
            value={dnsServers}
            onChange={(e) => setDnsServers(e.target.value)}
            placeholder="1.1.1.1,8.8.8.8"
            className="font-mono text-xs"
          />
        </Field>
        <Field label={t('servers.routing')} className="sm:col-span-2">
          <Select value={routing} onValueChange={setRouting}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ROUTINGS.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {t(r.labelKey)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>

      <div className="space-y-2">
        <SwitchRow
          label={t('servers.autoConnect')}
          checked={autoConnect}
          onCheckedChange={setAutoConnect}
        />
        <SwitchRow
          label={t('servers.killSwitch')}
          checked={killSwitch}
          onCheckedChange={setKillSwitch}
        />
        <SwitchRow
          label={t('servers.splitTunnel')}
          checked={splitTunnel}
          onCheckedChange={setSplitTunnel}
        />
      </div>

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          size="sm"
          variant="ghost"
          onClick={handleDelete}
          disabled={delPending}
          className="gap-1.5 text-destructive hover:text-destructive"
        >
          {delPending ? (
            <Loader2 size={13} className="animate-spin" />
          ) : (
            <Trash2 size={13} />
          )}
          {t('common.delete')}
        </Button>
        <Button size="sm" onClick={handleSave} disabled={pending}>
          {pending && <Loader2 size={13} className="animate-spin" />}
          {t('servers.save')}
        </Button>
      </div>
    </div>
  )
}

function SwitchRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string
  checked: boolean
  onCheckedChange: (v: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-foreground/10 bg-foreground/[0.02] px-3 py-2">
      <span className="text-sm">{label}</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  )
}

// ---------------------------------------------------------------------------
// NewConfigForm — inline form for creating a config
// ---------------------------------------------------------------------------

function NewConfigForm({
  serverId,
  onDone,
}: {
  serverId: string
  onDone: () => void
}) {
  const { t } = useT()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [pending, setPending] = useState(false)

  async function handleCreate() {
    if (!name.trim()) {
      toast.error(t('common.error'))
      return
    }
    setPending(true)
    try {
      await bridgeSaveServerConfig({
        id: '',
        server_id: serverId,
        name: name.trim(),
        mtu: 1420,
        dns_servers: '1.1.1.1,8.8.8.8',
        routing: 'bypass-lan',
        auto_connect: false,
        kill_switch: true,
        split_tunnel: false,
        created_at: '',
        updated_at: '',
      })
      qc.invalidateQueries({ queryKey: ['server', serverId, 'configs'] })
      qc.invalidateQueries({ queryKey: ['server', serverId] })
      qc.invalidateQueries({ queryKey: ['servers'] })
      toast.success(t('servers.saved'))
      onDone()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('common.error'))
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="glass-panel rounded-lg p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCreate()
          }}
          placeholder={t('servers.configName')}
          className="flex-1"
          autoFocus
        />
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={handleCreate}
            disabled={pending || !name.trim()}
            className="gap-1.5"
          >
            {pending ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <Plus size={13} />
            )}
            {t('common.save')}
          </Button>
          <Button size="sm" variant="ghost" onClick={onDone}>
            {t('common.cancel')}
          </Button>
        </div>
      </div>
    </div>
  )
}
