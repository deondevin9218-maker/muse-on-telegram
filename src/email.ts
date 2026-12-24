import PostalMime from 'postal-mime'
import type { WorkerEnv } from './webhook.ts'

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
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export async function emailToTelegram(message: any, env: WorkerEnv['Bindings']) {
  try {
    const parsed = await new PostalMime().parse(message.raw)
    const text = (parsed.text || (parsed.html ? htmlToText(parsed.html) : '') || '').trim()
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
