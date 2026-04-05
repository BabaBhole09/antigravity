const reportOutput = document.querySelector('#report-output')
const profileOutput = document.querySelector('#profile-output')
const auditOutput = document.querySelector('#audit-output')
const consoleLog = document.querySelector('#console-log')
const chatTranscript = document.querySelector('#chat-transcript')
const chatForm = document.querySelector('#chat-form')
const chatInput = document.querySelector('#chat-input')
const chatHelp = document.querySelector('#chat-help')
const previewUrlInput = document.querySelector('#preview-url')
const previewOpenButton = document.querySelector('#open-preview')
const previewFrame = document.querySelector('#preview-frame')
const explorerPathInput = document.querySelector('#explorer-path')
const refreshExplorerButton = document.querySelector('#refresh-explorer')
const explorerOutput = document.querySelector('#explorer-output')
const terminalShell = document.querySelector('#terminal-shell')
const terminalProxy = document.querySelector('#terminal-proxy')
const terminalBot = document.querySelector('#terminal-bot')
const refreshTerminalButton = document.querySelector('#refresh-terminal')
const workspaceSelect = document.querySelector('#workspace-select')
const refreshWorkspacesButton = document.querySelector('#refresh-workspaces')
const activeWorkspaceLabel = document.querySelector('#active-workspace-label')
const uploadInput = document.querySelector('#upload-input')
const uploadButton = document.querySelector('#upload-button')
const uploadStatus = document.querySelector('#upload-status')
const llmThoughts = document.querySelector('#llm-thoughts')
const stopChatButton = document.querySelector('#stop-chat-button')
const commandForm = document.querySelector('#command-form')
const commandInput = document.querySelector('#command-input')
const commandOutput = document.querySelector('#command-output')
const commandRunButton = document.querySelector('#command-run-button')
const stopCommandButton = document.querySelector('#stop-command-button')
const addFolderInput = document.querySelector('#add-folder-input')
const addFolderButton = document.querySelector('#add-folder-button')
let chatAbortController = null
let commandAbortController = null
let actionToken = ''

function stripAnsi(text) {
  return text.replace(/\u001b\[[0-9;]*m/g, '')
}

function log(message) {
  const timestamp = new Date().toLocaleTimeString()
  consoleLog.textContent = `[${timestamp}] ${message}`
}

function addChatEntry(role, text) {
  const timestamp = new Date().toLocaleTimeString()
  const prefix = role === 'user' ? 'You' : 'Router'
  const current = chatTranscript.textContent || ''
  chatTranscript.textContent = `${current}\n[${timestamp}] ${prefix}: ${stripAnsi(text)}`.trim()
  chatTranscript.scrollTop = chatTranscript.scrollHeight
}

async function loadReport() {
  reportOutput.textContent = 'Loading report...'
  try {
    const response = await fetch('/api/report')
    const payload = await response.json()
    reportOutput.textContent = stripAnsi(payload.output || payload.error || 'No report output returned.')
    log(payload.ok ? 'Backend report refreshed.' : `Report failed: ${payload.error}`)
  } catch (error) {
    reportOutput.textContent = String(error)
    log(`Report request failed: ${error}`)
  }
}

function addProfileLine(label, value) {
  const p = document.createElement('p')
  const strong = document.createElement('strong')
  strong.textContent = `${label}:`
  p.appendChild(strong)
  p.appendChild(document.createTextNode(` ${value}`))
  profileOutput.appendChild(p)
}

async function loadProfile() {
  try {
    const response = await fetch('/api/profile')
    const profile = await response.json()
    profileOutput.textContent = ''
    addProfileLine('Name', profile.name)
    addProfileLine('Workspace', profile.workspace)
    addProfileLine('Extensions', profile.extensions.join(', '))
    addProfileLine('Launch presets', profile.launchPresets.join(', '))
  } catch (error) {
    profileOutput.textContent = String(error)
    log(`Profile request failed: ${error}`)
  }
}

async function loadCoordinationAudit() {
  auditOutput.textContent = 'Loading coordination audit...'
  try {
    const response = await fetch('/api/coordination-audit')
    const payload = await response.json()
    auditOutput.textContent = stripAnsi(payload.output || payload.error || 'No audit output returned.')
    log(payload.ok ? 'Coordination audit refreshed.' : `Coordination audit has gaps: ${payload.error}`)
  } catch (error) {
    auditOutput.textContent = String(error)
    log(`Coordination audit request failed: ${error}`)
  }
}

async function loadExplorer() {
  if (!explorerOutput) return
  explorerOutput.textContent = 'Loading folder tree...'
  const relPath = (explorerPathInput?.value || '.').trim() || '.'
  try {
    const response = await fetch(`/api/explorer?path=${encodeURIComponent(relPath)}`)
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      explorerOutput.textContent = payload.error || 'Explorer request failed.'
      return
    }
    explorerOutput.textContent = [`Root: ${payload.root}`, '', ...(payload.tree || [])].join('\n')
  } catch (error) {
    explorerOutput.textContent = String(error)
  }
}

