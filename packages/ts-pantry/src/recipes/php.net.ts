import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'php.net',
  name: 'php',
  description: 'General-purpose scripting language',
  homepage: 'https://www.php.net/',
  github: 'https://github.com/php/php-src',
  programs: ['phar', 'php', 'php-cgi', 'php-config', 'phpdbg', 'phpize', 'php-fpm'],
  versionSource: {
    // Stable releases only — exclude pre-releases (php-8.5.7RC1, *alpha/beta/RC*),
    // whose tarballs are NOT published at /distributions/ and 404.
    type: 'github-tags',
    repo: 'php/php-src',
    tagPattern: /^php-(\d+\.\d+\.\d+)$/,
  },
  distributable: {
    url: 'https://www.php.net/distributions/php-{{version}}.tar.gz',
    stripComponents: 1,
  },
  dependencies: {
    'gnu.org/bison': '^3',
    're2c.org': '^3',
    'apache.org/apr': '^1',
    'apache.org/apr-util': '^1',
    'bcrypt.sourceforge.net': '^1',
    'gnu.org/autoconf': '^2',
    'curl.se': '^8',
    'nghttp2.org': '*',
    'gnu.org/gettext': '^0',
    'gnu.org/gmp': '^6',
    'libsodium.org': '<1.0.19',
    'libzip.org': '^1.9',
    'github.com/kkos/oniguruma': '^6',
    'openssl.org': '^3',
    'pcre.org/v2': '>=10.30',
    'sqlite.org': '^3',
    'postgresql.org': '^17', // libpq for the pgsql / pdo_pgsql extensions
    'unicode.org': '^71',
    'gnu.org/libiconv': '^1',
    'kerberos.org': '^1',
    'gnome.org/libxml2': '*',
    'thrysoee.dk/editline': '^3',
    'sourceware.org/libffi': '>=3.4.7',
    // Match PHP's upstream XSL requirement; the retired cap selected a second
    // XML/XSLT ABI beside libpq's current declared dependency graph.
    'gnome.org/libxslt': '>=1.1.0',
    // gd's image formats (--with-jpeg/--with-webp/--with-freetype/--with-avif).
    // libjpeg-turbo ^2 is the JPEG ABI libavif and libtiff already carry, so
    // the closure holds one libjpeg rather than ijg's beside it.
    'libpng.org': '^1',
    'google.com/webp': '^1',
    'libjpeg-turbo.org': '^2',
    'freetype.org': '^2',
    'github.com/AOMediaCodec/libavif': '^1',
    'gnu.org/sed': '^4',
    'openldap.org': '^2',
    darwin: {
      'sourceware.org/bzip2': '^1',
      'zlib.net': '^1',
    },
    // GNU libstdc++ is the Linux C++ runtime only. On darwin clang++ compiles
    // intl against libc++'s headers, but PHP_REQUIRE_CXX adds -lstdc++ and
    // libtool resolves that to this package's libstdc++.la when it is staged,
    // so phpdbg failed to link (`std::bad_array_new_length` undefined). Left
    // out, clang maps -lstdc++ to the SDK's libc++ as the headers expect.
    linux: {
      'gnu.org/gcc/libstdcxx': '^14',
    },
  },
  buildDependencies: {
    'gnu.org/libtool': '*',
    darwin: {
      'tukaani.org/xz': '*',
    },
  },

  build: {
    script: [
      // PHP 8.6's configure rejects libtool's --with-pic as obsolete; earlier
      // releases keep it.
      'case "{{version}}" in 7.*|8.[0-5].*) ARGS="$ARGS --with-pic" ;; esac',
      './configure $ARGS',
      'make --jobs {{hw.concurrency}}',
      'make install',
      {
        run: [
          'sed -i -e\'s|{{prefix}}|${prefix}|g\' -e\'s|^prefix=.*|prefix="$(dirname "$(dirname "$0")")"|\' -e\'s|^SED=.*|SED=sed|\' php-config phpize',
          // bin/phar is a signed phar archive (a link to phar.phar): any
          // edit, even to its shebang, breaks the signature and `phar` dies
          // with "SHA1 signature could not be verified". Run the untouched
          // archive through this prefix's php instead.
          'rm -f phar',
          'printf \'%s\\n\' \'#!/bin/sh\' \'here=$(cd "$(dirname "$0")" && pwd)\' \'exec "$here/php" "$here/phar.phar" "$@"\' > phar',
          'chmod 755 phar',
        ],
        'working-directory': '{{prefix}}/bin',
      },
    ],
    env: {
      'CPP': 'clang -E',
      'ARGS': ['--prefix={{prefix}}', '--disable-rpath', '--enable-bcmath', '--enable-calendar', '--enable-dba', '--enable-exif', '--enable-ftp', '--enable-fpm', '--enable-gd', '--with-jpeg', '--with-webp', '--with-freetype', '--with-avif', '--enable-intl', '--enable-mbregex', '--enable-mbstring', '--enable-mysqlnd', '--enable-pcntl', '--enable-phpdbg', '--enable-phpdbg-readline', '--enable-shmop', '--enable-soap', '--enable-sockets', '--enable-sysvmsg', '--enable-sysvsem', '--enable-sysvshm', '--without-pear', '--with-curl', '--with-external-pcre', '--with-ffi', '--with-gettext={{deps.gnu.org/gettext.prefix}}', '--with-gmp={{deps.gnu.org/gmp.prefix}}', '--with-iconv={{deps.gnu.org/libiconv.prefix}}', '--with-kerberos', '--with-layout=GNU', '--with-libxml', '--with-libedit', '--with-openssl', '--with-pdo-sqlite', '--with-pgsql={{deps.postgresql.org.prefix}}', '--with-pdo-pgsql={{deps.postgresql.org.prefix}}', '--with-pdo-mysql=mysqlnd', '--with-mysqli=mysqlnd', '--with-sodium', '--with-sqlite3', '--with-xsl', '--with-zip', '--with-zlib', '--disable-dtrace', '--without-ldap-sasl', '--without-ndbm', '--without-gdbm'],
      'darwin': {
        CC: 'clang',
        CXX: 'clang++',
        LD: '/usr/bin/ld',
        // Preserve space for normal relocation and PHP's native resolver symbols.
        LDFLAGS: '-Wl,-headerpad_max_install_names -lresolv',
        ARGS: ['--enable-dtrace', '--with-ldap-sasl'],
      },
    },
  },
  test: {
    required: true,
    script: [
      'test "$(php-config --version)" = "{{version}}"',
      'php -r \'if (PHP_VERSION !== "{{version}}") exit(1);\'',
      'php -r \'foreach (["bcmath", "curl", "ffi", "gd", "intl", "mbstring", "mysqli", "pdo_mysql", "pdo_pgsql", "pdo_sqlite", "pgsql", "Phar", "sodium", "sqlite3", "xsl", "zip"] as $module) { if (!extension_loaded($module)) { fwrite(STDERR, "Missing extension: $module\\n"); exit(1); } }\'',
      'php -r \'$gd = gd_info(); foreach (["JPEG Support", "WebP Support", "FreeType Support", "AVIF Support", "PNG Support"] as $format) { if (empty($gd[$format])) { fwrite(STDERR, "gd lacks $format\\n"); exit(1); } }\'',
      `cat > transform.php <<'PANTRY_PHP'
<?php
$style = new DOMDocument;
$style->loadXML('<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="text"/><xsl:template match="/"><xsl:value-of select="/probe/value"/></xsl:template></xsl:stylesheet>');
$source = new DOMDocument;
$source->loadXML('<probe><value>PantryNativeXSLT</value></probe>');
$processor = new XSLTProcessor;
$processor->importStylesheet($style);
if ($processor->transformToXML($source) !== 'PantryNativeXSLT') exit(1);
PANTRY_PHP`,
      'php transform.php',
      // PHP reports a fatal error on stdout; keep it when the check fails.
      'phar help > phar-help.txt || { tail -20 phar-help.txt >&2; exit 1; }',
      '{{prefix}}/sbin/php-fpm -v | grep -F "{{version}}"',
    ],
  },
}
