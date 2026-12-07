import { app, BrowserWindow, shell } from 'electron'
import { readdirSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { registerIpcHandlers } from './ipc'
import { resolveDataDir } from './portable'

/**
 * Main process entry point.
 *
 * Security posture (see README "Security invariants"):
 *  - `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`
 *  - the preload exposes a frozen allowlist and never returns an API key
 *  - every IPC handler validates its arguments with Zod
 *  - the renderer may not navigate away or open windows on its own
 */

let mainWindow: BrowserWindow | null = null

/** Content-Security-Policy applied as a response header, in addition to the
 *  <meta> tag in index.html (which is what actually governs `file://` pages). */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self' http://localhost:5173",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'"
].join('; ')

function windowIcon(): string | undefined {
  // Packaged builds get their icon from electron-builder (`linux.icon` /
  // `win.icon` in package.json). This is a best-effort window icon for the
  // unpacked case.
  //
  // Vite content-hashes emitted assets and flattens them out of their source
  // subdirectory: `assets/bootguardian/icon.png` is emitted as
  // `assets/icon-a1b2c3d4.png`. So neither the source path nor the source
  // filename is what lands on disk, and probing either one alone silently
  // yields no icon at all. Both layouts are checked, and within a directory
  // both the hashed and the plain name are accepted, so this resolves in dev
  // (source tree) and in a build (hashed, flat) alike.
  const dirs = [
    path.join(__dirname, '../renderer/assets'),
    path.join(__dirname, '../renderer/assets/bootguardian')
  ]
  for (const dir of dirs) {
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      continue
    }
    const match = names
      .filter((name) => /^icon(-[A-Za-z0-9_-]+)?\.png$/.test(name))
      .sort()[0]
    if (match) return path.join(dir, match)
  }
  return undefined
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1e1e2e', symbolColor: '#cdd6f4', height: 32 },
    icon: windowIcon(),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      // The renderer never needs Node, the clipboard beyond our own use, or
      // arbitrary local file access.
      enableWebSQL: false
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => (mainWindow = null))

  // External links open in the user's browser; nothing opens in-app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const current = mainWindow?.webContents.getURL() ?? ''
    if (url !== current && !url.startsWith('http://localhost:5173')) event.preventDefault()
  })

  mainWindow.webContents.session.webRequest.onHeadersReceived((details, callback) => {
    callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] } })
  })

  const isDev = !app.isPackaged
  const url = isDev ? 'http://localhost:5173' : `file://${path.join(__dirname, '../renderer/index.html')}`
  void mainWindow.loadURL(url)

  if (isDev) mainWindow.webContents.openDevTools({ mode: 'detach' })
}

/** Second line of defence: a renderer that somehow gets Node access must not be
 *  able to spawn a shell with our privileges through a child webContents. */
function hardenWebContents(): void {
  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
      return { action: 'deny' }
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.on('will-navigate', (event, url) => {
      if (!url.startsWith('http://localhost:5173')) event.preventDefault()
    })
  })
}

async function prepareDataDir(): Promise<void> {
  try {
    await mkdir(resolveDataDir(), { recursive: true })
  } catch {
    // A read-only or missing data directory surfaces later as a save failure;
    // it must not stop the app from starting.
  }
}

const gotLock = app.requestSingleInstanceLock()

if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  hardenWebContents()

  void app.whenReady().then(async () => {
    await prepareDataDir()
    registerIpcHandlers()
    createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

[executed on device: LinuxMint (07d26072-608d-4638-ab1d-0e014f155998)]