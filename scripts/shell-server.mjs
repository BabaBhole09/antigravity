#!/usr/bin/env node

import { createServer, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import net from 'node:net'
import { readFile, readdir, mkdir, writeFile, rm, rename } from 'node:fs/promises'
import { existsSync, realpathSync, statSync, createWriteStream } from 'node:fs'
import { spawn, execFile } from 'node:child_process'
import { createHash, createSign, randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.dirname(__dirname)
const shellRoot = path.join(projectRoot, 'shell')
const reactUiRoot = path.join(projectRoot, 'Replit-Clone', 'artifacts', 'replit-clone', 'dist', 'public')
const reactUiIndex = path.join(reactUiRoot, 'index.html')
const apiServerRoot = path.join(projectRoot, 'Replit-Clone', 'artifacts', 'api-server')
const apiServerEntrypoint = path.join(apiServerRoot, 'dist', 'index.mjs')
const port = Number(process.env.ANTIGRAVITY_PORT || 4789)
const safeMode = process.env.ANTIGRAVITY_SAFE_MODE === '1'
const useReactUi = process.env.ANTIGRAVITY_UI === 'react' && existsSync(reactUiIndex)
const apiServerPort = Number(process.env.ANTIGRAVITY_API_SERVER_PORT || 4310)
const apiServerUrl = process.env.ANTIGRAVITY_API_SERVER_URL || `http://127.0.0.1:${apiServerPort}`
const apiServerAutostart = String(process.env.ANTIGRAVITY_API_SERVER_AUTOSTART || '1').toLowerCase() !== '0'

let apiServerChild = null
let apiServerStartPromise = null

// Self-log: tee console output to /tmp/antigravity-shell.log
// Skipped in --background mode (shell-app.sh sets ANTIGRAVITY_NO_SELFLOG=1 there)
if (!process.env.ANTIGRAVITY_NO_SELFLOG) {
  const _logPath = '/tmp/antigravity-shell.log'
  const _isDir = existsSync(_logPath) && statSync(_logPath).isDirectory()
  if (!_isDir) {
    const _logFile = createWriteStream(_logPath, { flags: 'a' })
    const _l = console.log.bind(console)
    const _e = console.error.bind(console)
    console.log = (...a) => { _l(...a); _logFile.write(a.join(' ') + '\n') }
    console.error = (...a) => { _e(...a); _logFile.write('[ERR] ' + a.join(' ') + '\n') }
  }
}

function normalizeAuthMode(value) {
  const mode = String(value || '').toLowerCase().trim()
  if (mode === 'strict') return 'strict'
  return 'relaxed'
}

let authMode = normalizeAuthMode(process.env.ANTIGRAVITY_AUTH_MODE || 'relaxed')
const actionToken = randomBytes(24).toString('hex')
const workspaceCandidates = [
  '/home/invinsible/code/antigravity',
  '/home/invinsible/code/claude-code-source-code-main',
  '/home/invinsible/code/antigravity-local',
]
let activeWorkspace = workspaceCandidates.find(p => existsSync(p)) || projectRoot

function writeNdjson(response, payload) {
  if (response.writableEnded || response.destroyed) return
  response.write(`${JSON.stringify(payload)}\n`)
  if (typeof response.flush === 'function') response.flush()
}

function streamHeaders(response) {
  response.writeHead(200, {
    'Content-Type': 'application/x-ndjson; charset=utf-8',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
}

function canWriteResponse(response) {
  return !response.writableEnded && !response.destroyed
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(payload))
}

function sendText(response, statusCode, body, contentType = 'text/plain; charset=utf-8') {
  response.writeHead(statusCode, { 'Content-Type': contentType })
  response.end(body)
}

function sanitizeProxyHeaders(headers) {
  const cloned = { ...headers }
  delete cloned.host
  delete cloned.connection
  delete cloned['content-length']
  delete cloned['transfer-encoding']
  return cloned
}

function stripApiServerPrefix(pathname) {
  const rel = pathname.replace(/^\/api-server/, '')
  return rel || '/'
}

async function isApiServerReachable() {
  try {
    const upstream = new URL(apiServerUrl)
    const probeUrl = `${upstream.origin}/api/healthz`
    const response = await fetch(probeUrl, { signal: AbortSignal.timeout(1200) })
    return response.ok
  } catch {
    return false
  }
}

async function ensureApiServerRunning() {
  if (!apiServerAutostart) return
  if (await isApiServerReachable()) return
  if (apiServerStartPromise) {
    await apiServerStartPromise
    return
  }

  apiServerStartPromise = new Promise(resolve => {
    if (!existsSync(apiServerEntrypoint)) {
      console.warn(`[antigravity] api-server entrypoint missing at ${apiServerEntrypoint}; skipping autostart`)
      resolve()
      return
    }

    if (apiServerChild && !apiServerChild.killed) {
      resolve()
      return
    }

    const child = spawn('node', ['--enable-source-maps', apiServerEntrypoint], {
      cwd: apiServerRoot,
      env: {
        ...process.env,
        PORT: String(apiServerPort),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    apiServerChild = child

    child.stdout.on('data', chunk => {
      process.stdout.write(`[api-server] ${chunk.toString('utf8')}`)
    })
    child.stderr.on('data', chunk => {
      process.stderr.write(`[api-server] ${chunk.toString('utf8')}`)
    })
    child.on('exit', code => {
      console.warn(`[antigravity] api-server exited with code ${code}`)
      apiServerChild = null
    })

    // Give the child process a moment to bind its port.
    setTimeout(async () => {
      if (!(await isApiServerReachable())) {
        console.warn(`[antigravity] api-server not reachable at ${apiServerUrl}`)
      }
      resolve()
    }, 1500)
  })

  await apiServerStartPromise
}

function proxyHttpToApiServer(request, response, url) {
  return new Promise(async resolve => {
    await ensureApiServerRunning().catch(() => undefined)

    const upstream = new URL(apiServerUrl)
    const upstreamPath = `${stripApiServerPrefix(url.pathname)}${url.search || ''}`
    const isHttps = upstream.protocol === 'https:'
    const proxyRequest = (isHttps ? httpsRequest : httpRequest)(
      {
        protocol: upstream.protocol,
        hostname: upstream.hostname,
        port: upstream.port || (isHttps ? 443 : 80),
        method: request.method,
        path: upstreamPath,
        headers: sanitizeProxyHeaders(request.headers),
      },
      proxyResponse => {
        response.writeHead(proxyResponse.statusCode || 502, proxyResponse.headers)
        proxyResponse.pipe(response)
        proxyResponse.on('end', resolve)
      },
    )

    proxyRequest.on('error', error => {
      console.error('[antigravity] api-server proxy error', error)
      if (!response.writableEnded) {
        sendJson(response, 502, { ok: false, error: 'api-server proxy unavailable' })
      }
      resolve()
    })

    request.pipe(proxyRequest)
  })
}

function proxyWebSocketToApiServer(request, clientSocket) {
  const upstream = new URL(apiServerUrl)
  const upstreamPort = Number(upstream.port || (upstream.protocol === 'https:' ? 443 : 80))
  const targetPath = stripApiServerPrefix(new URL(request.url || '/', `http://127.0.0.1:${port}`).pathname) || '/ws'
  const rawHeaders = Object.entries(request.headers)
    .filter(([key]) => key.toLowerCase() !== 'host')
    .map(([key, value]) => {
      if (Array.isArray(value)) return `${key}: ${value.join(', ')}`
      return `${key}: ${String(value || '')}`
    })

  const upstreamSocket = net.connect(upstreamPort, upstream.hostname, () => {
    const lines = [
      `GET ${targetPath} HTTP/1.1`,
      `Host: ${upstream.hostname}:${upstreamPort}`,
      ...rawHeaders,
      '',
      '',
    ]
    upstreamSocket.write(lines.join('\r\n'))
  })

  upstreamSocket.on('error', error => {
    console.error('[antigravity] websocket proxy error', error)
    clientSocket.destroy()
  })

  clientSocket.on('error', () => upstreamSocket.destroy())
  upstreamSocket.pipe(clientSocket)
  clientSocket.pipe(upstreamSocket)
}

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const map = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.ico': 'image/x-icon',
  }
  return map[ext] || 'application/octet-stream'
}

function safeProjectPath(inputPath = '', basePath = projectRoot) {
  const raw = String(inputPath || '').trim()
  const target = path.resolve(basePath, raw)
  const rel = path.relative(basePath, target)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return basePath
  }
  return target
}

function getWorkspaces() {
  return workspaceCandidates.filter(p => existsSync(p))
}

function isAllowedUpload(fileName, mimeType) {
  const lower = String(fileName || '').toLowerCase()
  const mime = String(mimeType || '').toLowerCase()
  const allowedExt = ['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.zip']
  const allowedMimePrefixes = ['image/']
  const allowedMimes = ['application/pdf', 'application/zip', 'application/x-zip-compressed']
  if (allowedExt.some(ext => lower.endsWith(ext))) return true
  if (allowedMimePrefixes.some(prefix => mime.startsWith(prefix))) return true
  if (allowedMimes.includes(mime)) return true
  return false
}

function isCommandSafe(command) {
  const cmd = String(command || '').trim()
  if (!cmd) return false
  if (cmd.length > 500) return false
  if (/(&&|\|\||[;`<>]|\n|\r)/.test(cmd)) return false
  if (/\brm\s+-rf\b|\bshutdown\b|\breboot\b|\bmkfs\b|\bdd\b/.test(cmd)) return false
  return true
}

async function listTree(rootPath, maxDepth = 3, maxEntries = 400) {
  const out = []
  let seen = 0

  async function walk(current, depth) {
    if (depth > maxDepth || seen >= maxEntries) return
    let entries = []
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (seen >= maxEntries) break
      if (entry.name === 'node_modules' || entry.name === '.git') continue
      const full = path.join(current, entry.name)
      const rel = path.relative(rootPath, full) || '.'
      const indent = '  '.repeat(depth)
      out.push(`${indent}${entry.isDirectory() ? '📁' : '📄'} ${rel}`)
      seen += 1
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
      }
    }
  }

  await walk(rootPath, 0)
  return out
}

function tailFile(filePath, lines = 120) {
  if (!existsSync(filePath)) return Promise.resolve('')

  let stats
  try {
    stats = statSync(filePath)
  } catch {
    return Promise.resolve('')
  }

  if (!stats.isFile()) return Promise.resolve('')

  return readFile(filePath, 'utf8')
    .then(text => (stats.size > 2_000_000 ? text.slice(-500_000) : text))
    .then(text => text.split(/\r?\n/).slice(-lines).join('\n'))
    .catch(() => '')
}

function readJsonBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = []
    request.on('data', chunk => chunks.push(chunk))
    request.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch (error) {
        reject(error)
      }
    })
    request.on('error', reject)
  })
}

function githubApiHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Antigravity-IDE/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  }
}

async function githubApiRequest(endpoint, { method = 'GET', token, body = undefined } = {}) {
  const response = await fetch(`https://api.github.com${endpoint}`, {
    method,
    headers: githubApiHeaders(token),
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  })
  const text = await response.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  return { response, payload }
}

function createGitHubAppJwt(appId, privateKeyPem) {
  const now = Math.floor(Date.now() / 1000)
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({
    iat: now - 60,
    exp: now + 540,
    iss: appId,
  })).toString('base64url')
  const unsigned = `${header}.${payload}`
  const signer = createSign('RSA-SHA256')
  signer.update(unsigned)
  signer.end()
  const signature = signer.sign(privateKeyPem, 'base64url')
  return `${unsigned}.${signature}`
}

async function loadGitHubAppConfig() {
  const appId = String(process.env.GITHUB_APP_ID || '').trim()
  if (!appId) throw new Error('GITHUB_APP_ID is not configured')

  let privateKeyPem = String(process.env.GITHUB_PRIVATE_KEY || '')
  if (!privateKeyPem) {
    const base64 = String(process.env.GITHUB_PRIVATE_KEY_BASE64 || '').trim()
    if (base64) privateKeyPem = Buffer.from(base64, 'base64').toString('utf8')
  }
  if (!privateKeyPem) {
    const keyPath = String(process.env.GITHUB_PRIVATE_KEY_PATH || '').trim()
    if (keyPath) privateKeyPem = await readFile(keyPath, 'utf8')
  }
  if (!privateKeyPem) throw new Error('GitHub App private key is not configured')

  const normalized = privateKeyPem.includes('\\n') ? privateKeyPem.replace(/\\n/g, '\n') : privateKeyPem
  return { appId, privateKeyPem: normalized }
}

function parsePositiveInstallationId(value) {
  if (value === null || value === undefined || value === '') return null
  const raw = String(value).trim()
  if (!/^[1-9]\d*$/.test(raw)) throw new Error('installationId must be a positive integer')
  const parsed = Number(raw)
  if (!Number.isSafeInteger(parsed)) throw new Error('installationId is out of range')
  return parsed
}

function resolveRepoFullName(repo, owner) {
  const repoRaw = String(repo || '').trim()
  const ownerRaw = String(owner || '').trim()
  if (!repoRaw) return null

  const ownerPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
  const repoPattern = /^[A-Za-z0-9._-]+$/

  if (repoRaw.includes('/')) {
    const parts = repoRaw.split('/')
    if (parts.length !== 2) throw new Error('repo must be in owner/repo format')
    if (!ownerPattern.test(parts[0]) || !repoPattern.test(parts[1])) {
      throw new Error('repo must be in owner/repo format')
    }
    return repoRaw
  }

  if (!repoPattern.test(repoRaw)) throw new Error('repo name is invalid')
  if (!ownerRaw) throw new Error('owner is required when repo is not in owner/repo format')
  if (!ownerPattern.test(ownerRaw)) throw new Error('owner name is invalid')
  return `${ownerRaw}/${repoRaw}`
}

async function resolveGitHubInstallationId(appJwt, { installationId, repo, owner } = {}) {
  const parsedInstallationId = parsePositiveInstallationId(installationId)
  if (parsedInstallationId !== null) return parsedInstallationId

  const repoName = resolveRepoFullName(repo, owner)
  if (repoName) {
    const { response, payload } = await githubApiRequest(`/repos/${repoName}/installation`, { token: appJwt })
    if (!response.ok || !payload?.id) throw new Error('No GitHub App installation found for repository')
    return Number(payload.id)
  }

  if (owner) {
    const ownerName = String(owner).trim()
    let result = await githubApiRequest(`/users/${ownerName}/installation`, { token: appJwt })
    if (!result.response.ok) {
      result = await githubApiRequest(`/orgs/${ownerName}/installation`, { token: appJwt })
    }
    if (!result.response.ok || !result.payload?.id) throw new Error('No GitHub App installation found for owner')
    return Number(result.payload.id)
  }

  const list = await githubApiRequest('/app/installations?per_page=1', { token: appJwt })
  const first = Array.isArray(list.payload) ? list.payload[0] : null
  if (!list.response.ok || !first?.id) throw new Error('No GitHub App installations available')
  return Number(first.id)
}

async function createGitHubInstallationToken({ installationId, repo, owner } = {}) {
  const { appId, privateKeyPem } = await loadGitHubAppConfig()
  const appJwt = createGitHubAppJwt(appId, privateKeyPem)
  const resolvedInstallationId = await resolveGitHubInstallationId(appJwt, { installationId, repo, owner })

  const tokenResp = await githubApiRequest(`/app/installations/${resolvedInstallationId}/access_tokens`, {
    method: 'POST',
    token: appJwt,
  })
  if (!tokenResp.response.ok || !tokenResp.payload?.token) {
    throw new Error(tokenResp.payload?.message || 'Failed to create installation token')
  }

  return {
    installationId: resolvedInstallationId,
    token: tokenResp.payload.token,
    expiresAt: tokenResp.payload.expires_at,
    permissions: tokenResp.payload.permissions || {},
    repositoriesSelection: tokenResp.payload.repositories_selection || 'all',
  }
}

async function createGitHubRepositoryWithPat({ token, owner, name, description = '', isPrivate = true } = {}) {
  const trimmedToken = String(token || '').trim()
  const trimmedOwner = String(owner || '').trim()
  const trimmedName = String(name || '').trim()
  if (!trimmedToken) throw new Error('token is required to create a repository')
  if (!trimmedOwner) throw new Error('owner is required')
  if (!trimmedName || !/^[A-Za-z0-9._-]+$/.test(trimmedName)) throw new Error('repository name is invalid')

  const userReq = await githubApiRequest('/user', { token: trimmedToken })
  if (!userReq.response.ok || !userReq.payload?.login) {
    throw new Error('Invalid GitHub token')
  }
  if (String(userReq.payload.login).toLowerCase() !== trimmedOwner.toLowerCase()) {
    throw new Error('owner must match the authenticated token user')
  }

  const createReq = await githubApiRequest('/user/repos', {
    method: 'POST',
    token: trimmedToken,
    body: {
      name: trimmedName,
      description: String(description || '').slice(0, 350),
      private: Boolean(isPrivate),
      auto_init: false,
    },
  })
  if (!createReq.response.ok || !createReq.payload?.full_name) {
    throw new Error(createReq.payload?.message || 'Failed to create repository')
  }

  return createReq.payload
}

async function serveStatic(response, relativePath, contentType) {
  const filePath = path.join(shellRoot, relativePath)
  const content = await readFile(filePath, 'utf8')
  sendText(response, 200, content, contentType)
}

async function tryServeReactAsset(response, pathname) {
  const decodedPath = decodeURIComponent(pathname || '/')
  const relative = decodedPath.replace(/^\/+/, '')
  const safeAssetPath = path.resolve(reactUiRoot, relative)
  const rel = path.relative(reactUiRoot, safeAssetPath)
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false
  if (!existsSync(safeAssetPath)) return false
  const stats = statSync(safeAssetPath)
  if (!stats.isFile()) return false
  const content = await readFile(safeAssetPath)
  response.writeHead(200, { 'Content-Type': contentTypeFor(safeAssetPath) })
  response.end(content)
  return true
}

function normalizeTelegramLog(rawText) {
  const text = String(rawText || '')
  if (!text) return ''

  const lines = text.split(/\r?\n/)
  const noisyPatterns = [/Telegram HTTP error:\s*409/i, /polling error/i]
  const normalized = []
  let previous = null
  let repeatCount = 0

  const flush = () => {
    if (!previous) return
    normalized.push(previous)
    if (repeatCount > 0) {
      normalized.push(`[suppressed] previous line repeated ${repeatCount} times`)
    }
    repeatCount = 0
  }

  for (const line of lines) {
    const current = line.trimEnd()
    if (!current) continue
    const noisy = noisyPatterns.some(pattern => pattern.test(current))
    if (noisy && previous === current) {
      repeatCount += 1
      continue
    }
    flush()
    previous = current
  }

  flush()
  return normalized.slice(-120).join('\n')
}

function languageFromPath(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  const map = {
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.json': 'json',
    '.css': 'css',
    '.html': 'html',
    '.md': 'markdown',
    '.py': 'python',
    '.go': 'go',
    '.rs': 'rust',
    '.sh': 'bash',
  }
  return map[ext] || 'plaintext'
}

function runReport() {
  return new Promise(resolve => {
    execFile('bash', ['scripts/report.sh'], { cwd: projectRoot, timeout: 30000 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        output: `${stdout}${stderr}`.trim(),
        error: error ? error.message : null,
      })
    })
  })
}

function runCoordinationAudit() {
  return new Promise(resolve => {
    execFile('bash', ['scripts/coordination-audit.sh'], { cwd: projectRoot, timeout: 30000 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        output: `${stdout}${stderr}`.trim(),
        error: error ? error.message : null,
      })
    })
  })
}

