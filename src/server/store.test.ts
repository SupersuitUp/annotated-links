import { describe, expect, it, vi } from 'vitest'
import { fakeHost, PREVIEW, WHY, type M } from '../../test/support/fake-host.js'
import { createLinksStore } from './store.js'
import type { AnnotatedLink } from '../types.js'

const URL1 = 'https://example.com/a?utm_source=x'
const status = async (p: Promise<unknown>) => {
  try { await p } catch (err) { return (err as { status?: number }).status }
  return 'ok'
}
const message = async (p: Promise<unknown>) => {
  try { await p } catch (err) { return (err as Error).message }
  return 'ok'
}
const AUDIO = Buffer.from('fake audio bytes')

describe('share', () => {
  it('sends to everyone but the sharer when `to` is left out, and stores the preview', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const { link, earlier } = await s.share('ana', { url: URL1, why: WHY }, 'app')
    expect(link.to).toEqual(['ben', 'cy'])
    expect(link.by).toBe('ana')
    expect(link.url).toBe('https://example.com/a')
    expect(link.preview).toEqual(PREVIEW)
    expect(link.via).toBe('app')
    expect(link.seenBy).toEqual({})
    expect(link.replies).toEqual([])
    expect(earlier).toBeNull()
    expect(f.raw('links', link.id)).toMatchObject({ by: 'ana', to: ['ben', 'cy'], why: WHY, preview: PREVIEW })
  })

  it('stores a null preview when the unfurl finds nothing', async () => {
    const { host } = fakeHost()
    vi.mocked(host.unfurl!).mockResolvedValueOnce(null)
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: WHY }, 'app')
    expect(link.preview).toBeNull()
  })

  it('refuses an empty `to`, and a `to` naming someone who is not a person here', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    expect(await status(s.share('ana', { url: URL1, why: WHY, to: [] }, 'app'))).toBe(400)
    expect(await status(s.share('ana', { url: URL1, why: WHY, to: ['zed' as M] }, 'app'))).toBe(400)
    expect(await status(s.share('ana', { url: URL1, why: WHY, to: 'ben' as unknown as M[] }, 'app'))).toBe(400)
  })

  it('refuses an empty `to` before it ever looks for an earlier send (alreadySent is true of nobody)', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    // Only the sharer named: nobody is left, which must be a refusal, not an "already sent".
    expect(await status(s.share('ana', { url: URL1, why: WHY, to: ['ana'] }, 'app'))).toBe(400)
  })

  it('checks the why with its sentence BEFORE the unfurl runs', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    expect(await message(s.share('ana', { url: URL1, why: 'look' }, 'app'))).toBe('Say a little more about why: 1 of 8 words.')
    expect(await status(s.share('ana', { url: URL1, why: 'look' }, 'app'))).toBe(400)
    expect(host.unfurl).not.toHaveBeenCalled()
    expect(f.all('links')).toEqual({})
    expect(host.announce.shared).not.toHaveBeenCalled()
  })

  it('honours the host minimum', async () => {
    const { host } = fakeHost({ minWhyWords: 2 })
    expect(await status(createLinksStore(host).share('ana', { url: URL1, why: 'watch this' }, 'app'))).toBe('ok')
  })

  it('refuses a link that is not a web address', async () => {
    const { host } = fakeHost()
    expect(await status(createLinksStore(host).share('ana', { url: 'javascript:alert(1)', why: WHY }, 'app'))).toBe(400)
  })

  it('announces after the save, to the recipients', async () => {
    const { host, f } = fakeHost()
    let savedWhenAnnounced: unknown
    vi.mocked(host.announce.shared).mockImplementationOnce(async (l) => { savedWhenAnnounced = f.raw('links', l.id) })
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    expect(host.announce.shared).toHaveBeenCalledWith(link, ['ben'])
    expect(savedWhenAnnounced).toBeDefined()
  })

  it('logs a failed announcement and still answers with the saved link', async () => {
    const { host, f } = fakeHost()
    vi.mocked(host.announce.shared).mockRejectedValueOnce(new Error('push down'))
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: WHY }, 'app')
    expect(f.raw('links', link.id)).toBeDefined()
    expect(host.log).toHaveBeenCalledWith('announce shared failed', expect.any(Error))
  })

  it('hands back the earlier send of the same page to the same people', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const first = await s.share('ana', { url: 'https://example.com/a', why: WHY, to: ['ben'] }, 'app')
    const again = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    expect(again.earlier?.id).toBe(first.link.id)
    expect(again.link.id).not.toBe(first.link.id)
    const other = await s.share('ana', { url: URL1, why: WHY, to: ['cy'] }, 'app')
    expect(other.earlier).toBeNull()
  })

  it('keeps the via it was given', async () => {
    const { host } = fakeHost()
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: WHY }, 'agent')
    expect(link.via).toBe('agent')
  })
})

