import { vendorResponse } from '../../../scripts/desktop-version-sources'
import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'ghostty.org',
  name: 'Ghostty',
  description: 'A fast, feature-rich, and cross-platform terminal emulator.',
  homepage: 'https://ghostty.org',
  github: 'https://github.com/ghostty-org/ghostty',
  programs: ['ghostty'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  // Ghostty's GitHub releases are marked pre-release, so `releases/latest` 404s
  // (the github-releases source resolves to null). Read the Git TAGS instead and
  // take the highest stable v<semver> — Ghostty's own repo, no Homebrew. The
  // .dmg download URL below is versioned by {{version}}.
  versionSource: {
    type: 'custom',
    fetch: async (): Promise<string[]> => {
      const headers: Record<string, string> = { 'User-Agent': 'pantry-desktop' }
      if (process.env.GITHUB_TOKEN)
        headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
      const res = await vendorResponse('https://api.github.com/repos/ghostty-org/ghostty/tags?per_page=30', { headers })
      const tags = await res.json() as Array<{ name: string }>
      const vs = tags
        .map(t => t.name.match(/^v(\d+\.\d+\.\d+)$/)?.[1])
        .filter((v): v is string => !!v)
      vs.sort((a, b) => {
        const pa = a.split('.').map(Number)
        const pb = b.split('.').map(Number)
        for (let i = 0; i < 3; i++) { if (pa[i] !== pb[i]) return pb[i] - pa[i] }
        return 0
      })
      return vs.length ? [vs[0]] : []
    },
  },

  build: {
    script: [
      'curl -fSL "https://release.files.ghostty.org/{{version}}/Ghostty.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Ghostty.app" {{prefix}}/Ghostty.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Ghostty.app/Contents/MacOS/ghostty" {{prefix}}/bin/ghostty',
    ],
  },
}
