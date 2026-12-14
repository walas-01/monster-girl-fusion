import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openDatabase } from '../../dist/database/database.js'
import { grantTestEggs } from '../../dist/services/eggs.js'

function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Test eggs cannot be granted in production.')
  const { values } = parseArgs({ options: { database: { type: 'string' }, username: { type: 'string' } } })
  if (!values.database || !values.username || !values.username.trim()) throw new Error('Provide --database and --username.')
  const databasePath = resolve(values.database)
  if (!existsSync(databasePath)) throw new Error('The selected database does not exist.')
  const database = openDatabase(databasePath, process.env.NODE_ENV)
  try {
    const count = grantTestEggs(database, values.username)
    console.log(`Added ${count} test eggs.`)
  } finally {
    database.close()
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Test egg grant failed.')
  process.exitCode = 1
}