describe('the spoken why', () => {
  const ticket = { id: 'why-0001', contentType: 'audio/webm', size: AUDIO.length, durationSec: 4 }
  const spoken = { id: 'why-0001', contentType: 'audio/webm', durationSec: 4, heard: true }
  const PATH = 'p/links-why/why-0001.webm'

  it('signs a create-once PUT stamped with the uploader, under links-why', async () => {
    const { host } = fakeHost()
    const t = await createLinksStore(host).whyUploadUrl('ana', ticket)
    expect(t).toEqual({
      url: `https://signed.example/write/${PATH}`,
      requiredHeaders: {
        'Content-Type': 'audio/webm',
        'x-goog-content-length-range': `0,${25 * 1024 * 1024}`,
        'x-goog-if-generation-match': '0',
        'x-goog-meta-links-by': 'ana',
      },
    })
  })

  it('answers uploaded when the bytes are already there and are this person\'s', async () => {
    const { host, b } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    expect(await createLinksStore(host).whyUploadUrl('ana', ticket)).toEqual({ uploaded: true })
    expect(await status(createLinksStore(host).whyUploadUrl('ben', ticket))).toBe(403)
  })

  it('caps the size at 25 MB and the length at 300 seconds', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    expect(await status(s.whyUploadUrl('ana', { ...ticket, size: 25 * 1024 * 1024 + 1 }))).toBe(400)
    expect(await status(s.whyUploadUrl('ana', { ...ticket, size: 25 * 1024 * 1024 }))).toBe('ok')
    expect(await status(s.whyUploadUrl('ana', { ...ticket, durationSec: 301 }))).toBe(400)
    expect(await status(s.whyUploadUrl('ana', { ...ticket, durationSec: 300 }))).toBe('ok')
    expect(await status(s.whyUploadUrl('ana', { ...ticket, contentType: 'text/html' }))).toBe(400)
    expect(await status(s.whyUploadUrl('ana', { ...ticket, id: '../x' }))).toBe(400)
  })

  it('is 404 while voice is off, ticket and share alike', async () => {
    const { host } = fakeHost({ voice: false })
    const s = createLinksStore(host)
    expect(await status(s.whyUploadUrl('ana', ticket))).toBe(404)
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app'))).toBe(400)
  })

  it('stands in for the typed why, transcribes, stores the words, THEN announces', async () => {
    const { host, b } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    const order: string[] = []
    vi.mocked(host.transcription!.transcribe).mockImplementationOnce(async () => { order.push('transcribe'); return 'hello there' })
    let announced: AnnotatedLink<M> | undefined
    vi.mocked(host.announce.shared).mockImplementationOnce(async (l) => { order.push('announce'); announced = l })
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app')
    expect(link.spokenWhy).toEqual({ path: PATH, contentType: 'audio/webm', durationSec: 4, words: 'hello there' })
    expect(order).toEqual(['transcribe', 'announce'])
    expect(announced?.spokenWhy?.words).toBe('hello there')
    expect(host.transcription!.transcribe).toHaveBeenCalledWith(AUDIO, 'audio/webm', { language: 'auto', speaker: 'ana' })
  })

  it('stores the reason when transcription fails, and the share still goes through', async () => {
    const { host, b, f } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    vi.mocked(host.transcription!.transcribe).mockRejectedValueOnce(new Error('model down'))
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app')
    expect(link.spokenWhy?.words).toBeUndefined()
    expect(link.spokenWhy?.wordsError).toBe('the recording could not be made out')
    expect(f.raw('links', link.id)).toBeDefined()
    expect(host.announce.shared).toHaveBeenCalledTimes(1)
  })

  it('refuses a silent voice note with a short typed why: nothing saved, nothing announced', async () => {
    const { host, b, f } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    vi.mocked(host.transcription!.transcribe).mockResolvedValueOnce('   ')
    const s = createLinksStore(host)
    const out = s.share('ana', { url: URL1, why: 'just this', spokenWhy: spoken }, 'app')
    expect(await message(out)).toBe('No words were heard in the voice note. Record it again or type why.')
    vi.mocked(host.transcription!.transcribe).mockResolvedValueOnce('')
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app'))).toBe(400)
    expect(f.all('links')).toEqual({})
    expect(host.announce.shared).not.toHaveBeenCalled()
  })

  it('files a silent voice note when the typed why is enough on its own', async () => {
    const { host, b, f } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    vi.mocked(host.transcription!.transcribe).mockResolvedValueOnce('')
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: WHY, spokenWhy: spoken }, 'app')
    expect(link.spokenWhy?.wordsError).toBe('nothing was heard in that recording')
    expect(f.raw('links', link.id)).toBeDefined()
    expect(host.announce.shared).toHaveBeenCalledTimes(1)
  })

  it('files a voice note with a short typed why when the transcriber FAILED, rather than heard nothing', async () => {
    const { host, b, f } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    vi.mocked(host.transcription!.transcribe).mockRejectedValueOnce(new Error('model down'))
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: 'just this', spokenWhy: spoken }, 'app')
    expect(link.spokenWhy?.wordsError).toBe('the recording could not be made out')
    expect(f.raw('links', link.id)).toBeDefined()
    expect(host.announce.shared).toHaveBeenCalledTimes(1)
  })

  it('keeps the recording without words when there is no transcriber', async () => {
    const { host, b } = fakeHost({ transcription: null })
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    const { link } = await createLinksStore(host).share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app')
    expect(link.spokenWhy).toEqual({ path: PATH, contentType: 'audio/webm', durationSec: 4 })
  })

  it('refuses bytes that are someone else\'s, unstamped, or missing (403)', async () => {
    const { host, b } = fakeHost()
    const s = createLinksStore(host)
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app'))).toBe(403)
    b.put(PATH, AUDIO, 'audio/webm')
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app'))).toBe(403)
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ben' })
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: spoken }, 'app'))).toBe(403)
    expect(host.announce.shared).not.toHaveBeenCalled()
  })

  it('holds the spoken why to whyProblem: too short or nothing heard is refused', async () => {
    const { host, b } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    const s = createLinksStore(host)
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: { ...spoken, durationSec: 2 } }, 'app'))).toBe(400)
    expect(await status(s.share('ana', { url: URL1, why: '', spokenWhy: { ...spoken, heard: false } }, 'app'))).toBe(400)
    expect(host.unfurl).not.toHaveBeenCalled()
  })

  it('is refused on the agent path', async () => {
    const { host, b } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    expect(await status(createLinksStore(host).share('ana', { url: URL1, why: WHY, spokenWhy: spoken }, 'agent'))).toBe(400)
  })
})

