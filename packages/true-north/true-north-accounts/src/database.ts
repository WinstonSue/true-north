import { EntitySchema } from 'typeorm'
import type { AccountId } from './types.ts'

/** TypeORM row; recovery hints require an explicit query selection. */
export interface AccountEntity {
  id: AccountId
  platform: string
  account: string
  loginUrl: string | null
  tags: string[]
  passwordHint: string | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
}

/** Account-directory metadata, independent of legacy TypeScript decorators. */
export const accountSchema = new EntitySchema<AccountEntity>({
  name: 'TrueNorthAccount',
  tableName: 'account_entry',
  columns: {
    id: { type: 'varchar', primary: true },
    platform: { type: 'varchar', length: 80 },
    account: { type: 'varchar', length: 255 },
    loginUrl: { name: 'login_url', type: 'varchar', length: 2048, nullable: true },
    tags: { type: 'simple-json' },
    passwordHint: { name: 'password_hint', type: 'text', nullable: true, select: false },
    createdAt: { name: 'created_at', type: 'datetime', createDate: true },
    updatedAt: { name: 'updated_at', type: 'datetime', updateDate: true },
    deletedAt: { name: 'deleted_at', type: 'datetime', deleteDate: true, nullable: true },
  },
  indices: [{ columns: ['platform'] }, { columns: ['updatedAt'] }],
})

/** First schema for the fresh True North account database. */
export const ACCOUNT_SCHEMA_SQL = [
  `CREATE TABLE account_entry (
    id varchar PRIMARY KEY NOT NULL,
    platform varchar(80) NOT NULL,
    account varchar(255) NOT NULL,
    login_url varchar(2048),
    tags text NOT NULL,
    password_hint text,
    created_at datetime NOT NULL DEFAULT (datetime('now')),
    updated_at datetime NOT NULL DEFAULT (datetime('now')),
    deleted_at datetime
  )`,
  'CREATE INDEX account_entry_platform ON account_entry(platform)',
  'CREATE INDEX account_entry_updated_at ON account_entry(updated_at)',
] as const
