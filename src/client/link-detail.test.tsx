import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { screen, fireEvent, act, waitFor } from '@testing-library/react'

const { replace } = vi.hoisted(() => ({ replace: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }) }))
vi.mock('./voice-recorder.js', () => ({
  VoiceRecorder: ({ onRecorded }: { onRecorded(r: { blob: Blob; durationSec: number; id: string; heard: boolean }): void }) => (
    <button type="button" onClick={() => onRecorded({ blob: new Blob(['ab'], { type: 'audio/webm;codecs=opus' }), durationSec: 6, id: 'r-reply-0001', heard: true })}>Record reply</button>
  ),
}))
vi.mock('./vault.js', async (orig) => {
  const { memoryVault } = await import('@supersuit/cowitness/client')
  const v = memoryVault()
  return { ...(await orig<typeof import('./vault.js')>()), linksVault: () => v }
})

import { StrictMode } from 'react'
import { LinkDetail } from './link-detail.js'
import { linksVault } from './vault.js'
import { sendHeldReplies } from './reply-send.js'
import { sendHeldWhys } from './why-send.js'
import { bodyOf, callsTo, link, setUp, stubFetch, render } from '../../test/support/links-client.js'

beforeEach(() => { setUp(); replace.mockClear() })
afterEach(async () => {
  vi.unstubAllGlobals()
  for (const r of await linksVault().all()) await linksVault().delete(r.id)
})

