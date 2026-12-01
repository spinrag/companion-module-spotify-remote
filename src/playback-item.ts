import type { SpotifyTrackInfo } from './state.js'

/** The item Spotify reports as playing: a track, or a podcast episode when episodes are requested */
export type PlaybackItem = SpotifyApi.TrackObjectFull | SpotifyApi.EpisodeObject

/**
 * Describe the playing item for the track variables.
 * For a podcast episode, the show name stands in for both artist and album, and the episode's
 * own artwork is used (falling back to the show's).
 */
export function describePlaybackItem(item: PlaybackItem): SpotifyTrackInfo {
	if (item.type === 'episode') {
		const images = item.images?.length ? item.images : (item.show?.images ?? [])
		return {
			durationMs: item.duration_ms,
			name: item.name,
			artistName: item.show?.name ?? null,
			albumName: item.show?.name ?? null,
			albumImageUrl: images.length > 0 ? images[0].url : null,
		}
	}

	return {
		durationMs: item.duration_ms,
		name: item.name,
		artistName: item.artists.map((a) => a.name).join(', '),
		albumName: item.album.name,
		albumImageUrl: item.album.images.length > 0 ? item.album.images[0].url : null,
	}
}
