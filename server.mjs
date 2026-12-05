import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dirname } from 'node:path'
import { brotliCompressSync, constants as zlib, gzipSync } from 'node:zlib'
import { openDb, compactChangeLog, backupDb } from './server/db.mjs'
import { handleApi } from './server/api.mjs'
import { cleanupExpiredSessions } from './server/auth.mjs'
import { initPush, startPushScheduler } from './server/push.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = join(__dirname, 'dist')
// API_PORT is used in dev (vite proxies /api there); in prod PORT serves everything.
const PORT = Number(process.env.API_PORT || process.env.PORT || 5173)
// Behind a reverse proxy on the same host, set HOST=127.0.0.1 so the proxy
// can't be bypassed. The default suits Docker, where the proxy is another container.
const HOST = process.env.HOST || '0.0.0.0'
const DATA_DIR = process.env.DATA_DIR || join(__dirname, 'data')
const BACKUP_KEEP = Number(process.env.BACKUP_KEEP ?? 7)

const db = openDb(DATA_DIR)
// Web Push reminders: key pair lives next to the DB; failures leave the app
// working with in-page reminders only.
try {
  initPush(DATA_DIR)
  startPushScheduler(db)
} catch (err) {
  console.error('[push] disabled:', err)
}

// Hourly upkeep: expired sessions and superseded change-log rows.
function upkeep() {
  try { cleanupExpiredSessions(db) } catch (err) { console.error('[upkeep] sessions', err) }
  try {
    const removed = compactChangeLog(db)
    if (removed) console.log(`[upkeep] compacted ${removed} change-log rows`)
  } catch (err) { console.error('[upkeep] change log', err) }
}
setTimeout(upkeep, 60_000).unref()
setInterval(upkeep, 3600_000).unref()

// Daily database copy in DATA_DIR/backups (BACKUP_KEEP=0 turns it off).
function backup() {
  try {
    console.log('[backup] wrote', backupDb(db, DATA_DIR, BACKUP_KEEP))
  } catch (err) {
    console.error('[backup] failed', err)
  }
}
if (BACKUP_KEEP > 0) {
  setTimeout(backup, 5 * 60_000).unref()
  setInterval(backup, 24 * 3600_000).unref()
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.apk': 'application/vnd.android.package-archive',
}
const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map', '.ttf'])

// The page loads its code, styles and API from this origin; only the web font
// comes from Google Fonts. Set CDMM_CSP to replace the policy, or to "off".
const CSP = process.env.CDMM_CSP ?? [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'same-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), payment=(), usb=()')
  if (CSP && CSP !== 'off') res.setHeader('Content-Security-Policy', CSP)
}

function send(req, res, status, headers = {}, body = '') {
  res.writeHead(status, headers)
  res.end(req.method === 'HEAD' ? undefined : body)
}

/** Compressed copies of built files, per file, version (mtime) and encoding. */
const compressed = new Map()

function encode(filePath, version, data, acceptEncoding) {
  if (!COMPRESSIBLE.has(extname(filePath)) || data.length < 1024) return null
  const accepts = String(acceptEncoding || '')
  const encoding = /\bbr\b/.test(accepts) ? 'br' : /\bgzip\b/.test(accepts) ? 'gzip' : null
  if (!encoding) return null
  // The mtime is part of the key, so a rebuild without a restart is never served stale.
  const key = `${encoding}:${filePath}`
  const entry = compressed.get(key)
  let body = entry?.version === version ? entry.body : null
  if (!body) {
    body = encoding === 'br'
      ? brotliCompressSync(data, { params: { [zlib.BROTLI_PARAM_QUALITY]: 9 } })
      : gzipSync(data, { level: 9 })
    compressed.set(key, { version, body })
  }
  return { encoding, body }
}

async function serveStatic(req, res, urlPath) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(req, res, 405, { Allow: 'GET, HEAD' })
  let pathname
  try {
    pathname = decodeURIComponent(urlPath.split('?')[0])
  } catch {
    // Malformed percent-encoding (e.g. "/%E0").
    return send(req, res, 400, { 'Content-Type': 'text/plain' }, 'Bad request')
  }
  if (pathname.includes('\0')) return send(req, res, 400)

  let filePath = normalize(join(ROOT, pathname))
  if (filePath !== ROOT && !filePath.startsWith(ROOT + sep)) return send(req, res, 403)

  const hasExtension = extname(filePath) !== ''
  try {
    const info = await stat(filePath)
    if (info.isDirectory()) {
      filePath = join(filePath, 'index.html')
    }
  } catch {
    if (!hasExtension) {
      filePath = join(ROOT, 'index.html')
    } else {
      return send(req, res, 404, { 'Content-Type': 'text/plain' }, 'Not found')
    }
  }

  try {
    const [data, info] = await Promise.all([readFile(filePath), stat(filePath)])
    // Only Vite's content-hashed bundles may be cached forever; everything else
    // (index.html, sw.js, manifest, icons) keeps its URL across releases.
    const hashed = filePath.startsWith(join(ROOT, 'assets') + sep)
    const headers = {
      'Content-Type': MIME[extname(filePath)] || 'application/octet-stream',
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      Vary: 'Accept-Encoding',
    }
    const packed = encode(filePath, info.mtimeMs, data, req.headers['accept-encoding'])
    if (packed) headers['Content-Encoding'] = packed.encoding
    send(req, res, 200, headers, packed ? packed.body : data)
  } catch {
    send(req, res, 404, { 'Content-Type': 'text/plain' }, 'Not found')
  }
}

function fail(res, tag, err) {
  console.error(tag, err)
  if (!res.headersSent) {
    res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ error: 'Internal error' }))
  } else {
    res.destroy()
  }
}

const server = createServer((req, res) => {
  if (!req.url) return send(req, res, 400)
  securityHeaders(res)
  const pathname = req.url.split('?')[0]
  if (pathname.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store')
    handleApi(db, req, res, pathname).catch((err) => fail(res, '[api]', err))
    return
  }
  serveStatic(req, res, req.url).catch((err) => fail(res, '[static]', err))
})

server.listen(PORT, HOST, () => {
  console.log(`CDMM serving ${ROOT} on http://${HOST}:${PORT}`)
})
