import PQueue from 'p-queue'

export const bitrixQueue = new PQueue({
  intervalCap: 2,
  interval: 1000
})

/**
 * Runs an operation through the bitrix queue.
 *
 * The queue resolves without a result if it dropped the operation, which the bitrix client does not expect.
 */
export async function runInBitrixQueue<T> (operation: () => Promise<T>): Promise<T> {
  const result = await bitrixQueue.add(operation)
  if (result === undefined) {
    throw new Error('The bitrix queue dropped the operation')
  }
  return result
}
