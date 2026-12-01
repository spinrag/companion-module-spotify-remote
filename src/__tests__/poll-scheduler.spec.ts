import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
	BACKOFF_MAX_MS,
	BACKOFF_MIN_MS,
	formatDelay,
	parseRetryAfter,
	PollOutcome,
	PollScheduler,
	QUICK_POLL_MS,
	rateLimitStatusMessage,
} from '../poll-scheduler.js'

const ACTIVE_MS = 3000
const IDLE_MS = 60000

function createScheduler(outcomes: Array<PollOutcome | (() => Promise<PollOutcome>)> = []) {
	const poll = vi.fn(async (): Promise<PollOutcome> => {
		const next = outcomes.shift() ?? 'active'
		return typeof next === 'function' ? next() : next
	})
	const onRateLimited = vi.fn()
	const scheduler = new PollScheduler({
		poll,
		getIntervals: () => ({ activeMs: ACTIVE_MS, idleMs: IDLE_MS }),
		onRateLimited,
	})
	return { scheduler, poll, onRateLimited, outcomes }
}

describe('PollScheduler', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	it('polls quickly after start, then at the active interval while playing', async () => {
		const { scheduler, poll } = createScheduler()
		scheduler.start()

		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(ACTIVE_MS - 1)
		expect(poll).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(poll).toHaveBeenCalledTimes(2)

		scheduler.stop()
	})

	it('switches to the idle interval when idle, and back when playing again', async () => {
		const { scheduler, poll, outcomes } = createScheduler(['idle'])
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(ACTIVE_MS * 5)
		expect(poll).toHaveBeenCalledTimes(1)
		outcomes.push('active')
		await vi.advanceTimersByTimeAsync(IDLE_MS - ACTIVE_MS * 5)
		expect(poll).toHaveBeenCalledTimes(2)

		await vi.advanceTimersByTimeAsync(ACTIVE_MS)
		expect(poll).toHaveBeenCalledTimes(3)

		scheduler.stop()
	})

	it('polls about a second after an action, even when idle', async () => {
		const { scheduler, poll } = createScheduler(['idle', 'idle'])
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(5000)
		scheduler.requestQuickPoll()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(2)

		// Back to the idle interval afterwards
		await vi.advanceTimersByTimeAsync(IDLE_MS - 1)
		expect(poll).toHaveBeenCalledTimes(2)
		await vi.advanceTimersByTimeAsync(1)
		expect(poll).toHaveBeenCalledTimes(3)

		scheduler.stop()
	})

	it('never runs two polls at once, and follows a slow poll with one quick poll', async () => {
		let release: () => void = () => undefined
		let concurrent = 0
		let maxConcurrent = 0
		const slowPoll = async (): Promise<PollOutcome> => {
			concurrent++
			maxConcurrent = Math.max(maxConcurrent, concurrent)
			await new Promise<void>((resolve) => (release = resolve))
			concurrent--
			return 'idle'
		}
		const { scheduler, poll } = createScheduler([slowPoll, 'idle'])
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)

		// Several actions while the poll is in flight
		scheduler.requestQuickPoll()
		scheduler.requestQuickPoll()
		scheduler.requestQuickPoll()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS * 5)
		expect(poll).toHaveBeenCalledTimes(1)

		release()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(2)
		expect(maxConcurrent).toBe(1)

		// Then just the idle interval
		await vi.advanceTimersByTimeAsync(IDLE_MS - 1)
		expect(poll).toHaveBeenCalledTimes(2)

		scheduler.stop()
	})

	it('does not add a poll when restarted', async () => {
		const { scheduler, poll } = createScheduler()
		scheduler.start()
		scheduler.start()
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)
		scheduler.stop()
	})

	it('waits for Retry-After on a 429 and ignores actions meanwhile', async () => {
		const { scheduler, poll, onRateLimited } = createScheduler([
			async () => {
				scheduler.reportRateLimit(120_000)
				return 'idle'
			},
		])
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)
		expect(onRateLimited).toHaveBeenCalledTimes(1)
		expect(onRateLimited).toHaveBeenCalledWith(120_000)
		expect(scheduler.isRateLimited).toBe(true)

		scheduler.requestQuickPoll()
		await vi.advanceTimersByTimeAsync(120_000 - 1)
		expect(poll).toHaveBeenCalledTimes(1)

		await vi.advanceTimersByTimeAsync(1)
		expect(poll).toHaveBeenCalledTimes(2)
		expect(scheduler.isRateLimited).toBe(false)
		expect(onRateLimited).toHaveBeenCalledTimes(1)

		scheduler.stop()
	})

	it('backs off exponentially from 30 s to 15 min without Retry-After, and resets on success', async () => {
		let limited = true
		const { scheduler, poll, onRateLimited } = createScheduler()
		poll.mockImplementation(async () => {
			if (limited) scheduler.reportRateLimit(undefined)
			return 'active'
		})
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)

		const expected = [30, 60, 120, 240, 480, 900, 900].map((s) => s * 1000)
		for (const delay of expected) {
			expect(onRateLimited).toHaveBeenLastCalledWith(delay)
			const calls = poll.mock.calls.length
			await vi.advanceTimersByTimeAsync(delay - 1)
			expect(poll.mock.calls.length).toBe(calls)
			await vi.advanceTimersByTimeAsync(1)
			expect(poll.mock.calls.length).toBe(calls + 1)
		}
		expect(BACKOFF_MIN_MS).toBe(30_000)
		expect(BACKOFF_MAX_MS).toBe(900_000)

		// A good poll ends the back-off and resets it
		limited = false
		await vi.advanceTimersByTimeAsync(900_000)
		expect(scheduler.isRateLimited).toBe(false)
		limited = true
		await vi.advanceTimersByTimeAsync(ACTIVE_MS)
		expect(onRateLimited).toHaveBeenLastCalledWith(30_000)

		scheduler.stop()
	})

	it('pauses polling on a 429 from an action, without polling early', async () => {
		const { scheduler, poll, onRateLimited } = createScheduler()
		scheduler.start()
		await vi.advanceTimersByTimeAsync(QUICK_POLL_MS)
		expect(poll).toHaveBeenCalledTimes(1)

		scheduler.reportRateLimit(10_000)
		scheduler.requestQuickPoll()
		expect(onRateLimited).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(10_000 - 1)
		expect(poll).toHaveBeenCalledTimes(1)
		await vi.advanceTimersByTimeAsync(1)
		expect(poll).toHaveBeenCalledTimes(2)

		scheduler.stop()
	})

	it('keeps an active back-off across a restart', async () => {
		const { scheduler, poll } = createScheduler()
		scheduler.start()
		scheduler.reportRateLimit(60_000)
		scheduler.stop()
		scheduler.start()
		await vi.advanceTimersByTimeAsync(60_000 - 1)
		expect(poll).toHaveBeenCalledTimes(0)
		await vi.advanceTimersByTimeAsync(1)
		expect(poll).toHaveBeenCalledTimes(1)
		scheduler.stop()
	})

	it('does not poll after stop', async () => {
		const { scheduler, poll } = createScheduler()
		scheduler.start()
		scheduler.stop()
		scheduler.requestQuickPoll()
		await vi.advanceTimersByTimeAsync(IDLE_MS * 2)
		expect(poll).not.toHaveBeenCalled()
	})
})

