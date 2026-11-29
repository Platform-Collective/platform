import { SlidingWindowRateLimitter } from '../sliding'

describe('SlidingWindowRateLimitter', () => {
  let clock = 100000

  beforeEach(() => {
    // Mock Date.now to control time
    clock = 100000
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('should allow requests within the limit', () => {
    const limiter = new SlidingWindowRateLimitter(5, 60000, () => clock)

    for (let i = 0; i < 5; i++) {
      const result = limiter.checkRateLimit('user1')
      expect(result.remaining).toBe(5 - i - 1)
      expect(result.limit).toBe(5)
      expect(result.retryAfter).toBeUndefined()
    }

    // The next request should hit the limit
    const result = limiter.checkRateLimit('user1')
    expect(result.remaining).toBe(0)
    expect(result.retryAfter).toBeDefined()
  })

  it('should reject requests beyond the limit', () => {
    const limiter = new SlidingWindowRateLimitter(3, 60000, () => clock)

    // Use up the limit
    limiter.checkRateLimit('user1')
    limiter.checkRateLimit('user1')
    limiter.checkRateLimit('user1')

    // This should be limited
    const result = limiter.checkRateLimit('user1')
    expect(result.remaining).toBe(0)
    expect(result.retryAfter).toBeDefined()
  })

  it('should allow new requests as the window slides', () => {
    const limiter = new SlidingWindowRateLimitter(2, 10000, () => clock)

    // Use up the limit
    limiter.checkRateLimit('user1')
    limiter.checkRateLimit('user1')

    // This should be limited
    expect(limiter.checkRateLimit('user1').remaining).toBe(0)

    // Move time forward by 5 seconds (half the window)
    clock += 5 * 1000 // 5 seconds

    // Should still have one request outside the current window
    // and one within, so we can make one more request
    const result = limiter.checkRateLimit('user1')
    expect(result.remaining).toBe(0) // Now at limit again

    // Move time forward by full window
    clock += 11 * 1000 // 1011 seconds

    // All previous requests should be outside the window
    const newResult = limiter.checkRateLimit('user1')
    expect(newResult.remaining).toBe(1) // One request used, one remaining
    expect(limiter.checkRateLimit('user1').remaining).toBe(0) // Now at limit again
  })

  it('should handle different identifiers separately', () => {
    const limiter = new SlidingWindowRateLimitter(2, 60000, () => clock)

    limiter.checkRateLimit('user1')
    limiter.checkRateLimit('user1')

    // User1 should be at limit
    expect(limiter.checkRateLimit('user1').remaining).toBe(0)

    // Different user should have separate limit
    expect(limiter.checkRateLimit('user2').remaining).toBe(1)
    expect(limiter.checkRateLimit('user2').remaining).toBe(0)

    // Both users should be at their limits
    expect(limiter.checkRateLimit('user1').remaining).toBe(0)
    expect(limiter.checkRateLimit('user2').remaining).toBe(0)
  })

  it('should handle sliding window correctly', () => {
    const limiter = new SlidingWindowRateLimitter(10, 60000, () => clock)

    // Use up half the capacity
    for (let i = 0; i < 5; i++) {
      limiter.checkRateLimit('user1')
    }

    // Move halfway through the window
    clock += 30 * 1000 + 1 // 30 seconds

    // Make some more requests
    for (let i = 0; i < 7; i++) {
      const result = limiter.checkRateLimit('user1')
      if (i < 5) {
        expect(result.remaining).toBeGreaterThanOrEqual(0)
      } else {
        expect(result.remaining).toBe(0)
        expect(result.retryAfter).toBeDefined()
        break
      }
    }
  })

  it('counts only admitted requests and derives retries from their timestamps', () => {
    const limiter = new SlidingWindowRateLimitter(2, 1000, () => clock)
    limiter.checkRateLimit('user1')
    limiter.checkRateLimit('user1')

    for (let i = 0; i < 10; i++) {
      const result = limiter.checkRateLimit('user1')
      expect(result.current).toBe(2)
      expect(result.retryAfter).toBe(1001 - i)
      clock++
    }
  })

  it('recovers as admitted requests expire even while requests are being rejected', () => {
    const limiter = new SlidingWindowRateLimitter(2, 1000, () => clock)
    limiter.checkRateLimit('user1')
    clock += 500
    limiter.checkRateLimit('user1')

    for (let i = 0; i < 10; i++) {
      clock += 40
      limiter.checkRateLimit('user1')
    }

    clock += 100
    const atExpiry = limiter.checkRateLimit('user1')
    clock += 1000
    const result = limiter.checkRateLimit('user1')
    expect(result).toMatchObject({ current: 1, remaining: 1 })
    expect(result.retryAfter).toBeUndefined()
    expect(atExpiry).toMatchObject({ current: 2, remaining: 0 })
    expect(atExpiry.retryAfter).toBeUndefined()
  })
})
