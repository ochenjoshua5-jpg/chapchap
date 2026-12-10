#!/usr/bin/env node
/**
 * Fails if `Response.json(` appears anywhere in src/.
 *
 * `Response.json` is a *static* helper that exists in browsers and Node 18+, but
 * not in React Native's fetch polyfill, which is what ships inside the Hermes
 * app. Calling it there throws `TypeError: undefined is not a function`, and it
 * did so on the sign-in success path *and* in the catch block that was meant to
 * report failures - so a wrong password crashed the form instead of saying
 * "Wrong email or password.".
 *
 * Build responses with `jsonResponse(body, status)` from
 * `src/chapchap-engine/http.ts` instead.
 *
 * Usage:  node scripts/check-no-response-json.mjs
 * Exits 1 when a call site is found.
 */

import {readdirSync, readFileSync, statSync} from 'node:fs'
import {dirname, join, relative, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const sourceRoot = join(root, 'src')
const extensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'])

/** `Response.json(` and `Response . json(` are both call sites. */
const pattern = /\bResponse\s*\.\s*json\s*\(/g

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      if (entry === 'node_modules' || entry.startsWith('.')) continue
      yield* walk(full)
    } else {
      yield full
    }
  }
}

const hits = []
for (const file of walk(sourceRoot)) {
  if (!extensions.has(file.slice(file.lastIndexOf('.')))) continue
  const text = readFileSync(file, 'utf8')
  const lines = text.split('\n')
  lines.forEach((line, index) => {
    // Skip comment lines: the helper explains the problem in prose.
    const trimmed = line.trim()
    if (trimmed.startsWith('*') || trimmed.startsWith('//')) return
    pattern.lastIndex = 0
    if (pattern.test(line)) {
      hits.push({
        file: relative(root, file),
        line: index + 1,
        text: trimmed,
      })
    }
  })
}

if (hits.length > 0) {
  console.error(
    'check-no-response-json: Response.json() is not available in React Native/Hermes.',
  )
  console.error(
    'Use jsonResponse(body, status) from src/chapchap-engine/http.ts.',
  )
  for (const hit of hits) {
    console.error(`  ${hit.file}:${hit.line}  ${hit.text}`)
  }
  process.exit(1)
}

console.log('check-no-response-json: ok (no Response.json call sites in src/)')
