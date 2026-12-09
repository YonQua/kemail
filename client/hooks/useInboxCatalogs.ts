import { useCallback, useMemo, useState } from 'react'
import {
  attachRecipientTag,
  deleteTag,
  detachRecipientTag,
  listRecipientDomains,
  listTags,
  renameTag,
  type TagMutationResult,
} from '../api/tags'
import type { TagRecord } from '../api/types'

interface UseInboxCatalogsOptions {
  token: string
  canAdmin: boolean
  onRecipientTagsUpdated: (recipientKey: string, tagIds: number[]) => void
  onTagDeleted: (tagId: number) => void
  onError: (message: string) => void
}

export function useInboxCatalogs({
  token,
  canAdmin,
  onRecipientTagsUpdated,
  onTagDeleted,
  onError,
}: UseInboxCatalogsOptions) {
  const [tags, setTags] = useState<TagRecord[]>([])
  const [domains, setDomains] = useState<string[]>([])
  const [tagBusy, setTagBusy] = useState(false)
  const [tagError, setTagError] = useState('')

  const loadTags = useCallback(async () => {
    try {
      const data = await listTags(token)
      setTags(data.tags || [])
    } catch {
      // Non-fatal catalog error
    }
  }, [token])

  const loadDomains = useCallback(async () => {
    try {
      const data = await listRecipientDomains(token)
      setDomains(data.domains || [])
    } catch {
      // Non-fatal catalog error
    }
  }, [token])

  const reloadAll = useCallback(() => {
    void loadTags()
    void loadDomains()
  }, [loadDomains, loadTags])

  const runMutation = useCallback(
    async (
      action: () => Promise<TagMutationResult>,
      options: { deletedTagId?: number; inlineError?: boolean } = {}
    ): Promise<boolean> => {
      if (tagBusy || !canAdmin) return false
      setTagBusy(true)
      setTagError('')
      try {
        const result = await action()
        if (Array.isArray(result.tag_ids) && result.recipient_key) {
          onRecipientTagsUpdated(result.recipient_key, result.tag_ids)
        }
        await loadTags()
        if (options.deletedTagId) onTagDeleted(options.deletedTagId)
        return true
      } catch (err) {
        const msg = `标签操作失败：${(err as Error).message}`
        if (options.inlineError) setTagError(msg)
        else onError(msg)
        return false
      } finally {
        setTagBusy(false)
      }
    },
    [canAdmin, loadTags, onError, onRecipientTagsUpdated, onTagDeleted, tagBusy]
  )

  const addRecipientTag = useCallback(
    (mailId: number, name: string) => runMutation(() => attachRecipientTag(token, mailId, name)),
    [runMutation, token]
  )

  const removeRecipientTag = useCallback(
    (mailId: number, tagId: number) => runMutation(() => detachRecipientTag(token, mailId, tagId)),
    [runMutation, token]
  )

  const renameTagById = useCallback(
    (tagId: number, name: string) =>
      runMutation(() => renameTag(token, tagId, name), { inlineError: true }),
    [runMutation, token]
  )

  const deleteTagById = useCallback(
    (tagId: number) =>
      runMutation(() => deleteTag(token, tagId), { deletedTagId: tagId, inlineError: true }),
    [runMutation, token]
  )

  return useMemo(
    () => ({
      tags,
      domains,
      tagBusy,
      tagError,
      clearTagError: () => setTagError(''),
      reloadAll,
      addRecipientTag,
      removeRecipientTag,
      renameTagById,
      deleteTagById,
    }),
    [
      addRecipientTag,
      deleteTagById,
      domains,
      reloadAll,
      removeRecipientTag,
      renameTagById,
      tagBusy,
      tagError,
      tags,
    ]
  )
}
