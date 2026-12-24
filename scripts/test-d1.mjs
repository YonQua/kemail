import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
export const schema = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8')

export function wrapD1(db, beforeBatch) {
  return {
    async batch(statements) {
      beforeBatch?.()
      db.exec('BEGIN')
      try {
        const results = statements.map(stmt => stmt.execute())
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    prepare(sql) {
      const stmt = db.prepare(sql)
      function bind(...params) {
        assert.ok(params.length <= 100)
        return {
          bind,
          execute: () => ({ results: stmt.all(...params) }),
          async all() { return this.execute() },
          async first() { return stmt.get(...params) ?? null },
          async run() { return { meta: { changes: stmt.run(...params).changes } } },
        }
      }
      return bind()
    },
  }
}
