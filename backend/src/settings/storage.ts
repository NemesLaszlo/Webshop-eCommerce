import { z } from 'zod'
import { optional } from './values.ts'

export interface S3Settings {
  kind: 's3'
  bucket: string
  region: string
  endpoint: string | null
}

export interface AzureSettings {
  kind: 'azure'
  container: string
  connectionString: string
}

export type StorageSettings = { kind: 'folder'; folder: string } | S3Settings | AzureSettings

const folder = z.object({
  STORAGE: z.literal('folder'),
  STORAGE_FOLDER: optional(z.string().default('files')),
}).transform((values): StorageSettings => ({ kind: 'folder', folder: values.STORAGE_FOLDER }))

// Those that are needed go through `optional` too: it only turns empty text into "not set", and then the schema inside says that they are missing.
const s3 = z.object({
  STORAGE: z.literal('s3'),
  S3_BUCKET: optional(z.string('It is needed for STORAGE=s3.')),
  S3_REGION: optional(z.string('It is needed for STORAGE=s3. Providers without regions often want "auto" or "us-east-1".')),
  /** Only for other providers than Amazon. */
  S3_ENDPOINT: optional(z.url({ protocol: /^https?$/, error: 'Write the whole address, such as https://s3.example.com.' }).optional()),
}).transform((values): StorageSettings => ({ kind: 's3', bucket: values.S3_BUCKET, region: values.S3_REGION, endpoint: values.S3_ENDPOINT ?? null }))

const azure = z.object({
  STORAGE: z.literal('azure'),
  AZURE_STORAGE_CONTAINER: optional(z.string('It is needed for STORAGE=azure.')),
  AZURE_STORAGE_CONNECTION_STRING: optional(z.string('It is needed for STORAGE=azure.')),
}).transform((values): StorageSettings => ({
  kind: 'azure', container: values.AZURE_STORAGE_CONTAINER, connectionString: values.AZURE_STORAGE_CONNECTION_STRING,
}))

/** Where files are kept. Only the settings of the chosen storage are read, so the others may be wrong. */
export const storageSettings = z.looseObject({ STORAGE: optional(z.enum(['folder', 's3', 'azure'], 'Write folder, s3 or azure.').default('folder')) })
  .pipe(z.discriminatedUnion('STORAGE', [folder, s3, azure]))
