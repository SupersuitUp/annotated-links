'use client'

import { useState } from 'react'
import { EmojiReactions } from '@supersuit/cowitness/client'
import type { ReplyReaction } from '../types.js'
import { useLinks } from './context.js'

// The emoji under one reply, drawn with Cowitness's own reaction row so it looks and behaves as
// every other conversation in the app does. Closed, it shows only the emoji people have used, each
// with its count (tap your own to take it back, tap another's to add yours), and a "React to this
// reply" control. Open, it shows the six quick picks, any emoji already used here, and a + for any
// other emoji from the phone's own keyboard; a pick closes it again.
export function ReplyReactions({ reactions, onToggle }: {
  reactions: ReplyReaction[]; onToggle(emoji: string, value: boolean): void
}) {
  const { me, config, theme: t } = useLinks()
  const [open, setOpen] = useState(false)
  const shared = { me, names: config.names, marks: reactions, accent: t.primary, hairline: t.hairline, style: { color: t.ink } }

  if (open) {
    return <EmojiReactions {...shared} anyEmoji onToggle={(emoji, value) => { setOpen(false); onToggle(emoji, value) }} />
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {reactions.length > 0 && <EmojiReactions {...shared} existingOnly onToggle={onToggle} />}
      <button type="button" onClick={() => setOpen(true)} className="min-h-11 px-2 text-sm" style={{ color: t.mute }}>
        React to this reply
      </button>
    </div>
  )
}
