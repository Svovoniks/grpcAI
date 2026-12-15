import { useMemo } from 'react'
import type { GrpcSchema, HttpSchema, ResponseState, ServerConfig, TabState } from '@shared/types'
import { CUSTOM_OPERATION } from '@shared/types'
import { findService, isAgentRequest, serverLabel, streamingLabel } from '../model'
import { RunMark } from './RunMark'
import { SearchSelect, type PickerOption } from './SearchSelect'

interface Props {
  tab: TabState
  server: ServerConfig
  schema: GrpcSchema | HttpSchema
  response?: ResponseState
  findMethodRequest: number
  onSelectService: (service: string) => void
  onSelectMethod: (method: string) => void
  onSend: () => void
  onCancel: () => void
}

export function serviceOptions(schema: GrpcSchema | HttpSchema): PickerOption[] {
  if (schema.kind === 'grpc') {
    return schema.services.map((s) => {
      const pkg = s.fullName.slice(0, -s.name.length - 1)
      return { value: s.fullName, label: s.name, hint: pkg || undefined }
    })
  }
  if (!schema.groups.length) return [{ value: CUSTOM_OPERATION, label: 'Custom requests' }]
  return schema.groups.map((g) => ({ value: g.name, label: g.name, hint: `${g.operations.length} operations` }))
}

function methodOptions(schema: GrpcSchema | HttpSchema, service?: string): PickerOption[] {
  if (schema.kind === 'grpc') {
    return (findService(schema, service)?.methods ?? []).map((m) => ({
      value: m.name,
      label: m.name,
      hint: streamingLabel(m) ?? undefined
    }))
  }
  const group = schema.groups.find((g) => g.name === service)
  return [
    ...(group?.operations ?? []).map((o) => ({ value: o.id, label: `${o.method} ${o.path}`, hint: o.summary })),
    { value: CUSTOM_OPERATION, label: 'Custom request' }
  ]
}

export function RequestBar({
  tab,
  server,
  schema,
  response,
  findMethodRequest,
  onSelectService,
  onSelectMethod,
  onSend,
  onCancel
}: Props) {
  const services = useMemo(() => serviceOptions(schema), [schema])
  const methods = useMemo(() => methodOptions(schema, tab.service), [schema, tab.service])
  const isGrpc = schema.kind === 'grpc'

  const service = tab.service ?? ''
  const knownService = services.some((o) => o.value === service)
  const method = tab.method ?? ''
  const knownMethod = knownService && methods.some((o) => o.value === method)

  return (
    <div className="request-bar">
      <SearchSelect
        options={services}
        value={knownService ? service : ''}
        prefix={serverLabel(server)}
        placeholder={service ? `${service} (not found)` : 'Pick a service'}
        searchPlaceholder={isGrpc ? 'Search services' : 'Search groups'}
        noun={isGrpc ? 'services' : 'groups'}
        title={isGrpc ? 'Service' : 'Operation group'}
        onChange={onSelectService}
      />
      <SearchSelect
        options={methods}
        value={knownMethod ? method : ''}
        placeholder={!knownService ? 'Pick a service first' : method ? `${method} (not found)` : 'Pick a method'}
        searchPlaceholder={isGrpc ? 'Search methods' : 'Search operations'}
        noun={isGrpc ? 'methods' : 'operations'}
        title="Find method (⌘P)"
        openRequest={findMethodRequest}
        onChange={onSelectMethod}
      />
      {isAgentRequest(tab) && <RunMark response={response} />}
      {response?.running ? (
        <button className="btn primary" onClick={onCancel}>
          Cancel
        </button>
      ) : (
        <button className="btn primary" disabled={!knownMethod} onClick={onSend} title="Send (⌘↵)">
          Send
        </button>
      )}
    </div>
  )
}
