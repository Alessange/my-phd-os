import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { VoiceLocale, AssistantStatus } from '@shared/voice/types'
import { api } from '@renderer/lib/api'

export function language(): VoiceLocale {
  return localStorage.getItem('voiceLanguage') === 'en-US' ? 'en-US' : 'zh-CN'
}
export const useVoiceStatus = (): UseQueryResult<AssistantStatus, unknown> =>
  useQuery({
    queryKey: ['voice', 'status'],
    queryFn: () => api('voice:status'),
    retry: false,
    staleTime: 0
  })