describe('reading', () => {
  it('lists only what this person may read, newest first', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date('2026-10-01T10:00:00Z'))
      const a = await s.share('ana', { url: 'https://a.example/1', why: WHY, to: ['ben'] }, 'app')
      vi.setSystemTime(new Date('2026-10-01T11:00:00Z'))
      const b = await s.share('cy', { url: 'https://a.example/2', why: WHY, to: ['ana'] }, 'app')
      vi.setSystemTime(new Date('2026-10-01T12:00:00Z'))
      await s.share('ben', { url: 'https://a.example/3', why: WHY, to: ['cy'] }, 'app')
      expect((await s.list('ana')).map((l) => l.id)).toEqual([b.link.id, a.link.id])
    } finally { vi.useRealTimers() }
  })

  it('gets a link for its sender and its recipients, and 404s anyone else or a missing one', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    expect((await s.get('ana', link.id)).id).toBe(link.id)
    expect((await s.get('ben', link.id)).id).toBe(link.id)
    expect(await status(s.get('cy', link.id))).toBe(404)
    expect(await status(s.get('ana', 'nope'))).toBe(404)
  })

  it('previews a link for the compose screen', async () => {
    const { host } = fakeHost()
    expect(await createLinksStore(host).preview('ana', URL1)).toEqual(PREVIEW)
    expect(host.unfurl).toHaveBeenCalledWith('https://example.com/a')
    expect(await status(createLinksStore(host).preview('ana', 'ftp://x'))).toBe(400)
  })
})