async function loadTerminalOutput() {
  if (!terminalShell || !terminalProxy || !terminalBot) return
  try {
    const response = await fetch('/api/terminal')
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      terminalShell.textContent = payload.error || 'Terminal output request failed.'
      terminalProxy.textContent = ''
      terminalBot.textContent = ''
      return
    }
    terminalShell.textContent = stripAnsi(payload.shellLog || '(no shell output yet)')
    terminalProxy.textContent = stripAnsi(payload.proxyLog || '(no proxy output yet)')
    terminalBot.textContent = stripAnsi(payload.botLog || '(no telegram bot output yet)')
  } catch (error) {
    terminalShell.textContent = `Request failed: ${error}`
    terminalProxy.textContent = ''
    terminalBot.textContent = ''
  }
}

async function loadWorkspaces() {
  if (!workspaceSelect) return
  try {
    const response = await fetch('/api/workspaces')
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      log(`Workspace load failed: ${payload.error || response.statusText}`)
      return
    }

    const current = payload.activeWorkspace
    workspaceSelect.innerHTML = ''
    for (const ws of payload.workspaces || []) {
      const option = document.createElement('option')
      option.value = ws
      option.textContent = ws
      if (ws === current) option.selected = true
      workspaceSelect.appendChild(option)
    }
    if (activeWorkspaceLabel) {
      activeWorkspaceLabel.textContent = `Active workspace: ${current}`
    }
  } catch (error) {
    log(`Workspace request failed: ${error}`)
  }
}

async function selectWorkspace(workspace) {
  if (!workspace) return
  try {
    let response = await fetch('/api/workspaces/select', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-antigravity-token': actionToken,
      },
      body: JSON.stringify({ workspace }),
    })
    if (response.status === 403) {
      await loadSession()
      response = await fetch('/api/workspaces/select', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-antigravity-token': actionToken,
        },
        body: JSON.stringify({ workspace }),
      })
    }
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      log(`Workspace switch rejected: ${payload.error || response.statusText}`)
      return
    }
    activeWorkspaceLabel.textContent = `Active workspace: ${payload.activeWorkspace}`
    log(`Workspace switched to ${payload.activeWorkspace}`)
    await loadExplorer()
  } catch (error) {
    log(`Workspace switch failed: ${error}`)
  }
}

async function uploadSelectedFile(file) {
  if (!file) return
  uploadStatus.textContent = `Uploading ${file.name}...`
  try {
    const reader = new FileReader()
    const base64Data = await new Promise((resolve, reject) => {
      reader.onerror = () => reject(new Error('file read failed'))
      reader.onload = () => {
        const result = String(reader.result || '')
        const payload = result.split(',')[1] || ''
        resolve(payload)
      }
      reader.readAsDataURL(file)
    })

    let response = await fetch('/api/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-antigravity-token': actionToken,
      },
      body: JSON.stringify({
        fileName: file.name,
        mimeType: file.type,
        data: base64Data,
      }),
    })
    if (response.status === 403) {
      await loadSession()
      response = await fetch('/api/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-antigravity-token': actionToken,
        },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type,
          data: base64Data,
        }),
      })
    }
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      uploadStatus.textContent = `Upload failed: ${payload.error || response.statusText}`
      return
    }
    uploadStatus.textContent = `Uploaded ${payload.fileName} (${payload.bytes} bytes)`
    addChatEntry('assistant', `Uploaded file ready: ${payload.savedPath}`)
  } catch (error) {
    uploadStatus.textContent = `Upload failed: ${error}`
  }
}

