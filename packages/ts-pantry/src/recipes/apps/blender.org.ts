import type { Recipe } from '../../../scripts/recipe-types'
import { vendorResponse } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'blender.org',
  name: 'Blender',
  description: 'A free and open-source 3D creation suite.',
  homepage: 'https://blender.org',
  programs: ['blender'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  // www.blender.org/download/ returns HTTP 403 to non-browser clients; query
  // Blender's official release index directly instead.
  versionSource: {
    type: 'custom',
    fetch: async () => {
      const indexHtml = await (await vendorResponse('https://download.blender.org/release/')).text()
      const series = [...new Set([...indexHtml.matchAll(/Blender(\d+\.\d+)\//g)].map(m => m[1]))]
        .sort((a, b) => {
          const [am, an] = a.split('.').map(Number)
          const [bm, bn] = b.split('.').map(Number)
          return bm - am || bn - an
        })
      const versions: string[] = []
      for (const minor of series.slice(0, 3)) {
        const listing = await (await vendorResponse(`https://download.blender.org/release/Blender${minor}/`)).text()
        for (const match of listing.matchAll(/blender-(\d+(?:\.\d+){2})-macos-arm64\.dmg/g)) {
          if (match[1]) versions.push(match[1])
        }
        if (versions.length > 0) break
      }
      if (!versions.length) throw new Error('No Blender macOS releases found in download.blender.org/release/')
      return [...new Set(versions)]
    },
  },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="arm64"; else ARCH="x64"; fi',
      'curl -fSL -L "https://download.blender.org/release/Blender{{version.marketing}}/blender-{{version}}-macos-${ARCH}.dmg" -o /tmp/blender.dmg',
      'hdiutil attach /tmp/blender.dmg -mountpoint /tmp/blender-mount -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "/tmp/blender-mount/Blender.app" {{prefix}}/Blender.app',
      'hdiutil detach /tmp/blender-mount -quiet || true',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Blender.app/Contents/MacOS/Blender" {{prefix}}/bin/blender',
    ],
  },
}
