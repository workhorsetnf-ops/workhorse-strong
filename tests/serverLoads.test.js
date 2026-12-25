// Update 220: every server function must load under plain Node, the way Vercel
// runs it. The app's build and the other tests forgive an import without ".js";
// Node doesn't, and the job then fails before it does anything.
import { test, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'

test('every api file loads under plain Node', () => {
  const files = readdirSync('api').filter(f => f.endsWith('.js'))
  const code = `const bad=[];for(const f of ${JSON.stringify(files)}){try{await import('./api/'+f)}catch(e){bad.push(f+': '+e.message.split('\\n')[0])}}console.log(JSON.stringify(bad));process.exit(0)`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: process.cwd(), encoding: 'utf8' })
  expect(JSON.parse(out.trim().split('\n').pop())).toEqual([])
}, 60000)