function isTrustedOrigin(request) {
  const origin = String(request.headers.origin || '')
  const remoteAddress = String(request.socket.remoteAddress || '')
  const isLoopbackRemote = [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:localhost',
  ].includes(remoteAddress)

  if (!origin) return isLoopbackRemote

  try {
    const parsed = new URL(origin)
    const isLoopbackOrigin = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname)
    return isLoopbackOrigin && isLoopbackRemote
  } catch {
    return false
  }
}

function isAuthorizedActionRequest(request) {
  if (!isTrustedOrigin(request)) {
    return { ok: false, error: 'Untrusted origin [SHELL-S1]' }
  }

  if (authMode !== 'strict') {
    return { ok: true, authMode }
  }

  const token = request.headers['x-antigravity-token']
  if (token !== actionToken) {
    return { ok: false, error: 'Invalid action token' }
  }

  return { ok: true, authMode }
}

function extractTextContent(value) {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(extractTextContent).filter(Boolean).join('')
  if (typeof value !== 'object') return ''
  if (value.type === 'text' && typeof value.text === 'string') return value.text
  if (typeof value.text === 'string') return value.text
  if (value.delta) return extractTextContent(value.delta)
  if (value.content) return extractTextContent(value.content)
  if (value.message) return extractTextContent(value.message)
  return ''
}