describe('parseRetryAfter', () => {
	it('parses seconds', () => {
		expect(parseRetryAfter('30')).toBe(30_000)
		expect(parseRetryAfter(['5'])).toBe(5_000)
		expect(parseRetryAfter(0)).toBe(0)
	})

	it('parses an HTTP date', () => {
		const now = Date.parse('2026-01-01T00:00:00Z')
		expect(parseRetryAfter('Thu, 01 Jan 2026 00:01:00 GMT', now)).toBe(60_000)
	})

	it('returns undefined when missing or invalid', () => {
		expect(parseRetryAfter(undefined)).toBeUndefined()
		expect(parseRetryAfter('')).toBeUndefined()
		expect(parseRetryAfter('soon')).toBeUndefined()
		expect(parseRetryAfter('-5')).toBeUndefined()
	})
})

describe('formatDelay', () => {
	it('formats seconds, minutes and hours', () => {
		expect(formatDelay(0)).toBe('0 s')
		expect(formatDelay(45_000)).toBe('45 s')
		expect(formatDelay(59_001)).toBe('1 min')
		expect(formatDelay(60_000)).toBe('1 min')
		expect(formatDelay(12 * 60_000)).toBe('12 min')
		expect(formatDelay(60 * 60_000)).toBe('1 h')
		expect(formatDelay(41_267_000)).toBe('11 h 28 min')
	})

	it('treats negative delays as zero', () => {
		expect(formatDelay(-5000)).toBe('0 s')
	})
})

describe('rateLimitStatusMessage', () => {
	it('includes the remaining time', () => {
		expect(rateLimitStatusMessage(90_000)).toBe('Rate limited by Spotify, retrying in 2 min')
	})
})
