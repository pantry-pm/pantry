export type FeatureCategory = 'cli' | 'registry' | 'security'

export interface FeatureHighlight {
  title: string
  description: string
}

export interface FeatureCommand {
  command: string
  description: string
}

export interface FeatureBenefit {
  label: string
  detail: string
}

export interface PantryFeature {
  slug: string
  name: string
  shortName: string
  category: FeatureCategory
  categoryLabel: string
  headline: string
  tagline: string
  summary: string
  metaDescription: string
  iconSvg: string
  heroCommand: string
  terminalTitle: string
  terminalLines: Array<{
    kind: 'cmd' | 'ok' | 'info' | 'accent'
    text: string
  }>
  highlights: FeatureHighlight[]
  benefits: FeatureBenefit[]
  commands: FeatureCommand[]
  docsHref: string
  ctaLabel: string
  ctaHref: string
  relatedSlugs: string[]
}

export const FEATURE_CATEGORIES: Array<{ id: FeatureCategory, label: string, description: string }> = [
  {
    id: 'cli',
    label: 'Package Manager & CLI',
    description: 'A single static Zig binary for system tools, project runtimes, local services, and desktop apps.',
  },
  {
    id: 'registry',
    label: 'Universal Registry',
    description: 'Publish packages, host a private registry, or sell access to your work.',
  },
  {
    id: 'security',
    label: 'Security & Teams',
    description: 'Supply-chain protection, malware scanning, immutable mirrors, continuous alerts, and release automation.',
  },
]

const ICON = {
  layers: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>',
  terminal: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>',
  server: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="8" rx="2" ry="2"/><rect x="2" y="14" width="20" height="8" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/></svg>',
  monitor: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
  database: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3"/><path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5"/></svg>',
  rocket: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
  lock: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  creditCard: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>',
  shieldCheck: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
  mirror: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  bell: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>',
  packageBox: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>',
}