function wsAcceptKey(clientKey) {
  return createHash('sha1')
    .update(`${clientKey}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
    .digest('base64')
}

function sendWebSocketText(socket, text) {
  const payload = Buffer.from(String(text || ''), 'utf8')
  let header
  if (payload.length < 126) {
    header = Buffer.from([0x81, payload.length])
  } else if (payload.length < 65536) {
    header = Buffer.alloc(4)
    header[0] = 0x81
    header[1] = 126
    header.writeUInt16BE(payload.length, 2)
  } else {
    header = Buffer.alloc(10)
    header[0] = 0x81
    header[1] = 127
    header.writeBigUInt64BE(BigInt(payload.length), 2)
  }
  socket.write(Buffer.concat([header, payload]))
}

function handleWebSocketUpgrade(request, socket) {
  if (!isTrustedOrigin(request)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    socket.destroy()
    return
  }

  const key = request.headers['sec-websocket-key']
  const version = request.headers['sec-websocket-version']
  if (!key || version !== '13') {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n')
    socket.destroy()
    return
  }

  const acceptKey = wsAcceptKey(String(key))
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${acceptKey}`,
      '\r\n',
    ].join('\r\n'),
  )

  sendWebSocketText(socket, JSON.stringify({ type: 'connected', path: '/api-server/ws' }))
  const heartbeat = setInterval(() => {
    if (socket.destroyed) {
      clearInterval(heartbeat)
      return
    }
    sendWebSocketText(socket, JSON.stringify({ type: 'heartbeat', ts: Date.now() }))
  }, 20000)

  socket.on('close', () => clearInterval(heartbeat))
  socket.on('end', () => clearInterval(heartbeat))
  socket.on('error', () => clearInterval(heartbeat))
}

