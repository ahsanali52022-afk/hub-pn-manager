/** Extract a readable message from a $fetch / API error. */
export function apiErrorMessage(error: unknown): string {
  const err = error as any
  const data = err?.data ?? err?.response?._data

  if (data && typeof data === 'object') {
    if (typeof data.message === 'string' && data.message) return data.message

    if (data.errors && typeof data.errors === 'object') {
      const first = Object.values(data.errors)[0]
      if (Array.isArray(first) && typeof first[0] === 'string') return first[0]
      if (typeof first === 'string') return first
    }
  }

  if (typeof err?.data?.message === 'string') return err.data.message
  if (typeof err?.message === 'string' && err.message && !/\[(GET|POST|PUT|DELETE)\]/i.test(err.message)) {
    return err.message
  }

  const status = err?.statusCode ?? err?.response?.status
  if (status === 401) return 'Your session has expired. Please sign in again.'
  if (status === 403) return 'You do not have permission to do that.'
  if (status === 404) return 'The requested resource was not found.'
  if (status === 422) return 'Please check the entered values and try again.'
  if (status === 429) return 'Too many requests. Please wait a moment and try again.'
  if (status >= 500) return 'The server ran into a problem. Please try again.'

  return 'Something went wrong. Please try again.'
}
