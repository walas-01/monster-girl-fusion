import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openDatabase } from '../../dist/database/database.js'
import { createMonster } from '../../dist/services/monsters.js'

function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Test monsters cannot be granted in production.')
  }
  const { values } = parseArgs({ options: {
    database: { type: 'string' },
    username: { type: 'string' },
  } })
  if (!values.database || !values.username || !values.username.trim()) {
    throw new Error('Provide --database and --username.')
  }
  const databasePath = resolve(values.database)
  if (!existsSync(databasePath)) throw new Error('The selected database does not exist.')
  const database = openDatabase(databasePath, process.env.NODE_ENV)
  try {
    const count = database.transaction(() => {
      const user = database.prepare('SELECT id FROM users WHERE username = ?').get(values.username)
      if (!user) throw new Error('The selected user does not exist.')
      const species = database.prepare('SELECT id FROM monster_species').all()
      if (species.length === 0) throw new Error('The monster catalog is empty.')
      for (const monster of species) {
        createMonster(database, user.id, monster.id)
      }
      return species.length
    }).immediate()
    console.log(`Added ${count} test monsters.`)
  } finally {
    database.close()
  }
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Test monster grant failed.')
  process.exitCode = 1
}
