import { describe, expect, it } from 'vitest'
import { DeviceConfig, ensureRequiredConfigIsDefined } from '../config.js'

describe('ensureRequiredConfigIsDefined', () => {
	it('adds the default idle interval to configs from older versions', () => {
		const config = { pollInterval: 30 } as DeviceConfig
		expect(ensureRequiredConfigIsDefined(config)).toBe(true)
		expect(config).toEqual({ pollInterval: 30, idlePollInterval: 60 })
	})

	it('clamps the idle interval to 10-3600 seconds', () => {
		const low = { pollInterval: 3, idlePollInterval: 2 }
		ensureRequiredConfigIsDefined(low)
		expect(low.idlePollInterval).toBe(10)

		const high = { pollInterval: 3, idlePollInterval: 99999 }
		ensureRequiredConfigIsDefined(high)
		expect(high.idlePollInterval).toBe(3600)
	})

	it('leaves valid config unchanged', () => {
		const config = { pollInterval: 3, idlePollInterval: 60 }
		expect(ensureRequiredConfigIsDefined(config)).toBe(false)
	})
})
