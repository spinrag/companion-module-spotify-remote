import type { SomeCompanionConfigField } from '@companion-module/base'

export const DEFAULT_CONFIG: DeviceConfig = { pollInterval: 3, idlePollInterval: 60 }

export const MIN_POLL_INTERVAL = 1
// Must stay well below setInterval's 2^31-1 ms limit, beyond which Node fires every 1 ms
export const MAX_POLL_INTERVAL = 3600
export const MIN_IDLE_POLL_INTERVAL = 10

export interface DeviceConfig {
	clientId?: string
	clientSecret?: string
	redirectUri?: string
	code?: string
	refreshToken?: string
	deviceId?: string
	authURL?: string
	pollInterval: number
	idlePollInterval: number
}

export function GetConfigFields(activeDeviceId: string | null | undefined): SomeCompanionConfigField[] {
	return [
		{
			type: 'static-text',
			id: 'info',
			width: 12,
			label: 'Setup Information',
			value: '<strong>PLEASE READ THE HELP FILE.</strong> (Question mark in the top right)',
		},
		{ type: 'textinput', id: 'clientId', width: 6, label: 'Client ID' },
		{ type: 'textinput', id: 'clientSecret', width: 6, label: 'Client Secret' },
		{
			type: 'static-text',
			id: '_redirect_info_',
			width: 12,
			label: '',
			value:
				'You may need to update the Redirect URL both here and in the spotify api settings, as the previously recommended location is no longer available.<br/>We now recommend https://bitfocus.github.io/companion-module-spotify-remote/',
		},
		{ type: 'textinput', id: 'redirectUri', width: 12, label: 'Redirect URL' },
		{ type: 'textinput', id: 'code', width: 12, label: 'Approval Code' },
		{ type: 'textinput', id: 'refreshToken', width: 12, label: 'Refresh Token' },
		{ type: 'textinput', id: 'deviceId', width: 12, label: 'Selected Playback Device ID' },
		{
			type: 'static-text',
			id: 'deviceId_current',
			width: 12,
			label: 'Active Device ID',
			value: activeDeviceId
				? `The active device ID when this panel was opened is: ${activeDeviceId}`
				: 'No device was active when this panel was opened',
		},
		{ type: 'textinput', id: 'authURL', width: 12, label: 'Auth URL' },
		{
			type: 'number',
			id: 'pollInterval',
			width: 6,
			label: 'API Poll Interval while playing (seconds)',
			default: DEFAULT_CONFIG.pollInterval,
			min: MIN_POLL_INTERVAL,
			max: MAX_POLL_INTERVAL,
		},
		{
			type: 'static-text',
			id: '_poll_info_',
			width: 6,
			label: '',
			value:
				'This is how often the module will poll the Spotify API for updates while music is playing. Default is 3 seconds. This may need to be increased if reaching the api rate limit.',
		},
		{
			type: 'number',
			id: 'idlePollInterval',
			width: 6,
			label: 'API Poll Interval while idle (seconds)',
			default: DEFAULT_CONFIG.idlePollInterval,
			min: MIN_IDLE_POLL_INTERVAL,
			max: MAX_POLL_INTERVAL,
		},
		{
			type: 'static-text',
			id: '_idle_poll_info_',
			width: 6,
			label: '',
			value:
				'How often to poll when playback is paused, stopped or there is no active device. Default is 60 seconds. The module still polls about 1 second after any of its actions.',
		},
	]
}

function clampInterval(raw: unknown, min: number, max: number, fallback: number): number {
	const parsed = Number(raw)
	return Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.max(parsed, min), max) : fallback
}

export function ensureRequiredConfigIsDefined(config: DeviceConfig): boolean {
	let changed = false

	// Older configs stored this from a textinput, so it may be any string
	const rawPollInterval: unknown = config.pollInterval
	const pollInterval = clampInterval(rawPollInterval, MIN_POLL_INTERVAL, MAX_POLL_INTERVAL, DEFAULT_CONFIG.pollInterval)
	if (pollInterval !== rawPollInterval) {
		config.pollInterval = pollInterval
		changed = true
	}

	// Configs from before adaptive polling don't have this, so it falls back to the default
	const rawIdlePollInterval: unknown = config.idlePollInterval
	const idlePollInterval = clampInterval(
		rawIdlePollInterval,
		MIN_IDLE_POLL_INTERVAL,
		MAX_POLL_INTERVAL,
		DEFAULT_CONFIG.idlePollInterval,
	)
	if (idlePollInterval !== rawIdlePollInterval) {
		config.idlePollInterval = idlePollInterval
		changed = true
	}

	return changed
}
