// What a comment or check-in reply says: the words, any Loom link as a player,
// and any voice / video / screen recording (Update 240).
import ReplyMedia from '../lib/ReplyMedia'
import { asList, isMediaLabel } from '../lib/checkinMedia'
import { loomIds, withoutLoom } from '../lib/loom'

export default function CommentBody({ text, media }) {
  const clips = asList(media)
  // "🎥 Video reply" is only a stand-in for the clip, so don't print both
  const words = clips.length && isMediaLabel(text) ? '' : withoutLoom(text)
  return (
    <>
      {words && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{words}</div>}
      {loomIds(text).map(id => (
        <iframe key={id} title="Loom video" src={`https://www.loom.com/embed/${id}`} allowFullScreen
          style={{ display: 'block', width: '100%', maxWidth: 720, aspectRatio: '16 / 9', border: 'none', borderRadius: 8, marginTop: words ? 8 : 0 }} />
      ))}
      <ReplyMedia items={clips} />
    </>
  )
}
