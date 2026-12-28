import { afterAll, expect, test } from 'vitest'
import { openLocal } from '../server/db.ts'

const db = openLocal()
afterAll(() => db.close())

test('numbers, days, JSON and lists come back as such', async () => {
  const [player] = await db.query(`insert into players (name, progress) values ('A', $1::jsonb) returning id, progress, joined, rev`, [JSON.stringify({ a: [1] })])
  expect(player).toEqual({ id: 1, progress: { a: [1] }, joined: expect.any(Date), rev: 1 })
  expect(await db.query(`select count(*) n, avg(rating) mean, date '2026-12-31' as day, array['x'] list from players`)).toEqual([{ n: 1, mean: 1000, day: '2026-12-31', list: ['x'] }])
})

test('what fails halfway has not happened', async () => {
  await expect(db.together(async (query) => {
    await query('update players set rev = 5')
    throw new Error('halfway')
  })).rejects.toThrow('halfway')
  expect(await db.query('select rev from players')).toEqual([{ rev: 1 }])
})
