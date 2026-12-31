import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface PantryServicePortAssignment {
  project: string
  port: number
  root: string
  running: boolean
  failed: boolean
  exitCode: number
  pid: number
  label: string
  stale: boolean
  staleReason: string
}

export interface PantryServiceItem {
  id: string
  name: string
  category: string
  defaultPort: number
  running: boolean
  failed: boolean
  exitCode: number
  configured: boolean
  autoStart: boolean
  pid: number
  activePort: number
  iconUrl: string
  assignments: PantryServicePortAssignment[]
  hasLogs: boolean
  hasData: boolean
  launchAgentLabel: string
  staleCount: number
}

export interface PantryServicesOverview {
  services: PantryServiceItem[]
  categories: string[]
  counts: {
    total: number
    running: number
    configured: number
    autoStart: number
    failed: number
    stale: number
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

interface ParsedLaunchAgent {
  label: string
  plistPath: string
  serviceId: string
  projectId: string
  projectRoot: string
  port: number
  runAtLoad: boolean
  stdoutPath: string
  stderrPath: string
  programArgs: string[]
  binaryMissing: boolean
  missingBinaryPath: string
  projectMissing: boolean
}

let cachedServiceCatalog: CatalogServiceDef[] | null = null

function serviceIconUrl(id: string): string {
  const host = SERVICE_DOMAINS[id] || `${id}.org`
  return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${encodeURIComponent(host)}&size=128`
}

function toTilde(absPath: string): string {
  const home = homedir()
  return absPath.startsWith(`${home}/`) ? `~${absPath.slice(home.length)}` : absPath
}

function expandTilde(input: string): string {
  if (input === '~')
    return homedir()
  if (input.startsWith('~/'))
    return join(homedir(), input.slice(2))
  return input
}

function isEphemeralPath(root: string): boolean {
  return root.startsWith('/private/tmp/')
    || root.startsWith('/tmp/')
    || root.startsWith('/private/var/folders/')
    || root.includes('/.claude/worktrees/')
    || root.includes('/.codex/worktrees/')
    || root.includes('-worktrees/')
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, '\'')
}

function readPlistStringKey(xml: string, key: string): string {
  const re = new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`, 'i')
  const match = xml.match(re)
  return match ? decodeXmlEntities(match[1].trim()) : ''
}

function readPlistBoolKey(xml: string, key: string): boolean {
  const re = new RegExp(`<key>${key}</key>\\s*<(true|false)\\s*/>`, 'i')
  const match = xml.match(re)
  return match ? match[1].toLowerCase() === 'true' : false
}

function readPlistProgramArgs(xml: string): string[] {
  const arrMatch = xml.match(/<key>ProgramArguments<\/key>\s*<array>([\s\S]*?)<\/array>/i)
  if (!arrMatch)
    return []
  const args: string[] = []
  for (const m of arrMatch[1].matchAll(/<string>([^<]*)<\/string>/gi))
    args.push(decodeXmlEntities(m[1].trim()))
  return args
}

function extractPortFromArgs(args: string[], xml: string): number {
  const pgPort = readPlistStringKey(xml, 'PGPORT')
  if (pgPort && /^\d+$/.test(pgPort))
    return Number.parseInt(pgPort, 10)
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if ((a === '--port' || a === '-p' || a === '--api-port') && args[i + 1] && /^\d+$/.test(args[i + 1]))
      return Number.parseInt(args[i + 1], 10)
    const eqPort = a.match(/^--(?:port|api-port|http-port)=(\d+)$/)
    if (eqPort)
      return Number.parseInt(eqPort[1], 10)
    const addrMatch = a.match(/:(\d{2,5})$/)
    if ((a.includes('127.0.0.1:') || a.includes('localhost:') || a.includes('0.0.0.0:')) && addrMatch)
      return Number.parseInt(addrMatch[1], 10)
  }
  return 0
}

