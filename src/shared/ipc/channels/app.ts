import { emptyRequestSchema } from '../../schemas/common'
import {
  logRequestSchema,
  miniListRequestSchema,
  miniModeRequestSchema,
  openExternalRequestSchema
} from '../../schemas/app'
import { homepageRequestSchema } from '../../schemas/homepage'
import type { AppInfo } from '../../types/app'
import type { OkResponse } from '../../types/common'
import { defineChannel } from '../defineChannel'

export const appChannels = {
  'app:miniList': defineChannel<
    typeof miniListRequestSchema,
    { bottom: boolean; right: boolean } | null
  >('app:miniList', miniListRequestSchema),
  'app:miniMode': defineChannel<typeof miniModeRequestSchema, boolean>(
    'app:miniMode',
    miniModeRequestSchema
  ),
  'app:homepage': defineChannel<typeof homepageRequestSchema, string | null>(
    'app:homepage',
    homepageRequestSchema
  ),
  'app:getInfo': defineChannel<typeof emptyRequestSchema, AppInfo>(
    'app:getInfo',
    emptyRequestSchema
  ),
  /** Retries opening + migrating the database after a startup failure; responds like `app:getInfo`. */
  'app:retryDatabase': defineChannel<typeof emptyRequestSchema, AppInfo>(
    'app:retryDatabase',
    emptyRequestSchema
  ),
  'app:openExternal': defineChannel<typeof openExternalRequestSchema, OkResponse>(
    'app:openExternal',
    openExternalRequestSchema
  ),
  'app:openDataDirectory': defineChannel<typeof emptyRequestSchema, OkResponse>(
    'app:openDataDirectory',
    emptyRequestSchema
  ),
  'app:log': defineChannel<typeof logRequestSchema, OkResponse>('app:log', logRequestSchema)
}
