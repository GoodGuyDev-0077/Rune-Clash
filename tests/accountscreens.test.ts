import { expect, test } from 'vitest'
import { banText } from '../src/ui/account.ts'

test('a banned player reads until when, and why', () => {
  const text = banText({ until: '2027-01-12T12:00:00Z', reason: 'Lost on purpose.' })
  expect(text).toMatch(/until 12 January 2027 at \d\d:\d\d\. Reason: Lost on purpose\.$/)
})

test('a ban for good has no date, and no reason is made up', () => {
  expect(banText({ until: null, reason: '' })).toBe('You are banned from ranked duels and the leaderboard for good.')
})