function extractScriptTargetBinary(scriptPath: string): string {
  if (!existsSync(scriptPath))
    return scriptPath
  try {
    const txt = readFileSync(scriptPath, 'utf8')
    const pgMatch = txt.match(/PG_BIN="([^"]+)"/)
    if (pgMatch?.[1])
      return pgMatch[1]
    const rlMatch = txt.match(/readlink -f "([^"]+)"/)
    if (rlMatch?.[1])
      return rlMatch[1]
    const execLine = txt.split(/\r?\n/).find(l => l.trimStart().startsWith('exec "$@" '))
    if (execLine) {
      const rest = execLine.trimStart().slice('exec "$@" '.length).trim()
      const token = (rest.startsWith('"') ? rest.slice(1, rest.indexOf('"', 1)) : rest.split(/\s+/)[0]) || ''
      const cleaned = token.replace(/^["']|["']$/g, '')
      if (cleaned && !cleaned.startsWith('$'))
        return cleaned
    }
  }
  catch {}
  return ''
}

function parseLaunchAgentPlist(plistPath: string, fileName: string): ParsedLaunchAgent | null {
  const stem = fileName.slice('com.pantry.'.length, -'.plist'.length)
  if (!stem)
    return null
  let projectId = ''
  let serviceId = stem
  const dotIdx = stem.indexOf('.')
  if (dotIdx === 8 && /^[0-9a-f]{8}$/i.test(stem.slice(0, 8)) && dotIdx + 1 < stem.length) {
    projectId = stem.slice(0, 8)
    serviceId = stem.slice(dotIdx + 1)
  }

  let xml = ''
  try {
    xml = readFileSync(plistPath, 'utf8')
  }
  catch {
    return null
  }

  const label = readPlistStringKey(xml, 'Label') || fileName.slice(0, -'.plist'.length)
  const programArgs = readPlistProgramArgs(xml)
  const stdoutPath = readPlistStringKey(xml, 'StandardOutPath')
  const stderrPath = readPlistStringKey(xml, 'StandardErrorPath')
  const runAtLoad = readPlistBoolKey(xml, 'RunAtLoad')
  let projectRoot = readPlistStringKey(xml, 'PANTRY_PROJECT_ROOT')
  if (!projectRoot && programArgs.length > 0) {
    const first = programArgs[0]
    const markerIdx = first.indexOf('/pantry/.bin/')
    if (markerIdx > 0)
      projectRoot = first.slice(0, markerIdx)
  }

  let port = extractPortFromArgs(programArgs, xml)
  let binaryMissing = false
  let missingBinaryPath = ''

  if (programArgs.length > 0) {
    const first = programArgs[0]
    if (first === '/bin/sh' && programArgs[1] && programArgs[1] !== '-c') {
      const scriptPath = programArgs[1]
      if (!existsSync(scriptPath)) {
        binaryMissing = true
        missingBinaryPath = scriptPath
      }
      else {
        const targetBin = extractScriptTargetBinary(scriptPath)
        if (targetBin && (!targetBin.startsWith('/') || !existsSync(targetBin))) {
          binaryMissing = true
          missingBinaryPath = targetBin
        }
        if (port === 0) {
          try {
            const s = readFileSync(scriptPath, 'utf8')
            const pMatch = s.match(/(?:-p|--port[=\s])\s*(\d{2,5})/)
            if (pMatch)
              port = Number.parseInt(pMatch[1], 10)
          }
          catch {}
        }
      }
    }
    else if (first !== '/bin/sh' && first !== 'sh') {
      if (!first.startsWith('/') || !existsSync(first)) {
        binaryMissing = true
        missingBinaryPath = first
      }
    }
  }

  const projectMissing = Boolean(projectRoot && !existsSync(projectRoot))

  return {
    label,
    plistPath,
    serviceId: serviceId.toLowerCase(),
    projectId,
    projectRoot,
    port,
    runAtLoad,
    stdoutPath,
    stderrPath,
    programArgs,
    binaryMissing,
    missingBinaryPath,
    projectMissing,
  }
}

function readLaunchAgentUnits(): ParsedLaunchAgent[] {
  const dir = join(homedir(), 'Library/LaunchAgents')
  if (!existsSync(dir))
    return []
  const units: ParsedLaunchAgent[] = []
  try {
    for (const file of readdirSync(dir)) {
      if (!file.startsWith('com.pantry.') || !file.endsWith('.plist'))
        continue
      const parsed = parseLaunchAgentPlist(join(dir, file), file)
      if (parsed)
        units.push(parsed)
    }
  }
  catch {}
  return units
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

function hasExactServiceData(dataDir: string, dataEntries: Set<string>, serviceId: string): boolean {
  if (dataEntries.has(serviceId) || dataEntries.has(`${serviceId}-run`))
    return true
  for (const entry of dataEntries) {
    if (!/^[0-9a-f]{8}$/i.test(entry))
      continue
    if (existsSync(join(dataDir, entry, serviceId)))
      return true
  }
  return false
}

function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001B\[[0-9;]*[A-Za-z]/g, '')
}

