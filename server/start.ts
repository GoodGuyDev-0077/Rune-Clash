// The server by itself, for a host that keeps it apart from the game: see render.yaml. Vite runs it as well: see vite.config.ts.
import { createServer } from 'node:http'
import { app } from './app.ts'
import { open } from './db.ts'

const { DATABASE_URL, ADMIN_KEY, CRAZYGAMES_GAME_ID, PORT } = process.env
if (!DATABASE_URL) console.warn('No DATABASE_URL: friends can duel, but there are no accounts, ranks or statistics.')
const arena = app(DATABASE_URL ? open(DATABASE_URL) : null, { adminKey: ADMIN_KEY, gameId: CRAZYGAMES_GAME_ID })
const server = createServer((request, response) => arena.handle(request, response, () => response.end('Runeclash')))
// Render's proxy reuses connections for longer than Node keeps them open by default (5 s); a request sent as one closes would fail.
server.keepAliveTimeout = 120_000
server.headersTimeout = 125_000
arena.listen(server)
server.listen(Number(PORT ?? 8787))
