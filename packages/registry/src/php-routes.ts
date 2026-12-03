/**
 * PHP/Composer Package Routes
 *
 * Endpoints:
 * GET  /php/packages/{vendor}/{package}                  - Get latest package metadata
 * GET  /php/packages/{vendor}/{package}/{version}        - Get specific version metadata
 * GET  /php/packages/{vendor}/{package}/{version}/tarball - Download tarball
 * GET  /php/packages/{vendor}/{package}/versions         - List all versions
 * GET  /php/search?q={query}&limit={n}                   - Search packages
 * POST /php/publish                                      - Publish a PHP package
 * DELETE /php/packages/{vendor}/{package}                 - Delete package (auth required)
 */

import {
  computePhpChecksum,
  createPhpStorage,
  generateComposerRequire,
  parseComposerJson,
  type PhpPackageMetadata,
  type PhpPackageStorage,
} from './php'
import type { AnalyticsStorage } from './analytics'
import {
  malwareScanFailureResponse,
  publicScanResult,
  scanPackageArtifact,
  type MalwareScanner,
} from './malware-scanning'
import { constantTimeEquals, contentLengthExceeds, etagMatches, isSafeVersion, jsonCachedResponse, safeDecodeUriComponent, strongEtag } from './http-cache'

const MAX_PHP_TARBALL_BYTES = 50 * 1024 * 1024
const SAFE_PHP_SEGMENT_RE = /^[a-zA-Z0-9._-]{1,128}$/

/**
 * Handle PHP package routes
 */