function tailFileLines(filePath: string, maxLines = 60, maxBytes = 48 * 1024): string {
  if (!filePath || !existsSync(filePath))
    return ''
  let fd = -1
  try {
    fd = openSync(filePath, 'r')
    const size = fstatSync(fd).size
    if (size <= 0)
      return ''
    const length = Math.min(size, maxBytes)
    const offset = Math.max(0, size - length)
    const buf = Buffer.alloc(length)
    const bytesRead = readSync(fd, buf, 0, length, offset)
    const text = stripAnsi(buf.subarray(0, bytesRead).toString('utf8'))
    const lines = text.split(/\r?\n/)
    // Drop a potentially split leading line when reading mid-file
    if (offset > 0 && lines.length > 1)
      lines.shift()
    return lines.filter(Boolean).slice(-maxLines).join('\n').trim()
  }
  catch {
    return ''
  }
  finally {
    if (fd >= 0) {
      try { closeSync(fd) }
      catch {}
    }
  }
}

export function scanPantryServices(cliPath: string): PantryServicesOverview {
  const catalog = loadServiceCatalog(cliPath)
  const launchctlMap = readLaunchctlPantryStatus()
  const parsedUnits = readLaunchAgentUnits()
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

  const unitsByService = new Map<string, ParsedLaunchAgent[]>()
  const unitByLabel = new Map<string, ParsedLaunchAgent>()
  for (const unit of parsedUnits) {
    unitByLabel.set(unit.label, unit)
    const list = unitsByService.get(unit.serviceId) ?? []
    list.push(unit)
    unitsByService.set(unit.serviceId, list)
  }

  const byService = new Map<string, Map<string, PantryServicePortAssignment>>()
  const putAssignment = (serviceId: string, item: PantryServicePortAssignment) => {
    let map = byService.get(serviceId)
    if (!map) {
      map = new Map<string, PantryServicePortAssignment>()
      byService.set(serviceId, map)
    }
    const existing = map.get(item.label)
    if (!existing) {
      map.set(item.label, item)
      return
    }
    map.set(item.label, {
      ...existing,
      port: item.port || existing.port,
      root: item.root || existing.root,
      running: item.running || existing.running,
      failed: item.failed || existing.failed,
      exitCode: item.exitCode || existing.exitCode,
      pid: item.pid || existing.pid,
      stale: item.stale || existing.stale,
      staleReason: item.staleReason || existing.staleReason,
    })
  }

  // First seed from actual installed LaunchAgent plists so every real unit is visible
  for (const unit of parsedUnits) {
    const live = launchctlMap.get(unit.label)
    const running = Boolean(live && live.pid > 0)
    const failed = Boolean(live && live.pid === 0 && live.exitCode !== 0)
    const stale = unit.projectMissing || unit.binaryMissing
    const staleReason = unit.projectMissing
      ? 'Project folder removed'
      : unit.binaryMissing
        ? `Binary missing (${unit.missingBinaryPath || 'unresolved'})`
        : ''
    putAssignment(unit.serviceId, {
      project: unit.projectId || 'global',
      port: unit.port,
      root: unit.projectRoot ? toTilde(unit.projectRoot) : (unit.projectId ? `Project ${unit.projectId}` : 'Global LaunchAgent'),
      running,
      failed,
      exitCode: live?.exitCode ?? 0,
      pid: live?.pid ?? 0,
      label: unit.label,
      stale,
      staleReason,
    })
  }

  // Then enrich from ports.json (skipping ephemeral temp dirs without an active plist)
  for (const row of rawPorts) {
    const svc = String(row.service ?? '').trim().toLowerCase()
    const proj = String(row.project ?? '').trim()
    const root = String(row.root ?? '').trim()
    if (!svc || !root)
      continue
    const label = `com.pantry.${proj}.${svc}`
    const hasPlist = unitByLabel.has(label)
    if (!hasPlist && (isEphemeralPath(root) || !existsSync(root)))
      continue
    const live = launchctlMap.get(label)
    const running = Boolean(live && live.pid > 0)
    const failed = Boolean(live && live.pid === 0 && live.exitCode !== 0)
    const unit = unitByLabel.get(label)
    const projectMissing = !existsSync(root)
    const stale = Boolean(projectMissing || unit?.binaryMissing)
    const staleReason = projectMissing
      ? 'Project folder removed'
      : unit?.binaryMissing
        ? `Binary missing (${unit.missingBinaryPath || 'unresolved'})`
        : ''
    putAssignment(svc, {
      project: proj,
      port: Number(row.port ?? 0) || 0,
      root: toTilde(root),
      running,
      failed,
      exitCode: live?.exitCode ?? 0,
      pid: live?.pid ?? 0,
      label,
      stale,
      staleReason,
    })
  }

  const services: PantryServiceItem[] = catalog.map((def) => {
    const globalLabel = `com.pantry.${def.id}`
    const globalLive = launchctlMap.get(globalLabel)
    const svcUnits = unitsByService.get(def.id) ?? []
    const assignments = [...(byService.get(def.id)?.values() ?? [])]

    assignments.sort((a, b) => {
      if (a.running !== b.running)
        return a.running ? -1 : 1
      if (a.failed !== b.failed)
        return a.failed ? -1 : 1
      if (a.stale !== b.stale)
        return a.stale ? 1 : -1
      return a.label.localeCompare(b.label)
    })

    let runningPid = globalLive?.pid ?? 0
    let runningLabel = runningPid > 0 ? globalLabel : ''
    let activePort = unitByLabel.get(globalLabel)?.port || def.defaultPort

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

    const failedAssignment = assignments.find(a => a.failed)
    const failed = runningPid === 0 && Boolean(
      (globalLive && globalLive.pid === 0 && globalLive.exitCode !== 0)
      || failedAssignment,
    )
    const exitCode = failed
      ? (failedAssignment?.exitCode || globalLive?.exitCode || 1)
      : 0

    const autoStart = svcUnits.some(u => u.runAtLoad)
    const hasData = hasExactServiceData(dataDir, dataEntries, def.id)
    const hasLogs = logEntries.has(`${def.id}.log`)
      || logEntries.has(`${def.id}.err`)
      || svcUnits.some(u => (u.stdoutPath && existsSync(u.stdoutPath)) || (u.stderrPath && existsSync(u.stderrPath)))
      || assignments.some(a => logEntries.has(a.project.toLowerCase()))
    const configured = runningPid > 0 || failed || svcUnits.length > 0 || assignments.length > 0 || hasData
    const staleCount = assignments.filter(a => a.stale).length

    const primaryLabel = runningLabel
      || failedAssignment?.label
      || svcUnits.find(u => u.label === globalLabel)?.label
      || svcUnits[0]?.label
      || globalLabel

    return {
      id: def.id,
      name: def.name,
      category: def.category,
      defaultPort: def.defaultPort,
      running: runningPid > 0,
      failed,
      exitCode,
      configured,
      autoStart,
      pid: runningPid,
      activePort,
      iconUrl: serviceIconUrl(def.id),
      assignments: assignments.slice(0, 12),
      hasLogs,
      hasData,
      launchAgentLabel: primaryLabel,
      staleCount,
    }
  })

  // Running first, then failed (needs attention), then configured, then popular, then alphabetical
  const POPULAR = new Set(['postgres', 'redis', 'mysql', 'typesense', 'meilisearch', 'minio', 'mailpit', 'ollama', 'nginx', 'caddy'])
  services.sort((a, b) => {
    if (a.running !== b.running)
      return a.running ? -1 : 1
    if (a.failed !== b.failed)
      return a.failed ? -1 : 1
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
      failed: services.filter(s => s.failed).length,
      stale: parsedUnits.filter(u => u.projectMissing || u.binaryMissing).length,
    },
    logsDir: toTilde(logsDir),
    dataDir: toTilde(dataDir),
  }
}

