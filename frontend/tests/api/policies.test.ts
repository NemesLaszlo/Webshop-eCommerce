import { focusManager, QueryObserver } from '@tanstack/react-query'
import type { PolicySummaryDTO } from '@webshop/shared'
import { afterEach, expect, it, vi } from 'vitest'
import { policiesQuery, queryClient } from '../../src/api/queries.ts'

const linked: PolicySummaryDTO[] = [{ slug: 'terms', version: 1, publishedAt: '2026-01-15T12:00:00Z' }]
const newer: PolicySummaryDTO[] = [{ slug: 'terms', version: 2, publishedAt: '2026-02-15T12:00:00Z' }]

afterEach(() => {
  vi.unstubAllGlobals()
  focusManager.setFocused(undefined)
  queryClient.unmount()
  queryClient.clear()
})

it('an order never gets a version of the terms that was not linked on its page', async () => {
  const ask = vi.fn(async () => Response.json(newer))
  vi.stubGlobal('fetch', ask)
  queryClient.mount()
  // A page that has been open since yesterday.
  queryClient.setQueryData(policiesQuery.queryKey, linked, { updatedAt: Date.now() - 24 * 60 * 60_000 })
  const observer = new QueryObserver(queryClient, policiesQuery)
  const stop = observer.subscribe(() => {})
  // The customer read the terms in another tab and comes back.
  focusManager.setFocused(false)
  focusManager.setFocused(true)
  await new Promise((resolve) => setTimeout(resolve))
  expect(ask).not.toHaveBeenCalled()
  expect(observer.getCurrentResult().data).toEqual(linked)

  // Only when somebody asks for it, as after a refusal.
  await queryClient.invalidateQueries({ queryKey: policiesQuery.queryKey })
  expect(observer.getCurrentResult().data).toEqual(newer)
  stop()
})
