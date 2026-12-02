// Creates and caches grpc-js clients per server configuration.

import { readFileSync } from 'node:fs'
import tls from 'node:tls'
import * as grpc from '@grpc/grpc-js'
import type { GrpcServerConfig } from '@shared/types'

const MAX_MESSAGE_BYTES = 64 * 1024 * 1024

interface CachedClient {
  key: string
  client: grpc.Client
}

const clients = new Map<string, CachedClient>()

// Strips a URL scheme and trailing slash so "https://host:443/" becomes "host:443".
export function normalizeAddress(address: string): string {
  return address
    .trim()
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/\/+$/, '')
}

// Node bundles its own root certificates; corporate CAs only live in the OS store.
function rootCertificates(): Buffer {
  const certs = new Set<string>()
  for (const store of ['default', 'system'] as const) {
    try {
      for (const cert of tls.getCACertificates(store)) certs.add(cert)
    } catch {
      // Older runtimes do not know the system store, the default one is enough there.
    }
  }
  return Buffer.from([...certs].join('\n'))
}

function credentials(server: GrpcServerConfig): grpc.ChannelCredentials {
  const t = server.tls
  if (!t.enabled) return grpc.credentials.createInsecure()
  const ca = t.caPath ? readFileSync(t.caPath) : rootCertificates()
  const key = t.keyPath ? readFileSync(t.keyPath) : null
  const cert = t.certPath ? readFileSync(t.certPath) : null
  const verify: grpc.VerifyOptions = {}
  if (t.skipHostnameCheck) verify.checkServerIdentity = () => undefined
  return grpc.credentials.createSsl(ca, key, cert, verify)
}

function channelOptions(server: GrpcServerConfig): grpc.ChannelOptions {
  const options: grpc.ChannelOptions = {
    'grpc.max_receive_message_length': MAX_MESSAGE_BYTES,
    'grpc.max_send_message_length': MAX_MESSAGE_BYTES
  }
  const authority = server.tls.authority?.trim()
  if (authority) {
    options['grpc.default_authority'] = authority
    if (server.tls.enabled) options['grpc.ssl_target_name_override'] = authority
  }
  return options
}

function cacheKey(server: GrpcServerConfig): string {
  return JSON.stringify([normalizeAddress(server.address), server.tls])
}

export function getClient(server: GrpcServerConfig): grpc.Client {
  const key = cacheKey(server)
  const cached = clients.get(server.id)
  if (cached && cached.key === key) return cached.client
  cached?.client.close()
  const client = new grpc.Client(normalizeAddress(server.address), credentials(server), channelOptions(server))
  clients.set(server.id, { key, client })
  return client
}

export function closeClient(serverId: string): void {
  clients.get(serverId)?.client.close()
  clients.delete(serverId)
}

export function closeAllClients(): void {
  for (const { client } of clients.values()) client.close()
  clients.clear()
}

export function deadlineFor(server: GrpcServerConfig): grpc.Deadline {
  return server.timeoutMs > 0 ? Date.now() + server.timeoutMs : Infinity
}

const passthrough = (value: Buffer): Buffer => value

export const rawSerialize = passthrough
export const rawDeserialize = passthrough
