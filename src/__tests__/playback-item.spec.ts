import { describe, expect, it } from 'vitest'
import { describePlaybackItem, PlaybackItem } from '../playback-item.js'

const image = (url: string) => ({ url, height: 640, width: 640 })

function track(overrides: Record<string, unknown> = {}): PlaybackItem {
	return {
		type: 'track',
		name: 'Song',
		duration_ms: 180000,
		artists: [{ name: 'Artist One' }, { name: 'Artist Two' }],
		album: { name: 'Album', images: [image('https://example.com/album.jpg')] },
		...overrides,
	} as unknown as PlaybackItem
}

function episode(overrides: Record<string, unknown> = {}): PlaybackItem {
	return {
		type: 'episode',
		name: 'Episode 12',
		duration_ms: 1800000,
		images: [image('https://example.com/episode.jpg')],
		show: { name: 'The Show', publisher: 'Publisher', images: [image('https://example.com/show.jpg')] },
		...overrides,
	} as unknown as PlaybackItem
}

describe('describePlaybackItem', () => {
	it('describes a track', () => {
		expect(describePlaybackItem(track())).toEqual({
			durationMs: 180000,
			name: 'Song',
			artistName: 'Artist One, Artist Two',
			albumName: 'Album',
			albumImageUrl: 'https://example.com/album.jpg',
		})
	})

	it('has no image for a track whose album has none', () => {
		expect(describePlaybackItem(track({ album: { name: 'Album', images: [] } })).albumImageUrl).toBeNull()
	})

	it('describes a podcast episode using the show name', () => {
		expect(describePlaybackItem(episode())).toEqual({
			durationMs: 1800000,
			name: 'Episode 12',
			artistName: 'The Show',
			albumName: 'The Show',
			albumImageUrl: 'https://example.com/episode.jpg',
		})
	})

	it("falls back to the show's artwork when the episode has none", () => {
		expect(describePlaybackItem(episode({ images: [] })).albumImageUrl).toBe('https://example.com/show.jpg')
	})

	it('has no image when neither the episode nor the show has one', () => {
		const item = episode({ images: [], show: { name: 'The Show', images: [] } })
		expect(describePlaybackItem(item).albumImageUrl).toBeNull()
	})
})
