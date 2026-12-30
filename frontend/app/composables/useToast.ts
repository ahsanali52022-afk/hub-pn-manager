export type ToastKind = 'success' | 'error' | 'info'

export interface ToastItem {
  id: number
  kind: ToastKind
  title: string
  message?: string
}

let nextId = 1

export const useToast = () => {
  const toasts = useState<ToastItem[]>('toasts', () => [])

  const remove = (id: number) => {
    toasts.value = toasts.value.filter(toast => toast.id !== id)
  }

  const push = (kind: ToastKind, title: string, message = '', ttl = 4800) => {
    const id = nextId++
    toasts.value.push({ id, kind, title, message })

    if (import.meta.client) {
      window.setTimeout(() => remove(id), ttl)
    }
  }

  return {
    toasts,
    remove,
    success: (title: string, message = '') => push('success', title, message),
    error: (title: string, message = '') => push('error', title, message, 7000),
    info: (title: string, message = '') => push('info', title, message),
  }
}