describe('markSeen', () => {
  it('marks for a recipient once, keeping the first time, and announces once', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    const seen = await s.markSeen('ben', link.id)
    expect(seen.seenBy.ben).toEqual(expect.any(String))
    const again = await s.markSeen('ben', link.id)
    expect(again.seenBy.ben).toBe(seen.seenBy.ben)
    expect(host.announce.seen).toHaveBeenCalledTimes(1)
    expect(host.announce.seen).toHaveBeenCalledWith(seen, 'ben')
  })

  it('never marks for the sender opening their own link', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    const out = await s.markSeen('ana', link.id)
    expect(out.seenBy).toEqual({})
    expect((f.raw('links', link.id) as { seenBy: object }).seenBy).toEqual({})
    expect(host.announce.seen).not.toHaveBeenCalled()
  })

  it('404s someone who may not read it', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    expect(await status(s.markSeen('cy', link.id))).toBe(404)
  })
})

describe('replies', () => {
  it('takes a trimmed typed reply from anyone who may read, and tells every other reader', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben', 'cy'] }, 'app')
    const out = await s.reply('ben', link.id, { text: '  love it  ' })
    const r = out.replies[0]
    expect(r).toMatchObject({ by: 'ben', text: 'love it' })
    expect(host.announce.replied).toHaveBeenCalledWith(out, r, ['ana', 'cy'])
    await s.reply('ana', link.id, { text: 'thanks' })
    expect(vi.mocked(host.announce.replied).mock.calls[1][2]).toEqual(['ben', 'cy'])
  })

  it('refuses an empty or overlong reply, and 404s a non-reader', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    expect(await status(s.reply('ben', link.id, { text: '   ' }))).toBe(400)
    expect(await status(s.reply('ben', link.id, { text: 'x'.repeat(2001) }))).toBe(400)
    expect(await status(s.reply('ben', link.id, { text: 'x'.repeat(2000) }))).toBe('ok')
    expect(await status(s.reply('ben', link.id, { text: 5 as unknown as string }))).toBe(400)
    expect(await status(s.reply('cy', link.id, { text: 'hi' }))).toBe(404)
  })

  it('logs a failed reply announcement and keeps the reply', async () => {
    const { host } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    vi.mocked(host.announce.replied).mockRejectedValueOnce(new Error('push down'))
    const out = await s.reply('ben', link.id, { text: 'hi' })
    expect(out.replies).toHaveLength(1)
    expect(host.log).toHaveBeenCalledWith('announce replied failed', expect.any(Error))
  })
})

