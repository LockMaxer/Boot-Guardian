import type { DiagnosticBundle } from '../../shared/types'

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function redactText(input: string, username: string, homedir: string, hostname: string): string {
  let text = input
  if (homedir) text = text.split(homedir).join('<home>')
  if (username) text = text.replace(new RegExp(escapeRegExp(username), 'g'), '<user>')
  if (hostname) text = text.replace(new RegExp(escapeRegExp(hostname), 'gi'), '<host>')

  text = text
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '<redacted-api-key>')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer <redacted>')
    .replace(/\b(password|passwd|secret|token|api[_-]?key|access[_-]?key)\s*[:=]\s*([^\s,;]+)/gi, '$1=<redacted>')
    .replace(/\b(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b/g, '<redacted-mac>')

  return text
}

export function redactBundle(bundle: DiagnosticBundle): DiagnosticBundle {
  const clone = structuredClone(bundle)
  const { username, homedir, hostname } = bundle
  clone.redacted = true
  clone.username = '<user>'
  clone.homedir = '<home>'
  clone.hostname = '<host>'
  clone.sections = clone.sections.map((section) => ({
    ...section,
    captures: section.captures.map((capture) => ({
      ...capture,
      stdout: redactText(capture.stdout, username, homedir, hostname),
      stderr: redactText(capture.stderr, username, homedir, hostname)
    })),
    files: section.files
      ? Object.fromEntries(
          Object.entries(section.files).map(([name, content]) => [name, redactText(content, username, homedir, hostname)])
        )
      : undefined,
    notes: section.notes?.map((note) => redactText(note, username, homedir, hostname))
  }))
  clone.summary = {
    ...clone.summary,
    failedServices: clone.summary.failedServices?.map((item) => redactText(item, username, homedir, hostname)),
    recentErrors: clone.summary.recentErrors?.map((item) => redactText(item, username, homedir, hostname))
  }
  return clone
}