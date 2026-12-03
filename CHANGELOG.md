# Changelog

## 0.2.0

- **Every reply takes emoji reactions.** Under each reply, `LinkDetail` shows the emoji people have
  used, each with its count, and "React to this reply", which opens the six quick picks (❤️ 😂 🥹
  😮 🔥 🙏), any emoji already used there, and a + for any other emoji from the phone's keyboard.
  Tapping your own emoji takes it back. The row is Cowitness's own `EmojiReactions`, so it looks
  and behaves as Cofounders' Discussion does. A tap is drawn at once and replaced by what the
  server keeps; a refusal puts it back and shows the server's words.
- **Kept on the reply, through the replies route an app already mounts.** `POST
  <api>/[id]/replies` with `{ reaction: { replyId, emoji, value } }` adds (`true`) or takes back
  (`false`) the person's emoji and answers the link. Anyone who may read the link may react, the
  replier included; nobody is told. The server checks it with Cowitness's `isSingleEmoji` and
  `setEmojiReaction`: one emoji (flags, skin tones and joined emoji included, 32 characters at
  most), one of each per person per reply. Anything else is 400 "Pick one emoji."; a reply the
  link does not hold is 404 "That reply is not here any more."; someone who may not read the link
  gets 404 as for a missing link. New store method `react`, new type `ReplyReaction`, and
  `Reply.reactions?: { by, emoji, at }[]`, absent until someone reacts.
- **Peer `@supersuit/cowitness` is now `^0.3.9`** (was `^0.2.0`), the first version with
  `isSingleEmoji`, the any-emoji pick and `EmojiReactions`' `anyEmoji`.

No new route file. An app upgrades the package (and Cowitness to 0.3.9 or later, if it is older);
its existing replies route takes reactions as it is.

## 0.1.1

- **A sender can delete a link.** `DELETE <api>/[id]` (`handlers.link.DELETE`) removes the link for
  everyone it went to, from both people's library and unseen count, together with its spoken why and
  every spoken reply, using the paths the record names. Only the sender may: a recipient gets 404,
  the same answer as a link they cannot read, so whether it exists never leaks. A second delete is
  404, never a fault, and a later share under the same `shareId` files a new link rather than
  bringing the deleted one back. With the new client config flag `allowDelete: true`, `LinkDetail`
  shows the sender Delete, asks "Delete this link for both of you?" (Delete, Keep), and goes back to
  the library once it is gone; a refusal shows the server's words.
- **Off until the app says so.** `allowDelete` defaults to false, and with it off no Delete is
  drawn, so updating the package alone never shows a button the app's route would answer with 405.
- **The phone lets go too.** After a delete, the screen forgets whatever this phone still holds for
  that link: replies waiting to send, and the spoken why it was shared with. None of it is resent, so
  a held spoken why can never file the deleted share again under its `shareId`.
- **Optional `announce.deleted(link, by)`** on the host. Leave it out and nobody is told.

Nothing existing changes. To offer delete, an app makes two changes together: `export const { GET,
DELETE } = handlers.link` in its `<api>/[id]/route.ts`, and `allowDelete: true` in its
`LinksProvider` config. An app that does neither keeps working exactly as before, with no delete.

## 0.1.0

First release. Annotated Links lets the people in a Next.js app share a link only with a reason:
the person it is sent to reads the why first, the link is marked seen when they open it, and they
can reply typed or spoken.

- **The why rule.** A typed why of at least eight words (an app can set its own minimum), or a voice
  note of at least three seconds in which speech was heard. The link itself and bare punctuation
  never count as words, and the screen counts against the link exactly as the server keeps it. A
  voice note the app's transcriber heard nothing in cannot stand in for a short typed why. The rule
  is enforced on the server, and the Share button follows it exactly.
- **Screens.** `LinksHome` (what is waiting for you, then everything shared, searchable and
  narrowed by sender), `ShareLink` (with a live preview, and `?url=` to open it with a link already
  in it), and `LinkDetail` (the why in large type, a YouTube video playing from its timestamp, a
  page card, the replies). Every colour and face comes from the app's theme. `LinksProvider` is
  React context and the only source of who is looking (`config.me`), so two providers never bleed
  into each other.
- **Voice.** One switch, `voice`, for the spoken why and spoken replies. Recordings are held
  on the phone from their first second and resent until the server has them, upload straight to
  storage on a signed, stamped PUT, and are transcribed when the app supplies a transcriber.
- **Sharing once.** A share carries a `shareId`, so a retry after a lost answer files one link and
  tells nobody twice.
- **An agent route.** A plugin or a CLI can share on a person's behalf with a key the app checks,
  under the same why minimum, and never with a spoken why.
- **Previews that cannot hurt you.** The default fetcher refuses private addresses before it fetches
  and again at connect time, follows at most three redirects, times out, caps what it reads, and
  never throws. A preview that fails never stops a share.
- **Three entries.** The plain rules (`.`), the store, handlers and fetcher (`./server`, server
  only), and the provider and screens (`./client`).

Needs Node 20.18.1 or later (the floor of `undici` 7), React 19, Next.js 16.3.4 or later, `firebase-admin` 13 on the server, and
`@supersuit/cowitness` 0.2 for its recording primitives.
