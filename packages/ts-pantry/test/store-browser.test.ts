import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBrowser } from 'ts-web-scraper'
import { captureStoreAuthSession, createAppStoreConnectApp, createGooglePlayApp, setupGooglePlayServiceAccount } from '../src/native/store-browser'

function hasLocalChromium(): boolean {
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Dia.app/Contents/MacOS/Dia',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Arc.app/Contents/MacOS/Arc',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome-stable',
    '/snap/bin/chromium',
  ]
  return candidates.some(p => existsSync(p))
}

const describeBrowser = hasLocalChromium() ? describe : describe.skip

let server: ReturnType<typeof Bun.serve>
let baseUrl = ''
let tempDir = ''

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'pantry-store-browser-test-'))
  server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url)

      // Mock App Store Connect /apps (cookie-protected variant for headless storageState test)
      if (url.pathname === '/asc-auth/signed-in') {
        return new Response('<!doctype html><html><body><h1>Apps</h1><button type="button">New App</button></body></html>', {
          headers: {
            'Content-Type': 'text/html',
            'Set-Cookie': 'asc_session=verified; Path=/; HttpOnly',
          },
        })
      }
      if (url.pathname === '/asc-auth/apps') {
        const cookie = req.headers.get('cookie') || ''
        if (!cookie.includes('asc_session=verified')) {
          return new Response('<!doctype html><html><body><h1>Sign in with Apple</h1></body></html>', {
            headers: { 'Content-Type': 'text/html' },
          })
        }
        return new Response(`<!doctype html><html><body>
          <h1>Apps</h1>
          <button type="button" id="new-app-btn">New App</button>
          <dialog id="new-app-modal" style="display:none">
            <h2>New App</h2>
            <label><input type="checkbox" id="plat-ios" /> iOS</label>
            <label for="name">Name</label><input id="name" type="text" />
            <label for="lang">Primary Language</label>
            <select id="lang"><option value="English (U.S.)">English (U.S.)</option></select>
            <label for="bundle">Bundle ID</label>
            <select id="bundle"><option value="com.stacksjs.headless">com.stacksjs.headless</option></select>
            <label for="sku">SKU</label><input id="sku" type="text" />
            <label><input type="radio" name="access" value="full" /> Full Access</label>
            <button type="button" id="create-submit">Create</button>
          </dialog>
          <script>
            document.getElementById('new-app-btn').addEventListener('click', () => {
              document.getElementById('new-app-modal').style.display = 'block';
            });
            document.getElementById('create-submit').addEventListener('click', () => {
              window.location.href = '/asc/apps/6842799999/distribution';
            });
          </script>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }

      // Mock App Store Connect /apps
      if (url.pathname === '/asc/apps') {
        return new Response(`<!doctype html><html><body>
          <h1>Apps</h1>
          <button type="button" id="new-app-btn">New App</button>
          <dialog id="new-app-modal" style="display:none">
            <h2>New App</h2>
            <label><input type="checkbox" id="plat-ios" /> iOS</label>
            <label><input type="checkbox" id="plat-macos" /> macOS</label>
            <label for="name">Name</label><input id="name" type="text" />
            <label for="lang">Primary Language</label>
            <select id="lang"><option value="English (U.S.)">English (U.S.)</option></select>
            <label for="bundle">Bundle ID</label>
            <select id="bundle">
              <option value="">Choose</option>
              <option value="com.stacksjs.test-app">com.stacksjs.test-app</option>
            </select>
            <label for="sku">SKU</label><input id="sku" type="text" />
            <label><input type="radio" name="access" value="full" /> Full Access</label>
            <label><input type="radio" name="access" value="limited" /> Limited Access</label>
            <button type="button" id="create-submit">Create</button>
          </dialog>
          <script>
            document.getElementById('new-app-btn').addEventListener('click', () => {
              document.getElementById('new-app-modal').style.display = 'block';
            });
            document.getElementById('create-submit').addEventListener('click', () => {
              const bundle = document.getElementById('bundle').value;
              const name = document.getElementById('name').value;
              if (bundle && name) window.location.href = '/asc/apps/6842799999/distribution';
            });
          </script>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }
      if (url.pathname.startsWith('/asc/apps/6842799999')) {
        return new Response('<!doctype html><html><body><h1>App Created</h1></body></html>', { headers: { 'Content-Type': 'text/html' } })
      }

      // Mock Play Console blocked by verification
      if (url.pathname === '/play-blocked/developers/4662666652129029089/home') {
        return new Response(`<!doctype html><html><body>
          <h1>Finish setting up your developer account</h1>
          <p>Verify your identity</p>
          <p>Verify your phone numbers</p>
          <p>Complete account verifications to create apps</p>
          <button type="button" disabled>Create app</button>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }

      // Mock Play Console verified & unlocked
      if (url.pathname === '/play/developers/4662666652129029089/home') {
        return new Response(`<!doctype html><html><body>
          <h1>All apps</h1>
          <button type="button" id="open-create">Create app</button>
          <div id="create-form" style="display:none">
            <label for="play-name">App name</label><input id="play-name" type="text" />
            <label for="play-lang">Default language</label>
            <select id="play-lang"><option value="en-US">English (United States)</option></select>
            <label><input type="radio" name="type" value="app" /> App</label>
            <label><input type="radio" name="type" value="game" /> Game</label>
            <label><input type="radio" name="price" value="free" /> Free</label>
            <label><input type="radio" name="price" value="paid" /> Paid</label>
            <label><input type="checkbox" id="decl-1" /> Developer Program Policies</label>
            <label><input type="checkbox" id="decl-2" /> US export laws</label>
            <button type="button" id="submit-play">Create app</button>
          </div>
          <script>
            document.getElementById('open-create').addEventListener('click', () => {
              document.getElementById('open-create').style.display = 'none';
              document.getElementById('create-form').style.display = 'block';
            });
            document.getElementById('submit-play').addEventListener('click', () => {
              const name = document.getElementById('play-name').value;
              const ok = document.getElementById('decl-1').checked && document.getElementById('decl-2').checked;
              if (name && ok) window.location.href = '/play/console/u/0/developers/4662666652129029089/app/497299999999/app-dashboard';
            });
          </script>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }
      if (url.pathname.includes('/app/497299999999/')) {
        return new Response('<!doctype html><html><body><h1>Dashboard</h1></body></html>', { headers: { 'Content-Type': 'text/html' } })
      }

      // Mock GCP Android Publisher API + Service Accounts + blob JSON key download
      if (url.pathname === '/apis/library/androidpublisher.googleapis.com') {
        return new Response(`<!doctype html><html><body>
          <h1>Google Play Android Developer API</h1>
          <button type="button" id="enable-btn">Enable</button>
          <div id="state"></div>
          <script>
            document.getElementById('enable-btn').addEventListener('click', () => {
              document.getElementById('state').textContent = 'API Enabled';
              document.getElementById('enable-btn').textContent = 'Manage';
            });
          </script>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }
      if (url.pathname === '/iam-admin/serviceaccounts') {
        return new Response(`<!doctype html><html><body>
          <a href="/iam-admin/serviceaccounts/details/pantry">pantry-play-publisher@stacksjs-publishing.iam.gserviceaccount.com</a>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }
      if (url.pathname === '/iam-admin/serviceaccounts/details/pantry') {
        return new Response(`<!doctype html><html><body>
          <div role="tab" id="tab-keys">Keys</div>
          <div id="keys-pane" style="display:none">
            <button type="button" id="add-key">Add key</button>
            <div role="menuitem" id="create-new-key" style="display:none">Create new key</div>
            <button type="button" id="confirm-create" style="display:none">Create</button>
          </div>
          <script>
            document.getElementById('tab-keys').addEventListener('click', () => {
              document.getElementById('keys-pane').style.display = 'block';
            });
            document.getElementById('add-key').addEventListener('click', () => {
              document.getElementById('create-new-key').style.display = 'block';
            });
            document.getElementById('create-new-key').addEventListener('click', () => {
              document.getElementById('confirm-create').style.display = 'block';
            });
            document.getElementById('confirm-create').addEventListener('click', () => {
              const payload = JSON.stringify({
                type: 'service_account',
                project_id: 'stacksjs-publishing',
                client_email: 'pantry-play-publisher@stacksjs-publishing.iam.gserviceaccount.com',
                private_key: '-----BEGIN PRIVATE KEY-----\\nMOCK\\n-----END PRIVATE KEY-----\\n',
              });
              const blob = new Blob([payload], { type: 'application/json' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = 'stacksjs-publishing-mock.json';
              document.body.appendChild(a);
              a.click();
              a.remove();
            });
          </script>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }

      // Mock Play Console Users & Permissions (matches live 2026 Give access -> dialog -> Apply -> Invite user flow)
      if (url.pathname === '/console/u/0/developers/4662666652129029089/users-and-permissions') {
        return new Response(`<!doctype html><html><body>
          <h1>Users and permissions</h1>
          <button type="button" id="invite-btn">Invite new users</button>
          <div id="invite-form" style="display:none">
            <label for="invite-email">Email address</label><input id="invite-email" type="email" />
            <button type="button" id="show-more">Show more</button>
            <button type="button" id="give-access" style="display:none" aria-label="Give access to Play apps">Give access</button>
            <dialog id="perms-dialog" style="display:none">
              <h2>Give account-wide permissions</h2>
              <label><input type="checkbox" id="perm-1" /> View app information and download bulk reports (read-only)</label>
              <label><input type="checkbox" id="perm-2" /> and delete draft apps</label>
              <label><input type="checkbox" id="perm-3" /> and use Play App Signing</label>
              <label><input type="checkbox" id="perm-4" /> Release apps to testing tracks</label>
              <button type="button" id="apply-perms">Apply</button>
            </dialog>
            <button type="button" id="submit-invite" disabled>Invite user</button>
          </div>
          <div id="invited-list"></div>
          <script>
            document.getElementById('invite-btn').addEventListener('click', () => {
              document.getElementById('invite-form').style.display = 'block';
            });
            document.getElementById('show-more').addEventListener('click', () => {
              document.getElementById('give-access').style.display = 'inline-block';
            });
            document.getElementById('give-access').addEventListener('click', () => {
              document.getElementById('perms-dialog').style.display = 'block';
            });
            document.getElementById('apply-perms').addEventListener('click', () => {
              const allChecked = ['perm-1','perm-2','perm-3','perm-4'].every((id) => document.getElementById(id).checked);
              document.getElementById('perms-dialog').style.display = 'none';
              if (allChecked) document.getElementById('submit-invite').disabled = false;
            });
            document.getElementById('submit-invite').addEventListener('click', () => {
              if (!document.getElementById('submit-invite').disabled) {
                document.getElementById('invited-list').textContent = document.getElementById('invite-email').value;
              }
            });
          </script>
        </body></html>`, { headers: { 'Content-Type': 'text/html' } })
      }

      return new Response('Not found', { status: 404 })
    },
  })
  baseUrl = `http://127.0.0.1:${server.port}`
})

afterAll(() => {
  server?.stop()
  if (tempDir) rmSync(tempDir, { recursive: true, force: true })
})

describeBrowser('Pantry store browser automation via ts-web-scraper', () => {
  it('creates an App Store Connect app record and extracts its numeric App ID', async () => {
    const result = await createAppStoreConnectApp({
      name: 'Test App by Stacks',
      bundleId: 'com.stacksjs.test-app',
      platforms: ['ios', 'macos'],
      headless: true,
      userDataDir: join(tempDir, 'profile-asc'),
      baseUrl: `${baseUrl}/asc/apps`,
      createBrowser: opts => createBrowser({ ...opts, headless: true }),
    })

    expect(result.created).toBe(true)
    expect(result.appId).toBe('6842799999')
    expect(result.bundleId).toBe('com.stacksjs.test-app')
  }, 30000)

  it('surfaces exact Google Play verification blockers when Create app is disabled', async () => {
    await expect(createGooglePlayApp({
      name: 'Remote Desk',
      developerId: '4662666652129029089',
      headless: true,
      userDataDir: join(tempDir, 'profile-play-blocked'),
      baseUrl: `${baseUrl}/play-blocked/developers/4662666652129029089/home`,
      createBrowser: opts => createBrowser({ ...opts, headless: true }),
    })).rejects.toThrow(/Verify your identity.*Verify your phone numbers/)
  }, 30000)

  it('creates a Google Play app record once verification is complete', async () => {
    const result = await createGooglePlayApp({
      name: 'Remote Desk',
      developerId: '4662666652129029089',
      headless: true,
      userDataDir: join(tempDir, 'profile-play-ok'),
      baseUrl: `${baseUrl}/play/developers/4662666652129029089/home`,
      createBrowser: opts => createBrowser({ ...opts, headless: true }),
    })

    expect(result.created).toBe(true)
    expect(result.appId).toBe('497299999999')
    expect(result.developerId).toBe('4662666652129029089')
  }, 30000)

  it('downloads a GCP service account blob JSON key with 0600 permissions and invites it to Play Console', async () => {
    const outPath = join(tempDir, 'play-sa.json')
    const result = await setupGooglePlayServiceAccount({
      projectId: 'stacksjs-publishing',
      developerId: '4662666652129029089',
      outputPath: outPath,
      headless: true,
      userDataDir: join(tempDir, 'profile-gcp'),
      gcpOrigin: baseUrl,
      playOrigin: baseUrl,
      createBrowser: opts => createBrowser({ ...opts, headless: true }),
    })

    expect(result.serviceAccountEmail).toBe('pantry-play-publisher@stacksjs-publishing.iam.gserviceaccount.com')
    expect(result.invitedInPlayConsole).toBe(true)
    expect(existsSync(outPath)).toBe(true)
    expect(statSync(outPath).mode & 0o777).toBe(0o600)
    const saved = JSON.parse(readFileSync(outPath, 'utf8'))
    expect(saved.type).toBe('service_account')
  }, 30000)

  it('captures a store auth session and reuses it 100% headlessly (failing fast when unauthenticated)', async () => {
    const statePath = join(tempDir, 'apple-session.json')

    // Without storageState, headless fails fast with actionable store:auth hint
    await expect(createAppStoreConnectApp({
      name: 'Headless App',
      bundleId: 'com.stacksjs.headless',
      headless: true,
      userDataDir: join(tempDir, 'profile-unauthed'),
      baseUrl: `${baseUrl}/asc-auth/apps`,
      createBrowser: opts => createBrowser({ ...opts, headless: true }),
    })).rejects.toThrow(/pantry store:auth --provider apple/)

    // Capture session once
    const captured = await captureStoreAuthSession({
      provider: 'apple',
      outputPath: statePath,
      loginUrl: `${baseUrl}/asc-auth/signed-in`,
      headless: true,
      userDataDir: join(tempDir, 'profile-capture'),
      createBrowser: opts => createBrowser({ ...opts, headless: true }),
    })
    expect(captured.cookieCount).toBeGreaterThan(0)
    expect(statSync(statePath).mode & 0o777).toBe(0o600)

    // Subsequent run with storageState defaults to headless=true and creates the app automatically
    const created = await createAppStoreConnectApp({
      name: 'Headless App',
      bundleId: 'com.stacksjs.headless',
      storageState: statePath,
      baseUrl: `${baseUrl}/asc-auth/apps`,
      createBrowser: opts => createBrowser(opts),
    })
    expect(created.created).toBe(true)
    expect(created.appId).toBe('6842799999')
  }, 30000)
})
