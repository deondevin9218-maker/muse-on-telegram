import { HTTPException } from 'hono/http-exception'
import { timingSafeEqual } from 'hono/utils/buffer'
import { z } from 'zod'
import { parseJson, type ProviderDelivery } from '../provider.ts'
import { signedMediaUrl } from '../media.ts'
import type { WorkerEnv } from '../webhook.ts'

const updateSchema = z.looseObject({ update_id: z.number().int().nonnegative() })
const messageTypes = ['message', 'edited_message', 'channel_post', 'edited_channel_post'] as const
const fileRef = z.object({ file_id: z.string() }).loose()
const messageSchema = z.object({
  message_id: z.number().int(),
  chat: z.object({ id: z.number().int() }),
  from: z.object({ id: z.number().int() }).optional(),
  text: z.string().optional(),
  caption: z.string().optional(),
  photo: z.array(z.object({ file_id: z.string(), file_size: z.number().optional() }).loose()).optional(),
  video: z.object({ file_id: z.string(), file_name: z.string().optional(), mime_type: z.string().optional() }).loose().optional(),
  voice: z.object({ file_id: z.string(), mime_type: z.string().optional() }).loose().optional(),
  audio: z.object({ file_id: z.string(), file_name: z.string().optional(), mime_type: z.string().optional() }).loose().optional(),
  document: z.object({ file_id: z.string(), file_name: z.string().optional(), mime_type: z.string().optional() }).loose().optional(),
  animation: z.object({ file_id: z.string(), file_name: z.string().optional(), mime_type: z.string().optional() }).loose().optional(),
  video_note: fileRef.optional(),
  sticker: fileRef.optional(),
})

type MediaInfo = { kind: string; fileId: string; file_name?: string; mime_type?: string }

function extractMedia(message: z.infer<typeof messageSchema>): MediaInfo | null {
  if (message.photo?.length) {
    const largest = message.photo[message.photo.length - 1]
    return { kind: 'photo', fileId: largest.file_id, mime_type: 'image/jpeg' }
  }
  if (message.video) return { kind: 'video', fileId: message.video.file_id, file_name: message.video.file_name, mime_type: message.video.mime_type }
  if (message.voice) return { kind: 'voice', fileId: message.voice.file_id, mime_type: message.voice.mime_type }
  if (message.audio) return { kind: 'audio', fileId: message.audio.file_id, file_name: message.audio.file_name, mime_type: message.audio.mime_type }
  if (message.video_note) return { kind: 'video_note', fileId: message.video_note.file_id, mime_type: 'video/mp4' }
  if (message.animation) return { kind: 'animation', fileId: message.animation.file_id, file_name: message.animation.file_name, mime_type: message.animation.mime_type }
  if (message.document) return { kind: 'document', fileId: message.document.file_id, file_name: message.document.file_name, mime_type: message.document.mime_type }
  if (message.sticker) return { kind: 'sticker', fileId: message.sticker.file_id }
  return null
}

export async function telegram(
  request: Request,
  env: WorkerEnv['Bindings'],
): Promise<ProviderDelivery> {
  const secret = env.TELEGRAM_WEBHOOK_SECRET
  if (!secret || !/^[A-Za-z0-9_-]{1,256}$/.test(secret)) {
    throw new HTTPException(503, { message: 'Configure TELEGRAM_WEBHOOK_SECRET' })
  }
  const token = request.headers.get('X-Telegram-Bot-Api-Secret-Token')
  if (!token || !(await timingSafeEqual(token, secret))) throw new HTTPException(401)
  const update = updateSchema.safeParse(parseJson(await request.arrayBuffer()))
  if (!update.success) throw new HTTPException(400, { message: 'Invalid Telegram update' })
  const type = messageTypes.find((name) => name in update.data)
  const response = new Response(null)
  if (!type) return { response }
  const message = messageSchema.safeParse(update.data[type])
  if (!message.success) throw new HTTPException(400, { message: 'Invalid Telegram message' })
  const allowed = (env.TELEGRAM_ALLOWED_USER_ID ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  if (allowed.length && !allowed.includes(String(message.data.from?.id ?? message.data.chat.id))) {
    return { response }
  }
  let payload: Record<string, unknown> = message.data
  const media = extractMedia(message.data)
  if (media) {
    const url = await signedMediaUrl(new URL(request.url).origin, secret, media.fileId, media.kind)
    payload = {
      ...message.data,
      media: {
        kind: media.kind,
        ...(media.file_name ? { file_name: media.file_name } : {}),
        ...(media.mime_type ? { mime_type: media.mime_type } : {}),
        url,
        note: 'The media file can be downloaded from url (valid 24 hours).',
      },
    }
  }
  return {
    events: [{ key: String(update.data.update_id), type, text: JSON.stringify(payload) }],
    response,
  }
}
