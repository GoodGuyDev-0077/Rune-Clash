// The CrazyGames half of the portal, against a fake SDK: every way an ad can end, and an SDK that is missing or slow.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Callbacks = { adStarted(): void; adFinished(): void; adError(error: { code: string }): void }

function fakeSdk(over: Record<string, unknown> = {}) {
  const kept = new Map<string, string>()
  return {
    init: vi.fn(async () => {}),
    environment: 'crazygames',
    ad: { requestAd: vi.fn((_type: string, _on: Callbacks) => {}), hasAdblock: vi.fn(async () => false) },
    data: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) },
    game: {
      gameplayStart: vi.fn(),
      gameplayStop: vi.fn(),
      settings: { muteAudio: false },
      addSettingsChangeListener: vi.fn((_fn: (s: { muteAudio: boolean }) => void) => {}),
      inviteLink: (p: { code: string }) => `https://crazygames.example/?code=${p.code}`,
      getInviteParam: (_name: string): string | null => 'ABCDE',
    },
    user: { isUserAccountAvailable: true, getUser: async () => ({ username: 'Quill' }), getUserToken: vi.fn(async (_key: object) => 'a.token') },
    ...over,
  }
}

const local = new Map<string, string>()

async function load(sdk?: ReturnType<typeof fakeSdk>, flag = 'crazygames') {
  vi.resetModules()
  vi.stubEnv('VITE_PORTAL', flag)
  vi.stubGlobal('window', sdk ? { CrazyGames: { SDK: sdk } } : {})
  return (await import('../src/portal.ts')).portal
}

async function open(sdk = fakeSdk()) {
  const portal = await load(sdk)
  await portal.open()
  return { portal, sdk }
}

beforeEach(() => {
  local.clear()
  vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('own site', () => {
  it('keeps things in the browser and offers nothing', async () => {
    const sdk = fakeSdk()
    const portal = await load(sdk, '')
    await portal.open()
    portal.store.setItem('a', '1')
    portal.playing(true)
    expect(local.get('a')).toBe('1')
    expect([portal.ads, portal.name, portal.invited, portal.invite('ABCDE'), await portal.reward()]).toEqual([false, null, null, null, false])
    expect([portal.passwords, await portal.token()]).toEqual([true, null])
    expect(sdk.init).not.toHaveBeenCalled()
    expect(sdk.game.gameplayStart).not.toHaveBeenCalled()
  })
})

describe('crazygames', () => {
  it('takes storage, name, invitation and link from the SDK', async () => {
    const { portal, sdk } = await open()
    portal.store.setItem('a', '1')
    expect(sdk.data.getItem('a')).toBe('1')
    expect(local.size).toBe(0)
    expect([portal.ads, portal.name, portal.invited]).toEqual([true, 'Quill', 'ABCDE'])
    expect(portal.invite('FGHJK')).toContain('code=FGHJK')
  })

  it('asks for a fresh token every time, and knows nobody from a portal that can\u2019t say', async () => {
    const { portal, sdk } = await open()
    expect(portal.passwords).toBe(false)
    expect([await portal.token(), await portal.token()]).toEqual(['a.token', 'a.token'])
    expect(sdk.user.getUserToken).toHaveBeenLastCalledWith({ signingKeyType: 'IN_GAME_AUTH' })
    sdk.user.getUserToken.mockRejectedValueOnce({ code: 'userNotAuthenticated' })
    expect(await portal.token()).toBe(null)
    sdk.user.getUserToken.mockRejectedValueOnce({ code: 'unexpectedError' })
    await expect(portal.token()).rejects.toBeTruthy()
    vi.useFakeTimers()
    sdk.user.getUserToken.mockReturnValueOnce(new Promise(() => {}))
    const hanging = expect(portal.token()).rejects.toThrow('in time')
    await vi.advanceTimersByTimeAsync(4000)
    await hanging
    await expect((await load(undefined)).token()).rejects.toThrow()
  })

  it('rewards only a finished ad, and is silent while it runs', async () => {
    const { portal, sdk } = await open()
    const changed = vi.fn()
    portal.changed = changed
    const first = portal.reward()
    const second = portal.reward()
    expect(sdk.ad.requestAd).toHaveBeenCalledTimes(1)
    const on = sdk.ad.requestAd.mock.calls[0][1]
    expect(portal.muted).toBe(false)
    on.adStarted()
    expect(portal.muted).toBe(true)
    on.adFinished()
    expect([await first, await second, portal.muted, portal.ads]).toEqual([true, true, false, true])
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it.each([['unfilled', true], ['adCooldown', true], ['other', true], ['adsDisabled', false], ['adblock', false]])(
    'no reward after %s, offers stay: %s',
    async (code, stays) => {
      const { portal, sdk } = await open()
      const watched = portal.reward()
      sdk.ad.requestAd.mock.calls[0][1].adError({ code })
      expect([await watched, portal.ads, portal.muted]).toEqual([false, stays, false])
    },
  )

  it('settles when the ad request throws or never answers, and can ask again', async () => {
    const { portal, sdk } = await open()
    sdk.ad.requestAd.mockImplementationOnce(() => { throw new Error('no') })
    expect(await portal.reward()).toBe(false)
    vi.useFakeTimers()
    const silent = portal.reward()
    await vi.advanceTimersByTimeAsync(30000)
    expect(await silent).toBe(false)
    expect(sdk.ad.requestAd).toHaveBeenCalledTimes(2)
  })

  it('offers no ads to a blocker', async () => {
    const sdk = fakeSdk()
    sdk.ad.hasAdblock.mockResolvedValue(true)
    expect((await open(sdk)).portal.ads).toBe(false)
  })

  it('reports gameplay only when it changes', async () => {
    const { portal, sdk } = await open()
    for (const on of [false, true, true, false, false, true]) portal.playing(on)
    expect(sdk.game.gameplayStart).toHaveBeenCalledTimes(2)
    expect(sdk.game.gameplayStop).toHaveBeenCalledTimes(1)
  })

  it('follows the mute setting of the site', async () => {
    const { portal, sdk } = await open()
    const changed = vi.fn()
    portal.changed = changed
    sdk.game.addSettingsChangeListener.mock.calls[0][0]({ muteAudio: true })
    expect(portal.muted).toBe(true)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['blocked', undefined],
    ['disabled here', fakeSdk({ environment: 'disabled' })],
    ['failing', fakeSdk({ init: async () => { throw new Error('no') } })],
    ['without the data module', fakeSdk({ data: { getItem: () => { throw new Error('dataModuleDisabled') } } })],
  ])('plays like the own site when the SDK is %s', async (_what, sdk) => {
    const portal = await load(sdk as ReturnType<typeof fakeSdk> | undefined)
    await portal.open()
    portal.store.setItem('a', '1')
    portal.playing(true)
    expect(local.get('a')).toBe('1')
    expect([portal.ads, portal.invite('ABCDE'), await portal.reward()]).toEqual([false, null, false])
  })

  it('does not wait for a hanging init, and does not switch storage when it ends late', async () => {
    let finish = () => {}
    const sdk = fakeSdk({ init: () => new Promise<void>((done) => { finish = done }) })
    const portal = await load(sdk)
    vi.useFakeTimers()
    const opened = portal.open()
    await vi.advanceTimersByTimeAsync(4000)
    await opened
    finish()
    await vi.advanceTimersByTimeAsync(0)
    portal.store.setItem('a', '1')
    expect(local.get('a')).toBe('1')
    expect(portal.ads).toBe(false)
  })
})
