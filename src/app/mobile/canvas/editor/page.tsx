'use client'

import { useSearchParams } from 'next/navigation'
import { MobileCanvasEditorScreen } from './screen'

export default function MobileCanvasEditorPage() {
  const searchParams = useSearchParams()
  return <MobileCanvasEditorScreen canvasId={searchParams.get('id') || ''} />
}
