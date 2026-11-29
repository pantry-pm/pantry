import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'libvips.org',
  name: 'vips',
  description: 'A fast image processing library with low memory needs.',
  homepage: 'https://libvips.github.io/libvips/',
  github: 'https://github.com/libvips/libvips',
  // vipsprofile left the default install upstream (ChangeLog: "remove vipsprofile from default install").
  programs: ['vips', 'vipsedit', 'vipsheader', 'vipsthumbnail'],
  versionSource: {
    type: 'github-releases',
    repo: 'libvips/libvips',
  },
  distributable: {
    url: 'https://github.com/libvips/libvips/releases/download/v{{version}}/vips-{{version}}.tar.xz',
    stripComponents: 1,
  },
  dependencies: {
    'mozilla.org/mozjpeg': '*',
    'cairographics.org': '*',
    'heasarc.gsfc.nasa.gov/cfitsio': '*',
    'github.com/dloebl/cgif': '*',
    'fftw.org': '*',
    'freedesktop.org/fontconfig': '*',
    'gnu.org/gettext': '*',
    'gnome.org/glib': '*',
    'graphicsmagick.org': '*',
    'jpeg.org/jpegxl': '*',
    'libexif.github.io': '*',
    'gnome.org/libgsf': '*',
    'github.com/strukturag/libheif': '*',
    'pngquant.org/lib': '*',
    'matio.sourceforge.io': '*',
    'gnome.org/librsvg': '*',
    'libspng.org': '*',
    'simplesystems.org/libtiff': '*',
    'littlecms.com': '*',
    'openexr.com': '*',
    'openjpeg.org': '*',
    'gstreamer.freedesktop.org/orc': '*',
    'gnome.org/pango': '*',
    'poppler.freedesktop.org': '*',
    'google.com/webp': '*',
    'libexpat.github.io': '*',
    'zlib.net': '*',
  },
  buildDependencies: {
    'mesonbuild.com': '*',
    'ninja-build.org': '*',
    // 8.18.1 had avx-512 issues with highway. Exactly 14 cannot resolve: the
    // runtime closure pins gnu.org/gcc =15.2.0. Building with 15 still fails,
    // later: the closure also declares gnu.org/gcc/libstdcxx 14, so two
    // different libstdc++.so.6 providers meet when the runtime is bundled.
    'linux': { 'gnu.org/gcc': '>=14' },
  },

  build: {
    script: [
      'meson setup build $MESON_ARGS',
      'meson compile -C build',
      'meson install -C build',
    ],
    env: {
      // No introspection data: GObject-2.0.gir ships with glib since 2.80, and
      // only from a glib built with introspection, which the registry's is not.
      // g-ir-scanner then fails on Vips-8.0.gir. No package consumes it.
      'MESON_ARGS': ['--prefix={{prefix}}', '--libdir={{prefix}}/lib', '--buildtype=release', '--wrap-mode=nofallback', '-Dintrospection=disabled'],
      'darwin': {
        CFLAGS: '$CFLAGS -Wno-incompatible-function-pointer-types',
        // gettext 1.0's libintl.h includes <xlocale.h> before glib pulls in
        // <stdlib.h>/<stdio.h>; on the macOS 26.2 SDK (Xcode 26.3) the *_l
        // declarations then never appear and libc++'s <locale> fails in the
        // highway (*_hwy.cpp) units: "no member named 'strtof_l'". Asking for
        // the extended-locale declarations up front makes order irrelevant.
        CXXFLAGS: '$CXXFLAGS -D_USE_EXTENDED_LOCALES_',
      },
      'linux': {
        LDFLAGS: '$LDFLAGS -Wl,-lstdc++fs',
      },
      // __extendhfsf2 is hidden in libgcc.a; use shared libgcc so g-i introspection can link
      'linux/x86-64': {
        LDFLAGS: '$LDFLAGS -shared-libgcc',
      },
    },
  },
}