describe('spoken replies', () => {
  const RID = 'reply-0001'
  const setup = async (opts: Parameters<typeof fakeHost>[0] = {}) => {
    const h = fakeHost(opts)
    const s = createLinksStore(h.host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    const path = `p/links-audio/${link.id}/${RID}.webm`
    return { ...h, s, link, path }
  }
  const clip = { replyId: RID, contentType: 'audio/webm', durationSec: 5 }

  it('signs a stamped ticket for a reader, and 404s a non-reader', async () => {
    const { s, link, path } = await setup()
    const t = await s.replyUploadUrl('ben', link.id, { ...clip, size: AUDIO.length })
    expect(t).toMatchObject({ url: `https://signed.example/write/${path}`, requiredHeaders: { 'x-goog-meta-links-by': 'ben' } })
    expect(await status(s.replyUploadUrl('cy', link.id, { ...clip, size: AUDIO.length }))).toBe(404)
    expect(await status(s.replyUploadUrl('ben', link.id, { ...clip, size: 25 * 1024 * 1024 + 1 }))).toBe(400)
    expect(await status(s.replyUploadUrl('ben', link.id, { ...clip, size: 10, durationSec: 301 }))).toBe(400)
  })

  it('files the reply, announces it, and is a no-op when filed again by the same person', async () => {
    const { s, link, path, b, host } = await setup()
    b.put(path, AUDIO, 'audio/webm', { 'links-by': 'ben' })
    const out = await s.fileVoiceReply('ben', link.id, clip)
    expect(out.replies[0]).toMatchObject({ id: RID, by: 'ben', voice: { path, contentType: 'audio/webm', durationSec: 5 } })
    expect(host.announce.replied).toHaveBeenCalledTimes(1)
    const again = await s.fileVoiceReply('ben', link.id, clip)
    expect(again.replies).toHaveLength(1)
    expect(host.announce.replied).toHaveBeenCalledTimes(1)
  })

  it('refuses bytes stamped for someone else or not stamped (403), and missing bytes (404)', async () => {
    const { s, link, path, b } = await setup()
    expect(await status(s.fileVoiceReply('ben', link.id, clip))).toBe(404)
    b.put(path, AUDIO, 'audio/webm')
    expect(await status(s.fileVoiceReply('ben', link.id, clip))).toBe(403)
    b.put(path, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    expect(await status(s.fileVoiceReply('ben', link.id, clip))).toBe(403)
  })

  it('transcribes a filed reply into words, or a reason', async () => {
    const { s, link, path, b, host } = await setup()
    b.put(path, AUDIO, 'audio/webm', { 'links-by': 'ben' })
    await s.fileVoiceReply('ben', link.id, clip)
    const out = await s.transcribeReply('ana', link.id, RID)
    expect(out.replies[0].voice?.words).toBe('hello there')
    vi.mocked(host.transcription!.transcribe).mockRejectedValueOnce(new Error('down'))
    const failed = await s.transcribeReply('ana', link.id, RID)
    expect(failed.replies[0].voice?.wordsError).toBe('the recording could not be made out')
    expect(failed.replies[0].voice?.words).toBeUndefined()
    expect(await status(s.transcribeReply('cy', link.id, RID))).toBe(404)
    expect(await status(s.transcribeReply('ana', link.id, 'reply-none'))).toBe(404)
  })

  it('signs the audio of a reply, and of the spoken why under the id "why"', async () => {
    const { s, link, path, b } = await setup()
    b.put(path, AUDIO, 'audio/webm', { 'links-by': 'ben' })
    await s.fileVoiceReply('ben', link.id, clip)
    expect(await s.audioUrl('ana', link.id, RID)).toBe(`signed:${path}`)
    expect(await status(s.audioUrl('cy', link.id, RID))).toBe(404)
    expect(await status(s.audioUrl('ana', link.id, 'why'))).toBe(404)
  })

  it('is 404 on every voice route while voice is off', async () => {
    const { s, link } = await setup({ voice: false })
    expect(await status(s.replyUploadUrl('ben', link.id, { ...clip, size: 10 }))).toBe(404)
    expect(await status(s.fileVoiceReply('ben', link.id, clip))).toBe(404)
    expect(await status(s.transcribeReply('ben', link.id, RID))).toBe(404)
    expect(await status(s.audioUrl('ben', link.id, RID))).toBe(404)
  })
})

describe('the host', () => {
  it('refuses voice with no storage at creation, naming what is missing', () => {
    const { host } = fakeHost({ storage: false })
    expect(() => createLinksStore(host)).toThrow(/storage/)
    expect(() => createLinksStore({ ...host, voice: false })).not.toThrow()
  })
})

describe('a resent share files once', () => {
  const PATH = 'p/links-why/why-0001.webm'
  const spoken = { id: 'why-0001', contentType: 'audio/webm', durationSec: 4, heard: true }

  it('the same spoken-why id twice gives one doc, one transcription and one announce', async () => {
    const { host, b, f } = fakeHost()
    b.put(PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    const s = createLinksStore(host)
    const first = await s.share('ana', { url: URL1, why: '', to: ['ben'], spokenWhy: spoken }, 'app')
    const again = await s.share('ana', { url: URL1, why: '', to: ['ben'], spokenWhy: spoken }, 'app')
    expect(again.link).toEqual(first.link)
    expect(again.earlier).toBeNull()
    expect(Object.keys(f.all('links'))).toHaveLength(1)
    expect(host.transcription!.transcribe).toHaveBeenCalledTimes(1)
    expect(host.announce.shared).toHaveBeenCalledTimes(1)
  })

  it('the same typed shareId twice gives one doc and one announce, on the agent route too', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const first = await s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0001' }, 'app')
    const again = await s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0001' }, 'app')
    expect(again.link.id).toBe(first.link.id)
    await s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0002' }, 'agent')
    await s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0002' }, 'agent')
    expect(Object.keys(f.all('links'))).toHaveLength(2)
    expect(host.announce.shared).toHaveBeenCalledTimes(2)
  })

  it('another member\'s link under that share id is 409, never a takeover', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const first = await s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0001' }, 'app')
    // A different person's id lands elsewhere; force the collision the hash makes near-impossible.
    const theirs = await s.share('ben', { url: URL1, why: WHY, to: ['ana'], shareId: 'share-0001' }, 'app')
    expect(theirs.link.id).not.toBe(first.link.id)
    f.seed('links', { [theirs.link.id]: { ...f.raw('links', theirs.link.id)!, by: 'cy' } })
    expect(await status(s.share('ben', { url: URL1, why: WHY, to: ['ana'], shareId: 'share-0001' }, 'app'))).toBe(409)
    expect(await status(s.share('ana', { url: URL1, why: WHY, shareId: '../bad' }, 'app'))).toBe(400)
  })

  it('a race past the first look still files once', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const [a, b2] = await Promise.all([
      s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0003' }, 'app'),
      s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0003' }, 'app'),
    ])
    expect(a.link.id).toBe(b2.link.id)
    expect(Object.keys(f.all('links'))).toHaveLength(1)
    expect(host.announce.shared).toHaveBeenCalledTimes(1)
  })
})