function launchDetached(command, args) {
  const commandString = [command, ...args].join(' ')

  if (safeMode) {
    return { ok: true, mode: 'safe', status: 'accepted', command: commandString }
  }

  if (command === 'bash' && args.length > 0) {
    const target = path.join(projectRoot, args[0])
    if (!existsSync(target)) {
      return { ok: false, mode: 'live', status: 'rejected', command: commandString, error: `Missing script: ${target}` }
    }
  }

  try {
    const child = spawn(command, args, {
      cwd: projectRoot,
      detached: true,
      stdio: 'ignore',
    })
    child.unref()
    return { ok: true, mode: 'live', status: 'accepted', command: commandString }
  } catch (error) {
    return {
      ok: false,
      mode: 'live',
      status: 'rejected',
      command: commandString,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function pickAgent(message) {
  const text = (message || '').toLowerCase()

  // Explicit workflow override: /agent <name> <message>
  const explicit = text.match(/^\s*\/agent\s+([a-z0-9-]+)\b/)
  if (explicit) {
    return {
      agent: explicit[1],
      reason: 'Direct workflow override',
      cleanedMessage: message.replace(/^\s*\/agent\s+[a-z0-9-]+\s*/i, '').trim(),
    }
  }

  // LLM Mode toggle: local|hybrid|cloud|gemini
  const modeMatch = text.match(/^\s*\/mode\s+(local|hybrid|cloud|gemini)\b/i)
  if (modeMatch) {
    const targetMode = modeMatch[1].toLowerCase();
    // We handle this synchronously in the pickAgent logic by firing a request
    // and returning a special agent response if successful.
    return {
      agent: 'system-commander',
      reason: 'LLM Mode Change Request',
      action: 'MODE_CHANGE',
      targetMode,
      cleanedMessage: '',
    }
  }

  if (/(\barchitecture\b|\bdesign\b|scalab|system design|refactor.*large|large.*refactor)/.test(text)) {
    return { agent: 'architect', reason: 'Architecture/design intent', cleanedMessage: message }
  }

  if (/(^|\W)review(\W|$)|code review|audit code/.test(text)) {
    return { agent: 'code-reviewer', reason: 'Review intent', cleanedMessage: message }
  }

  if (/security|auth|authorization|sql injection|xss|csrf|secret|token|vulnerab/.test(text)) {
    return { agent: 'security-reviewer', reason: 'Security-sensitive intent', cleanedMessage: message }
  }

  if (/build fail|failing build|compile error|type error|tsc|lint fail|broken build/.test(text)) {
    return { agent: 'build-error-resolver', reason: 'Build/type error intent', cleanedMessage: message }
  }

  if (/e2e|playwright|browser test|end-to-end/.test(text)) {
    return { agent: 'e2e-runner', reason: 'E2E/browser testing intent', cleanedMessage: message }
  }

  if (/bug|fix|failing test|regression|new feature|implement feature/.test(text)) {
    return { agent: 'tdd-guide', reason: 'Bug fix/feature intent', cleanedMessage: message }
  }

  if (/plan|roadmap|break down|step-by-step|implementation plan/.test(text)) {
    return { agent: 'planner', reason: 'Planning intent', cleanedMessage: message }
  }

  return { agent: 'planner', reason: 'Default strategic routing', cleanedMessage: message }
}

function isPlannerReadOnly() {
  const value = String(process.env.ANTIGRAVITY_PLANNER_READ_ONLY || '1').trim().toLowerCase()
  return !['0', 'false', 'no', 'off'].includes(value)
}

function looksPotentiallyMutatingPrompt(message) {
  const text = String(message || '').toLowerCase()
  const hasPlanningCue = /(\bplan\b|\broadmap\b|\bstrategy\b|\bsteps\b|\bapproach\b|\boutline\b|\bdesign\b|\barchitecture\b|\breview\b|how to)/.test(text)
  const hasMutationCue = /(apply\s+patch|\bpatch\b|\bedit\b|\bmodify\b|\bupdate\b|\bchange\b|\bcreate\b|\bdelete\b|\brename\b|\bcommit\b|\bpush\b|\bdeploy\b|\binstall\b|\bexecute\b|\bimplement\b|\bfix\b|run\s+(?:a\s+)?(?:command|script|task)|write\s+to\s+file|make\s+changes?)/.test(text)

  if (!hasMutationCue) return false

  // Allow high-level planning prompts unless they reference concrete file/code operations.
  if (hasPlanningCue && !/(\bfile\b|\bcode\b|\brepository\b|\brepo\b|\bcommand\b|\bscript\b|\btask\b|\bpatch\b|\bdiff\b|\bcommit\b|\bpush\b)/.test(text)) {
    return false
  }

  return true
}

function agentSystemPrompt(agent) {
  const prompts = {
    planner: 'You are planner: create concrete implementation plans with risks and phased steps.',
    'code-reviewer': 'You are code-reviewer: prioritize bugs, regressions, security risks, and test gaps first.',
    'security-reviewer': 'You are security-reviewer: identify vulnerabilities and provide safe remediations.',
    'build-error-resolver': 'You are build-error-resolver: fix compiler/type/build failures with minimal diffs.',
    'e2e-runner': 'You are e2e-runner: design and run user-flow validation, then report failures and artifacts needed.',
    'tdd-guide': 'You are tdd-guide: drive red-green-refactor and produce tests first when applicable.',
    architect: 'You are architect: propose scalable, maintainable architecture decisions with tradeoffs.',
  }
  const base = prompts[agent] || 'You are a senior software engineer. Solve the user request precisely.'
  return `${base} (IMPORTANT: Be extremely concise. STOP as soon as the answer is complete. Do not ramble. Use direct, efficient language.)`
}

function parseGeminiKeys() {
  const keys = []
  const csv = process.env.ECC_GEMINI_API_KEYS || process.env.GEMINI_API_KEYS || ''
  for (const part of csv.split(',')) {
    const value = part.trim()
    if (value && !keys.includes(value)) keys.push(value)
  }
  const single = process.env.ECC_GEMINI_API_KEY || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || ''
  if (single.trim() && !keys.includes(single.trim())) keys.push(single.trim())
  return keys
}

function getClaudeProxyBaseUrl() {
  const raw = String(
    process.env.ANTIGRAVITY_CLAUDE_PROXY_URL ||
    process.env.CLAUDE_PROXY_BASE_URL ||
    process.env.ANTHROPIC_BASE_URL ||
    'http://127.0.0.1:4001'
  ).trim()
  return raw.replace(/\/$/, '')
}

const backendHealthState = {
  claudeCliPrimary: {
    healthy: true,
    checkedAt: 0,
    error: null,
  },
  primaryOpenAICompatible: {
    healthy: true,
    checkedAt: 0,
    error: null,
  },
}

function isTruthyEnv(value, defaultValue = true) {
  if (value == null || value === '') return defaultValue
  const normalized = String(value).trim().toLowerCase()
  return ['1', 'true', 'yes', 'y', 'on'].includes(normalized)
}

function parsePositiveIntEnv(value, fallback) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback
  return Math.trunc(parsed)
}

function shouldDowngradePrimaryHealth(error) {
  const message = String(error instanceof Error ? error.message : error || '').toLowerCase()
  if (!message) return false
  if (/econnrefused|etimedout|enotfound|eai_again|fetch failed|network|socket hang up|connection reset/.test(message)) {
    return true
  }
  const httpMatch = message.match(/http\s+(\d{3})/i)
  if (!httpMatch) return false
  const status = Number(httpMatch[1])
  return status >= 500
}

async function checkPrimaryOpenAICompatibleHealth() {
  const ttlMs = parsePositiveIntEnv(process.env.ANTIGRAVITY_BACKEND_HEALTH_TTL_MS, 15000)
  const now = Date.now()
  const cached = backendHealthState.primaryOpenAICompatible
  if (now - cached.checkedAt < ttlMs) {
    return cached
  }

  const primaryBase = (process.env.EIGENT_OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')
  const healthUrl = `${primaryBase}/v1/models`
  try {
    const response = await fetch(healthUrl, {
      method: 'GET',
      headers: { Authorization: 'Bearer ollama-local' },
      signal: AbortSignal.timeout(parsePositiveIntEnv(process.env.ANTIGRAVITY_BACKEND_HEALTH_TIMEOUT_MS, 1500)),
    })
    cached.healthy = response.ok
    cached.error = cached.healthy ? null : `HTTP ${response.status}`
  } catch (error) {
    cached.healthy = false
    cached.error = error instanceof Error ? error.message : String(error)
  }
  cached.checkedAt = now
  return cached
}

async function checkClaudeCliPrimaryHealth() {
  const ttlMs = parsePositiveIntEnv(process.env.ANTIGRAVITY_BACKEND_HEALTH_TTL_MS, 15000)
  const timeoutMs = parsePositiveIntEnv(process.env.ANTIGRAVITY_BACKEND_HEALTH_TIMEOUT_MS, 1500)
  const now = Date.now()
  const cached = backendHealthState.claudeCliPrimary
  if (now - cached.checkedAt < ttlMs) return cached

  const baseUrl = getClaudeProxyBaseUrl()
  let endpoint
  try {
    endpoint = new URL(baseUrl)
  } catch {
    cached.healthy = false
    cached.error = `Invalid Claude proxy base URL: ${baseUrl}`
    cached.checkedAt = Date.now()
    return cached
  }

  const port = endpoint.port
    ? Number(endpoint.port)
    : endpoint.protocol === 'https:'
      ? 443
      : 80

  cached.checkedAt = Date.now()
  cached.healthy = await new Promise(resolve => {
    const socket = net.connect(port, endpoint.hostname)
    const done = (ok, error = null) => {
      socket.destroy()
      cached.healthy = ok
      cached.error = ok ? null : error
      resolve(ok)
    }
    socket.setTimeout(timeoutMs)
    socket.on('connect', () => done(true))
    socket.on('timeout', () => done(false, `timeout after ${timeoutMs}ms`))
    socket.on('error', err => done(false, err instanceof Error ? err.message : String(err)))
  })

  return cached
}

async function tryOpenAICompatible(url, apiKey, payload) {
  const timeoutMs = parsePositiveIntEnv(process.env.ANTIGRAVITY_FALLBACK_REQUEST_TIMEOUT_MS, 15000)
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify(payload),
  })
  const text = await response.text()
  let body = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { raw: text }
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${JSON.stringify(body)}`)
  }
  return body
}

async function fallbackRoutedChat(route, userPrompt) {
  const systemPrompt = agentSystemPrompt(route.agent)
  const primaryBase = (process.env.EIGENT_OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/$/, '')
  const primaryUrl = `${primaryBase}/v1/chat/completions`
  const primaryKey = 'ollama-local'
  const primaryModel = process.env.EIGENT_MODEL || 'qwen2.5-coder:7b'
  const payload = {
    model: primaryModel,
    stream: false,
    temperature: 0.2,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  }

  const plannerFastFailoverEnabled =
    route.agent === 'planner' && isTruthyEnv(process.env.ANTIGRAVITY_PLANNER_FAST_FAILOVER, true)

  let primaryPreflight = { healthy: true, checkedAt: Date.now(), error: null }
  if (plannerFastFailoverEnabled) {
    primaryPreflight = await checkPrimaryOpenAICompatibleHealth()
  }

  const tryGeminiFallback = async (primaryErr) => {
    const geminiEnabled = String(process.env.ECC_GEMINI_FALLBACK || '1').toLowerCase()
    if (!['1', 'true', 'yes', 'y'].includes(geminiEnabled)) {
      return { ok: false, output: '', backend: 'none', error: String(primaryErr) }
    }

    const geminiBase = (process.env.ECC_GEMINI_BASE || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/$/, '')
    const geminiUrl = `${geminiBase}/chat/completions`
    const geminiModel = process.env.ECC_GEMINI_MODEL || 'gemini-2.5-pro'
    const geminiPayload = { ...payload, model: geminiModel }
    const keys = parseGeminiKeys()

    for (const key of keys) {
      try {
        const body = await tryOpenAICompatible(geminiUrl, key, geminiPayload)
        const output = (body?.choices?.[0]?.message?.content || '').trim()
        return {
          ok: true,
          output,
          backend: 'gemini-fallback',
          reason:
            plannerFastFailoverEnabled && !primaryPreflight.healthy
              ? `planner preflight bypassed primary-openai-compatible (${primaryPreflight.error || 'unhealthy'})`
              : undefined,
        }
      } catch {
        continue
      }
    }

    return { ok: false, output: '', backend: 'none', error: String(primaryErr) }
  }

  if (plannerFastFailoverEnabled && !primaryPreflight.healthy) {
    const geminiFirst = await tryGeminiFallback(
      new Error(`Primary backend preflight failed: ${primaryPreflight.error || 'unhealthy'}`)
    )
    if (geminiFirst.ok) return geminiFirst
    // Guarded primary attempt even after preflight failure to avoid false-negative hard bypass.
    try {
      const body = await tryOpenAICompatible(primaryUrl, primaryKey, payload)
      const output = body?.choices?.[0]?.message?.content || ''
      backendHealthState.primaryOpenAICompatible.healthy = true
      backendHealthState.primaryOpenAICompatible.error = null
      backendHealthState.primaryOpenAICompatible.checkedAt = Date.now()
      return { ok: true, output, backend: 'primary-openai-compatible' }
    } catch (primaryErrAfterPreflight) {
      if (shouldDowngradePrimaryHealth(primaryErrAfterPreflight)) {
        backendHealthState.primaryOpenAICompatible.healthy = false
        backendHealthState.primaryOpenAICompatible.error =
          primaryErrAfterPreflight instanceof Error ? primaryErrAfterPreflight.message : String(primaryErrAfterPreflight)
        backendHealthState.primaryOpenAICompatible.checkedAt = Date.now()
      }
      return { ok: false, output: '', backend: 'none', error: String(primaryErrAfterPreflight) }
    }
  }

  try {
    const body = await tryOpenAICompatible(primaryUrl, primaryKey, payload)
    const output = body?.choices?.[0]?.message?.content || ''
    backendHealthState.primaryOpenAICompatible.healthy = true
    backendHealthState.primaryOpenAICompatible.error = null
    backendHealthState.primaryOpenAICompatible.checkedAt = Date.now()
    return { ok: true, output, backend: 'primary-openai-compatible' }
  } catch (primaryErr) {
    if (shouldDowngradePrimaryHealth(primaryErr)) {
      backendHealthState.primaryOpenAICompatible.healthy = false
      backendHealthState.primaryOpenAICompatible.error = primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
      backendHealthState.primaryOpenAICompatible.checkedAt = Date.now()
    }
    return tryGeminiFallback(primaryErr)
  }
}

function runClaudeRouted(message) {
  return new Promise(resolve => {
    const route = pickAgent(message)
    const userPrompt = route.cleanedMessage || message || ''
    if (!userPrompt.trim()) {
      resolve({
        ok: false,
        error: 'Message is empty',
        agent: route.agent,
        reason: route.reason,
      })
      return
    }

    const plannerFastFailoverEnabled =
      route.agent === 'planner' && isTruthyEnv(process.env.ANTIGRAVITY_PLANNER_FAST_FAILOVER, true)

    const runPrimary = async () => {
      const finalPrompt = `${userPrompt}\n\n(IMPORTANT: Be extremely concise. STOP as soon as the answer is complete. Do not ramble. Use direct, efficient language.)`
      const args = ['--print', '--bare', '--model', 'claude-3-5-sonnet-20241022', '--agent', route.agent, finalPrompt]
      const env = {
        ...process.env,
        ANTHROPIC_BASE_URL: getClaudeProxyBaseUrl(),
        ANTHROPIC_API_KEY: 'ollama-local',
        ANTHROPIC_MODEL: process.env.EIGENT_MODEL || 'qwen2.5-coder:7b',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC || '1',
      }
      const envOptions = {
        cwd: activeWorkspace,
        timeout: 600000,
        maxBuffer: 20 * 1024 * 1024,
        env,
        shell: true
      }
      execFile('claude', args, envOptions, async (error, stdout, stderr) => {
        const output = `${stdout}${stderr}`.trim()
        if (error) {
          const fallback = await fallbackRoutedChat(route, userPrompt)
          if (fallback.ok) {
            resolve({
              ok: true,
              agent: route.agent,
              reason: `${route.reason}; execution fallback=${fallback.backend}${fallback.reason ? ` (${fallback.reason})` : ''}`,
              output: fallback.output,
              error: null,
            })
            return
          }
        }
        resolve({
          ok: !error,
          agent: route.agent,
          reason: route.reason,
          output,
          error: error ? error.message : null,
        })
      })
    }

    if (plannerFastFailoverEnabled) {
      checkClaudeCliPrimaryHealth()
        .then(async preflight => {
          if (!preflight.healthy) {
            const fallback = await fallbackRoutedChat(route, userPrompt)
            if (fallback.ok) {
              resolve({
                ok: true,
                agent: route.agent,
                reason: `${route.reason}; preflight fallback=${fallback.backend}${fallback.reason ? ` (${fallback.reason})` : ''}`,
                output: fallback.output,
                error: null,
              })
              return
            }
          }
          runPrimary()
        })
        .catch(() => runPrimary())
      return
    }
    runPrimary()
  })
}

function streamAiderChat(response, route, message) {
  const localLlmBase = String(process.env.LOCAL_LLM_BASE_URL || '').trim()
  const localLlmV1 = localLlmBase ? `${localLlmBase.replace(/\/$/, '')}/v1` : ''
  const eigentBase = String(process.env.EIGENT_OLLAMA_URL || '').trim()
  const eigentV1 = eigentBase ? `${eigentBase.replace(/\/$/, '')}/v1` : ''
  const openAiBase = String(process.env.AIDER_OPENAI_API_BASE || localLlmV1 || eigentV1 || 'http://127.0.0.1:4001/v1')
  const env = {
    ...process.env,
    OPENAI_API_BASE: openAiBase,
    OPENAI_API_KEY: 'ollama-local',
    PYTHONUNBUFFERED: '1',
  }

  const args = [
    '--no-auto-commits',
    '--stream',
    '--model',
    'openai/vortex-14b',
    '--message',
    message,
  ]

  streamHeaders(response)
  writeNdjson(response, { type: 'meta', agent: route.agent, reason: route.reason })
  writeNdjson(response, {
    type: 'status',
    stage: 'assigned',
    agent: route.agent,
    backend: 'aider-chat',
    message: `Assigned to ${route.agent} (Aider Mode)`,
  })

  const child = spawn('aider', args, {
    cwd: activeWorkspace,
    env,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let aborted = false
  let settled = false

  const cancelStream = () => {
    if (aborted || settled) return
    aborted = true
    if (!child.killed) child.kill('SIGTERM')
  }

  response.on('close', cancelStream)

  child.stdout.on('data', data => {
    if (aborted) return
    const content = data.toString()
    writeNdjson(response, { type: 'chunk', content })
  })

  child.stderr.on('data', data => {
    if (aborted) return
    const content = data.toString()
    writeNdjson(response, { type: 'chunk', content })
  })

  child.on('error', err => {
    if (settled) return
    settled = true
    writeNdjson(response, { type: 'error', error: err.message, backend: 'aider-chat' })
    response.end()
  })

  child.on('close', code => {
    if (settled) return
    settled = true
    writeNdjson(response, { type: 'done', code, backend: code === 0 ? 'aider-chat' : 'none' })
    response.end()
  })
}

function streamChat(response, route, message, request) {
  const plannerFastFailoverEnabled =
    route.agent === 'planner' && isTruthyEnv(process.env.ANTIGRAVITY_PLANNER_FAST_FAILOVER, true)
  const isStreamRequestActive = () => !request?.aborted && canWriteResponse(response)

  if (plannerFastFailoverEnabled) {
    checkClaudeCliPrimaryHealth()
      .then(async preflight => {
        if (!isStreamRequestActive()) return
        if (!preflight.healthy) {
          if (!isStreamRequestActive()) return
          streamHeaders(response)
          writeNdjson(response, { type: 'meta', agent: route.agent, reason: route.reason })
          writeNdjson(response, {
            type: 'status',
            stage: 'preflight-failover',
            agent: route.agent,
            backend: 'health-check',
            message: `Planner preflight marked primary unhealthy (${preflight.error || 'unhealthy'}); using fallback`,
          })
          const fallback = await fallbackRoutedChat(route, message)
          if (fallback.ok) {
            const text = fallback.output || ''
            const parts = text.match(/.{1,240}/g) || [text]
            for (const part of parts) {
              if (!canWriteResponse(response)) break
              writeNdjson(response, { type: 'fallback-chunk', text: part })
            }
            if (canWriteResponse(response)) {
              writeNdjson(response, { type: 'done', code: 0, backend: fallback.backend })
              response.end()
            }
            return
          }
          if (canWriteResponse(response)) {
            writeNdjson(response, {
              type: 'status',
              stage: 'fallback-failed-primary-attempt',
              agent: route.agent,
              backend: 'none',
              message: 'Fallback backend did not produce a response; attempting primary stream anyway',
              error: fallback.error || null,
            })
          }
          if (!isStreamRequestActive()) return
          streamChatPrimary(response, route, message, request, { skipPrelude: true })
          return
        }
        if (!isStreamRequestActive()) return
        streamChatPrimary(response, route, message, request)
      })
      .catch(() => {
        if (!isStreamRequestActive()) return
        streamChatPrimary(response, route, message, request)
      })
    return
  }

  streamChatPrimary(response, route, message, request)
}

function streamChatPrimary(response, route, message, request, options = {}) {
  const skipPrelude = options.skipPrelude === true
  const plannerFastFailoverEnabled =
    route.agent === 'planner' && isTruthyEnv(process.env.ANTIGRAVITY_PLANNER_FAST_FAILOVER, true)

  const env = {
    ...process.env,
    ANTHROPIC_BASE_URL: getClaudeProxyBaseUrl(),
    ANTHROPIC_API_KEY: 'ollama-local',
    ANTHROPIC_MODEL: process.env.EIGENT_MODEL || 'qwen2.5-coder:7b',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC || '1',
  }

  const args = [
    '--print',
    '--bare',
    '--verbose',
    '--model',
    'claude-3-5-sonnet-20241022',
    '--agent',
    route.agent,
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    `${message}\n\n(IMPORTANT: Be concise. Stream only relevant information. STOP immediately after the task is done.)`,
  ]

  if (!skipPrelude) {
    streamHeaders(response)
    writeNdjson(response, { type: 'meta', agent: route.agent, reason: route.reason })
    writeNdjson(response, {
      type: 'status',
      stage: 'assigned',
      agent: route.agent,
      backend: 'claude-cli',
      message: `Assigned to ${route.agent}`,
    })
  }

  const child = spawn('claude', args, {
    cwd: activeWorkspace,
    env,
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let aborted = false
  let settled = false
  let retryFailoverPending = false
  let deferredPrimaryCloseCode = null
  const bufferedPrimaryEvents = []
  const maxBufferedPrimaryEvents = parsePositiveIntEnv(process.env.ANTIGRAVITY_PRIMARY_BUFFER_MAX_EVENTS, 200)
  let primaryBufferOverflowed = false

  const writePrimaryEvent = payload => {
    if (settled || aborted || !canWriteResponse(response)) return
    if (retryFailoverPending) {
      if (bufferedPrimaryEvents.length >= maxBufferedPrimaryEvents) {
        if (!primaryBufferOverflowed) {
          primaryBufferOverflowed = true
          while (bufferedPrimaryEvents.length >= Math.max(1, maxBufferedPrimaryEvents - 1)) {
            bufferedPrimaryEvents.shift()
          }
          bufferedPrimaryEvents.push({
            type: 'status',
            stage: 'primary-buffer-overflow',
            agent: route.agent,
            backend: 'claude-cli',
            message: 'Primary stream buffering limit reached while fallback was in progress; older primary events were dropped.',
          })
        }
        while (bufferedPrimaryEvents.length >= maxBufferedPrimaryEvents) {
          bufferedPrimaryEvents.shift()
        }
      }
      bufferedPrimaryEvents.push(payload)
      return
    }
    writeNdjson(response, payload)
  }

  const flushBufferedPrimaryEvents = () => {
    if (settled || aborted || !canWriteResponse(response)) {
      bufferedPrimaryEvents.length = 0
      return
    }
    while (bufferedPrimaryEvents.length > 0) {
      writeNdjson(response, bufferedPrimaryEvents.shift())
    }
    primaryBufferOverflowed = false
  }

  const handlePrimaryClose = async code => {
    if (settled) return
    if (aborted || !canWriteResponse(response)) {
      if (canWriteResponse(response)) {
        settled = true
        response.end()
      }
      return
    }

    if (code !== 0) {
      writeNdjson(response, {
        type: 'status',
        stage: 'primary-failed',
        agent: route.agent,
        backend: 'claude-cli',
        message: `Primary agent execution exited with code ${code}`,
      })
      const fallback = await fallbackRoutedChat(route, message)
      if (fallback.ok && canWriteResponse(response) && !aborted) {
        const text = fallback.output || ''
        writeNdjson(response, {
          type: 'status',
          stage: 'fallback-succeeded',
          agent: route.agent,
          backend: fallback.backend,
          message: `Fallback response from ${fallback.backend}${fallback.reason ? ` (${fallback.reason})` : ''}`,
        })
        const parts = text.match(/.{1,240}/g) || [text]
        for (const part of parts) {
          if (!canWriteResponse(response) || aborted) break
          writeNdjson(response, { type: 'fallback-chunk', text: part })
        }
        if (canWriteResponse(response) && !aborted) {
          settled = true
          writeNdjson(response, { type: 'done', code: 0, backend: fallback.backend })
          response.end()
        }
        return
      }

      if (canWriteResponse(response) && !aborted) {
        writeNdjson(response, {
          type: 'status',
          stage: 'fallback-failed',
          agent: route.agent,
          backend: 'none',
          message: 'Fallback backend did not produce a response',
          error: fallback.error || null,
        })
      }
    }

    if (canWriteResponse(response)) {
      settled = true
      writeNdjson(response, { type: 'done', code, backend: code === 0 ? 'claude-cli' : 'none' })
      response.end()
    }
  }

  const triggerImmediateRetryFailover = retryEvent => {
    if (retryFailoverPending || settled || aborted || !canWriteResponse(response)) return
    retryFailoverPending = true

    writeNdjson(response, {
      type: 'status',
      stage: 'retry-failover',
      agent: route.agent,
      backend: 'claude-cli',
      message: `Planner detected upstream ${retryEvent?.error_status || '5xx'} retry signal; attempting fallback before terminating primary`,
      error: retryEvent?.error || null,
    })

    void (async () => {
      const fallback = await fallbackRoutedChat(route, message)
      if (fallback.ok && canWriteResponse(response) && !aborted) {
        if (!child.killed) child.kill('SIGTERM')
        const text = fallback.output || ''
        writeNdjson(response, {
          type: 'status',
          stage: 'fallback-succeeded',
          agent: route.agent,
          backend: fallback.backend,
          message: `Fallback response from ${fallback.backend}${fallback.reason ? ` (${fallback.reason})` : ''}`,
        })
        const parts = text.match(/.{1,240}/g) || [text]
        for (const part of parts) {
          if (!canWriteResponse(response) || aborted) break
          writeNdjson(response, { type: 'fallback-chunk', text: part })
        }
        if (canWriteResponse(response) && !aborted) {
          settled = true
          writeNdjson(response, { type: 'done', code: 0, backend: fallback.backend })
          response.end()
        }
        return
      }

      if (canWriteResponse(response) && !aborted) {
        retryFailoverPending = false
        flushBufferedPrimaryEvents()
        writeNdjson(response, {
          type: 'status',
          stage: 'retry-failover-resume-primary',
          agent: route.agent,
          backend: 'claude-cli',
          message: 'Immediate fallback backend did not produce a response; resuming primary stream',
          error: fallback.error || null,
        })
        if (deferredPrimaryCloseCode !== null) {
          const closeCode = deferredPrimaryCloseCode
          deferredPrimaryCloseCode = null
          void handlePrimaryClose(closeCode)
        }
      }
    })()
  }

  const cancelStream = () => {
    if (aborted || settled) return
    aborted = true
    if (!child.killed) child.kill('SIGTERM')
  }

  request?.on('aborted', cancelStream)
  response.on('close', cancelStream)

  let buffer = ''
  child.stdout.on('data', chunk => {
    if (settled) return
    buffer += chunk.toString('utf8')
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (settled) break
      const trimmed = line.trim()
      if (!trimmed) continue
      if (!canWriteResponse(response)) return
      try {
        const parsed = JSON.parse(trimmed)
        const extracted = extractTextContent(parsed?.content || parsed?.delta || parsed?.message?.content || parsed?.text || '')
        if (parsed?.subtype === 'init') {
          writePrimaryEvent({
            type: 'status',
            stage: 'session-init',
            agent: route.agent,
            backend: 'claude-cli',
            message: `Claude session initialized${parsed?.model ? ` (${parsed.model})` : ''}`,
          })
        }
        if (parsed?.subtype === 'api_retry') {
          const errorStatus = Number(parsed?.error_status || 0)
          if (plannerFastFailoverEnabled && Number.isFinite(errorStatus) && errorStatus >= 500) {
            if (!retryFailoverPending) {
              triggerImmediateRetryFailover(parsed)
              continue
            }
          }
          writePrimaryEvent({
            type: 'status',
            stage: 'retry',
            agent: route.agent,
            backend: 'claude-cli',
            message: `Retry ${parsed?.attempt || '?'} of ${parsed?.max_retries || '?'}`,
            error: parsed?.error || null,
          })
        }
        writePrimaryEvent({
          type: 'llm-event',
          event: parsed?.type || 'stream',
          text: extracted,
          raw: parsed,
        })
      } catch {
        writePrimaryEvent({ type: 'llm-text', text: trimmed })
      }
    }
  })

  child.stderr.on('data', chunk => {
    if (settled) return
    if (!canWriteResponse(response)) return
    writePrimaryEvent({ type: 'stderr', text: chunk.toString('utf8') })
  })

  child.on('close', async code => {
    if (settled) return
    if (retryFailoverPending) {
      deferredPrimaryCloseCode = code
      return
    }
    await handlePrimaryClose(code)
  })
}

function streamCommand(response, command, request) {
  streamHeaders(response)
  writeNdjson(response, { type: 'meta', cwd: activeWorkspace, command })

  const child = spawn('bash', ['-lc', command], {
    cwd: activeWorkspace,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let aborted = false
  let settled = false

  const cancelStream = () => {
    if (aborted || settled) return
    aborted = true
    if (!child.killed) child.kill('SIGTERM')
  }

  request?.on('aborted', cancelStream)
  response.on('close', cancelStream)

  child.stdout.on('data', chunk => {
    if (!canWriteResponse(response)) return
    writeNdjson(response, { type: 'stdout', text: chunk.toString('utf8') })
  })

  child.stderr.on('data', chunk => {
    if (!canWriteResponse(response)) return
    writeNdjson(response, { type: 'stderr', text: chunk.toString('utf8') })
  })

  child.on('close', code => {
    if (aborted || !canWriteResponse(response)) {
      if (canWriteResponse(response)) {
        settled = true
        response.end()
      }
      return
    }

    settled = true
    writeNdjson(response, { type: 'done', code })
    response.end()
  })
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', `http://127.0.0.1:${port}`)

  try {
    if (request.method === 'GET' && url.pathname === '/') {
      if (useReactUi) {
        const indexHtml = await readFile(reactUiIndex, 'utf8')
        sendText(response, 200, indexHtml, 'text/html; charset=utf-8')
        return
      }
      await serveStatic(response, 'index.html', 'text/html; charset=utf-8')
      return
    }

    if (request.method === 'GET' && useReactUi && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api-server') && !url.pathname.startsWith('/calculator')) {
      const servedAsset = await tryServeReactAsset(response, url.pathname)
      if (servedAsset) return

      if (!path.extname(url.pathname)) {
        const indexHtml = await readFile(reactUiIndex, 'utf8')
        sendText(response, 200, indexHtml, 'text/html; charset=utf-8')
        return
      }
    }

    if (url.pathname.startsWith('/api-server/')) {
      await proxyHttpToApiServer(request, response, url)
      return
    }

    if (request.method === 'GET' && url.pathname === '/app.js') {
      await serveStatic(response, 'app.js', 'application/javascript; charset=utf-8')
      return
    }

    if (request.method === 'GET' && url.pathname === '/calculator') {
      const calculatorHtml = await readFile(path.join(projectRoot, 'src', 'calculator', 'index.html'), 'utf8')
      sendText(response, 200, calculatorHtml, 'text/html; charset=utf-8')
      return
    }

    if (request.method === 'GET' && url.pathname === '/calculator/app.js') {
      const calculatorApp = await readFile(path.join(projectRoot, 'src', 'calculator', 'app.js'), 'utf8')
      sendText(response, 200, calculatorApp, 'application/javascript; charset=utf-8')
      return
    }

    if (request.method === 'GET' && url.pathname === '/styles.css') {
      await serveStatic(response, 'styles.css', 'text/css; charset=utf-8')
      return
    }

    if (request.method === 'GET' && url.pathname === '/health') {
      sendJson(response, 200, { ok: true, app: 'Antigravity Shell', port, safeMode, authMode })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/session') {
      sendJson(response, 200, { ok: true, token: actionToken, trustedOrigin: `http://127.0.0.1:${port}`, authMode })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/auth/mode') {
      sendJson(response, 200, { ok: true, authMode })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/report') {
      const report = await runReport()
      sendJson(response, 200, report)
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/coordination-audit') {
      const audit = await runCoordinationAudit()
      sendJson(response, 200, audit)
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/profile') {
      const profilePath = path.join(projectRoot, 'profile', 'antigravity-profile.json')
      try {
        const raw = await readFile(profilePath, 'utf8')
        sendText(response, 200, raw, 'application/json; charset=utf-8')
      } catch {
        // Keep the UI usable even when profile file is unavailable in runtime image.
        sendJson(response, 200, {
          name: 'Antigravity',
          workspace: '/app/antigravity.code-workspace',
          extensions: [],
          launchPresets: [],
        })
      }
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/workspaces') {
      sendJson(response, 200, {
        ok: true,
        activeWorkspace,
        workspaces: getWorkspaces(),
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/explorer') {
      const rel = url.searchParams.get('path') || ''
      const resolved = safeProjectPath(rel, activeWorkspace)
      const tree = await listTree(resolved, 3, 350)
      sendJson(response, 200, {
        ok: true,
        root: resolved,
        activeWorkspace,
        tree,
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/file') {
      const rel = String(url.searchParams.get('path') || '').trim()
      if (!rel) {
        sendJson(response, 400, { ok: false, error: 'path is required' })
        return
      }

      const resolved = safeProjectPath(rel, activeWorkspace)
      if (!existsSync(resolved) || !statSync(resolved).isFile()) {
        sendJson(response, 404, { ok: false, error: 'File not found' })
        return
      }

      const raw = await readFile(resolved, 'utf8')
      sendJson(response, 200, {
        ok: true,
        path: path.relative(activeWorkspace, resolved),
        language: languageFromPath(resolved),
        content: raw,
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/terminal') {
      const shellLog = await tailFile('/tmp/antigravity-shell.log', 120)
      const proxyLog = await tailFile('/tmp/ecc-proxy.log', 120)
      const botLogRaw = await tailFile('/tmp/ecc-telegram-bot.log', 280)
      sendJson(response, 200, {
        ok: true,
        shellLog,
        proxyLog,
        botLog: normalizeTelegramLog(botLogRaw),
      })
      return
    }

    if (request.method === 'GET' && url.pathname === '/api/chat/help') {
      sendJson(response, 200, {
        ok: true,
        message: [
          'Single Chat Routing Help',
          '- Type any request in the chat box; router auto-selects a workflow lane.',
          '- You can still provide direct intent in plain language (plan, review, security, fix, test).',
          '- Routing mode is automatic by default.',
        ].join('\n'),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/chat') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const message = String(body.message || '').trim()
      if (!message) {
        sendJson(response, 400, { ok: false, error: 'message is required' })
        return
      }

      const route = pickAgent(message)
      if (route.agent === 'planner' && isPlannerReadOnly() && looksPotentiallyMutatingPrompt(route.cleanedMessage || message)) {
        sendJson(response, 400, {
          ok: false,
          error: 'Planner is in read-only mode. Use /agent aider for file-changing tasks.',
          agent: 'planner',
          reason: 'Planner read-only guardrail',
        })
        return
      }

      const result = await runClaudeRouted(message)
      sendJson(response, result.ok ? 200 : 500, result)
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/chat/stream') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const message = String(body.message || '').trim()
      if (!message) {
        sendJson(response, 400, { ok: false, error: 'message is required' })
        return
      }

      const route = pickAgent(message)
      const plannerReadOnly = isPlannerReadOnly()

      if (route.agent === 'planner' && plannerReadOnly && looksPotentiallyMutatingPrompt(route.cleanedMessage || message)) {
        streamHeaders(response)
        writeNdjson(response, { type: 'meta', agent: 'planner', reason: 'Planner read-only guardrail' })
        writeNdjson(response, {
          type: 'status',
          stage: 'blocked',
          agent: 'planner',
          backend: 'guardrail',
          message: 'Planner is in read-only mode. Use /agent aider for file-changing tasks.',
        })
        writeNdjson(response, {
          type: 'chunk',
          content: 'Guardrail: planner is read-only and cannot run mutating workflows. For edits, use /agent aider <task> or disable ANTIGRAVITY_PLANNER_READ_ONLY.\n',
        })
        writeNdjson(response, { type: 'done', code: 0, backend: 'guardrail' })
        response.end()
        return
      }

      if (route.agent === 'system-commander' && route.action === 'MODE_CHANGE') {
        try {
          const upstream = new URL(apiServerUrl)
          const modeUrl = `${upstream.origin}/api/config/mode`
          const modeResp = await fetch(modeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mode: route.targetMode })
          })
          const modeResult = await modeResp.json()
          
          // Send a system message back to the client
          streamHeaders(response)
          writeNdjson(response, { type: 'chunk', content: `\n🔄 **System**: LLM Mode switched to **${route.targetMode.toUpperCase()}**.\n` })
          writeNdjson(response, { type: 'done', status: 'success', agent: 'system', reason: 'Mode change complete' })
          response.end()
          return
        } catch (err) {
          sendJson(response, 500, { ok: false, error: `Failed to switch mode: ${err.message}` })
          return
        }
      }

      const useAider = route.agent === 'aider' || (route.agent === 'planner' && !plannerReadOnly && process.env.ANTIGRAVITY_USE_AIDER_FOR_PLANNER === 'true')
      
      if (useAider) {
        streamAiderChat(response, route, route.cleanedMessage || message)
      } else {
        streamChat(response, route, route.cleanedMessage || message, request)
      }
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/workspaces/add') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const newPath = String(body.path || '').trim()
      if (!newPath || !path.isAbsolute(newPath)) {
        sendJson(response, 400, { ok: false, error: 'Absolute path is required' })
        return
      }

      let resolvedPath
      let stats
      try {
        if (!existsSync(newPath)) {
          sendJson(response, 400, { ok: false, error: 'Path does not exist on disk' })
          return
        }
        resolvedPath = realpathSync(newPath)
        stats = statSync(resolvedPath)
      } catch {
        sendJson(response, 400, { ok: false, error: 'Path could not be inspected' })
        return
      }

      if (!stats.isDirectory()) {
        sendJson(response, 400, { ok: false, error: 'Path is not a directory' })
        return
      }

      if (!workspaceCandidates.includes(resolvedPath)) workspaceCandidates.push(resolvedPath)
      activeWorkspace = resolvedPath
      sendJson(response, 200, { ok: true, activeWorkspace, workspaces: getWorkspaces() })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/auth/mode') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const mode = normalizeAuthMode(body.mode)
      authMode = mode
      sendJson(response, 200, { ok: true, authMode })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/workspaces/select') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const requested = String(body.workspace || '').trim()
      if (!requested) {
        sendJson(response, 400, { ok: false, error: 'workspace is required' })
        return
      }

      if (!getWorkspaces().includes(requested)) {
        sendJson(response, 400, { ok: false, error: 'workspace is not in allowed list' })
        return
      }

      activeWorkspace = requested
      sendJson(response, 200, { ok: true, activeWorkspace })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/upload') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const fileName = String(body.fileName || '').trim()
      const mimeType = String(body.mimeType || '').trim()
      const base64Data = String(body.data || '').trim()
      if (!fileName || !base64Data) {
        sendJson(response, 400, { ok: false, error: 'fileName and data are required' })
        return
      }

      if (!isAllowedUpload(fileName, mimeType)) {
        sendJson(response, 400, { ok: false, error: 'Only PDF, image, and ZIP uploads are allowed' })
        return
      }

      const buffer = Buffer.from(base64Data, 'base64')
      if (buffer.length > 25 * 1024 * 1024) {
        sendJson(response, 400, { ok: false, error: 'Upload too large (max 25MB)' })
        return
      }

      const uploadDir = path.join(activeWorkspace, '.antigravity-uploads')
      await mkdir(uploadDir, { recursive: true })
      const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_')
      const storedName = `${Date.now()}-${safeName}`
      const savedPath = path.join(uploadDir, storedName)
      await writeFile(savedPath, buffer)

      sendJson(response, 200, {
        ok: true,
        fileName,
        mimeType,
        bytes: buffer.length,
        savedPath,
        activeWorkspace,
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/folder/create') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const relPath = String(body.path || '').trim()
      if (!relPath) {
        sendJson(response, 400, { ok: false, error: 'path is required' })
        return
      }

      const resolved = safeProjectPath(relPath, activeWorkspace)
      await mkdir(resolved, { recursive: true })
      sendJson(response, 200, {
        ok: true,
        path: path.relative(activeWorkspace, resolved),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/file/save') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const relPath = String(body.path || '').trim()
      const content = String(body.content || '')
      const allowCreate = Boolean(body.create)

      if (!relPath) {
        sendJson(response, 400, { ok: false, error: 'path is required' })
        return
      }

      const resolved = safeProjectPath(relPath, activeWorkspace)
      const exists = existsSync(resolved)
      if (!exists && !allowCreate) {
        sendJson(response, 404, { ok: false, error: 'File not found' })
        return
      }

      if (exists && !statSync(resolved).isFile()) {
        sendJson(response, 400, { ok: false, error: 'Path is not a file' })
        return
      }

      if (!exists) {
        await mkdir(path.dirname(resolved), { recursive: true })
      }

      await writeFile(resolved, content, 'utf8')
      sendJson(response, 200, {
        ok: true,
        path: path.relative(activeWorkspace, resolved),
        bytes: Buffer.byteLength(content, 'utf8'),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/fs/rename') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const relPath = String(body.path || '').trim()
      const relNewPath = String(body.newPath || '').trim()

      if (!relPath || !relNewPath) {
        sendJson(response, 400, { ok: false, error: 'path and newPath are required' })
        return
      }

      const source = safeProjectPath(relPath, activeWorkspace)
      const target = safeProjectPath(relNewPath, activeWorkspace)

      if (!existsSync(source)) {
        sendJson(response, 404, { ok: false, error: 'Source path not found' })
        return
      }

      await mkdir(path.dirname(target), { recursive: true })
      await rename(source, target)
      sendJson(response, 200, {
        ok: true,
        path: path.relative(activeWorkspace, target),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/fs/delete') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const relPath = String(body.path || '').trim()
      if (!relPath) {
        sendJson(response, 400, { ok: false, error: 'path is required' })
        return
      }

      const resolved = safeProjectPath(relPath, activeWorkspace)
      if (!existsSync(resolved)) {
        sendJson(response, 404, { ok: false, error: 'Path not found' })
        return
      }

      await rm(resolved, { recursive: true, force: false })
      sendJson(response, 200, {
        ok: true,
        path: path.relative(activeWorkspace, resolved),
      })
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/command/stream') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      const body = await readJsonBody(request)
      const command = String(body.command || '').trim()
      if (!isCommandSafe(command)) {
        sendJson(response, 400, {
          ok: false,
          error: 'Unsafe command blocked. Avoid chaining/redirection and destructive commands.',
        })
        return
      }

      streamCommand(response, command, request)
      return
    }

    if (request.method === 'POST' && url.pathname.startsWith('/api/action/')) {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }

      if (url.pathname === '/api/action/dashboard') {
        sendJson(response, 200, launchDetached('bash', ['scripts/startup-dashboard.sh', '--detach']))
        return
      }

      if (url.pathname === '/api/action/vscode') {
        sendJson(response, 200, launchDetached('bash', ['scripts/open-vscode.sh', '--new-window']))
        return
      }

      if (url.pathname === '/api/action/profile-bootstrap') {
        sendJson(response, 200, launchDetached('bash', ['scripts/profile-bootstrap.sh', '--apply']))
        return
      }

      if (url.pathname === '/api/action/calculator') {
        sendJson(response, 200, launchDetached('bash', ['scripts/calculator.sh', '--open', '--vscode']))
        return
      }

      if (url.pathname === '/api/action/coordination-audit') {
        const audit = await runCoordinationAudit()
        sendJson(response, 200, {
          ok: audit.ok,
          mode: safeMode ? 'safe' : 'live',
          status: audit.ok ? 'accepted' : 'rejected',
          command: 'bash scripts/coordination-audit.sh',
          output: audit.output,
          error: audit.error,
        })
        return
      }
    }

    if (useReactUi && request.method === 'GET' && !url.pathname.startsWith('/api')) {
      let filePath = path.join(reactUiRoot, url.pathname === '/' ? 'index.html' : url.pathname)
      
      // Safety check: ensure file is within reactUiRoot
      const normalizedRoot = realpathSync(reactUiRoot)
      try {
        const resolvedPath = realpathSync(filePath)
        if (!resolvedPath.startsWith(normalizedRoot)) {
          filePath = reactUiIndex
        }
      } catch (e) {
        filePath = reactUiIndex
      }

      if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
        filePath = reactUiIndex
      }

      const ext = path.extname(filePath).toLowerCase()
      const mimeTypes = {
        '.html': 'text/html',
        '.js': 'application/javascript',
        '.css': 'text/css',
        '.json': 'application/json',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.ico': 'image/x-icon',
      }
      const contentType = mimeTypes[ext] || 'application/octet-stream'

      try {
        const content = await readFile(filePath)
        response.writeHead(200, { 'Content-Type': contentType })
        response.end(content)
        return
      } catch (error) {
        console.error(`[antigravity] error serving static file ${filePath}:`, error)
        // Fall back to index.html for SPA if file error occurs
        if (filePath !== reactUiIndex) {
          const indexContent = await readFile(reactUiIndex)
          response.writeHead(200, { 'Content-Type': 'text/html' })
          response.end(indexContent)
          return
        }
      }
    }

    if (request.method === 'POST' && url.pathname === '/api/github/validate') {
      const body = await readJsonBody(request)
      const token = String(body.token || '')
      if (!token) {
        sendJson(response, 400, { ok: false, error: 'token is required' })
        return
      }
      try {
        response.setHeader('Cache-Control', 'no-store')
        const userReq = await githubApiRequest('/user', { token })
        if (!userReq.response.ok) {
          sendJson(response, 401, { ok: false, error: 'Invalid GitHub token' })
          return
        }
        const reposReq = await githubApiRequest('/user/repos?sort=pushed&per_page=30&affiliation=owner,collaborator', { token })
        sendJson(response, 200, {
          ok: true,
          user: userReq.payload,
          repos: reposReq.response.ok ? reposReq.payload : [],
        })
      } catch {
        sendJson(response, 502, { ok: false, error: 'GitHub API unreachable' })
      }
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/github/app/install-token') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }
      try {
        const body = await readJsonBody(request)
        response.setHeader('Cache-Control', 'no-store')
        const tokenData = await createGitHubInstallationToken({
          installationId: body.installationId,
          repo: body.repo,
          owner: body.owner,
        })
        sendJson(response, 200, { ok: true, ...tokenData })
      } catch (error) {
        sendJson(response, 400, { ok: false, error: String(error?.message || error) })
      }
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/github/app/validate') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }
      try {
        const body = await readJsonBody(request)
        response.setHeader('Cache-Control', 'no-store')
        const tokenData = await createGitHubInstallationToken({
          installationId: body.installationId,
          repo: body.repo,
          owner: body.owner,
        })
        const repoReq = await githubApiRequest('/installation/repositories?per_page=100', {
          token: tokenData.token,
        })
        if (!repoReq.response.ok) {
          sendJson(response, 502, { ok: false, error: 'Unable to list repositories for installation token' })
          return
        }
        sendJson(response, 200, {
          ok: true,
          mode: 'app',
          installationId: tokenData.installationId,
          expiresAt: tokenData.expiresAt,
          repositoriesSelection: tokenData.repositoriesSelection,
          repos: repoReq.payload?.repositories || [],
        })
      } catch (error) {
        sendJson(response, 400, { ok: false, error: String(error?.message || error) })
      }
      return
    }

    if (request.method === 'POST' && url.pathname === '/api/github/create-repo') {
      const auth = isAuthorizedActionRequest(request)
      if (!auth.ok) {
        sendJson(response, 403, { ok: false, error: auth.error })
        return
      }
      try {
        const body = await readJsonBody(request)
        response.setHeader('Cache-Control', 'no-store')
        const repo = await createGitHubRepositoryWithPat({
          token: body.token,
          owner: body.owner,
          name: body.name,
          description: body.description,
          isPrivate: body.private !== false,
        })
        sendJson(response, 200, {
          ok: true,
          repo: {
            id: repo.id,
            name: repo.name,
            full_name: repo.full_name,
            private: Boolean(repo.private),
            html_url: repo.html_url,
          },
        })
      } catch (error) {
        sendJson(response, 400, { ok: false, error: String(error?.message || error) })
      }
      return
    }

    sendJson(response, 404, { ok: false, error: 'Not found' })
    return

  } catch (error) {
    console.error('[antigravity] shell server error', error)
    sendJson(response, 500, { ok: false, error: 'Internal server error' })
  }
})

server.on('upgrade', async (request, socket) => {
  const url = new URL(request.url || '/', `http://127.0.0.1:${port}`)
  if (url.pathname !== '/api-server/ws') {
    socket.destroy()
    return
  }
  await ensureApiServerRunning().catch(() => undefined)
  proxyWebSocketToApiServer(request, socket)
})

server.listen(port, '::', () => {
  console.log(`[antigravity] shell server listening on http://[::]:${port}`)
})
