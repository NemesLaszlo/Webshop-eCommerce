import type { z } from 'zod'
import type { ErrorCode } from './errors.ts'

/** Who may call an endpoint. An admin may also call what customers may. */
export type Access = 'public' | 'customer' | 'admin'

type Schema = z.ZodType | undefined

/**
 * One endpoint of the API. The server checks what comes in with it, the web client takes its types from it, and the OpenAPI document
 * is written from it. So the three cannot disagree.
 */
export interface Endpoint<P extends Schema = Schema, Q extends Schema = Schema, B extends Schema = Schema, R extends Schema = Schema, A extends Access = Access> {
  method: 'get' | 'post' | 'put' | 'delete'
  /** Parameters are written as `:name`. */
  path: string
  access: A
  summary: string
  params?: P
  query?: Q
  body?: B
  /** Without one, the answer is 204 with no body. */
  response?: R
  /** What it returns apart from the errors that every endpoint can have. */
  errors?: readonly ErrorCode[]
}

export const defineEndpoint = <
  A extends Access, P extends Schema = undefined, Q extends Schema = undefined, B extends Schema = undefined, R extends Schema = undefined,
>(endpoint: Endpoint<P, Q, B, R, A>): Endpoint<P, Q, B, R, A> => endpoint

/** The schema in one part of an endpoint, or never if it has none. */
type SchemaOf<E extends Endpoint, K extends 'params' | 'query' | 'body' | 'response'> = Extract<E[K], z.ZodType>
type Checked<S extends z.ZodType> = [S] extends [never] ? undefined : z.output<S>

/** What the server's handler gets: checked, with the defaults filled in. */
export interface HandlerInput<E extends Endpoint> {
  params: Checked<SchemaOf<E, 'params'>>
  query: Checked<SchemaOf<E, 'query'>>
  body: Checked<SchemaOf<E, 'body'>>
}
export type ResponseOf<E extends Endpoint> = [SchemaOf<E, 'response'>] extends [never] ? void : z.output<SchemaOf<E, 'response'>>

type Part<K extends string, S extends z.ZodType> =
  [S] extends [never] ? unknown : object extends z.input<S> ? { [key in K]?: z.input<S> } : { [key in K]: z.input<S> }
/** What a client passes: only the parts that the endpoint has. */
export type RequestOf<E extends Endpoint> = Part<'params', SchemaOf<E, 'params'>> & Part<'query', SchemaOf<E, 'query'>> & Part<'body', SchemaOf<E, 'body'>>
