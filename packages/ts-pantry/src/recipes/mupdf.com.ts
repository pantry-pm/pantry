import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'mupdf.com',
  name: 'mupdf',
  description: 'Lightweight PDF and XPS viewer',
  homepage: 'https://mupdf.com/',
  github: 'https://github.com/ArtifexSoftware/mupdf',
  programs: ['mudraw', 'mupdf-gl', 'mutool'],
  versionSource: {
    type: 'github-tags',
    repo: 'ArtifexSoftware/mupdf',
  },
  distributable: {
    url: 'git+https://github.com/ArtifexSoftware/mupdf',
    // pkgx pins the git checkout to the requested tag (`ref: ${{version}}`).
    // The buildkit reads `distributable.ref` to build the right version
    // instead of the default branch HEAD.
    ref: '{{version}}',
  },
  dependencies: {
    'zlib.net': '^1',
    'openssl.org': '^1.1',
    'info-zip.org/unzip': '^6',
    'github.com/google/brotli': '^1',
    'freetype.org': '^2',
    'harfbuzz.org': '>=9',
    'mujs.com': '^1',
    'openjpeg.org': '^2',
    'jbig2dec.com': '^0',
    darwin: {
      'libarchive.org': '^3',
    },
    linux: {
      // The registry carries mesa 25 and 26, never 23; libGL.so.1 and
      // libEGL.so.1 keep their sonames across majors.
      'mesa3d.org': '>=23',
      'freeglut.sourceforge.io': '^3',
      'freedesktop.org/mesa-glu': '^9',
      'x.org/protocol': '>=2022',
      'x.org/x11': '^1',
      'x.org/xcursor': '^1',
      'x.org/xinerama': '^1',
      'x.org/xrandr': '^1',
      'gnome.org/glib': '^2',
      'x.org/xtrans': '^1',
    },
  },
  buildDependencies: {
    'git-scm.org': '*',
    // make install renders the man pages (mutool-bake.1, ...) with pandoc.
    'pandoc.org': '*',
  },

  build: {
    script: [
      'export SRCROOT="$PWD"',
      'git submodule update --init --recursive',
      {
        run: [
          'for x in $(ls); do',
          'if test "$x" = "extract"; then continue; fi',
          'if test "$x" = "lcms2"; then continue; fi',
          'if test "$x" = "gumbo-parser"; then continue; fi',
          // 1.28.7 renders Markdown through its vendored cmark-gfm.
          'if test "$x" = "cmark-gfm"; then continue; fi',
          'if test "$x" = "mujs"; then continue; fi',
          'rm -rf "$x"',
          'done',
        ],
        'working-directory': 'thirdparty',
      },
      {
        run: 'sed -i.bak \'s|"\\.\\./thirdparty/mujs/regexp\\.h"|"../../thirdparty/mujs/regexp.h"|\' stext-search.c',
        'working-directory': 'source/fitz',
        if: '>=1.27',
      },
      {
        run: [
          'declare -a DARWIN_ARGS',
          'DARWIN_ARGS=( SYS_FREETYPE_CFLAGS="$(pkg-config --cflags freetype2)" SYS_FREETYPE_LIBS="$(pkg-config --libs freetype2)" SYS_HARFBUZZ_CFLAGS="$(pkg-config --cflags harfbuzz)" SYS_HARFBUZZ_LIBS="$(pkg-config --libs harfbuzz)" )',
          'make $ARGS "${DARWIN_ARGS[@]}" install',
        ],
        if: 'darwin',
      },
      {
        run: 'make $ARGS install',
        if: 'linux',
      },
      {
        run: 'ln -sf mutool mudraw',
        'working-directory': '{{prefix}}/bin',
      },
      {
        run: [
          'install_name_tool -change build/shared-release/libmupdf.dylib @loader_path/../lib/libmupdf.dylib bin/mutool',
          'install_name_tool -change build/shared-release/libmupdf.dylib @loader_path/../lib/libmupdf.dylib bin/mupdf-gl',
          'rm lib/libmupdf.dylib',
          'cp $SRCROOT/build/shared-release/libmupdf.dylib lib/',
        ],
        'working-directory': '{{prefix}}',
        if: 'darwin',
      },
    ],
    env: {
      CC: 'clang',
      CXX: 'clang++',
      LD: 'clang',
      AS: 'llvm-as',
      CPATH: '$SRCROOT/thirdparty/gumbo-parser/src:$SRCROOT/thirdparty/mujs:$CPATH',
      linux: {
        LDFLAGS: '$LDFLAGS -Wl,-allow-shlib-undefined',
      },
      darwin: {
        LDFLAGS: '$LDFLAGS -Wl,-undefined,dynamic_lookup',
      },
      ARGS: ['prefix={{prefix}}', 'build=release', 'shared=yes', 'verbose=yes', 'USE_SYSTEM_LIBS=yes', 'USE_SYSTEM_MUJS=yes', 'USE_SYSTEM_CMARK_GFM=no'],
    },
  },
}
