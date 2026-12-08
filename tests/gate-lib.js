// Decides whether audio in a loops folder is derived from ACE Music. The manifest's own "source" label is not trusted:
// provenance entries that carry a song id, a track or a source window mean ACE-derived audio whatever the label says.
export function isAceDerived(manifest, provenance) {
  if (manifest?.source === 'ace') return true;
  const entries = Array.isArray(provenance?.entries) ? provenance.entries : [];
  return entries.some((e) => e && (e.song_id != null || e.track != null || e.source_window != null || e.source === 'ace'));
}
