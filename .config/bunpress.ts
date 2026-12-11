const config = {
  verbose: false,
  outDir: './dist',

  nav: [
    { text: 'Home', link: '/' },
    { text: 'Guide', link: '/intro' },
    { text: 'Quick Start', link: '/quickstart' },
    { text: 'Configuration', link: '/config' },
    { text: 'Pricing', link: '/pricing' },
    { text: 'Features', link: '/features/package-management' },
    {
      text: 'Ecosystem',
      items: [
        { text: 'STX Templating', link: 'https://stx.sh' },
        { text: 'Headwind CSS', link: 'https://headwind.sh' },
        { text: 'Clarity Logging', link: 'https://clarity.sh' },
        { text: 'BunPress Docs', link: 'https://bunpress.sh' },
        { text: 'Stacks Framework', link: 'https://stacksjs.com' },
      ],
    },
    { text: 'GitHub', link: 'https://github.com/pantry-pm/pantry' },
  ],

  markdown: {
    title: 'pantry - Universal Package Manager & Registry',
    meta: {
      description: 'A native Zig package manager paired with a highly optimized universal registry for system binaries, npm, PHP, Zig, and desktop apps.',
      author: 'Stacks.js',
      keywords: 'package manager, package registry, pantry, zig, npm, php, binaries, services, cdn, sbom, bun',
    },

    sidebar: {
      '/': [
        {
          text: 'Getting Started',
          items: [
            { text: 'Introduction', link: '/intro' },
            { text: 'Installation', link: '/install' },
            { text: 'Quick Start', link: '/quickstart' },
            { text: 'Configuration', link: '/config' },
          ],
        },
        {
          text: 'Usage',
          items: [
            { text: 'Basic Usage', link: '/usage' },
            { text: 'Why Pantry?', link: '/why' },
            { text: 'Migration Guide', link: '/migration' },
            { text: 'Troubleshooting', link: '/troubleshooting' },
            { text: 'FAQ', link: '/faq' },
          ],
        },
        {
          text: 'Features',
          items: [
            { text: 'Package Management', link: '/features/package-management' },
            { text: 'Service Management', link: '/features/service-management' },
            { text: 'Environment Management', link: '/features/environment-management' },
            { text: 'Path Management', link: '/features/path-management' },
            { text: 'Shim Creation', link: '/features/shim-creation' },
            { text: 'Cache Management', link: '/features/cache-management' },
            { text: 'Bun Installation', link: '/features/bun-installation' },
            { text: 'Zsh Installation', link: '/features/zsh-installation' },
          ],
        },
        {
          text: 'Publishing',
          items: [
            { text: 'Registry Tokens', link: '/tokens' },
            { text: 'Paid Packages', link: '/paid-packages' },
            { text: 'Private Packages', link: '/private-packages' },
            { text: 'Deprecating Packages', link: '/deprecating-packages' },
            { text: 'Plans & Fees', link: '/pricing' },
            { text: 'Build Insurance & SBOMs', link: '/build-insurance' },
            { text: 'Publishing to npm', link: '/NPM_OIDC_PUBLISHING' },
            { text: 'OIDC Quickstart', link: '/NPM_OIDC_QUICKSTART' },
            { text: 'Commit Publishing', link: '/features/commit-publishing' },
          ],
        },
        {
          text: 'Self-Hosting',
          items: [
            { text: 'Run Your Own Registry', link: '/self-hosting' },
            { text: 'Extending the Registry', link: '/registry-extensions' },
            { text: 'Object Storage', link: '/object-storage' },
            { text: 'Registry Contract', link: '/registry' },
          ],
        },
        {
          text: 'Advanced',
          items: [
            { text: 'Custom Shims', link: '/advanced/custom-shims' },
            { text: 'Cache Optimization', link: '/advanced/cache-optimization' },
            { text: 'Cross-Platform', link: '/advanced/cross-platform' },
            { text: 'Performance', link: '/advanced/performance' },
          ],
        },
        {
          text: 'Reference',
          items: [
            { text: 'API Reference', link: '/api/reference' },
            { text: 'Scripts', link: '/scripts' },
            { text: 'Lifecycle Scripts', link: '/lifecycle-scripts' },
            { text: 'Examples', link: '/examples' },
          ],
        },
        {
          text: 'Resources',
          items: [
            { text: 'Showcase', link: '/showcase' },
            { text: 'Team', link: '/team' },
            { text: 'Sponsors', link: '/sponsors' },
          ],
        },
      ],
    },

    toc: {
      enabled: true,
      position: 'sidebar',
      title: 'On this page',
      minDepth: 2,
      maxDepth: 4,
      smoothScroll: true,
      activeHighlight: true,
    },

    syntaxHighlightTheme: 'github-dark',

    features: {
      containers: true,
      githubAlerts: true,
      codeBlocks: {
        lineNumbers: true,
        lineHighlighting: true,
        focus: true,
        diffs: true,
        errorWarningMarkers: true,
      },
      codeGroups: true,
      emoji: true,
      badges: true,
    },
  },

  sitemap: {
    enabled: true,
    baseUrl: 'https://pantry.dev',
    priorityMap: {
      '/': 1.0,
      '/intro': 0.9,
      '/install': 0.9,
      '/quickstart': 0.9,
      '/usage': 0.8,
      '/config': 0.8,
      '/features/*': 0.7,
      '/advanced/*': 0.6,
      '/api/*': 0.6,
    },
  },

  robots: {
    enabled: true,
    rules: [
      {
        userAgent: '*',
        allow: ['/'],
        disallow: ['/draft/'],
      },
    ],
  },

  fathom: {
    enabled: true,
    siteId: 'PANTRY',
    honorDNT: true,
  },
} as const

export default config
