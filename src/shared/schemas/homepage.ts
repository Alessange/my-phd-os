import { z } from 'zod'

// Validate the authority before URL normalization removes an explicit default port or empty userinfo.
export const homepageUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .regex(/^https:\/\/[^\s/:@?#\\]+(?:\/[^\s?#\\]*)?$/i)
  .pipe(z.url({ protocol: /^https$/, hostname: z.regexes.domain, normalize: true }))
  .pipe(
    z
      .string()
      .max(2048)
      .refine(
        (url) =>
          !/\.(localhost|local|internal|lan|home|arpa|onion|invalid|test)$/.test(
            new URL(url).hostname
          )
      )
  )

const id = z.uuidv4()
const coordinate = z.int().min(0).max(65535)
const bounds = z.strictObject({
  x: coordinate,
  y: coordinate,
  width: coordinate.positive(),
  height: coordinate.positive()
})

export const homepageRequestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('get') }),
  z.strictObject({ action: z.literal('set'), url: homepageUrlSchema.nullable() }),
  z.strictObject({ action: z.literal('open'), id, bounds }),
  z.strictObject({ action: z.literal('resize'), id, bounds }),
  z.strictObject({ action: z.literal('focus'), id }),
  z.strictObject({ action: z.literal('close'), id })
])

export type HomepageRequest = z.infer<typeof homepageRequestSchema>
