// Where the game is published: its own site, or CrazyGames when built with `npm run build:crazygames`.
import type { Portal } from './types.ts'

/** Milliseconds the SDK gets to start. It takes 7000 on domains where it is disabled. */
const PATIENCE = 4000
/** Milliseconds for an ad to start, and then to end, before it is given up. */
const AD_START = 30000
const AD_END = 180000

// Reached only when asked, so that a browser without storage throws on use, as the interface says.
const browser: Portal['store'] = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
}

function ownSite(): Portal {
  return {
    open: async () => {},
    store: browser,
    name: null,
    passwords: true,
    token: async () => null,
    invited: null,
    invite: () => null,
    ads: false,
    reward: async () => false,
    playing: () => {},
    muted: false,
    changed: () => {},
  }
}

type AdCallbacks = { adStarted(): void; adFinished(): void; adError(error: { code?: string }): void }
type SDK = {
  init(): Promise<void>
  environment: 'local' | 'crazygames' | 'disabled'
  ad: { requestAd(type: 'rewarded', callbacks: AdCallbacks): void; hasAdblock(): Promise<boolean> }
  data: Portal['store']
  game: {
    gameplayStart(): void
    gameplayStop(): void
    settings?: { muteAudio?: boolean }
    addSettingsChangeListener(fn: (settings: { muteAudio?: boolean }) => void): void
    inviteLink(params: { code: string }): string
    getInviteParam(name: string): string | null
  }
  user: {
    isUserAccountAvailable: boolean
    getUser(): Promise<{ username: string } | null>
    getUserToken(options: { signingKeyType: 'IN_GAME_AUTH' }): Promise<string>
  }
}
declare global { interface Window { CrazyGames?: { SDK: SDK } } }

function crazyGames(): Portal {
  let sdk: SDK | null = null
  let name: string | null = null
  let invited: string | null = null
  let ads = false
  let playing = false
  let adRunning = false
  let silenced = false
  let request: Promise<boolean> | null = null

  /** The SDK throws where it is disabled or half there. Nothing it does is worth stopping the game for. */
  const attempt = <T>(call: (sdk: SDK) => T): T | null => {
    try {
      return sdk ? call(sdk) : null
    } catch {
      return null
    }
  }

  const portal: Portal = {
    async open() {
      const found = window.CrazyGames?.SDK
      if (!found) return // blocked
      let late = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise<void>((done) => {
        timer = setTimeout(() => {
          late = true
          done()
        }, PATIENCE)
      })
      const start = async () => {
        await found.init()
        // Too late: the game has started, and must not change where it keeps things halfway.
        if (late || found.environment === 'disabled') return
        found.data.getItem('') // throws when the Data module isn't usable: better to know before anything is kept
        sdk = found
        silenced = !!attempt((s) => s.game.settings?.muteAudio)
        attempt((s) => s.game.addSettingsChangeListener((settings) => {
          silenced = !!settings.muteAudio
          portal.changed()
        }))
        invited = attempt((s) => s.game.getInviteParam('code')) || null
        ads = !(await found.ad.hasAdblock().catch(() => false))
        name = (await Promise.resolve(attempt((s) => s.user.isUserAccountAvailable ? s.user.getUser() : null)).catch(() => null))?.username ?? null
      }
      // Whatever has not answered by the limit is done without.
      await Promise.race([start(), limit]).catch(() => {})
      clearTimeout(timer)
    },
    store: {
      getItem: (key) => (sdk?.data ?? browser).getItem(key),
      setItem: (key, value) => (sdk?.data ?? browser).setItem(key, value),
    },
    get name() { return name },
    passwords: false,
    async token() {
      if (!sdk) throw new Error('No SDK')
      if (!sdk.user.isUserAccountAvailable) return null
      let timer: ReturnType<typeof setTimeout> | undefined
      const limit = new Promise<never>((_, no) => { timer = setTimeout(no, PATIENCE, new Error('No token in time')) })
      try {
        return await Promise.race([sdk.user.getUserToken({ signingKeyType: 'IN_GAME_AUTH' }), limit])
      } catch (error) {
        if ((error as { code?: string } | null)?.code === 'userNotAuthenticated') return null
        throw error
      } finally {
        clearTimeout(timer)
      }
    },
    get invited() { return invited },
    invite: (code) => attempt((s) => s.game.inviteLink({ code })),
    get ads() { return ads },
    reward() {
      // One ad at a time: a second tap shares the answer of the first.
      // Cleared by finally, which runs later: the ad can fail before `request` is even assigned.
      return request ??= new Promise<boolean>((done) => {
        let watchdog: ReturnType<typeof setTimeout> | undefined
        let over = false
        const end = (watched: boolean) => {
          if (over) return
          over = true
          clearTimeout(watchdog)
          if (adRunning) {
            adRunning = false
            portal.changed()
          }
          done(watched)
        }
        if (!sdk || !ads) return end(false)
        watchdog = setTimeout(end, AD_START, false)
        try {
          sdk.ad.requestAd('rewarded', {
            adStarted: () => {
              if (over) return
              clearTimeout(watchdog)
              watchdog = setTimeout(end, AD_END, false)
              adRunning = true
              portal.changed()
            },
            adFinished: () => end(true),
            adError: (error) => {
              // Basic Launch has no ads, and a blocker won't go away: stop offering.
              if (error?.code === 'adsDisabled' || error?.code === 'adblock') ads = false
              end(false)
            },
          })
        } catch {
          end(false)
        }
      }).finally(() => { request = null })
    },
    playing(on) {
      if (on === playing) return
      playing = on
      attempt((s) => on ? s.game.gameplayStart() : s.game.gameplayStop())
    },
    get muted() { return adRunning || silenced },
    changed: () => {},
  }
  return portal
}

// Vite puts the flag in at build time, so the other build's half is dropped from the bundle.
export const portal: Portal = import.meta.env.VITE_PORTAL === 'crazygames' ? crazyGames() : ownSite()