describe('deleting a link', () => {
  const WHY_PATH = 'p/links-why/why-0009.webm'
  const RID = 'reply-0009'
  // Ana sends Ben a link with a spoken why; Ben answers typed and spoken.
  const setup = async (opts: Parameters<typeof fakeHost>[0] = {}) => {
    const h = fakeHost(opts)
    const s = createLinksStore(h.host)
    h.b.put(WHY_PATH, AUDIO, 'audio/webm', { 'links-by': 'ana' })
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'], spokenWhy: { id: 'why-0009', contentType: 'audio/webm', durationSec: 4, heard: true } }, 'app')
    await s.reply('ben', link.id, { text: 'on it' })
    const replyPath = `p/links-audio/${link.id}/${RID}.webm`
    h.b.put(replyPath, AUDIO, 'audio/webm', { 'links-by': 'ben' })
    await s.fileVoiceReply('ben', link.id, { replyId: RID, contentType: 'audio/webm', durationSec: 5 })
    return { ...h, s, link, replyPath }
  }

  it('lets the sender delete it: the document, the spoken why and every spoken reply go', async () => {
    const { s, f, b, host, link, replyPath } = await setup()
    expect(b.has(WHY_PATH) && b.has(replyPath)).toBe(true)
    await s.remove('ana', link.id)
    expect(f.raw('links', link.id)).toBeUndefined()
    expect(b.has(WHY_PATH)).toBe(false)
    expect(b.has(replyPath)).toBe(false)
    expect(host.announce.deleted).toHaveBeenCalledWith(expect.objectContaining({ id: link.id }), 'ana')
  })

  it('is gone from both people\'s library and from the recipient\'s unseen', async () => {
    const { s, link } = await setup()
    expect((await s.list('ben')).map((l) => l.id)).toEqual([link.id])
    await s.remove('ana', link.id)
    expect(await s.list('ana')).toEqual([])
    expect(await s.list('ben')).toEqual([])
    expect(await status(s.get('ben', link.id))).toBe(404)
  })

  it('answers a recipient 404, the same as a link they cannot read, and leaves everything in place', async () => {
    const { s, f, b, host, link, replyPath } = await setup()
    expect(await status(s.remove('ben', link.id))).toBe(404)
    expect(await message(s.remove('ben', link.id))).toBe(await message(s.remove('cy', link.id)))
    expect(await message(s.remove('ben', link.id))).toBe(await message(s.get('cy', link.id)))
    expect(f.raw('links', link.id)).toBeDefined()
    expect(b.has(WHY_PATH) && b.has(replyPath)).toBe(true)
    expect(host.announce.deleted).not.toHaveBeenCalled()
  })

  it('answers an unknown or empty id 404, and a second delete 404 rather than a fault', async () => {
    const { s, link } = await setup()
    expect(await status(s.remove('ana', 'no-such-link'))).toBe(404)
    expect(await status(s.remove('ana', ''))).toBe(404)
    await s.remove('ana', link.id)
    expect(await status(s.remove('ana', link.id))).toBe(404)
  })

  it('deletes the paths the record names, never one built from the request, and a missing object is fine', async () => {
    const { host, f, b } = fakeHost()
    f.seed('links', {
      odd: {
        by: 'ana', to: ['ben'], url: URL1, key: 'example.com/a', why: WHY, at: '2026-10-01T00:00:00.000Z', preview: null, seenBy: {}, via: 'app',
        spokenWhy: { path: 'elsewhere/the-why.m4a', contentType: 'audio/mp4', durationSec: 4 },
        replies: [{ id: 'gone-0001', by: 'ben', at: 'x', voice: { path: 'elsewhere/never-uploaded.webm', contentType: 'audio/webm', durationSec: 3 } }],
      },
    })
    b.put('elsewhere/the-why.m4a', AUDIO, 'audio/mp4')
    b.put('p/links-why/odd.webm', AUDIO, 'audio/webm')
    await createLinksStore(host).remove('ana', 'odd')
    expect(b.has('elsewhere/the-why.m4a')).toBe(false)
    expect(b.has('p/links-why/odd.webm')).toBe(true)
    expect(host.log).not.toHaveBeenCalled()
  })

  it('logs a recording that fails to go and still deletes the link', async () => {
    const { s, f, host, link } = await setup()
    const file = host.storage!.bucket().file
    vi.spyOn(host.storage!.bucket(), 'file').mockImplementation((p: string) => ({ ...file(p), delete: async () => { throw new Error('storage down') } }) as never)
    await s.remove('ana', link.id)
    expect(f.raw('links', link.id)).toBeUndefined()
    expect(host.log).toHaveBeenCalledWith(expect.stringContaining('deleting a recording failed'), expect.any(Error))
  })

  it('works with no `deleted` hook, and a hook that throws is logged, never answered', async () => {
    const a = await setup()
    delete (a.host.announce as { deleted?: unknown }).deleted
    await expect(a.s.remove('ana', a.link.id)).resolves.toBeUndefined()
    const b2 = await setup()
    vi.mocked(b2.host.announce.deleted!).mockRejectedValueOnce(new Error('push down'))
    await expect(b2.s.remove('ana', b2.link.id)).resolves.toBeUndefined()
    expect(b2.host.log).toHaveBeenCalledWith('announce deleted failed', expect.any(Error))
  })

  it('a later share under the same shareId files fresh, never the deleted one back', async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const first = await s.share('ana', { url: URL1, why: WHY, to: ['ben'], shareId: 'share-0009' }, 'app')
    await s.reply('ben', first.link.id, { text: 'on it' })
    await s.markSeen('ben', first.link.id)
    await s.remove('ana', first.link.id)
    const NEW_WHY = 'a different reason entirely for sending this same page along'
    const again = await s.share('ana', { url: 'https://example.com/b', why: NEW_WHY, to: ['ben'], shareId: 'share-0009' }, 'app')
    expect(again.link).toMatchObject({ why: NEW_WHY, url: 'https://example.com/b', replies: [], seenBy: {} })
    expect(f.raw('links', again.link.id)).toMatchObject({ why: NEW_WHY, replies: [] })
    expect(host.announce.shared).toHaveBeenCalledTimes(2)
  })
})