export async function handlePhpRoutes(
  path: string,
  req: Request,
  url: URL,
  storage: PhpPackageStorage,
  baseUrl: string,
  corsHeaders: Record<string, string>,
  analytics?: AnalyticsStorage,
  malwareScanner?: MalwareScanner,
): Promise<Response | null> {
  // Remove /php prefix
  const phpPath = path.replace(/^\/php/, '')

  // GET/HEAD /php/search
  if (phpPath === '/search' && (req.method === 'GET' || req.method === 'HEAD')) {
    const query = url.searchParams.get('q') || ''
    if (query.length > 256) {
      return Response.json({ error: 'Search query too long' }, { status: 400, headers: corsHeaders })
    }
    const parsedLimit = Number.parseInt(url.searchParams.get('limit') || '20', 10)
    const limit = Math.min(Math.max(Number.isFinite(parsedLimit) ? parsedLimit : 20, 1), 100)
    const results = await storage.search(query, limit)

    return jsonCachedResponse(req, {
      results: results.map(r => ({
        name: r.name,
        version: r.latest,
        description: r.description,
        keywords: r.keywords,
        authors: r.authors,
        type: r.type,
      })),
    }, { ...corsHeaders, 'Cache-Control': 'public, max-age=60' })
  }

  // POST /php/publish
  if (phpPath === '/publish' && req.method === 'POST') {
    if (!malwareScanner) throw new Error('malware scanner is required for publishing')
    return handlePhpPublish(req, storage, baseUrl, corsHeaders, analytics, malwareScanner)
  }

  // DELETE /php/packages/{vendor}/{package}
  const deleteMatch = phpPath.match(/^\/packages\/([^/]+)\/([^/]+)$/)
  if (deleteMatch && req.method === 'DELETE') {
    const authResult = validateToken(req.headers.get('authorization'))
    if (!authResult.valid) {
      return Response.json({ error: authResult.error }, { status: 401, headers: corsHeaders })
    }
    const vendor = safeDecodeUriComponent(deleteMatch[1])
    const pkg = safeDecodeUriComponent(deleteMatch[2])
    if (!vendor || !pkg || !SAFE_PHP_SEGMENT_RE.test(vendor) || !SAFE_PHP_SEGMENT_RE.test(pkg) || vendor.includes('..') || pkg.includes('..')) {
      return Response.json({ error: 'Invalid package name' }, { status: 400, headers: corsHeaders })
    }
    const packageName = `${vendor}/${pkg}`
    await storage.deletePackage(packageName)
    return Response.json({ success: true, message: `Deleted ${packageName}` }, { headers: corsHeaders })
  }

  // Package routes: /php/packages/{vendor}/{package}...
  const packageMatch = phpPath.match(/^\/packages\/([^/]+)\/([^/]+)(?:\/(.+))?$/)
  if (packageMatch) {
    const vendor = safeDecodeUriComponent(packageMatch[1])
    const pkg = safeDecodeUriComponent(packageMatch[2])
    if (!vendor || !pkg || !SAFE_PHP_SEGMENT_RE.test(vendor) || !SAFE_PHP_SEGMENT_RE.test(pkg) || vendor.includes('..') || pkg.includes('..')) {
      return Response.json({ error: 'Invalid package name' }, { status: 400, headers: corsHeaders })
    }
    const packageName = `${vendor}/${pkg}`
    const rest = packageMatch[3]
    const isRead = req.method === 'GET' || req.method === 'HEAD'

    // GET/HEAD /php/packages/{vendor}/{package}/versions
    if (rest === 'versions' && isRead) {
      const versions = await storage.listVersions(packageName)
      return jsonCachedResponse(req, { name: packageName, versions }, {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=60, must-revalidate',
      })
    }

    // GET/HEAD /php/packages/{vendor}/{package}/{version}/tarball
    if (rest?.endsWith('/tarball') && isRead) {
      const version = safeDecodeUriComponent(rest.slice(0, -'/tarball'.length))
      if (!isSafeVersion(version)) {
        return Response.json({ error: 'Invalid version' }, { status: 400, headers: corsHeaders })
      }
      const tarball = await storage.downloadTarball(packageName, version)

      if (!tarball) {
        return Response.json(
          { error: 'Package not found' },
          { status: 404, headers: corsHeaders },
        )
      }

      // Track download on GET (not HEAD probes)
      if (req.method === 'GET') {
        analytics?.trackDownload({
          packageName,
          version,
          timestamp: new Date().toISOString(),
          userAgent: req.headers.get('user-agent') || undefined,
        }).catch(err => console.warn('Analytics tracking failed:', err))
      }

      const etag = strongEtag(tarball)
      const cacheHeaders = {
        ...corsHeaders,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'ETag': etag,
      }
      if (etagMatches(req.headers.get('if-none-match'), etag)) {
        return new Response(null, { status: 304, headers: cacheHeaders })
      }

      return new Response(req.method === 'HEAD' ? null : tarball, {
        headers: {
          ...cacheHeaders,
          'Content-Type': 'application/gzip',
          'Content-Length': String(tarball.byteLength),
          'Content-Disposition': `attachment; filename="${packageName.replace('/', '-')}-${version}.tar.gz"`,
        },
      })
    }

    // GET/HEAD /php/packages/{vendor}/{package}/{version}
    if (rest && !rest.includes('/') && isRead) {
      const version = safeDecodeUriComponent(rest)
      if (!isSafeVersion(version)) {
        return Response.json({ error: 'Invalid version' }, { status: 400, headers: corsHeaders })
      }
      const metadata = await storage.getPackage(packageName, version)
      if (!metadata) {
        return Response.json(
          { error: 'Package version not found' },
          { status: 404, headers: corsHeaders },
        )
      }

      return jsonCachedResponse(req, {
        ...metadata,
        composerRequire: generateComposerRequire(packageName, metadata.version),
      }, { ...corsHeaders, 'Cache-Control': 'public, max-age=300, must-revalidate' })
    }

    // GET/HEAD /php/packages/{vendor}/{package}
    if (!rest && isRead) {
      const metadata = await storage.getPackage(packageName)
      if (!metadata) {
        return Response.json(
          { error: 'Package not found' },
          { status: 404, headers: corsHeaders },
        )
      }

      return jsonCachedResponse(req, {
        ...metadata,
        composerRequire: generateComposerRequire(packageName, metadata.version),
      }, { ...corsHeaders, 'Cache-Control': 'public, max-age=60, must-revalidate' })
    }
  }

  // Not a PHP route
  return null
}

// Token for authentication — read lazily so tests can set it in beforeEach.
function getRegistryToken(): string | undefined {
  return process.env.PANTRY_TOKEN
}

/**
 * Validate authorization token
 */
function validateToken(authHeader: string | null): { valid: boolean, error?: string } {
  const registryToken = getRegistryToken()
  if (!registryToken) {
    return { valid: false, error: 'Server misconfigured — no registry token set' }
  }

  if (!authHeader) {
    return { valid: false, error: 'Authorization required' }
  }

  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : authHeader

  if (!constantTimeEquals(token, registryToken)) {
    return { valid: false, error: 'Invalid token' }
  }

  return { valid: true }
}

/**
 * Handle PHP package publish
 */