function setPlistRunAtLoad(plistPath: string, enabled: boolean): boolean {
  if (!existsSync(plistPath))
    return false
  try {
    try {
      execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :RunAtLoad ${enabled ? 'true' : 'false'}`, plistPath], {
        stdio: 'ignore',
        timeout: 3000,
      })
    }
    catch {
      execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :RunAtLoad bool ${enabled ? 'true' : 'false'}`, plistPath], {
        stdio: 'ignore',
        timeout: 3000,
      })
    }
    return true
  }
  catch {
    return false
  }
}

export function runPantryServiceAction(
  cliPath: string,
  serviceId: string,
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
  cwd?: string,
  label?: string,
): { ok: boolean, message: string } {
  if (!/^[a-z0-9-]+$/i.test(serviceId))
    return { ok: false, message: 'Invalid service name.' }

  const units = readLaunchAgentUnits().filter(u => u.serviceId === serviceId.toLowerCase())
  const launchctlMap = readLaunchctlPantryStatus()

  // Resolve the specific LaunchAgent unit when targeting a running/selected unit
  const explicitUnit = label ? units.find(u => u.label === label) : undefined
  const runningUnit = explicitUnit
    || units.find(u => (launchctlMap.get(u.label)?.pid ?? 0) > 0)
    || units.find(u => u.label === `com.pantry.${serviceId}`)
    || units[0]

  // Direct launchctl control when operating on an existing LaunchAgent whose project
  // directory is gone or when stopping/restarting a specific scoped LaunchAgent.
  if (action === 'stop' && runningUnit && (launchctlMap.has(runningUnit.label))) {
    if (runningUnit.projectRoot && existsSync(runningUnit.projectRoot) && cliPath && existsSync(cliPath)) {
      try {
        const out = execFileSync(cliPath, ['stop', serviceId], {
          cwd: runningUnit.projectRoot,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30_000,
        })
        const line = out.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || `Stopped ${runningUnit.label}.`
        return { ok: true, message: line }
      }
      catch {}
    }
    try {
      execFileSync('/bin/launchctl', ['unload', runningUnit.plistPath], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 10_000,
      })
      return { ok: true, message: `Stopped ${runningUnit.label}.` }
    }
    catch (err: any) {
      const msg = String(err?.stderr || err?.message || `Could not stop ${runningUnit.label}.`).trim()
      return { ok: false, message: msg.split(/\r?\n/).filter(Boolean).slice(-1)[0] || `Could not stop ${serviceId}.` }
    }
  }

  if (action === 'enable' || action === 'disable') {
    const targetUnit = explicitUnit || runningUnit
    if (targetUnit && existsSync(targetUnit.plistPath)) {
      const updated = setPlistRunAtLoad(targetUnit.plistPath, action === 'enable')
      if (updated) {
        return {
          ok: true,
          message: action === 'enable'
            ? `Enabled login auto-start for ${targetUnit.label}.`
            : `Disabled login auto-start for ${targetUnit.label}.`,
        }
      }
    }
  }

  if (!cliPath || !existsSync(cliPath))
    return { ok: false, message: 'Pantry CLI not found on this machine.' }

  let workDir = cwd ? expandTilde(cwd) : ''
  if ((!workDir || !existsSync(workDir)) && (action === 'restart' || action === 'stop') && runningUnit?.projectRoot && existsSync(runningUnit.projectRoot))
    workDir = runningUnit.projectRoot
  if (!workDir || !existsSync(workDir))
    workDir = homedir()

  // Fallback for restarting an orphaned LaunchAgent whose binary still exists
  if (action === 'restart' && runningUnit && runningUnit.projectMissing && !runningUnit.binaryMissing) {
    try {
      try { execFileSync('/bin/launchctl', ['unload', runningUnit.plistPath], { stdio: 'ignore', timeout: 10_000 }) }
      catch {}
      execFileSync('/bin/launchctl', ['load', runningUnit.plistPath], { stdio: 'ignore', timeout: 10_000 })
      return { ok: true, message: `Restarted ${runningUnit.label}.` }
    }
    catch (err: any) {
      const msg = String(err?.stderr || err?.message || `Could not restart ${runningUnit.label}.`).trim()
      return { ok: false, message: msg }
    }
  }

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

