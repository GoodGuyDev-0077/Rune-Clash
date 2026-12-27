import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import type { Server } from 'node:http'
import { defineConfig } from 'vite'
import { relay } from './server/relay.ts'

/** A hash of what decides a fight, so that every build of the same rules can duel. Line endings differ between computers. */
function rulesHash(): string {
  const rules = readdirSync(new URL('./src/rules/', import.meta.url)).filter((f) => f.endsWith('.ts')).sort().map((f) => `rules/${f}`)
  const hash = createHash('sha256')
  for (const file of [...rules, 'friend.ts']) hash.update(file).update(readFileSync(new URL(`./src/${file}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'))
  return hash.digest('hex').slice(0, 12)
}

export default defineConfig(({ mode }) => {
  const crazy = mode === 'crazygames'
  if (crazy) process.env.VITE_PORTAL = 'crazygames'
  // A static site can't run the relay itself. render.yaml passes on where it is; without that, this is where it should be.
  if (crazy || process.env.RENDER_SERVICE_TYPE === 'static') process.env.VITE_RELAY ||= 'https://runeclash-relay.onrender.com'

  return {
    // CrazyGames serves the game from a folder of its own.
    base: crazy ? './' : '/',
    build: { outDir: crazy ? 'dist-crazygames' : 'dist' },
    // Two players must run the same rules: src/friend.ts compares this.
    define: { __BUILD__: JSON.stringify(rulesHash()) },
    plugins: [{
      name: 'duel-relay',
      configureServer: ({ httpServer }) => { if (httpServer) relay(httpServer as Server) },
      configurePreviewServer: ({ httpServer }) => { relay(httpServer as Server) },
    }, crazy && {
      name: 'crazygames-page',
      // Their SDK instead of our visitor counter.
      transformIndexHtml: (html) => ({
        html: html.replace(/<script data-goatcounter.*<\/script>\r?\n/, ''),
        tags: [{ tag: 'script', attrs: { src: 'https://sdk.crazygames.com/crazygames-sdk-v3.js' }, injectTo: 'head' }],
      }),
    }],
  }
})