describe('LinkDetail', () => {
  it('puts the why above the link card, in the heading face', () => {
    stubFetch()
    render(<LinkDetail link={link()} />)
    const why = screen.getByText('this is exactly the onboarding problem we keep hitting')
    const card = screen.getByRole('link', { name: /A post/ })
    expect(why.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('plays a spoken why from the why address, with its words beneath', () => {
    stubFetch()
    setUp({ me: 'bo' })
    const { container } = render(<LinkDetail link={link({ why: '', spokenWhy: { path: 'p', contentType: 'audio/mp4', durationSec: 9, words: 'the part at fourteen minutes' } })} />)
    expect(container.querySelector('audio')).toHaveAttribute('src', '/api/links/l1/replies/why/audio')
    expect(screen.getByText('the part at fourteen minutes')).toBeInTheDocument()
  })

  it('draws on the theme\'s paper', () => {
    setUp({}, { paper: 'rgb(1, 2, 3)' })
    stubFetch()
    const { container } = render(<LinkDetail link={link()} />)
    expect(container.querySelector('article')).toHaveStyle({ backgroundColor: 'rgb(1, 2, 3)' })
  })

  it('shows the sender "Seen" once a recipient opened it, and nothing before', () => {
    stubFetch()
    const { rerender } = render(<LinkDetail link={link()} />)
    expect(screen.queryByText('Seen')).toBeNull()
    rerender(<LinkDetail key="2" link={link({ seenBy: { bo: '2026-09-03T13:00:00.000Z' } })} />)
    expect(screen.getByText('Seen')).toBeInTheDocument()
  })

  it('does not show "Seen" to the recipient', () => {
    stubFetch()
    setUp({ me: 'bo' })
    render(<LinkDetail link={link({ seenBy: { bo: '2026-09-03T13:00:00.000Z' } })} />)
    expect(screen.queryByText('Seen')).toBeNull()
  })

  it('marks it seen once when a recipient opens it, even under StrictMode', async () => {
    const f = stubFetch((url) => (url === '/api/links/l1/seen' ? Response.json(link({ seenBy: { bo: 'x' } })) : undefined))
    setUp({ me: 'bo' })
    render(<StrictMode><LinkDetail link={link()} /></StrictMode>)
    await waitFor(() => expect(callsTo(f, '/api/links/l1/seen')).toHaveLength(1))
  })

  it('never marks it seen for the sender', async () => {
    const f = stubFetch()
    render(<LinkDetail link={link()} />)
    await act(async () => {})
    expect(callsTo(f, '/api/links/l1/seen')).toHaveLength(0)
  })

  it('sends a typed reply and adds it to the thread', async () => {
    const f = stubFetch((url, init) => url === '/api/links/l1/replies'
      ? Response.json(link({ replies: [{ id: 'x1', by: 'ada', at: '2026-09-03T14:00:00.000Z', text: bodyOf(init).text }] }))
      : undefined)
    render(<LinkDetail link={link()} />)
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'watching it tonight' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(await screen.findByText('watching it tonight')).toBeInTheDocument()
    expect(bodyOf(callsTo(f, '/api/links/l1/replies')[0][1])).toEqual({ text: 'watching it tonight' })
    expect(screen.getByLabelText('Reply')).toHaveValue('')
  })

  it('keeps a typed reply in the box and says why when the send fails', async () => {
    stubFetch((url) => (url === '/api/links/l1/replies' ? Response.json({ error: 'that link is gone' }, { status: 404 }) : undefined))
    render(<LinkDetail link={link()} />)
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'watching it tonight' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send' })) })
    expect(await screen.findByText('that link is gone')).toBeInTheDocument()
    expect(screen.getByLabelText('Reply')).toHaveValue('watching it tonight')
  })

  it('sends a spoken reply through its ticket and lets go of the held copy once filed', async () => {
    const f = stubFetch((url, init) => {
      if (url === '/api/links/l1/reply-upload-url') return Response.json({ uploaded: true })
      if (url === '/api/links/l1/replies') return Response.json(link({ replies: [{ id: bodyOf(init).replyId, by: 'ada', at: '2026-09-03T14:00:00.000Z', voice: { path: 'p', contentType: 'audio/webm', durationSec: 6 } }] }))
      return undefined
    })
    render(<LinkDetail link={link()} />)
    await act(async () => {})
    // The recorder held it under the link's key as it recorded; the stand-in does what the real one does.
    await linksVault().put({ id: 'r-reply-0001', noteId: 'link:l1', mimeType: 'audio/webm', createdAt: '', durationSec: 6, stopped: true, chunks: [new Blob(['ab'])] })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record reply' })) })
    await waitFor(() => expect(callsTo(f, '/api/links/l1/replies')).toHaveLength(1))
    expect(bodyOf(callsTo(f, '/api/links/l1/replies')[0][1])).toEqual({ replyId: 'r-reply-0001', contentType: 'audio/webm', durationSec: 6 })
    await waitFor(async () => expect(await linksVault().get('r-reply-0001')).toBeUndefined())
    expect(document.querySelector('audio[src="/api/links/l1/replies/r-reply-0001/audio"]')).not.toBeNull()
  })

  it('lets go of a spoken reply refused for good, and keeps one that merely failed', async () => {
    let status = 404
    stubFetch((url) => (url === '/api/links/l1/reply-upload-url' ? Response.json({ error: status === 404 ? 'that link is gone' : 'down' }, { status }) : undefined))
    render(<LinkDetail link={link()} />)
    await act(async () => {})
    const hold = () => linksVault().put({ id: 'r-reply-0001', noteId: 'link:l1', mimeType: 'audio/webm', createdAt: '', durationSec: 6, stopped: true, chunks: [new Blob(['ab'])] })
    await hold()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record reply' })) })
    expect(await screen.findByText('that link is gone')).toBeInTheDocument()
    expect(await linksVault().get('r-reply-0001')).toBeUndefined()
    status = 503
    await hold()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record reply' })) })
    expect(await screen.findByText(/kept on this phone/)).toBeInTheDocument()
    expect(await linksVault().get('r-reply-0001')).toBeDefined()
  })

  it('resends a reply held from an earlier visit when the page opens', async () => {
    await linksVault().put({ id: 'r-held-00001', noteId: 'link:l1', mimeType: 'audio/mp4', createdAt: '', durationSec: 5, stopped: true, chunks: [new Blob(['ab'])] })
    const f = stubFetch((url, init) => {
      if (url === '/api/links/l1/reply-upload-url') return Response.json({ uploaded: true })
      if (url === '/api/links/l1/replies') return Response.json(link({ replies: [{ id: bodyOf(init).replyId, by: 'ada', at: 'x', voice: { path: 'p', contentType: 'audio/mp4', durationSec: 5 } }] }))
      return undefined
    })
    render(<LinkDetail link={link()} />)
    await waitFor(() => expect(callsTo(f, '/api/links/l1/replies')).toHaveLength(1))
    await waitFor(async () => expect(await linksVault().get('r-held-00001')).toBeUndefined())
  })

  it('names who replied, and shows a reply\'s missing words with Try again', async () => {
    const f = stubFetch((url) => url === '/api/links/l1/replies/v1/transcribe'
      ? Response.json(link({ replies: [{ id: 'v1', by: 'bo', at: 'x', voice: { path: 'p', contentType: 'audio/mp4', durationSec: 5, words: 'got it now' } }] }))
      : undefined)
    render(<LinkDetail link={link({ replies: [{ id: 'v1', by: 'bo', at: '2026-09-03T14:00:00.000Z', voice: { path: 'p', contentType: 'audio/mp4', durationSec: 5, wordsError: 'the recording could not be made out' } }] })} />)
    expect(screen.getByText('Bo')).toBeInTheDocument()
    expect(screen.getByText(/the recording could not be made out/)).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(await screen.findByText('got it now')).toBeInTheDocument()
    expect(callsTo(f, '/api/links/l1/replies/v1/transcribe')).toHaveLength(1)
  })
})

describe('LinkDetail: deleting', () => {
  beforeEach(() => setUp({ allowDelete: true }))

  it('shows no Delete to anyone unless the app turned allowDelete on', () => {
    stubFetch()
    setUp()
    const { unmount } = render(<LinkDetail link={link()} />)
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    unmount()
    setUp({ allowDelete: false })
    render(<LinkDetail link={link()} />)
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
  })

  it('offers Delete to the sender and never to a recipient', () => {
    stubFetch()
    const { unmount } = render(<LinkDetail link={link()} />)
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    unmount()
    setUp({ me: 'bo', allowDelete: true })
    render(<LinkDetail link={link()} />)
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull()
    expect(screen.queryByText(/Delete this link/)).toBeNull()
  })

  it('asks first, and Keep deletes nothing', async () => {
    const f = stubFetch()
    render(<LinkDetail link={link()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete this link for both of you?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Keep' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(screen.queryByText('Delete this link for both of you?')).toBeNull()
    await act(async () => {})
    expect(callsTo(f, '/api/links/l1', 'DELETE')).toHaveLength(0)
  })

  it('deletes on the second tap and goes back to the library', async () => {
    const f = stubFetch((url, init) => (url === '/api/links/l1' && init?.method === 'DELETE' ? new Response(null, { status: 204 }) : undefined))
    render(<LinkDetail link={link()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })) })
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/links'))
    expect(callsTo(f, '/api/links/l1', 'DELETE')).toHaveLength(1)
  })

  it('shows the server\'s words when the delete is refused, and stays', async () => {
    stubFetch((url, init) => (url === '/api/links/l1' && init?.method === 'DELETE' ? Response.json({ error: 'link not found' }, { status: 404 }) : undefined))
    render(<LinkDetail link={link()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })) })
    expect(await screen.findByRole('alert')).toHaveTextContent('link not found')
    expect(replace).not.toHaveBeenCalled()
  })

  it('says everyone when it went to more than one person', () => {
    stubFetch()
    render(<LinkDetail link={link({ to: ['bo', 'cy'] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete this link for everyone you sent it to?')).toBeInTheDocument()
  })

  it('lets go of what this phone holds for the deleted link, so none of it is sent again', async () => {
    const held = (id: string, noteId: string, meta?: object) => linksVault().put({
      id, noteId, mimeType: 'audio/webm', createdAt: new Date().toISOString(), durationSec: 5, stopped: true, chunks: [new Blob(['ab'])], ...(meta ? { meta } : {}),
    })
    const deleted = link({ spokenWhy: { path: 'p/links-why/why-rec-0001.webm', contentType: 'audio/webm', durationSec: 5 } })
    // Answer nothing until the delete, so the page's own resend on open leaves the vault as it is.
    stubFetch((url, init) => (url === '/api/links/l1' && init?.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ error: 'down' }, { status: 503 })))
    render(<LinkDetail link={deleted} />)
    await act(async () => {})
    await held('r-reply-held-01', 'link:l1')
    await held('why-rec-0001', 'link-why:draft-0001', { submitted: true, url: 'https://example.com/post', why: '', heard: true })
    await held('r-reply-other-1', 'link:l2')
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Delete' })) })
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/links'))
    expect(await linksVault().get('r-reply-held-01')).toBeUndefined()
    expect(await linksVault().get('why-rec-0001')).toBeUndefined()
    expect(await linksVault().get('r-reply-other-1')).toBeDefined()
    // What the next visit would resend: only the other link's reply, and no share at all.
    const replies = vi.fn(async (linkId: string) => link({ id: linkId }))
    const shares = vi.fn(async () => ({ link: link(), earlier: null }))
    await sendHeldReplies(linksVault(), replies)
    await sendHeldWhys(linksVault(), shares)
    expect(replies.mock.calls.map((c) => c[0])).toEqual(['l2'])
    expect(shares).not.toHaveBeenCalled()
  })
})

describe('LinkDetail reactions', () => {
  const R = (over: Record<string, unknown> = {}) => ({ id: 'r1', by: 'bo', at: '2026-09-03T14:00:00.000Z', text: 'so true', ...over })
  const reactionCalls = (f: ReturnType<typeof stubFetch>) =>
    callsTo(f, '/api/links/l1/replies').map(([, i]) => bodyOf(i)).filter((b) => 'reaction' in b)

  it('draws each emoji on a reply with its count, and offers to react', () => {
    stubFetch()
    render(<LinkDetail link={link({ replies: [R({ reactions: [
      { by: 'ada', emoji: '❤️', at: 'x' }, { by: 'bo', emoji: '❤️', at: 'x' }, { by: 'bo', emoji: '🦄', at: 'x' },
    ] })] })} />)
    const heart = screen.getByRole('button', { name: /❤️ · Ada, Bo/ })
    expect(heart).toHaveTextContent('❤️2')
    expect(heart).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /🦄 · Bo/ })).toHaveAttribute('aria-pressed', 'false')
    expect(screen.queryByRole('button', { name: 'Add 😂' })).toBeNull()
    expect(screen.getByRole('button', { name: 'React to this reply' })).toBeInTheDocument()
  })

  it('opens the six quick picks then any emoji, and draws a pick before the server answers', async () => {
    let answer!: (r: Response) => void
    const f = stubFetch((url, init) => (url === '/api/links/l1/replies' && 'reaction' in bodyOf(init) ? new Promise<Response>((res) => { answer = res }) : undefined))
    render(<LinkDetail link={link({ replies: [R()] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'React to this reply' }))
    const picks = screen.getAllByRole('button', { name: /^Add (?!any)/ }).map((b) => b.textContent)
    expect(picks).toEqual(['❤️', '😂', '🥹', '😮', '🔥', '🙏'])
    expect(screen.getByRole('button', { name: 'Add any emoji' })).toBeInTheDocument()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 😂' })) })
    expect(reactionCalls(f)).toEqual([{ reaction: { replyId: 'r1', emoji: '😂', value: true } }])
    expect(screen.getByRole('button', { name: /😂 · Ada/ })).toHaveTextContent('😂1')
    await act(async () => { answer(Response.json(link({ replies: [R({ reactions: [{ by: 'ada', emoji: '😂', at: 'y' }] })] }))) })
    expect(screen.getByRole('button', { name: /😂 · Ada/ })).toHaveTextContent('😂1')
  })

  it('takes back your own emoji on a tap, and leaves other people\'s', async () => {
    const f = stubFetch((url, init) => (url === '/api/links/l1/replies' && 'reaction' in bodyOf(init)
      ? Response.json(link({ replies: [R({ reactions: [{ by: 'bo', emoji: '❤️', at: 'x' }] })] }))
      : undefined))
    render(<LinkDetail link={link({ replies: [R({ reactions: [{ by: 'ada', emoji: '❤️', at: 'x' }, { by: 'bo', emoji: '❤️', at: 'x' }] })] })} />)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /❤️ · Ada, Bo/ })) })
    expect(reactionCalls(f)).toEqual([{ reaction: { replyId: 'r1', emoji: '❤️', value: false } }])
    const heart = screen.getByRole('button', { name: /❤️ · Bo/ })
    expect(heart).toHaveTextContent('❤️1')
    expect(heart).toHaveAttribute('aria-pressed', 'false')
  })

  it('takes any emoji typed into the free pick', async () => {
    const f = stubFetch((url, init) => (url === '/api/links/l1/replies' && 'reaction' in bodyOf(init)
      ? Response.json(link({ replies: [R({ reactions: [{ by: 'ada', emoji: '🦄', at: 'x' }] })] }))
      : undefined))
    render(<LinkDetail link={link({ replies: [R()] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'React to this reply' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add any emoji' }))
    await act(async () => { fireEvent.change(screen.getByRole('textbox', { name: 'Pick any emoji' }), { target: { value: '🦄' } }) })
    expect(reactionCalls(f)).toEqual([{ reaction: { replyId: 'r1', emoji: '🦄', value: true } }])
    expect(screen.getByRole('button', { name: /🦄 · Ada/ })).toBeInTheDocument()
  })

  it('puts it back as it was and says why when the server refuses', async () => {
    stubFetch((url, init) => (url === '/api/links/l1/replies' && 'reaction' in bodyOf(init)
      ? Response.json({ error: 'That reply is not here any more.' }, { status: 404 })
      : undefined))
    render(<LinkDetail link={link({ replies: [R()] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'React to this reply' }))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add 🔥' })) })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That reply is not here any more.'))
    expect(screen.queryByRole('button', { name: /🔥 · Ada/ })).toBeNull()
  })
})
