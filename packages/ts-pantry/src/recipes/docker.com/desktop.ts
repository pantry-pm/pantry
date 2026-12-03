import type { Recipe } from '../../../scripts/recipe-types'
import { appcastVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'docker.com/desktop',
  name: 'Docker Desktop',
  description: 'A desktop application for building and sharing containerized applications.',
  homepage: 'https://docker.com',
  programs: ['docker-desktop'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: appcastVersionSource('https://desktop.docker.com/mac/main/arm64/appcast.xml'),

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="arm64"; else ARCH="amd64"; fi',
      'curl -fSL "https://desktop.docker.com/mac/main/${ARCH}/Docker.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Docker.app" {{prefix}}/Docker.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Docker.app/Contents/Resources/bin/docker" {{prefix}}/bin/docker-desktop',
    ],
  },
}
