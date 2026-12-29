/** `npm run dev`: API (node --watch) + vite dev server, stopped together with Ctrl-C. */
import { spawn } from 'node:child_process'

const children = ['dev:server', 'dev:client'].map((script) =>
  spawn('npm', ['run', script], { stdio: 'inherit', env: process.env }),
)
const stop = () => children.forEach((c) => c.kill('SIGTERM'))
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
for (const c of children) c.on('exit', (code) => (stop(), (process.exitCode ||= code ?? 0)))