async function handlePhpPublish(
  req: Request,
  storage: PhpPackageStorage,
  baseUrl: string,
  corsHeaders: Record<string, string>,
  analytics?: AnalyticsStorage,
  malwareScanner?: MalwareScanner,
): Promise<Response> {
  const contentType = req.headers.get('content-type') || ''

  // Validate token
  const authHeader = req.headers.get('authorization')
  const authResult = validateToken(authHeader)
  if (!authResult.valid) {
    return Response.json(
      { error: authResult.error },
      { status: 401, headers: corsHeaders },
    )
  }

  // Handle multipart/form-data
  if (contentType.includes('multipart/form-data')) {
    if (contentLengthExceeds(req, MAX_PHP_TARBALL_BYTES + 1024 * 1024)) {
      return Response.json(
        { error: 'Tarball exceeds maximum size of 50MB' },
        { status: 413, headers: corsHeaders },
      )
    }
    const formData = await req.formData()
    const tarballFile = formData.get('tarball')
    const manifestStr = formData.get('manifest')
    const descriptionStr = formData.get('description')

    if (!tarballFile || !(tarballFile instanceof File)) {
      return Response.json(
        { error: 'Missing tarball' },
        { status: 400, headers: corsHeaders },
      )
    }

    if (tarballFile.size > MAX_PHP_TARBALL_BYTES) {
      return Response.json(
        { error: 'Tarball exceeds maximum size of 50MB' },
        { status: 413, headers: corsHeaders },
      )
    }

    // Parse manifest if provided, otherwise extract from tarball name
    let name: string
    let version: string
    let type: string | undefined
    let license: string | string[] | undefined
    let homepage: string | undefined
    let authors: { name?: string, email?: string }[] | undefined
    let keywords: string[] | undefined

    if (manifestStr && typeof manifestStr === 'string') {
      try {
        const manifest = parseComposerJson(manifestStr)
        name = manifest.name
        version = manifest.version || ''
        type = manifest.type
        license = manifest.license
        homepage = manifest.homepage
        authors = manifest.authors
        keywords = manifest.keywords
      }
      catch (err) {
        return Response.json(
          { error: err instanceof Error ? err.message : 'Invalid composer.json manifest' },
          { status: 400, headers: corsHeaders },
        )
      }
    }
    else {
      // Try to extract from filename: vendor-package-version.tar.gz
      const filename = tarballFile.name
      const match = filename.match(/^(.+)-(\d+\.\d+\.\d+)\.tar\.gz$/)
      if (!match) {
        return Response.json(
          { error: 'Could not determine package name/version. Provide manifest or use vendor-package-version.tar.gz filename.' },
          { status: 400, headers: corsHeaders },
        )
      }
      name = match[1].replace('-', '/')
      version = match[2]
    }

    const segments = name.split('/')
    if (segments.length !== 2 || !SAFE_PHP_SEGMENT_RE.test(segments[0]!) || !SAFE_PHP_SEGMENT_RE.test(segments[1]!) || name.includes('..')) {
      return Response.json(
        { error: 'Invalid PHP package name (expected vendor/package)' },
        { status: 400, headers: corsHeaders },
      )
    }
    if (!isSafeVersion(version)) {
      return Response.json(
        { error: 'Invalid or missing package version' },
        { status: 400, headers: corsHeaders },
      )
    }

    const tarball = await tarballFile.arrayBuffer()
    const checksum = computePhpChecksum(tarball)

    // Check if version already exists
    const exists = await storage.exists(name, version)
    if (exists) {
      return Response.json(
        { error: 'Version already exists' },
        { status: 409, headers: corsHeaders },
      )
    }

    if (!malwareScanner) throw new Error('malware scanner is required for publishing')
    const scan = await scanPackageArtifact(malwareScanner, tarball, {
      surface: 'php',
      name,
      version,
      publisher: '_admin',
    })
    if (scan.verdict !== 'clean')
      return malwareScanFailureResponse(scan, corsHeaders)

    const encodedName = name.split('/').map(encodeURIComponent).join('/')
    const tarballUrl = `${baseUrl}/php/packages/${encodedName}/${version}/tarball`

    const metadata: PhpPackageMetadata = {
      name,
      version,
      description: typeof descriptionStr === 'string' ? descriptionStr : undefined,
      type,
      license,
      homepage,
      authors,
      keywords,
      tarballUrl,
      checksum,
      publishedAt: new Date().toISOString(),
      malwareScan: scan,
    }

    await storage.publish(metadata, tarball)

    // Track publish event
    analytics?.trackEvent({
      packageName: name,
      category: 'install_on_request',
      timestamp: new Date().toISOString(),
      version,
    }).catch(err => console.warn('Analytics tracking failed:', err))

    return Response.json({
      success: true,
      message: `Published ${name}@${version}`,
      checksum,
      tarballUrl,
      composerRequire: generateComposerRequire(name, version),
      scan: publicScanResult(scan),
    }, { status: 201, headers: corsHeaders })
  }

  return Response.json(
    { error: 'Unsupported content type. Use multipart/form-data.' },
    { status: 415, headers: corsHeaders },
  )
}

/**
 * Create default PHP storage
 */
export { createPhpStorage }
