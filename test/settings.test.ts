import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, normalizeSettings, sameVersion } from '../src/shared/settings'

describe('settings', () => {
  it('uses defaults for a missing or damaged file', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS)
    expect(normalizeSettings('garbage')).toEqual(DEFAULT_SETTINGS)
    expect(normalizeSettings([1, 2])).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps valid values and replaces invalid ones', () => {
    const s = normalizeSettings({
      appearance: 'dark',
      restoreTabs: false,
      autoUpdate: 'yes',
      skippedUpdate: '0.3.0',
      defaultTimeoutSecs: -5,
      newTabView: 'json',
      codeFontSize: 99,
      agentsCanRun: false,
      unknown: true
    })
    expect(s).toEqual({
      ...DEFAULT_SETTINGS,
      appearance: 'dark',
      restoreTabs: false,
      skippedUpdate: '0.3.0',
      newTabView: 'json',
      agentsCanRun: false
    })
    expect(s).not.toHaveProperty('unknown')
  })

  it('compares versions with or without a v prefix', () => {
    expect(sameVersion('v0.2.0', '0.2.0')).toBe(true)
    expect(sameVersion('0.2.1', '0.2.0')).toBe(false)
  })
})
