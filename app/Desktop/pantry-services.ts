import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface PantryServicePortAssignment {
  project: string
  port: number
  root: string
  running: boolean
  pid: number
  label: string
}

export interface PantryServiceItem {
  id: string
  name: string
  category: string
  defaultPort: number
  running: boolean
  configured: boolean
  autoStart: boolean
  pid: number
  activePort: number
  iconUrl: string
  assignments: PantryServicePortAssignment[]
  hasLogs: boolean
  hasData: boolean
  launchAgentLabel: string
}

export interface PantryServicesOverview {
  services: PantryServiceItem[]
  categories: string[]
  counts: {
    total: number
    running: number
    configured: number
    autoStart: number
  }
  logsDir: string
  dataDir: string
}

const SERVICE_DOMAINS: Record<string, string> = {
  postgres: 'postgresql.org',
  redis: 'redis.io',
  mysql: 'mysql.com',
  mariadb: 'mariadb.org',
  mongodb: 'mongodb.com',
  meilisearch: 'meilisearch.com',
  elasticsearch: 'elastic.co',
  opensearch: 'opensearch.org',
  influxdb: 'influxdata.com',
  cockroachdb: 'cockroachlabs.com',
  neo4j: 'neo4j.com',
  clickhouse: 'clickhouse.com',
  memcached: 'memcached.org',
  couchdb: 'couchdb.apache.org',
  cassandra: 'cassandra.apache.org',
  surrealdb: 'surrealdb.com',
  typesense: 'typesense.org',
  tidb: 'pingcap.com',
  valkey: 'valkey.io',
  dragonflydb: 'dragonflydb.io',
  keydb: 'docs.keydb.dev',
  scylladb: 'scylladb.com',
  ferretdb: 'ferretdb.com',
  zookeeper: 'zookeeper.apache.org',
  solr: 'solr.apache.org',
  kafka: 'kafka.apache.org',
  rabbitmq: 'rabbitmq.com',
  pulsar: 'pulsar.apache.org',
  nats: 'nats.io',
  mosquitto: 'mosquitto.org',
  redpanda: 'redpanda.com',
  prometheus: 'prometheus.io',
  grafana: 'grafana.com',
  jaeger: 'jaegertracing.io',
  loki: 'grafana.com',
  alertmanager: 'prometheus.io',
  victoriametrics: 'victoriametrics.com',
  traefik: 'traefik.io',
  haproxy: 'haproxy.org',
  varnish: 'varnish-cache.org',
  envoy: 'envoyproxy.io',
  vault: 'vaultproject.io',
  consul: 'consul.io',
  nomad: 'nomadproject.io',
  etcd: 'etcd.io',
  minio: 'min.io',
  sonarqube: 'sonarsource.com',
  temporal: 'temporal.io',
  jenkins: 'jenkins.io',
  localstack: 'localstack.cloud',
  verdaccio: 'verdaccio.org',
  gitea: 'gitea.io',
  mail: 'mailpit.axllent.org',
  mailpit: 'mailpit.axllent.org',
  ollama: 'ollama.com',
  hasura: 'hasura.io',
  keycloak: 'keycloak.org',
  nginx: 'nginx.org',
  caddy: 'caddyserver.com',
  httpd: 'httpd.apache.org',
  'php-fpm': 'php.net',
  pocketbase: 'pocketbase.io',
  dnsmasq: 'thekelleys.org.uk',
  coredns: 'coredns.io',
  unbound: 'nlnetlabs.nl',
  cloudflared: 'cloudflare.com',
  doppler: 'doppler.com',
  syncthing: 'syncthing.net',
  tor: 'torproject.org',
}

interface CatalogServiceDef {
  id: string
  name: string
  category: string
  defaultPort: number
}

