import { vendorResponse } from '../../../scripts/desktop-version-sources'
import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'discord.com',
  name: 'Discord',
  description: 'A voice, video, and text chat platform.',
  homepage: 'https://discord.com',
  programs: ['discord'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  // Resolve the version from Discord's own official update feed (no Homebrew).
  // The build downloads the matching versioned dmg below.
  versionSource: {
    type: 'custom',
    fetch: async (): Promise<string[]> => {
      const res = await vendorResponse('https://discord.com/api/updates/stable?platform=osx')
      const data = await res.json() as any
      return data?.name ? [String(data.name)] : []
    },
  },

  build: {
    script: [
      'curl -fSL "https://dl.discordapp.net/apps/osx/{{version}}/Discord.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Discord.app" {{prefix}}/Discord.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Discord.app/Contents/MacOS/Discord" {{prefix}}/bin/discord',
    ],
  },
}
