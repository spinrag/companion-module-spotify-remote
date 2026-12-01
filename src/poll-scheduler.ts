/**
 * Result of a single poll, used to pick the delay before the next one.
 * - `active`: playback is running (or the state needs checking soon), poll at the normal interval
 * - `idle`: nothing is playing, poll at the slower idle interval
 * - `retry`: the poll can be retried soon (eg after an access token refresh)
 */
export type PollOutcome = 'active' | 'idle' | 'retry'

export interface PollSchedulerOptions {
	/** Perform one poll. Never called while a previous poll is still running. */
	poll: () => Promise<PollOutcome>
	/** Poll intervals in milliseconds, read each time the next poll is scheduled */
	getIntervals: () => { activeMs: number; idleMs: number }
	/** Called once each time a rate limit back-off starts or is extended */
	onRateLimited?: (delayMs: number) => void
}

/** Delay for the poll that follows an action, or a (re)start */
export const QUICK_POLL_MS = 1000
/** First back-off used when Spotify does not send a Retry-After header */
export const BACKOFF_MIN_MS = 30 * 1000
/** Upper bound for the exponential back-off */
export const BACKOFF_MAX_MS = 15 * 60 * 1000
/** Upper bound for a Retry-After value, to keep within setTimeout's range */
export const RETRY_AFTER_MAX_MS = 24 * 60 * 60 * 1000

/**
 * Format a delay for a status message, e.g. "45 s", "12 min", "11 h 28 min".
 */
export function formatDelay(ms: number): string {
	const totalSeconds = Math.max(Math.ceil(ms / 1000), 0)
	if (totalSeconds < 60) return `${totalSeconds} s`
	const totalMinutes = Math.ceil(totalSeconds / 60)
	if (totalMinutes < 60) return `${totalMinutes} min`
	const hours = Math.floor(totalMinutes / 60)
	const minutes = totalMinutes % 60
	return minutes ? `${hours} h ${minutes} min` : `${hours} h`
}

/**
 * Status message shown while polling is paused for a rate limit.
 */
export function rateLimitStatusMessage(remainingMs: number): string {
	return `Rate limited by Spotify, retrying in ${formatDelay(remainingMs)}`
}

/**
 * Parse a Retry-After header value (delay in seconds, or an HTTP date) into milliseconds.
 * @returns the delay, or undefined when the header is missing or unusable
 */
export function parseRetryAfter(value: unknown, now = Date.now()): number | undefined {
	if (Array.isArray(value)) value = value[0]
	if (typeof value === 'number') value = String(value)
	if (typeof value !== 'string' || value.trim() === '') return undefined

	const seconds = Number(value.trim())
	if (Number.isFinite(seconds)) return seconds >= 0 ? seconds * 1000 : undefined

	const date = Date.parse(value)
	if (Number.isFinite(date)) return Math.max(date - now, 0)

	return undefined
}

/**
 * A single setTimeout driven poll loop:
 * - polls at the active or idle interval depending on the last poll outcome
 * - never runs more than one poll at a time
 * - can be asked for a quick poll (eg after an action)
 * - pauses entirely while rate limited
 */
export class PollScheduler {
	readonly #options: PollSchedulerOptions

	#timer: NodeJS.Timeout | undefined
	#timerAt = 0
	#running = false
	#inFlight = false
	#quickPending = false
	#lastOutcome: PollOutcome = 'active'

	#backoffUntil = 0
	#backoffAttempt = 0

	constructor(options: PollSchedulerOptions) {
		this.#options = options
	}

	/** Whether polling is currently paused because of a rate limit */
	get isRateLimited(): boolean {
		return this.#backoffUntil > Date.now()
	}

	/** Milliseconds until the rate limit back-off ends (0 when not rate limited) */
	get rateLimitRemainingMs(): number {
		return Math.max(this.#backoffUntil - Date.now(), 0)
	}

	/** Start (or restart) polling, with the first poll shortly after. Keeps any active back-off. */
	start(): void {
		this.#running = true
		this.#quickPending = false
		if (!this.#inFlight) this.#scheduleNext(QUICK_POLL_MS)
	}

	stop(): void {
		this.#running = false
		this.#quickPending = false
		this.#clearTimer()
	}

	/** Ask for a poll soon, to pick up the result of an action. Ignored while rate limited. */
	requestQuickPoll(): void {
		if (!this.#running || this.isRateLimited) return

		if (this.#inFlight) {
			this.#quickPending = true
		} else if (!this.#timer || this.#timerAt > Date.now() + QUICK_POLL_MS) {
			this.#setTimer(QUICK_POLL_MS)
		}
	}

	/**
	 * Report an HTTP 429 from Spotify. Pauses polling until the back-off ends.
	 * @param retryAfterMs the delay Spotify asked for, if it sent one
	 */
	reportRateLimit(retryAfterMs?: number): void {
		let delayMs: number
		if (retryAfterMs !== undefined && Number.isFinite(retryAfterMs) && retryAfterMs >= 0) {
			delayMs = Math.min(Math.max(retryAfterMs, QUICK_POLL_MS), RETRY_AFTER_MAX_MS)
		} else {
			delayMs = Math.min(BACKOFF_MIN_MS * 2 ** this.#backoffAttempt, BACKOFF_MAX_MS)
		}
		const until = Date.now() + delayMs
		if (until <= this.#backoffUntil) return // Already backing off for longer
		this.#backoffAttempt++
		this.#backoffUntil = until
		this.#quickPending = false

		this.#options.onRateLimited?.(delayMs)

		if (this.#running && !this.#inFlight) this.#scheduleNext()
	}

	#clearTimer(): void {
		if (this.#timer) {
			clearTimeout(this.#timer)
			this.#timer = undefined
		}
	}

	#setTimer(delayMs: number): void {
		this.#clearTimer()
		this.#timerAt = Date.now() + delayMs
		this.#timer = setTimeout(() => {
			this.#timer = undefined
			void this.#runPoll()
		}, delayMs)
	}

	#scheduleNext(preferredMs?: number): void {
		if (!this.#running) return

		const backoffMs = this.rateLimitRemainingMs
		if (backoffMs > 0) {
			this.#setTimer(backoffMs)
			return
		}

		if (preferredMs !== undefined) {
			this.#setTimer(preferredMs)
			return
		}

		const { activeMs, idleMs } = this.#options.getIntervals()
		switch (this.#lastOutcome) {
			case 'retry':
				this.#setTimer(QUICK_POLL_MS)
				break
			case 'idle':
				this.#setTimer(idleMs)
				break
			default:
				this.#setTimer(activeMs)
				break
		}
	}

	async #runPoll(): Promise<void> {
		if (!this.#running || this.#inFlight) return

		this.#inFlight = true
		this.#quickPending = false
		const wasRateLimited = this.#backoffUntil > 0
		try {
			this.#lastOutcome = await this.#options.poll()
		} catch {
			this.#lastOutcome = 'idle'
		} finally {
			this.#inFlight = false
		}

		if (wasRateLimited && !this.isRateLimited) {
			// The poll went through without a new rate limit, so the back-off is over
			this.#backoffUntil = 0
			this.#backoffAttempt = 0
		}

		const quick = this.#quickPending
		this.#quickPending = false
		this.#scheduleNext(quick ? QUICK_POLL_MS : undefined)
	}
}
