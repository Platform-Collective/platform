import type { RateLimitInfo } from './rpc'

export class SlidingWindowRateLimitter {
  private readonly rateLimits = new Map<string, number[]>()

  constructor (
    readonly rateLimitMax: number,
    readonly rateLimitWindow: number,
    readonly now: () => number = Date.now
  ) {
    this.rateLimitMax = rateLimitMax
    this.rateLimitWindow = rateLimitWindow
  }

  public checkRateLimit (groupId: string): RateLimitInfo {
    const now = this.now()
    const windowStart = now - this.rateLimitWindow

    const requests = this.rateLimits.get(groupId)?.filter((time) => time > windowStart) ?? []
    this.rateLimits.set(groupId, requests)
    const reset = now + this.rateLimitWindow
    const available = this.rateLimitMax - requests.length

    if (available <= 0) {
      const oldest = requests[0] ?? now
      return {
        remaining: 0,
        current: requests.length,
        limit: this.rateLimitMax,
        reset,
        retryAfter: Math.max(1, oldest - windowStart + 1)
      }
    }

    if (available > 0) {
      requests.push(now)
    }
    return {
      remaining: this.rateLimitMax - requests.length,
      current: requests.length,
      limit: this.rateLimitMax,
      reset
    }
  }

  // Add a reset method for testing purposes
  public reset (): void {
    this.rateLimits.clear()
  }
}