function appendStream(pre, text) {
  if (!pre) return
  const existing = pre.textContent || ''
  pre.textContent = `${existing}${text}`
  pre.scrollTop = pre.scrollHeight
}

async function readNdjsonStream(response, onEvent) {
  if (!response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() || ''
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        onEvent(JSON.parse(line))
      } catch {
        onEvent({ type: 'text', text: line })
      }
    }
  }
}

async function streamChat(message) {
  if (chatAbortController) chatAbortController.abort()
  const controller = new AbortController()
  chatAbortController = controller
  stopChatButton.style.display = 'inline-block'
  llmThoughts.textContent = ''
  try {
    let response = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-antigravity-token': actionToken,
      },
      body: JSON.stringify({ message }),
      signal: controller.signal,
    })
    if (response.status === 403) {
      await loadSession()
      response = await fetch('/api/chat/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-antigravity-token': actionToken,
        },
        body: JSON.stringify({ message }),
        signal: controller.signal,
      })
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      addChatEntry('assistant', `Error: ${payload.error || response.statusText}`)
      return
    }

    await readNdjsonStream(response, event => {
      if (event.type === 'meta') {
        addChatEntry('assistant', `[route=auto] [reason=${event.reason}]`)
        return
      }
      if (event.type === 'llm-event' || event.type === 'llm-text' || event.type === 'fallback-chunk' || event.type === 'stderr') {
        appendStream(llmThoughts, `${event.text || ''}`)
        return
      }
      if (event.type === 'chunk') {
        appendStream(llmThoughts, `${event.content || ''}`)
        return
      }
      if (event.type === 'done') {
        appendStream(llmThoughts, `\n\n[stream done: code=${event.code}]`)
      }
    })
  } catch (error) {
    if (error.name === 'AbortError') {
      appendStream(llmThoughts, '\n[stream stopped]')
    } else {
      addChatEntry('assistant', `Request failed: ${error}`)
    }
  } finally {
    if (chatAbortController === controller) {
      stopChatButton.style.display = 'none'
      chatAbortController = null
    }
  }
}

async function streamCommand(command) {
  if (commandAbortController) commandAbortController.abort()
  const controller = new AbortController()
  commandAbortController = controller
  commandOutput.textContent = ''
  commandRunButton.disabled = true
  stopCommandButton.style.display = 'inline-block'
  try {
    let response = await fetch('/api/command/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-antigravity-token': actionToken,
      },
      body: JSON.stringify({ command }),
      signal: controller.signal,
    })
    if (response.status === 403) {
      await loadSession()
      response = await fetch('/api/command/stream', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-antigravity-token': actionToken,
        },
        body: JSON.stringify({ command }),
        signal: controller.signal,
      })
    }
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}))
      commandOutput.textContent = `Error: ${payload.error || response.statusText}`
      return
    }

      await readNdjsonStream(response, event => {
      if (event.type === 'meta') {
        appendStream(commandOutput, `$ ${event.command}\n[cwd] ${event.cwd}\n`)
        return
      }
      if (event.type === 'stdout' || event.type === 'stderr' || event.type === 'text') {
        appendStream(commandOutput, event.text || '')
        return
      }
      if (event.type === 'done') {
        appendStream(commandOutput, `\n\n[exit code ${event.code}]\n`)
      }
    })
  } catch (error) {
    if (error.name === 'AbortError') {
      appendStream(commandOutput, '\n[command stopped]')
    } else {
      commandOutput.textContent = `Request failed: ${error}`
    }
  } finally {
    if (commandAbortController === controller) {
      commandRunButton.disabled = false
      stopCommandButton.style.display = 'none'
      commandAbortController = null
    }
  }
}

async function addFolder(folderPath) {
  const trimmed = String(folderPath || '').trim()
  if (!trimmed) return
  log(`Adding folder: ${trimmed}`)
  try {
    let response = await fetch('/api/workspaces/add', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-antigravity-token': actionToken,
      },
      body: JSON.stringify({ path: trimmed }),
    })
    if (response.status === 403) {
      await loadSession()
      response = await fetch('/api/workspaces/add', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-antigravity-token': actionToken,
        },
        body: JSON.stringify({ path: trimmed }),
      })
    }
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      log(`Add folder failed: ${payload.error || response.statusText}`)
      return
    }
    if (addFolderInput) addFolderInput.value = ''
    log(`Switched to new workspace: ${payload.activeWorkspace}`)
    await loadWorkspaces()
    await loadExplorer()
  } catch (error) {
    log(`Add folder request failed: ${error}`)
  }
}