export function prunePantryServices(cliPath: string): { ok: boolean, message: string, removed: number } {
  const units = readLaunchAgentUnits()
  const staleUnits = units.filter(u => u.projectMissing || u.binaryMissing)
  let removed = 0

  if (cliPath && existsSync(cliPath)) {
    try {
      execFileSync(cliPath, ['services:prune', '--yes'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 20_000,
      })
    }
    catch {}
  }

  // Also clean up any remaining missing-binary or missing-project LaunchAgents
  // (e.g. when an older pantry CLI binary did not detect missing-binary units).
  for (const unit of staleUnits) {
    if (!existsSync(unit.plistPath)) {
      removed += 1
      continue
    }
    try {
      try { execFileSync('/bin/launchctl', ['unload', unit.plistPath], { stdio: 'ignore', timeout: 5000 }) }
      catch {}
      rmSync(unit.plistPath, { force: true })
      removed += 1
    }
    catch {}
  }

  if (removed === 0)
    return { ok: true, message: 'No stale or orphaned service units found.', removed: 0 }
  return { ok: true, message: `Unloaded and removed ${removed} stale service unit${removed === 1 ? '' : 's'}.`, removed }
}

export function removePantryServiceUnit(label: string): { ok: boolean, message: string } {
  const clean = label.trim()
  if (!/^com\.pantry\.[a-z0-9.-]+$/i.test(clean) || clean.includes('..'))
    return { ok: false, message: 'Invalid LaunchAgent label.' }
  const plistPath = join(homedir(), 'Library/LaunchAgents', `${clean}.plist`)
  if (!existsSync(plistPath))
    return { ok: false, message: `LaunchAgent ${clean} not found.` }
  try {
    try { execFileSync('/bin/launchctl', ['unload', plistPath], { stdio: 'ignore', timeout: 5000 }) }
    catch {}
    rmSync(plistPath, { force: true })
    return { ok: true, message: `Unloaded and removed ${clean}.` }
  }
  catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : `Could not remove ${clean}.` }
  }
}