describe('reactions on a reply', () => {
  const setUpReply = async () => {
    const { host, f } = fakeHost()
    const s = createLinksStore(host)
    const { link } = await s.share('ana', { url: URL1, why: WHY, to: ['ben'] }, 'app')
    const replied = await s.reply('ben', link.id, { text: 'love it' })
    return { host, f, s, id: link.id, replyId: replied.replies[0].id }
  }

  it('keeps a reaction with the reply, from anyone who may read the link, the replier included', async () => {
    const { s, f, id, replyId } = await setUpReply()
    const out = await s.react('ana', id, { replyId, emoji: '❤️', value: true })
    expect(out.replies[0].reactions).toEqual([{ by: 'ana', emoji: '❤️', at: expect.any(String) }])
    await s.react('ben', id, { replyId, emoji: '❤️', value: true })
    const both = await s.react('ben', id, { replyId, emoji: '🦄', value: true })
    expect(both.replies[0].reactions!.map((r) => `${r.by}${r.emoji}`)).toEqual(['ana❤️', 'ben❤️', 'ben🦄'])
    expect((f.raw('links', id) as { replies: { reactions: unknown[] }[] }).replies[0].reactions).toHaveLength(3)
  })

  it('takes one of each emoji per person: a second add changes nothing, and a remove takes only their own', async () => {
    const { s, id, replyId } = await setUpReply()
    await s.react('ana', id, { replyId, emoji: '🔥', value: true })
    await s.react('ben', id, { replyId, emoji: '🔥', value: true })
    const again = await s.react('ana', id, { replyId, emoji: '🔥', value: true })
    expect(again.replies[0].reactions).toHaveLength(2)
    const off = await s.react('ana', id, { replyId, emoji: '🔥', value: false })
    expect(off.replies[0].reactions!.map((r) => r.by)).toEqual(['ben'])
    const offAgain = await s.react('ana', id, { replyId, emoji: '🔥', value: false })
    expect(offAgain.replies[0].reactions!.map((r) => r.by)).toEqual(['ben'])
  })

  it('tells nobody: a reaction is not announced', async () => {
    const { host, s, id, replyId } = await setUpReply()
    vi.mocked(host.announce.replied).mockClear()
    await s.react('ana', id, { replyId, emoji: '🙏', value: true })
    expect(host.announce.replied).not.toHaveBeenCalled()
    expect(host.announce.shared).toHaveBeenCalledTimes(1)
  })

  it('refuses anything but one emoji, a missing value, and an unknown reply, in plain words', async () => {
    const { s, id, replyId } = await setUpReply()
    for (const emoji of ['', 'a', 'love', '❤️❤️', '❤️ ', 5, null, '😀'.repeat(20)]) {
      expect(await status(s.react('ana', id, { replyId, emoji: emoji as string, value: true }))).toBe(400)
    }
    expect(await message(s.react('ana', id, { replyId, emoji: 'love', value: true }))).toBe('Pick one emoji.')
    expect(await status(s.react('ana', id, { replyId, emoji: '❤️', value: 'yes' as unknown as boolean }))).toBe(400)
    expect(await status(s.react('ana', id, { replyId: 'nope-nope-nope', emoji: '❤️', value: true }))).toBe(404)
    expect(await message(s.react('ana', id, { replyId: 'nope-nope-nope', emoji: '❤️', value: true }))).toBe('That reply is not here any more.')
    expect(await status(s.react('ana', id, null as never))).toBe(400)
  })

  it('takes flags, skin tones and joined emoji', async () => {
    const { s, id, replyId } = await setUpReply()
    for (const emoji of ['🇺🇸', '👍🏽', '👩‍💻', '1️⃣']) await s.react('ana', id, { replyId, emoji, value: true })
    expect((await s.get('ana', id)).replies[0].reactions).toHaveLength(4)
  })

  it('answers someone who may not read the link exactly as a missing link, and writes nothing', async () => {
    const { s, f, id, replyId } = await setUpReply()
    expect(await status(s.react('cy', id, { replyId, emoji: '❤️', value: true }))).toBe(404)
    expect(await status(s.react('ana', 'not-a-link', { replyId, emoji: '❤️', value: true }))).toBe(404)
    expect((f.raw('links', id) as { replies: { reactions?: unknown }[] }).replies[0].reactions).toBeUndefined()
  })
})