async function loadSession() {
  const response = await fetch('/api/session')
  const payload = await response.json()
  if (!payload.ok || !payload.token) {
    throw new Error('Could not initialize shell session token')
  }
  actionToken = payload.token
}

async function triggerAction(action) {
  log(`Running action: ${action}`)
  try {
    let response = await fetch(`/api/action/${action}`, {
      method: 'POST',
      headers: { 'x-antigravity-token': actionToken },
    })
    // If the server was restarted our cached token is stale — refresh once and retry.
    if (response.status === 403) {
      await loadSession()
      response = await fetch(`/api/action/${action}`, {
        method: 'POST',
        headers: { 'x-antigravity-token': actionToken },
      })
    }
    const payload = await response.json()
    if (!response.ok || !payload.ok) {
      log(`Action rejected: ${payload.error || response.statusText}`)
      if (action === 'coordination-audit' && payload.output) {
        auditOutput.textContent = stripAnsi(payload.output)
      }
      return
    }
    if (action === 'coordination-audit' && payload.output) {
      auditOutput.textContent = stripAnsi(payload.output)
    }
    log(payload.mode === 'safe' ? `Safe mode accepted: ${payload.command}` : `Action accepted: ${payload.command}`)
  } catch (error) {
    log(`Action failed: ${error}`)
  }
}

document.querySelector('#refresh-report').addEventListener('click', loadReport)
document.querySelectorAll('[data-action]').forEach(button => {
  button.addEventListener('click', () => {
    triggerAction(button.dataset.action)
  })
})

chatForm.addEventListener('submit', async event => {
  event.preventDefault()
  const message = chatInput.value.trim()
  if (!message) return

  addChatEntry('user', message)
  chatInput.value = ''
  log('Routing chat request...')

  try {
    await streamChat(message)
  } catch (error) {
    addChatEntry('assistant', `Request failed: ${error}`)
    log(`Chat request failed: ${error}`)
  }
})

chatHelp.addEventListener('click', async () => {
  try {
    const response = await fetch('/api/chat/help')
    const payload = await response.json()
    addChatEntry('assistant', payload.message || 'No help content returned.')
  } catch (error) {
    addChatEntry('assistant', `Help request failed: ${error}`)
  }
})

previewOpenButton?.addEventListener('click', () => {
  const url = (previewUrlInput?.value || '').trim()
  if (!url) return
  previewFrame.src = url
  log(`Preview set to ${url}`)
})

refreshExplorerButton?.addEventListener('click', loadExplorer)
refreshTerminalButton?.addEventListener('click', loadTerminalOutput)
refreshWorkspacesButton?.addEventListener('click', loadWorkspaces)
workspaceSelect?.addEventListener('change', async event => {
  await selectWorkspace(event.target.value)
})
uploadButton?.addEventListener('click', () => {
  uploadInput?.click()
})
uploadInput?.addEventListener('change', async event => {
  const file = event.target.files?.[0]
  if (!file) return
  await uploadSelectedFile(file)
  event.target.value = ''
})

commandForm?.addEventListener('submit', async event => {
  event.preventDefault()
  const command = commandInput?.value?.trim() || ''
  if (!command) return
  log(`Running command: ${command}`)
  await streamCommand(command)
})

stopCommandButton?.addEventListener('click', () => {
  if (commandAbortController) commandAbortController.abort()
})

stopChatButton?.addEventListener('click', () => {
  if (chatAbortController) chatAbortController.abort()
})

addFolderButton?.addEventListener('click', async () => {
  await addFolder(addFolderInput?.value || '')
})

addFolderInput?.addEventListener('keydown', async event => {
  if (event.key === 'Enter') await addFolder(addFolderInput.value || '')
})

await loadSession()
await Promise.all([loadReport(), loadProfile(), loadCoordinationAudit(), loadWorkspaces(), loadExplorer(), loadTerminalOutput()])
setInterval(loadTerminalOutput, 5000)
