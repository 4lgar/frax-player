/** Entry point: `node --env-file-if-exists=.env server/index.ts` (Node runs the TypeScript directly). */
import { buildApp, prepareDb } from './app.ts'
import { loadConfig } from './config.ts'
import { createDb } from './db.ts'

const config = loadConfig()
if (!config.databaseUrl) throw new Error('DATABASE_URL is not set (see .env.example)')
const db = createDb(config.databaseUrl)
const app = buildApp(config, { db, logger: true })
app.addHook('onClose', () => db.end())
await prepareDb(config, db, (msg) => app.log.info(msg))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.log.info(`${signal}: closing`)
    void app.close().then(() => process.exit(0))
  })
}

app.log.info({ audioDir: config.audioDir, files: config.files, startDate: config.startDate }, 'FRAX player')
await app.listen({ host: config.host, port: config.port })
// Probes the files and starts the spectrum analyses (minutes for the full files; cached afterwards).
void app.inject('/api/config')
