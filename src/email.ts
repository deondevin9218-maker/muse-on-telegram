import type { WorkerEnv } from './webhook.ts'

function decodeQuotedPrintable(value: string) {
  return value.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
}

function decodeBase64Utf8(value: string) {
  try {
    const binary = atob(value.replace(/\s+/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
    return new TextDecoder().decode(bytes)
  } catch {
    return ''
  }
}

function htmlToText(html: string) {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
}

function splitHeader(value: string) {
  const index = value.search(/\r?\n\r?\n/)
  if (index < 0) return { headers: value, body: '' }
  const separator = value.slice(index).match(/^\r?\n\r?\n/)![0]
  return { headers: value.slice(0, index), body: value.slice(index + separator.length) }
}

function partText(raw: string): string {
  const { headers, body } = splitHeader(raw)
  const contentType = headers.match(/content-type:\s*([^;\r\n]+)(;[^\r\n]*)?/i)
  const mime = contentType?.[1]?.trim().toLowerCase() ?? 'text/plain'
  const boundary = headers.match(/boundary="?([^";\r\n]+)"?/i)?.[1]
  if (mime.startsWith('multipart/') && boundary) {
    let plain = ''
    let html = ''
    for (const piece of body.split('--' + boundary)) {
      if (!piece.includes(':')) continue
      const trimmed = piece.replace(/^\r?\n/, '').replace(/\r?\n$/, '')
      const childMime = trimmed.match(/content-type:\s*([^;\r\n]+)/i)?.[1]?.trim().toLowerCase() ?? ''
      const text = partText(trimmed)
      if (childMime === 'text/plain' && !plain) plain = text
      else if (childMime === 'text/html' && !html) html = text
      if (plain) break
    }
    return plain || (html ? htmlToText(html) : '')
  }
  const transfer = headers.match(/content-transfer-encoding:\s*([^\r\n;]+)/i)?.[1]?.trim().toLowerCase()
  let text = body
  if (transfer === 'base64') text = decodeBase64Utf8(text)
  else if (transfer === 'quoted-printable') text = decodeQuotedPrintable(text)
  if (mime === 'text/html') text = htmlToText(text)
  return text
}

export async function emailToTelegram(message: any, env: WorkerEnv['Bindings']) {
  try {
    const raw = await new Response(message.raw).text()
    const text = partText(raw)
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter(line => !line.trim().startsWith('>'))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (!text) {
      console.log('mk-email-telegram-empty')
      return
    }
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TELEGRAM_ALLOWED_USER_ID || env.TELEGRAM_CHAT_ID,
        text: text.slice(0, 3900),
      }),
    })
    if (!response.ok) console.log('mk-email-telegram-failed', response.status)
    else console.log('mk-email-telegram-sent')
  } catch (error) {
    console.log('mk-email-telegram-error', error instanceof Error ? error.message : String(error))
  }
}
