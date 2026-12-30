export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return

  const { token, user, fetchMe } = useAuth()
  const isLogin = to.path === '/login' || to.path === '/login/'

  if (isLogin) {
    if (!token.value) return

    const currentUser = user.value ?? await fetchMe()
    if (currentUser) return navigateTo('/')
    return
  }

  if (!token.value) {
    return navigateTo({ path: '/login', query: { redirect: to.fullPath } })
  }

  if (!user.value) {
    const currentUser = await fetchMe()
    if (!currentUser) {
      return navigateTo({ path: '/login', query: { redirect: to.fullPath } })
    }
  }
})
