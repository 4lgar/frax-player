/** Entry point: `node server/index.ts` (Node runs the TypeScript directly). */
import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'

const config = loadConfig()
const app = buildApp(config, { logger: true })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    app.log.info(`${signal}: closing`)
    void app.close().then(() => process.exit(0))
  })
}

app.log.info(
  { audioDir: config.audioDir, files: config.files, setlist: config.setlistFile, startDate: config.startDate },
  'FRAX player',
)
await app.listen({ host: config.host, port: config.port })
// Probes the files and starts the spectrum analyses (minutes for the full files; cached afterwards).
void app.inject('/api/config')