const FALLBACK_SERVICES: CatalogServiceDef[] = [
  { id: 'postgres', name: 'PostgreSQL', category: 'Databases', defaultPort: 5432 },
  { id: 'redis', name: 'Redis', category: 'Databases', defaultPort: 6379 },
  { id: 'mysql', name: 'MySQL', category: 'Databases', defaultPort: 3306 },
  { id: 'mariadb', name: 'MariaDB', category: 'Databases', defaultPort: 3306 },
  { id: 'mongodb', name: 'MongoDB', category: 'Databases', defaultPort: 27017 },
  { id: 'meilisearch', name: 'Meilisearch', category: 'Databases', defaultPort: 7700 },
  { id: 'typesense', name: 'Typesense', category: 'Databases', defaultPort: 8108 },
  { id: 'memcached', name: 'Memcached', category: 'Databases', defaultPort: 11211 },
  { id: 'minio', name: 'MinIO', category: 'Infrastructure & Tools', defaultPort: 9000 },
  { id: 'mailpit', name: 'Mailpit', category: 'Development & CI/CD', defaultPort: 8025 },
  { id: 'ollama', name: 'Ollama', category: 'Development & CI/CD', defaultPort: 11434 },
  { id: 'nginx', name: 'Nginx', category: 'Web Servers', defaultPort: 8080 },
  { id: 'caddy', name: 'Caddy', category: 'Web Servers', defaultPort: 2015 },
  { id: 'prometheus', name: 'Prometheus', category: 'Monitoring & Observability', defaultPort: 9090 },
  { id: 'grafana', name: 'Grafana', category: 'Monitoring & Observability', defaultPort: 3000 },
  { id: 'rabbitmq', name: 'RabbitMQ', category: 'Message Queues & Streaming', defaultPort: 5672 },
  { id: 'kafka', name: 'Apache Kafka', category: 'Message Queues & Streaming', defaultPort: 9092 },
  { id: 'pocketbase', name: 'PocketBase', category: 'Application Servers', defaultPort: 8095 },
]

let cachedServiceCatalog: CatalogServiceDef[] | null = null

