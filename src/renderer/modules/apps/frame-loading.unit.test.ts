import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { startFrameLoading } from './frame-loading'

function frame(): { loading: ReturnType<typeof startFrameLoading>; seen: () => boolean } {
  const attributes = new Set<string>()
  const loading = startFrameLoading({
    toggleAttribute: (name: string, on?: boolean) => {
      if (on) attributes.add(name)
      else attributes.delete(name)
      return Boolean(on)
    }
  })
  return { loading, seen: () => !attributes.has('data-loading') }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('an app frame while it loads', () => {
  it('is not seen until its page has drawn, when the page says it will tell', () => {
    const { loading, seen } = frame()
    expect(seen()).toBe(false)
    loading.hello(true)
    loading.loaded()
    vi.advanceTimersByTime(1999)
    expect(seen()).toBe(false)
    loading.shown()
    expect(seen()).toBe(true)
  })

  it('is shown at the hello of a page that promises nothing', () => {
    const { loading, seen } = frame()
    loading.hello(false)
    expect(seen()).toBe(true)
  })

  it('waits two seconds after its load for a page that says no hello', () => {
    const { loading, seen } = frame()
    loading.loaded()
    vi.advanceTimersByTime(1999)
    expect(seen()).toBe(false)
    vi.advanceTimersByTime(1)
    expect(seen()).toBe(true)
  })

  it('is shown after two seconds when the page never says it has drawn', () => {
    const { loading, seen } = frame()
    loading.hello(true)
    vi.advanceTimersByTime(2000)
    expect(seen()).toBe(true)
  })

  it('stays seen when the page says hello again', () => {
    const { loading, seen } = frame()
    loading.hello(true)
    loading.shown()
    loading.hello(true)
    expect(seen()).toBe(true)
  })

  it('leaves no timer behind', () => {
    const { loading } = frame()
    loading.hello(true)
    loading.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})