export function readPantryServiceLogs(cliPath: string, serviceId: string, label?: string): string {
  if (!/^[a-z0-9-]+$/i.test(serviceId))
    return 'Invalid service name.'

  const units = readLaunchAgentUnits().filter(u => u.serviceId === serviceId.toLowerCase())
  const launchctlMap = readLaunchctlPantryStatus()
  const activeUnit = (label ? units.find(u => u.label === label) : undefined)
    || units.find(u => (launchctlMap.get(u.label)?.pid ?? 0) > 0)
    || units.find(u => launchctlMap.has(u.label))
    || units.find(u => u.label === `com.pantry.${serviceId}`)
    || units[0]

  const candidates: Array<{ path: string, stream: 'stdout' | 'stderr', mtimeMs: number }> = []
  const seen = new Set<string>()
  const addCandidate = (p: string, stream: 'stdout' | 'stderr') => {
    if (!p || seen.has(p) || !existsSync(p))
      return
    seen.add(p)
    try {
      const st = statSync(p)
      if (st.size > 0)
        candidates.push({ path: p, stream, mtimeMs: st.mtimeMs })
    }
    catch {}
  }

  // 1. Prefer the active LaunchAgent unit's declared stdout & stderr logs
  if (activeUnit) {
    addCandidate(activeUnit.stdoutPath, 'stdout')
    addCandidate(activeUnit.stderrPath, 'stderr')
  }

  // 2. Also check standard ~/.local/share/pantry/logs/ files (both .log and .err)
  const logsDir = join(homedir(), '.local/share/pantry/logs')
  if (existsSync(logsDir)) {
    addCandidate(join(logsDir, `${serviceId}.log`), 'stdout')
    addCandidate(join(logsDir, `${serviceId}.err`), 'stderr')
    if (candidates.length === 0) {
      try {
        for (const entry of readdirSync(logsDir)) {
          addCandidate(join(logsDir, entry, `${serviceId}.log`), 'stdout')
          addCandidate(join(logsDir, entry, `${serviceId}.err`), 'stderr')
        }
      }
      catch {}
    }
  }

  if (candidates.length > 0) {
    // Prefer the most recently written log file; if both stdout & stderr for the same
    // unit have output, show the fresher one (or combine compactly).
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs)
    const primary = candidates[0]
    const primaryTail = tailFileLines(primary.path, 60)
    const sibling = candidates.find(c => c.stream !== primary.stream)
    if (sibling && primaryTail) {
      const secondaryTail = tailFileLines(sibling.path, 20)
      if (secondaryTail && Math.abs(primary.mtimeMs - sibling.mtimeMs) < 300_000) {
        return `[${toTilde(primary.path)}]\n${primaryTail}\n\n[${toTilde(sibling.path)}]\n${secondaryTail}`
      }
    }
    if (primaryTail)
      return `[${toTilde(primary.path)}]\n${primaryTail}`
  }

  // 3. Fallback to `pantry logs` CLI if no file matched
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

  return `No log output recorded for ${serviceId} yet. Start ${serviceId} to begin capturing logs.`
}