function serviceIconUrl(id: string): string {
  const host = SERVICE_DOMAINS[id] || `${id}.org`
  return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${encodeURIComponent(host)}&size=128`
}

function toTilde(absPath: string): string {
  const home = homedir()
  return absPath.startsWith(`${home}/`) ? `~${absPath.slice(home.length)}` : absPath
}

function loadServiceCatalog(cliPath: string): CatalogServiceDef[] {
  if (cachedServiceCatalog && cachedServiceCatalog.length > 0)
    return cachedServiceCatalog
  if (cliPath && existsSync(cliPath)) {
    try {
      const out = execFileSync(cliPath, ['services'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 4000,
      })
      const parsed: CatalogServiceDef[] = []
      let currentCat = 'Services'
      for (const rawLine of out.split(/\r?\n/)) {
        const catMatch = rawLine.match(/^\[([^\]]+)\]\s*$/)
        if (catMatch) {
          const cat = catMatch[1].trim()
          if (cat === 'Service Groups' || cat === 'Usage')
            break
          currentCat = cat
          continue
        }
        const rowMatch = rawLine.match(/^\s{2}([a-z0-9-]+)\s+(.+?)\s+\((port\s+(\d+)|no port)\)\s*$/i)
        if (rowMatch) {
          parsed.push({
            id: rowMatch[1].trim(),
            name: rowMatch[2].trim(),
            category: currentCat,
            defaultPort: rowMatch[4] ? Number.parseInt(rowMatch[4], 10) : 0,
          })
        }
      }
      if (parsed.length > 0) {
        cachedServiceCatalog = parsed
        return parsed
      }
    }
    catch {}
  }
  cachedServiceCatalog = FALLBACK_SERVICES
  return FALLBACK_SERVICES
}

function readLaunchctlPantryStatus(): Map<string, { pid: number, exitCode: number }> {
  const map = new Map<string, { pid: number, exitCode: number }>()
  try {
    const out = execFileSync('/bin/launchctl', ['list'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 3000,
    })
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes('com.pantry.'))
        continue
      const parts = line.trim().split(/\s+/)
      if (parts.length < 3)
        continue
      const pid = parts[0] === '-' ? 0 : (Number.parseInt(parts[0], 10) || 0)
      const exitCode = Number.parseInt(parts[1], 10) || 0
      const label = parts[2]
      map.set(label, { pid, exitCode })
    }
  }
  catch {}
  return map
}

function readLaunchAgentLabels(): Set<string> {
  const dir = join(homedir(), 'Library/LaunchAgents')
  const labels = new Set<string>()
  if (!existsSync(dir))
    return labels
  try {
    for (const file of readdirSync(dir)) {
      if (file.startsWith('com.pantry.') && file.endsWith('.plist'))
        labels.add(file.slice(0, -6))
    }
  }
  catch {}
  return labels
}

interface RawPortAssignment {
  project?: string
  service?: string
  port?: number
  root?: string
}

function readPortAssignments(): RawPortAssignment[] {
  const file = join(homedir(), '.local/share/pantry/ports.json')
  if (!existsSync(file))
    return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { assignments?: RawPortAssignment[] }
    return Array.isArray(parsed.assignments) ? parsed.assignments : []
  }
  catch {
    return []
  }
}

export function scanPantryServices(cliPath: string): PantryServicesOverview {
  const catalog = loadServiceCatalog(cliPath)
  const launchctlMap = readLaunchctlPantryStatus()
  const launchAgents = readLaunchAgentLabels()
  const rawPorts = readPortAssignments()

  const pantryShare = join(homedir(), '.local/share/pantry')
  const logsDir = join(pantryShare, 'logs')
  const dataDir = join(pantryShare, 'data')

  const dataEntries = new Set<string>()
  if (existsSync(dataDir)) {
    try {
      for (const e of readdirSync(dataDir))
        dataEntries.add(e.toLowerCase())
    }
    catch {}
  }

  const logEntries = new Set<string>()
  if (existsSync(logsDir)) {
    try {
      for (const e of readdirSync(logsDir))
        logEntries.add(e.toLowerCase())
    }
    catch {}
  }

  const byService = new Map<string, PantryServicePortAssignment[]>()
  for (const row of rawPorts) {
    const svc = String(row.service ?? '').trim().toLowerCase()
    const proj = String(row.project ?? '').trim()
    const root = String(row.root ?? '').trim()
    if (!svc || !root || root.startsWith('/private/tmp/') || root.includes('/.claude/worktrees/') || root.includes('/.codex/worktrees/') || root.includes('-worktrees/'))
      continue
    const label = `com.pantry.${proj}.${svc}`
    const live = launchctlMap.get(label)
    const list = byService.get(svc) ?? []
    list.push({
      project: proj,
      port: Number(row.port ?? 0) || 0,
      root: toTilde(root),
      running: Boolean(live && live.pid > 0),
      pid: live?.pid ?? 0,
      label,
    })
    byService.set(svc, list)
  }

  const services: PantryServiceItem[] = catalog.map((def) => {
    const globalLabel = `com.pantry.${def.id}`
    const globalLive = launchctlMap.get(globalLabel)
    const assignments = byService.get(def.id) ?? []

    // Also include any running launchctl com.pantry.<hash>.<service> whose project wasn't in filtered ports
    let runningPid = globalLive?.pid ?? 0
    let runningLabel = runningPid > 0 ? globalLabel : ''
    let activePort = def.defaultPort

    for (const a of assignments) {
      if (a.running && runningPid === 0) {
        runningPid = a.pid
        runningLabel = a.label
        activePort = a.port || def.defaultPort
      }
    }
    if (runningPid === 0) {
      for (const [label, status] of launchctlMap.entries()) {
        if (status.pid > 0 && label.endsWith(`.${def.id}`)) {
          runningPid = status.pid
          runningLabel = label
          break
        }
      }
    }

    const autoStart = launchAgents.has(globalLabel) || assignments.some(a => launchAgents.has(a.label))
    const hasData = dataEntries.has(def.id) || [...dataEntries].some(e => e.endsWith(`-${def.id}`) || e.includes(def.id))
    const hasLogs = logEntries.has(`${def.id}.log`) || logEntries.has(def.id) || assignments.some(a => logEntries.has(a.project.toLowerCase()))
    const configured = runningPid > 0 || autoStart || assignments.length > 0 || hasData

    return {
      id: def.id,
      name: def.name,
      category: def.category,
      defaultPort: def.defaultPort,
      running: runningPid > 0,
      configured,
      autoStart,
      pid: runningPid,
      activePort,
      iconUrl: serviceIconUrl(def.id),
      assignments: assignments.slice(0, 12),
      hasLogs,
      hasData,
      launchAgentLabel: runningLabel || globalLabel,
    }
  })

  // Running first, then configured, then popular databases, then alphabetical
  const POPULAR = new Set(['postgres', 'redis', 'mysql', 'typesense', 'meilisearch', 'minio', 'mailpit', 'ollama', 'nginx', 'caddy'])
  services.sort((a, b) => {
    if (a.running !== b.running)
      return a.running ? -1 : 1
    if (a.configured !== b.configured)
      return a.configured ? -1 : 1
    const aPop = POPULAR.has(a.id) ? 1 : 0
    const bPop = POPULAR.has(b.id) ? 1 : 0
    if (aPop !== bPop)
      return bPop - aPop
    return a.name.localeCompare(b.name)
  })

  const categories = ['All', ...new Set(services.map(s => s.category))]

  return {
    services,
    categories,
    counts: {
      total: services.length,
      running: services.filter(s => s.running).length,
      configured: services.filter(s => s.configured).length,
      autoStart: services.filter(s => s.autoStart).length,
    },
    logsDir: toTilde(logsDir),
    dataDir: toTilde(dataDir),
  }
}

export function runPantryServiceAction(
  cliPath: string,
  serviceId: string,
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
  cwd?: string,
): { ok: boolean, message: string } {
  if (!cliPath || !existsSync(cliPath))
    return { ok: false, message: 'Pantry CLI not found on this machine.' }
  if (!/^[a-z0-9-]+$/i.test(serviceId))
    return { ok: false, message: 'Invalid service name.' }

  const workDir = cwd && existsSync(cwd) ? cwd : homedir()
  try {
    const out = execFileSync(cliPath, [action, serviceId], {
      cwd: workDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    })
    const line = out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || `Completed pantry ${action} ${serviceId}.`
    return { ok: true, message: line }
  }
  catch (err: any) {
    const stderr = String(err?.stderr || err?.stdout || err?.message || `Could not ${action} ${serviceId}.`).trim()
    const line = stderr.split(/\r?\n/).filter(Boolean).slice(-2).join(' ')
    return { ok: false, message: line }
  }
}

export function readPantryServiceLogs(cliPath: string, serviceId: string): string {
  if (!/^[a-z0-9-]+$/i.test(serviceId))
    return 'Invalid service name.'
  if (cliPath && existsSync(cliPath)) {
    try {
      const out = execFileSync(cliPath, ['logs', serviceId, '--lines', '60'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 4000,
      }).trim()
      if (out)
        return out.split(/\r?\n/).slice(-60).join('\n')
    }
    catch {}
  }

  // Fallback: look for most recent matching log file under ~/.local/share/pantry/logs/
  const logsDir = join(homedir(), '.local/share/pantry/logs')
  if (existsSync(logsDir)) {
    const direct = join(logsDir, `${serviceId}.log`)
    if (existsSync(direct)) {
      try {
        return readFileSync(direct, 'utf8').split(/\r?\n/).slice(-60).join('\n') || '(Log file is empty)'
      }
      catch {}
    }
    try {
      for (const entry of readdirSync(logsDir)) {
        const nested = join(logsDir, entry, `${serviceId}.log`)
        if (existsSync(nested))
          return readFileSync(nested, 'utf8').split(/\r?\n/).slice(-60).join('\n') || '(Log file is empty)'
      }
    }
    catch {}
  }

  return `No log output recorded for ${serviceId} yet. Start ${serviceId} to begin capturing logs.`
}
