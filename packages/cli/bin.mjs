#!/usr/bin/env node
import { run } from './dist/commands.js'

await run(process.argv.slice(2)).catch((error) => {
  console.error('Sinex ·', process.env.DEBUG ? error : error.message)
  process.exitCode = 1
})
