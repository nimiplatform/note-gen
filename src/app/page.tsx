'use client'
import { Store } from '@/lib/nimi/preferences'
import { useRouter  } from 'next/navigation'
import { useEffect } from 'react'
import { isMobileDevice } from '@/lib/check'

export default function Home() {
  const router = useRouter()
  async function init() {
    if (process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG) {
      router.replace('/core/main')
      return
    }
    const store = await Store.load('store.json')
    let currentPage = await store.get<string>('currentPage')
    if (currentPage?.startsWith('/core/knowledge') || currentPage?.startsWith('/mobile/knowledge')) {
      currentPage = isMobileDevice() ? '/mobile/chat' : '/core/main'
      await store.set('currentPage', currentPage)
      await store.save()
    }
    
    if (isMobileDevice()) {
      // 移动端逻辑
      if (currentPage?.includes('/mobile')) {
        router.push(currentPage || '/mobile/chat')
      } else {
        router.push('/mobile/chat')
      }
    } else {
      // PC 端逻辑：将旧路径重定向到新的 /core/main
      if (
        currentPage === '/core/article' ||
        currentPage === '/core/record' ||
        currentPage === '/core/search'
      ) {
        currentPage = '/core/main'
        await store.set('currentPage', '/core/main')
        await store.save()
      }
      
      if (!currentPage?.includes('/mobile')) {
        router.push(currentPage || '/core/main')
      } else {
        router.push('/core/main')
      }
    }
  }
  useEffect(() => {
    init()
  }, [])
}
