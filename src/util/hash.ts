import crypto from 'node:crypto'

export function sha256Hex (data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex')
}

export function base64url (data: Uint8Array): string {
  return Buffer.from(data).toString('base64url')
}
