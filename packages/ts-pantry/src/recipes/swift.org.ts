import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'swift.org',
  name: 'swift',
  description: 'The Swift Programming Language',
  homepage: 'https://swift.org',
  github: 'https://github.com/apple/swift',
  // swift-api-extract is no longer in the toolchain (6.4.3's usr/bin).
  programs: ['docc', 'dsymutil', 'sourcekit-lsp', 'swift-api-checker.py', 'swift-build-sdk-interfaces', 'swift-build-tool', 'swift-demangle', 'swift-driver', 'swift-format', 'swift-frontend', 'swift-help', 'swift-package', 'swift-plugin-server', 'swift-stdlib-tool', 'swift', 'swift-api-digester', 'swift-autolink-extract', 'swift-build', 'swift-experimental-sdk', 'swift-package-collection', 'swift-package-registry', 'swift-run', 'swift-symbolgraph-extract', 'swift-test', 'swiftc'],
  platforms: ['darwin'],
  versionSource: {
    type: 'github-releases',
    repo: 'apple/swift',
    tagPattern: /^swift-(.+?)-RELEASE$/,
  },
  buildDependencies: {
    'curl.se': '*',
  },

  build: {
    script: [
      'mkdir -p {{prefix}}/bin',
      // The installer .pkg is a xar archive: macOS's bsdtar reads it, the GNU
      // tar the build puts first on PATH does not. The port also lost the URL.
      'curl -SfL "$DOWNLOAD_URL" | /usr/bin/tar xzf - --strip-components=2',
      '/usr/bin/tar xzf Payload -C {{prefix}}',
      'rm -rf {{prefix}}/_CodeSignature',
      'rm -rf {{prefix}}/Info.plist',
      'cd "{{prefix}}/bin"',
      'ln -sh ../usr/bin/* {{prefix}}/bin',
    ],
    env: {
      DOWNLOAD_URL: 'https://download.swift.org/swift-{{version.raw}}-release/xcode/swift-{{version.raw}}-RELEASE/swift-{{version.raw}}-RELEASE-osx.pkg',
    },
  },
}
