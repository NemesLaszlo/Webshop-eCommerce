import { api, ERROR_STATUS, errorDTO, type Endpoint, type ErrorCode } from '@webshop/contracts'
import { z } from 'zod'

const SHARED_ERRORS: Record<Endpoint['access'], ErrorCode[]> = {
  public: [], customer: ['account.not_signed_in'], admin: ['account.not_signed_in', 'account.not_allowed'],
}

/** The description of the API in OpenAPI 3.1, written from the same definitions that the server runs with. */
export function createOpenApi(shopName: string, cookieName: string): object {
  const options = { io: 'input', uri: (id: string) => `#/components/schemas/${id}` } as const
  const { schemas } = z.toJSONSchema(z.globalRegistry, options)
  const components = Object.fromEntries(Object.entries(schemas).map(([id, schema]) => [id, clean(schema)]))

  const paths: Record<string, Record<string, object>> = {}
  for (const [tag, endpoints] of Object.entries(api)) {
    for (const [name, endpoint] of Object.entries<Endpoint>(endpoints)) {
      const path = endpoint.path.replace(/:(\w+)/g, '{$1}')
      paths[path] ??= {}
      paths[path][endpoint.method] = describe(tag, name, endpoint)
    }
  }
  return {
    openapi: '3.1.0',
    info: { title: `${shopName} API`, version: '2', description: 'Amounts are whole numbers of the smallest unit of the currency, such as cents. Errors are told apart by their code.' },
    paths,
    components: { schemas: components, securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: cookieName } } },
  }
}

function describe(tag: string, name: string, endpoint: Endpoint): object {
  const codes: ErrorCode[] = [
    ...SHARED_ERRORS[endpoint.access],
    ...(endpoint.method === 'get' ? [] : ['generic.foreign_origin' as const]),
    ...(endpoint.params || endpoint.query || endpoint.body ? ['generic.invalid_input' as const] : []),
    ...(endpoint.errors ?? []),
  ]
  const byStatus = Map.groupBy(codes, (code) => ERROR_STATUS[code])
  return {
    tags: [tag],
    operationId: `${tag}.${name}`,
    summary: endpoint.summary,
    ...(endpoint.access !== 'public' && { security: [{ session: [] }] }),
    parameters: [...parameters('path', endpoint.params), ...parameters('query', endpoint.query)],
    ...(endpoint.body && { requestBody: { required: true, content: { 'application/json': { schema: reference(endpoint.body) } } } }),
    responses: {
      ...(endpoint.response
        ? { 200: { description: 'OK', content: { 'application/json': { schema: reference(endpoint.response) } } } }
        : { 204: { description: 'Done' } }),
      ...Object.fromEntries([...byStatus].map(([status, list]) => [
        status, { description: list.join(', '), content: { 'application/json': { schema: reference(errorDTO) } } },
      ])),
    },
  }
}

function parameters(place: 'path' | 'query', schema: z.ZodType | undefined): object[] {
  if (!schema) return []
  const { properties = {}, required = [] } = z.toJSONSchema(schema, { io: 'input' })
  return Object.entries(properties).map(([name, property]) => ({ name, in: place, required: place === 'path' || required.includes(name), schema: property }))
}

/** A schema with a name becomes a reference. Lists and pages are written out, with references inside. */
function reference(schema: z.ZodType): object {
  const { id } = z.globalRegistry.get(schema) ?? {}
  if (id) return { $ref: `#/components/schemas/${id}` }
  const { $defs, ...inline } = clean(z.toJSONSchema(schema, { io: 'input' })) as { $defs?: object }
  return JSON.parse(JSON.stringify(inline).replaceAll('#/$defs/', '#/components/schemas/')) as object
}

function clean(schema: object): object {
  const { $schema, $id, id, ...rest } = schema as Record<string, unknown>
  return rest
}