export const PANTRY_FEATURES: PantryFeature[] = [
  {
    slug: 'package-management',
    name: 'Universal Package Manager',
    shortName: 'Package Manager',
    category: 'cli',
    categoryLabel: 'Package Manager & CLI',
    headline: 'Install your whole stack with one CLI',
    tagline: 'Use Pantry to install prebuilt tools, npm packages, PHP libraries, Zig modules, and desktop apps. Pin versions in your project and reuse downloads across workspaces.',
    summary: 'Install prebuilt tools and project dependencies in parallel. Reuse cached packages across projects.',
    metaDescription: 'Install pre-built system binaries, npm, PHP, Zig, and desktop apps with one static Zig CLI — zero runtime dependencies across macOS, Linux, and Windows.',
    iconSvg: ICON.layers,
    heroCommand: 'pantry install bun.sh ripgrep.rs postgresql.org',
    terminalTitle: 'universal-install',
    terminalLines: [
      { kind: 'cmd', text: 'pantry install bun.sh ripgrep.rs postgresql.org' },
      { kind: 'ok', text: 'bun.sh@1.4.4 (darwin-arm64 · 18.4 MB · cached)' },
      { kind: 'ok', text: 'ripgrep.rs@14.1.1 (darwin-arm64 · 1.8 MB · verified)' },
      { kind: 'ok', text: 'postgresql.org@17.2 (darwin-arm64 · 34.1 MB · verified)' },
      { kind: 'accent', text: 'Installed 3 pre-built binaries in 1.1s — PATH updated automatically.' },
    ],
    highlights: [
      {
        title: 'Pre-Built Binaries, Zero Compiling',
        description: 'Over 1,700 system tools are compiled in CI for macOS, Linux, and Windows (ARM64 & x86_64) and served directly from CDN — no Xcode CLT, no Ruby, no waiting on local builds.',
      },
      {
        title: 'Full npm, PHP & Zig Resolution',
        description: 'Manage JavaScript workspaces, Packagist PHP libraries, and build.zig.zon packages natively with lockfile integrity checks and fast hardlink/clone materialization.',
      },
      {
        title: 'Global Content-Addressed Cache',
        description: 'Every downloaded artifact is verified by SHA-256 and stored once on disk, making repeat installs across branches and CI runners virtually instantaneous.',
      },
      {
        title: 'Deterministic Lockfiles Everywhere',
        description: 'Pin exact versions across system binaries and project dependencies in pantry.lock so every teammate and CI job runs the exact same bytes.',
      },
    ],
    benefits: [
      { label: 'Single static binary', detail: 'Zero Ruby, Python, or Node prerequisite — installs in one curl command and starts in milliseconds.' },
      { label: 'Same workflow on every OS', detail: 'Identical commands and manifests on macOS, Linux, and Windows across both ARM64 and x86_64.' },
      { label: 'Clean installs & upgrades', detail: 'Smart permission handling chooses /usr/local or ~/.local cleanly and removes symlinks without leaving debris.' },
    ],
    commands: [
      { command: 'pantry install bun.sh@1.4.4', description: 'Install a pinned pre-built system binary' },
      { command: 'pantry install --frozen-lockfile', description: 'Reproduce an exact workspace lockfile in CI' },
      { command: 'pantry outdated && pantry update', description: 'Check for newer versions and update safely' },
      { command: 'pantry why openssl.org', description: 'Inspect why any package is in your dependency graph' },
    ],
    docsHref: '/docs/features/package-management',
    ctaLabel: 'Browse package catalog',
    ctaHref: '/packages',
    relatedSlugs: ['environments', 'registry', 'services'],
  },
  {
    slug: 'environments',
    name: 'Project Environments & Shims',
    shortName: 'Environments & Shims',
    category: 'cli',
    categoryLabel: 'Package Manager & CLI',
    headline: 'Switch projects and runtimes together',
    tagline: 'Pin tools in each repository. When you change directories, Pantry updates your PATH so the right versions run in your shell and editor.',
    summary: 'Keep tool versions local to each repository and activate them automatically when you change directories.',
    metaDescription: 'Automatic project-specific environments, executable shims, and shell PATH integration with zero global version conflicts.',
    iconSvg: ICON.terminal,
    heroCommand: 'pantry init && pantry env',
    terminalTitle: 'project-isolation',
    terminalLines: [
      { kind: 'cmd', text: 'cd ~/Code/api-v2' },
      { kind: 'info', text: 'Detected pantry.jsonc (nodejs.org@22.14, python.org@3.13, redis.io@7.4)' },
      { kind: 'ok', text: 'Activated isolated environment api-v2 (0.8ms)' },
      { kind: 'cmd', text: 'which node && node -v' },
      { kind: 'accent', text: '~/.local/share/pantry/envs/api-v2/bin/node -> v22.14.0' },
    ],
    highlights: [
      {
        title: 'Reads Your Existing Manifests',
        description: 'Automatically discovers dependencies in pantry.jsonc, pantry.toml, deps.yaml, package.json, and pyproject.toml without forcing a repo migration.',
      },
      {
        title: 'Zero Global PATH Pollution',
        description: 'Project A can run Node 20 and Postgres 15 while Project B runs Node 22 and Postgres 17 — switching directories switches tools cleanly.',
      },
      {
        title: 'Lightweight Executable Shims',
        description: 'Generate portable shims that resolve the exact project-pinned tool and environment variables even when invoked from IDEs, cron jobs, or scripts.',
      },
      {
        title: 'Built-in Diagnostics & Cleanup',
        description: 'Use pantry doctor, pantry env, and pantry clean to audit active PATH resolution, inspect version trees, and reclaim disk space.',
      },
    ],
    benefits: [
      { label: 'Zero onboarding friction', detail: 'New teammates clone the repo, run pantry install, and immediately have the exact runtime matrix.' },
      { label: 'IDE & CI friendly', detail: 'Shims work seamlessly inside VS Code, Cursor, Ghostty, GitHub Actions, and non-interactive shells.' },
      { label: 'Readable environment IDs', detail: 'Human-readable, version-aware environment folders make debugging effortless.' },
    ],
    commands: [
      { command: 'pantry env', description: 'Inspect the active project environment and PATH' },
      { command: 'pantry shim create node python', description: 'Create lightweight version-aware executable shims' },
      { command: 'pantry shell init', description: 'Enable automatic shell activation on directory change' },
      { command: 'pantry doctor', description: 'Verify PATH health, symlinks, and cache integrity' },
    ],
    docsHref: '/docs/features/environment-management',
    ctaLabel: 'Read environment docs',
    ctaHref: '/docs/features/environment-management',
    relatedSlugs: ['package-management', 'services', 'desktop-apps'],
  },
  {
    slug: 'services',
    name: 'Local Service Management',
    shortName: 'Local Services',
    category: 'cli',
    categoryLabel: 'Package Manager & CLI',
    headline: 'Run local services without containers',
    tagline: 'Start PostgreSQL, Redis, or Kafka from the terminal. Pantry configures each service and tracks its ports, logs, and health.',
    summary: 'Start databases, queues, and caches with one command. Check ports, logs, and service health from the terminal.',
    metaDescription: 'Start, stop, and monitor 68+ local development services like PostgreSQL, Redis, Valkey, Kafka, and Prometheus natively with Pantry.',
    iconSvg: ICON.server,
    heroCommand: 'pantry start postgresql.org redis.io',
    terminalTitle: 'native-services',
    terminalLines: [
      { kind: 'cmd', text: 'pantry start postgresql.org redis.io valkey.io' },
      { kind: 'ok', text: 'postgresql.org@17.2 running on 127.0.0.1:5432 (healthy)' },
      { kind: 'ok', text: 'redis.io@7.4.2 running on 127.0.0.1:6379 (healthy)' },
      { kind: 'ok', text: 'valkey.io@8.0.2 running on 127.0.0.1:6380 (healthy)' },
      { kind: 'accent', text: 'Managed natively via launchd / systemd — ~28 MB RAM total.' },
    ],
    highlights: [
      {
        title: '68+ Services Ready Out of the Box',
        description: 'PostgreSQL, Redis, Valkey, Dragonfly, MySQL, MongoDB, Kafka, RabbitMQ, Prometheus, Grafana, Vault, Meilisearch, MinIO, Nginx, and dozens more.',
      },
      {
        title: 'Native OS Supervision',
        description: 'Runs directly on macOS launchd and Linux systemd with instant startup and a fraction of the RAM and battery drain of container VMs.',
      },
      {
        title: 'Auto-Generated Configs & Credentials',
        description: 'Pantry generates sensible default data directories, ports, and configuration files — while letting you customize database users, passwords, and auth.',
      },
      {
        title: 'Built-In Health Probes & Logs',
        description: 'Every service ships with readiness checks so local scripts and CI steps wait until ports actually accept queries before tests start.',
      },
    ],
    benefits: [
      { label: 'Instant cold start', detail: 'Databases boot in under a second locally and in GitHub Actions via packages/action.' },
      { label: 'CI parity', detail: 'Use the exact same service versions in GitHub Actions and on every developer laptop.' },
      { label: 'Zero port guesswork', detail: 'pantry services shows running PIDs, ports, health states, and log paths at a glance.' },
    ],
    commands: [
      { command: 'pantry start postgresql.org redis.io', description: 'Install if needed, configure, and start services' },
      { command: 'pantry services', description: 'List all running and available services with health status' },
      { command: 'pantry restart postgresql.org', description: 'Cleanly restart a service after config edits' },
      { command: 'pantry stop --all', description: 'Stop all Pantry-managed background services' },
    ],
    docsHref: '/docs/features/service-management',
    ctaLabel: 'Explore service docs',
    ctaHref: '/docs/features/service-management',
    relatedSlugs: ['package-management', 'environments', 'registry'],
  },
  {
    slug: 'desktop-apps',
    name: 'Desktop Apps & Fonts',
    shortName: 'Desktop Apps',
    category: 'cli',
    categoryLabel: 'Package Manager & CLI',
    headline: 'Set up a new workstation from one file',
    tagline: 'List editors, browsers, terminals, and fonts alongside your command-line tools. Reuse the same manifest on your next machine.',
    summary: 'Install editors, browsers, and fonts alongside your CLI tools. Keep your workstation setup in a single manifest.',
    metaDescription: 'Install and update 50+ desktop apps like VS Code, Cursor, Ghostty, Discord, Obsidian, and developer fonts with Pantry.',
    iconSvg: ICON.monitor,
    heroCommand: 'pantry install ghostty.org code.visualstudio.com cursor.com',
    terminalTitle: 'workstation-setup',
    terminalLines: [
      { kind: 'cmd', text: 'pantry install ghostty.org cursor.com ollama.com' },
      { kind: 'ok', text: 'ghostty.org@1.1.3 -> /Applications/Ghostty.app' },
      { kind: 'ok', text: 'cursor.com@0.48.9 -> /Applications/Cursor.app' },
      { kind: 'ok', text: 'ollama.com@0.6.5 -> /Applications/Ollama.app' },
      { kind: 'accent', text: '3 desktop apps installed & verified from CDN.' },
    ],
    highlights: [
      {
        title: 'Same Verified Registry Pipeline',
        description: 'Desktop apps flow through the same S3 + metadata + SHA-256 pipeline as system binaries — no third-party casks or brittle shell scripts.',
      },
      {
        title: 'Daily Upstream Update Checks',
        description: 'Automated workflows track upstream releases daily so VS Code, Cursor, Ghostty, Raycast, Obsidian, Figma, and Firefox stay current.',
      },
      {
        title: 'Developer Fonts Included',
        description: 'Install curated monospace and UI fonts alongside your terminal and editor setup through /fonts and the Pantry catalog.',
      },
      {
        title: 'Clean Uninstalls & Upgrades',
        description: 'Upgrade all desktop apps with pantry upgrade or cleanly remove app bundles and shims without hunting through system folders.',
      },
    ],
    benefits: [
      { label: 'One-file machine bootstrap', detail: 'Commit a workstation pantry.toml to set up a brand-new Mac or Linux box in minutes.' },
      { label: 'Browsable web catalog', detail: 'Browse apps by category and copy install commands at pantry.dev/apps.' },
      { label: 'Desktop bridge ready', detail: 'Integrates cleanly with CLI shims and local AI tools like Claude Desktop and Ollama.' },
    ],
    commands: [
      { command: 'pantry install ghostty.org', description: 'Install Ghostty terminal directly to Applications' },
      { command: 'pantry install code.visualstudio.com', description: 'Install Visual Studio Code + CLI binary' },
      { command: 'pantry install obsidian.md raycast.com', description: 'Install productivity apps in parallel' },
      { command: 'pantry remove discord.com', description: 'Cleanly uninstall a managed desktop app' },
    ],
    docsHref: '/docs/features/desktop-apps',
    ctaLabel: 'Browse all desktop apps',
    ctaHref: '/apps',
    relatedSlugs: ['package-management', 'environments', 'registry'],
  },
  {
    slug: 'registry',
    name: 'Universal Registry',
    shortName: 'Universal Registry',
    category: 'registry',
    categoryLabel: 'Universal Registry',
    headline: 'Publish once and install right away',
    tagline: 'Pantry makes each version available as soon as the upload finishes. Connect Bun or npm to the registry and keep your existing install workflow.',
    summary: 'Serve system tools, apps, and language packages from one registry. Use the same packages with Pantry, Bun, or npm.',
    metaDescription: 'A highly optimized universal package registry serving system binaries, npm, PHP, Zig, and desktop apps over global CDN with instant read-after-write consistency.',
    iconSvg: ICON.database,
    heroCommand: 'npm install --registry=https://registry.pantry.dev/npm/',
    terminalTitle: 'universal-registry',
    terminalLines: [
      { kind: 'cmd', text: 'curl -s https://registry.pantry.dev/health | jq' },
      { kind: 'info', text: '{ "status": "ok", "ecosystems": ["system", "npm", "php", "zig", "desktop"] }' },
      { kind: 'ok', text: 'GET /npm/@stacksjs/stx -> 200 OK (14ms · HIT)' },
      { kind: 'ok', text: 'GET /zig/packages/zig-cli -> 200 OK (11ms · HIT)' },
      { kind: 'accent', text: 'Serving 5 ecosystems from one globally cached registry API.' },
    ],
    highlights: [
      {
        title: 'Instant Read-After-Write Consistency',
        description: 'Unlike legacy registries with minutes of eventual-consistency lag, every published version is immediately readable and installable the millisecond its upload completes.',
      },
      {
        title: 'Drop-In Multi-Ecosystem Endpoints',
        description: 'Serves standard /npm/ packuments for Bun and npm, /php/ metadata for Composer/Packagist, /zig/ tarballs for zig fetch, and /binaries/ for system tools.',
      },
      {
        title: 'Batch Resolution & Tarball Streaming',
        description: 'Server-side /npm/resolve and single-stream /registry/download cut hundreds of sequential round trips down to a single fast request.',
      },
      {
        title: 'Edge-Cached CDN & ETag Negotiation',
        description: 'Immutable tarball URLs, conditional weak/strong ETags, and gzip compression keep origin egress minimal and client installs blazingly fast.',
      },
    ],
    benefits: [
      { label: 'Works with existing clients', detail: 'Point Bun, npm, Composer, or Zig straight at registry.pantry.dev without changing your stack.' },
      { label: 'Live download analytics', detail: 'Real-time download timelines, sparklines, and per-version metrics visible right on pantry.dev/stats.' },
      { label: 'Zero DynamoDB lock-in', detail: 'Durable S3-compatible object snapshots power metadata, auth, and analytics on any cloud.' },
    ],
    commands: [
      { command: 'pantry search redis', description: 'Search across system, npm, PHP, and Zig catalogs' },
      { command: 'bun install --registry=https://registry.pantry.dev/npm/', description: 'Use Pantry as your high-speed npm registry in Bun' },
      { command: 'curl https://registry.pantry.dev/stats', description: 'Inspect live registry metrics via JSON API' },
      { command: 'pantry info bun.sh', description: 'View available versions, platforms, and checksums' },
    ],
    docsHref: '/docs/registry',
    ctaLabel: 'View live registry stats',
    ctaHref: '/stats',
    relatedSlugs: ['publishing', 'private-registries', 'security'],
  },
  {
    slug: 'publishing',
    name: 'Parallel Bulk & Commit Publishing',
    shortName: 'Bulk & Commit Publishing',
    category: 'registry',
    categoryLabel: 'Universal Registry',
    headline: 'Publish a workspace in parallel',
    tagline: 'Release multiple packages in one command, retry only unfinished uploads, or share a build from a specific commit for review.',
    summary: 'Release packages in parallel, test a commit before tagging it, and publish from GitHub Actions with OIDC.',
    metaDescription: 'Publish 90+ monorepo packages in 16 seconds with instant read-after-write availability, commit preview URLs, and passwordless OIDC publishing.',
    iconSvg: ICON.rocket,
    heroCommand: "pantry publish './packages/*'",
    terminalTitle: 'bulk-publish',
    terminalLines: [
      { kind: 'cmd', text: "pantry publish './packages/*'" },
      { kind: 'info', text: 'Discovered 90 workspace packages · verifying integrity & scanning archives' },
      { kind: 'ok', text: 'Uploaded 90 packages in parallel (0 skipped, 0 retries)' },
      { kind: 'ok', text: 'All 90 versions immediately readable via /npm/ and pantry install' },
      { kind: 'accent', text: 'Published 90 packages in 16s — 64x faster than layered npm (17 min).' },
    ],
    highlights: [
      {
        title: 'Parallel Workspace Publishing',
        description: 'Because the Pantry registry answers every publish with the version already installable, monorepos publish all packages at once instead of waiting layer by layer.',
      },
      {
        title: 'Idempotent Reruns',
        description: 'If a CI job is retried, Pantry automatically skips already-published immutable versions and finishes only what remains — never half-broken releases.',
      },
      {
        title: 'Commit Publishing (pkg-pr-new Built In)',
        description: 'Run pantry publish:commit in pull requests to generate shareable commit-SHA install URLs without bumping package versions.',
      },
      {
        title: 'Passwordless OIDC Publishing',
        description: 'Publish from GitHub Actions using short-lived OIDC tokens with zero long-lived NPM_TOKEN secrets to rotate or leak.',
      },
    ],
    benefits: [
      { label: 'Verified 64x speedup', detail: 'Real Stacks.js monorepo release dropped from 17 minutes on npm (89 packages) to 16 seconds on Pantry (90 packages).' },
      { label: 'Built-in safety checks', detail: 'Pre-publish conflict checks, .pantryignore / .npmignore verification, and dry-run plans prevent bad tarballs.' },
      { label: 'Multi-ecosystem publish', detail: 'One CLI publishes npm packages, commit previews, Zig packages (--zig), and pre-built binaries.' },
    ],
    commands: [
      { command: "pantry publish './packages/*'", description: 'Publish an entire monorepo in parallel' },
      { command: "pantry publish:commit './packages/*'", description: 'Publish commit-SHA preview builds for PR testing' },
      { command: 'pantry publish --npm --access public', description: 'Publish JS/TS packages to npmjs.org with OIDC' },
      { command: 'pantry publish --dry-run', description: 'Preview tarball contents and publish plan safely' },
    ],
    docsHref: '/docs/features/commit-publishing',
    ctaLabel: 'Open publisher dashboard',
    ctaHref: '/publisher',
    relatedSlugs: ['registry', 'paid-packages', 'releases'],
  },
  {
    slug: 'private-registries',
    name: 'Private & Self-Hosted Registries',
    shortName: 'Private Registries',
    category: 'registry',
    categoryLabel: 'Universal Registry',
    headline: 'Host a registry on your own storage',
    tagline: 'Run the registry as a Bun process backed by an S3-compatible bucket. Choose who can read or publish packages with scoped tokens.',
    summary: 'Run a private registry on S3-compatible storage and control access with scoped tokens.',
    metaDescription: 'Self-host a private-by-default Pantry package registry on Hetzner, Backblaze B2, R2, MinIO, or AWS S3 with scoped tokens and extensible plugins.',
    iconSvg: ICON.lock,
    heroCommand: 'pantry registry setup',
    terminalTitle: 'private-registry',
    terminalLines: [
      { kind: 'cmd', text: 'pantry registry setup --provider hetzner --bucket acme-packages' },
      { kind: 'ok', text: 'Configured S3-compatible object storage (zero DynamoDB required)' },
      { kind: 'ok', text: 'Private-by-default gate enabled (metadata, tarballs, search & UI)' },
      { kind: 'cmd', text: 'pantry token create --scope read --label ci-runner' },
      { kind: 'accent', text: 'Minted revocable token pnt_*** — registry ready at https://pkg.acme.dev' },
    ],
    highlights: [
      {
        title: 'Private by Default',
        description: 'Nothing leaks without credentials — metadata, tarballs, binaries, search results, badges, and web pages enforce authentication end-to-end.',
      },
      {
        title: 'Any S3-Compatible Storage',
        description: 'Run on Hetzner Object Storage, Backblaze B2, Cloudflare R2, MinIO, or AWS S3 with zero AWS account requirement and predictable egress.',
      },
      {
        title: 'Scoped, Instant-Revoke Tokens',
        description: 'Mint per-developer and per-CI tokens scoped cleanly to read or publish, and revoke compromised credentials immediately.',
      },
      {
        title: 'Plugin Extensions Without Forking',
        description: 'Attach custom routes, SSO checks, IP allowlists, or per-team access policies via Pantry registry plugins without maintaining a fork.',
      },
    ],
    benefits: [
      { label: 'Single-process simplicity', detail: 'One lightweight Bun server handles API, CDN redirects, analytics, and the web UI.' },
      { label: 'Private packages on pantry.dev too', detail: 'Prefer hosted? Pro and Team plans include private & unlisted packages with zero ops.' },
      { label: 'Full audit trail', detail: 'Track who published what, when, and from which token or OIDC workflow.' },
    ],
    commands: [
      { command: 'pantry registry setup', description: 'Bootstrap a self-hosted private registry' },
      { command: 'pantry token set', description: 'Store your registry token locally from stdin' },
      { command: 'pantry token sync --repo org/app', description: 'Sync PANTRY_TOKEN into GitHub Actions secrets' },
      { command: 'pantry access set my-pkg private', description: 'Switch a package between public, unlisted, and private' },
    ],
    docsHref: '/docs/self-hosting',
    ctaLabel: 'Read self-hosting guide',
    ctaHref: '/docs/self-hosting',
    relatedSlugs: ['registry', 'security', 'build-insurance'],
  },
  {
    slug: 'paid-packages',
    name: 'Paid Packages & Marketplace',
    shortName: 'Paid Packages',
    category: 'registry',
    categoryLabel: 'Universal Registry',
    headline: 'Sell packages through the registry',
    tagline: 'Set a price and choose which versions stay free. Buyers can discover the package before paying and install it with their Pantry account after purchase.',
    summary: 'Set prices, offer free versions, and manage account or team licenses. Receive payouts through Stripe Connect.',
    metaDescription: 'Monetize software packages directly in Pantry with gated tarballs, account-bound licenses, free version ranges, and Stripe Connect payouts.',
    iconSvg: ICON.creditCard,
    heroCommand: 'pantry price set @acme/pro-grid 19.00',
    terminalTitle: 'paid-packages',
    terminalLines: [
      { kind: 'cmd', text: 'pantry price set @acme/pro-grid 19.00 --free-versions "1.x"' },
      { kind: 'ok', text: 'Storefront published at https://pantry.dev/package/@acme/pro-grid' },
      { kind: 'ok', text: '1.x remains free for everyone · 2.x+ gated behind purchase' },
      { kind: 'cmd', text: 'pantry buy @acme/pro-grid && pantry install @acme/pro-grid' },
      { kind: 'accent', text: 'License bound to account — installs cleanly on every machine & CI.' },
    ],
    highlights: [
      {
        title: 'Discoverable Storefronts, Gated Tarballs',
        description: 'README, versions, and docs stay public so developers can evaluate your package; only the tarball download requires an active purchase.',
      },
      {
        title: 'Account & Team-Wide Licenses',
        description: 'Buy once and install on every machine you sign in on. On a Team plan, one purchase automatically covers up to 10 teammates.',
      },
      {
        title: 'Freemium Version Ranges',
        description: 'Use --free-versions to keep 1.x open and free while charging for 2.x Pro releases — all under the same package name.',
      },
      {
        title: 'Direct Stripe Connect Payouts',
        description: 'Zero monthly minimums — nothing is charged until you make a sale (10% fee on Free, halved to 5% on Pro/Team), settled straight to your Stripe account.',
      },
    ],
    benefits: [
      { label: 'No license-key plumbing', detail: 'Buyers authenticate with pantry login and install normally via pantry install or /npm/.' },
      { label: 'Zero buyer surprise fees', detail: 'The buyer pays the exact price you list — platform fees come out of the sale.' },
      { label: 'Built for indie & team authors', detail: 'Sell UI kits, CLI tools, SDKs, Zig libraries, or internal extensions in minutes.' },
    ],
    commands: [
      { command: 'pantry price set my-pkg 9.00', description: 'List a package for sale at $9.00' },
      { command: 'pantry price set my-pkg 29.00 --free-versions "1.x"', description: 'Keep 1.x free while charging for 2.x+' },
      { command: 'pantry buy my-pkg', description: 'Purchase a paid package straight from the terminal' },
      { command: 'pantry plan', description: 'Compare Free, Pro, and Team selling fees' },
    ],
    docsHref: '/docs/paid-packages',
    ctaLabel: 'See pricing & fees',
    ctaHref: '/pricing',
    relatedSlugs: ['publishing', 'private-registries', 'registry'],
  },
  {
    slug: 'security',
    name: 'Malware Scanning & Immutability',
    shortName: 'Malware Scanning',
    category: 'security',
    categoryLabel: 'Security & Teams',
    headline: 'Scan uploads before release',
    tagline: 'Pantry holds uploads for inspection and ties each scan result to the artifact digest. If scanning is unavailable, the registry blocks publication.',
    summary: 'Inspect package archives before publication and keep released versions immutable.',
    metaDescription: 'Fail-closed malware scanning with ClamAV, archive entry inspection, digest-bound attestations, and immutable package publishing in Pantry.',
    iconSvg: ICON.shieldCheck,
    heroCommand: 'pantry audit && pantry verify',
    terminalTitle: 'malware-defense',
    terminalLines: [
      { kind: 'cmd', text: 'pantry publish ./dist/my-tool' },
      { kind: 'info', text: 'Staged untrusted upload -> scanning archive entries via ClamAV' },
      { kind: 'ok', text: 'Malware scan clean (42 entries · 0 threats · 38ms)' },
      { kind: 'ok', text: 'Digest attestation recorded (sha256:9f86d081...)' },
      { kind: 'accent', text: 'Promoted immutable version my-tool@2.4.0 to production CDN.' },
    ],
    highlights: [
      {
        title: 'Staged Untrusted Upload Pipeline',
        description: 'New artifacts are never exposed publicly until archive entries and binaries pass scanning — infected payloads are quarantined automatically.',
      },
      {
        title: 'Fail-Closed Outage Protection',
        description: 'If the scanner daemon is unreachable, clean publishes fail closed instead of silently letting unscanned artifacts slip onto the CDN.',
      },
      {
        title: 'Immutable Version Guarantees',
        description: 'Once published, version bytes cannot be silently overwritten. Operators can retire or deprecate versions transparently with clear client warnings.',
      },
      {
        title: 'Digest-Bound Attestations',
        description: 'Scan attestations are cryptographically bound to exact artifact SHA-256 digests and verified before promotion and download.',
      },
    ],
    benefits: [
      { label: 'Deep archive inspection', detail: 'Scans every nested entry inside tarballs, not just outer container bytes.' },
      { label: 'Fast native scanner', detail: 'ClamAV checks uploads in a dedicated worker, separate from registry requests.' },
      { label: 'Graceful deprecations', detail: 'pantry deprecate notifies consumers of security issues or upgrades without breaking builds.' },
    ],
    commands: [
      { command: 'pantry audit', description: 'Audit current project dependencies for known vulnerabilities' },
      { command: 'pantry verify', description: 'Verify installed binaries against lockfile integrity hashes' },
      { command: 'pantry deprecate my-pkg@1.0.0 "Upgrade to 2.0"', description: 'Mark an old version deprecated with a clear warning' },
      { command: 'curl https://registry.pantry.dev/ready', description: 'Inspect live registry & malware scanner readiness' },
    ],
    docsHref: '/docs/registry-malware-scanning',
    ctaLabel: 'Read security architecture',
    ctaHref: '/docs/registry-malware-scanning',
    relatedSlugs: ['build-insurance', 'alerts-and-sboms', 'private-registries'],
  },
  {
    slug: 'build-insurance',
    name: 'Build Insurance & Mirrors',
    shortName: 'Build Insurance',
    category: 'security',
    categoryLabel: 'Security & Teams',
    headline: 'Keep a verified copy of your dependencies',
    tagline: 'Mirror the artifacts in your lockfile so CI can restore the same bytes even if an upstream package disappears.',
    summary: 'Back up locked dependencies in a private mirror and verify restored files against their original hashes.',
    metaDescription: 'Protect CI and production deploys with Pantry Build Insurance — automatic integrity-verified mirroring of every dependency into your private namespace.',
    iconSvg: ICON.mirror,
    heroCommand: 'pantry insure',
    terminalTitle: 'build-insurance',
    terminalLines: [
      { kind: 'cmd', text: 'pantry insure' },
      { kind: 'info', text: 'Scanning pantry.lock (312 dependencies across system & npm)' },
      { kind: 'ok', text: 'Verified 312 integrity hashes against stored bytes' },
      { kind: 'ok', text: 'Mirrored 14 new artifacts into namespace @acme (298 already insured)' },
      { kind: 'accent', text: 'Build insured — upstream unpublishes can no longer break your CI.' },
    ],
    highlights: [
      {
        title: 'Private Namespace Mirrors',
        description: 'Every resolved tarball and binary is copied into your own isolated mirror so upstream outages, force-pushes, or deletions never stall a release.',
      },
      {
        title: 'Hash-Verified From Stored Bytes',
        description: 'Restores are validated against your lockfile integrity digests — guaranteeing bit-for-bit identical builds months or years later.',
      },
      {
        title: 'Shared Across Your Whole Team',
        description: 'Team plans share one mirror across up to 10 developers and CI runners automatically, eliminating duplicate storage and configuration.',
      },
      {
        title: 'Works Seamlessly With CI',
        description: 'Run pantry insure on release branches or in CI to keep your protected dependency snapshot continuously up to date.',
      },
    ],
    benefits: [
      { label: 'Immune to upstream unpublishes', detail: 'Even if a maintainer pulls a package or retags a release, your insured bytes remain intact.' },
      { label: 'Zero proxy server to run', detail: 'Built directly into your Pantry Pro or Team plan — no Artifactory or Nexus maintenance.' },
      { label: 'Predictable pricing', detail: 'Included in Pro ($9/mo) and Team ($29/mo for 10 seats).' },
    ],
    commands: [
      { command: 'pantry insure', description: 'Mirror all dependencies in your current lockfile' },
      { command: 'pantry insure --verify', description: 'Check that every lockfile entry is backed up and hash-valid' },
      { command: 'pantry team add dev@yourco.com', description: 'Share your insured mirror with a teammate' },
      { command: 'pantry subscribe pro', description: 'Activate Build Insurance from the terminal' },
    ],
    docsHref: '/docs/build-insurance',
    ctaLabel: 'Compare Pro & Team plans',
    ctaHref: '/pricing',
    relatedSlugs: ['alerts-and-sboms', 'security', 'private-registries'],
  },
  {
    slug: 'alerts-and-sboms',
    name: 'Continuous Alerts & SBOMs',
    shortName: 'Alerts & SBOMs',
    category: 'security',
    categoryLabel: 'Security & Teams',
    headline: 'Track vulnerabilities after release',
    tagline: 'Monitor shipped lockfiles for new advisories and license violations. Export a software bill of materials (SBOM) in SPDX or CycloneDX format.',
    summary: 'Monitor lockfiles for new advisories, enforce license rules, and export software bills of materials.',
    metaDescription: 'Continuous OSV CVE and licence policy alerts plus deterministic CycloneDX and SPDX SBOM exports computed from verified stored bytes.',
    iconSvg: ICON.bell,
    heroCommand: 'pantry alerts --deny AGPL-3.0 && pantry sbom --format spdx',
    terminalTitle: 'alerts-and-sbom',
    terminalLines: [
      { kind: 'cmd', text: 'pantry alerts --deny AGPL-3.0,GPL-3.0' },
      { kind: 'ok', text: 'Watching 312 locked packages against OSV advisory database' },
      { kind: 'ok', text: 'Licence policy active (0 violations across direct & transitive deps)' },
      { kind: 'cmd', text: 'pantry sbom --format cyclonedx > sbom.cdx.json' },
      { kind: 'accent', text: 'Exported deterministic CycloneDX 1.5 SBOM (312 byte-verified hashes).' },
    ],
    highlights: [
      {
        title: 'Continuous OSV Advisory Watching',
        description: 'When an advisory is published next Tuesday for a version you shipped last Tuesday, Pantry alerts your team immediately — no manual audit schedules.',
      },
      {
        title: 'Custom Licence Policy Enforcement',
        description: 'Enforce organization licence rules (such as --deny AGPL-3.0) across direct and transitive dependencies before code hits production.',
      },
      {
        title: 'Byte-Computed CycloneDX & SPDX SBOMs',
        description: 'Hashes are computed directly from the verified artifact bytes we stored — never blindly copied from unverified upstream manifest claims.',
      },
      {
        title: 'Deterministic, Zero-Churn Output',
        description: 'Canonical ordering and stable fields mean regenerating your SBOM in CI only diffs when your dependencies actually change.',
      },
    ],
    benefits: [
      { label: 'Compliance ready in one command', detail: 'Hand enterprise security reviewers a fresh SPDX or CycloneDX document anytime.' },
      { label: 'Catches transitive surprises', detail: 'Flags both CVEs and incompatible licences hidden deep in your dependency tree.' },
      { label: 'Team-wide visibility', detail: 'Shared watch lists keep everyone on the Team plan notified in sync.' },
    ],
    commands: [
      { command: 'pantry alerts', description: 'Enable continuous OSV vulnerability alerts for your lockfile' },
      { command: 'pantry alerts --deny AGPL-3.0', description: 'Fail or alert on disallowed licences in your graph' },
      { command: 'pantry sbom --format spdx', description: 'Export a deterministic SPDX SBOM' },
      { command: 'pantry sbom --format cyclonedx', description: 'Export a deterministic CycloneDX SBOM' },
    ],
    docsHref: '/docs/build-insurance',
    ctaLabel: 'See Team & Pro plans',
    ctaHref: '/pricing',
    relatedSlugs: ['build-insurance', 'security', 'private-registries'],
  },
  {
    slug: 'releases',
    name: 'Native Releases & Zig Packaging',
    shortName: 'Releases & Zig',
    category: 'security',
    categoryLabel: 'Security & Teams',
    headline: 'Package binaries and publish Zig modules',
    tagline: 'Create release archives with license notices and SHA-256 checksums. Update Dockerfiles and Homebrew formulas alongside your Zig packages.',
    summary: 'Build reproducible release archives, update checksums, and publish Zig packages with verified hashes.',
    metaDescription: 'Package cross-platform release tarballs and zips, sync Dockerfile and Homebrew Formula checksums, and publish build.zig.zon Zig packages natively with Pantry.',
    iconSvg: ICON.packageBox,
    heroCommand: 'pantry release && pantry publish --zig',
    terminalTitle: 'native-release',
    terminalLines: [
      { kind: 'cmd', text: 'pantry release --package-artifacts' },
      { kind: 'ok', text: 'Packaged 6 targets (.tar.gz/.zip) + LICENSE.md + checksums.txt' },
      { kind: 'ok', text: 'Synced Dockerfile ARG VERSION and Formula SHA-256 checksums' },
      { kind: 'cmd', text: 'pantry publish --zig' },
      { kind: 'accent', text: 'Published build.zig.zon package & verified zig fetch hash.' },
    ],
    highlights: [
      {
        title: 'Deterministic Native Archives',
        description: 'Builds portable .tar.gz and .zip archives right from zig-out/release with zero external tar dependency, automatically bundling license notices and checksums.txt.',
      },
      {
        title: 'Dockerfile & Formula Auto-Sync',
        description: 'Keeps Dockerfile ARG VERSION lines, package.json, build.zig.zon, and Homebrew Formula URLs + SHA-256 checksums locked in sync on every release.',
      },
      {
        title: 'First-Class Zig Registry Support',
        description: 'Publish build.zig.zon packages straight to /zig/publish with automatic tarball read-back and native zig fetch hash verification.',
      },
      {
        title: 'GitHub Actions Native Setup',
        description: 'Use pantry-pm/pantry/packages/action@main to install pinned Zig, Bun, and system toolchains and package release targets automatically in CI.',
      },
    ],
    benefits: [
      { label: 'No brittle release bash scripts', detail: 'One native command handles packaging, hashing, formula updates, and registry publishing.' },
      { label: 'Guaranteed zig fetch hashes', detail: 'Every published Zig tarball is verified against the exact native Zig package hash before completion.' },
      { label: 'Works offline & cross-platform', detail: 'Pure Zig archive writer produces byte-reproducible tarballs on macOS, Linux, and Windows.' },
    ],
    commands: [
      { command: 'pantry release', description: 'Package cross-platform release binaries and checksums' },
      { command: 'pantry publish --zig', description: 'Publish a build.zig.zon package and verify its zig fetch hash' },
      { command: 'pantry publish --zig --dry-run', description: 'Inspect every file included in the Zig package tarball' },
      { command: 'pantry search --type zig', description: 'Browse native Zig packages on the Pantry registry' },
    ],
    docsHref: '/docs/ZIG_PACKAGE_MANAGER_GUIDE',
    ctaLabel: 'Browse Zig packages',
    ctaHref: '/search?q=&type=zig',
    relatedSlugs: ['publishing', 'registry', 'package-management'],
  },
]

export function getFeatureBySlug(slug: string): PantryFeature | undefined {
  return PANTRY_FEATURES.find(f => f.slug === slug)
}

export function getFeaturesByCategory(category: FeatureCategory): PantryFeature[] {
  return PANTRY_FEATURES.filter(f => f.category === category)
}

export function getRelatedFeatures(feature: PantryFeature): PantryFeature[] {
  return feature.relatedSlugs
    .map(slug => getFeatureBySlug(slug))
    .filter((item): item is PantryFeature => Boolean(item))
}
