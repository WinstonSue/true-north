/** One-use browser invitations and revocable grants for a single Host. */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { Branded } from '@deepseek-ai/dsh-brand'
import { credentialKey, type CredentialProvider, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { z } from 'zod'

const key = credentialKey('client-connection', 'remote-devices')
const device = z.strictObject({
  id: z.uuid().transform(value => value as RemoteDeviceId),
  name: z.string().trim().min(1).max(128),
  origin: z.url({ protocol: /^https$/ }).refine(value => new URL(value).origin === value),
  createdAt: z.int().nonnegative(),
  expiresAt: z.int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
})
const registry = z.strictObject({ version: z.literal(1), devices: z.array(device) })
type Grant = z.output<typeof device>
type Store = Pick<CredentialProvider, 'readRecord' | 'modifyRecord'>

/** Stable identifier for a browser installation, never its bearer credential. */
export type RemoteDeviceId = Branded<'RemoteDeviceId'>
/** Public metadata available to the local device manager. */
export type RemoteDevice = Omit<Grant, 'digest'>

function digest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function metadata({ id, name, origin, createdAt, expiresAt }: Grant): RemoteDevice {
  return { id, name, origin, createdAt, expiresAt }
}

function decode(record: CredentialRecord | undefined): Grant[] {
  if (!record) return []
  const result = registry.safeParse(record.kind === 'grant' ? record.payload : null)
  if (!result.success) throw new Error('Invalid remote device grants')
  return result.data.devices.filter(row => row.expiresAt > Date.now())
}

/** Each listener lifetime owns an invitation set. Only committed device grants survive restart. */
export class DeviceAuth {
  private readonly invitations = new Map<string, { origin: string; expiresAt: number }>()
  private generation = 0

  constructor(
    private readonly store: Store,
    private readonly invitationMs: number,
    private readonly sessionMs: number,
  ) {
    for (const duration of [invitationMs, sessionMs]) {
      if (!Number.isSafeInteger(duration) || duration <= 0 || !Number.isSafeInteger(Date.now() + duration))
        throw new RangeError('Invalid remote access lifetime')
    }
  }

  /** Issue a link for an HTTPS origin already selected by the local owner.
   * @param origin - external, canonical listener origin.
   * @returns cancellation handle, private link and expiration.
   */
  invite(origin: string): { id: string; expiresAt: number; url: string } {
    device.shape.origin.parse(origin)
    const now = Date.now()
    for (const [id, invite] of this.invitations) if (invite.expiresAt <= now) this.invitations.delete(id)
    const token = randomBytes(32).toString('base64url')
    const id = digest(token)
    const expiresAt = now + this.invitationMs
    this.invitations.set(id, { origin, expiresAt })
    return { id, expiresAt, url: origin + '/pair#' + token }
  }

  /** Cancel an unspent invitation.
   * @param id - handle returned at issuance.
   */
  cancel(id: string): void {
    this.invitations.delete(id)
  }

  /** Invalidate outstanding invitations when listeners stop or change address. */
  reset(): void {
    this.generation++
    this.invitations.clear()
  }

  private async update(change: (rows: Grant[]) => Grant[]): Promise<Grant[]> {
    const stored = await this.store.modifyRecord(key, current => Promise.resolve({
      kind: 'grant', payload: { version: 1, devices: change(decode(current)) },
    }))
    if (!stored) throw new Error('Remote device write was not confirmed')
    return decode(stored)
  }

  /** Consume before yielding to storage. An uncertain commit never returns a credential.
   * @param origin - validated request origin.
   * @param token - fragment submitted by the pairing page.
   * @param name - browser label.
   * @returns a new bearer and device metadata, or undefined for an invalid invitation.
   */
  async exchange(origin: string, token: string, name: string): Promise<{ bearer: string; device: RemoteDevice } | undefined> {
    const id = digest(token)
    const invite = this.invitations.get(id)
    if (!invite || invite.origin !== origin || invite.expiresAt <= Date.now()) return
    const generation = this.generation
    const bearer = randomBytes(32).toString('base64url')
    const createdAt = Date.now()
    const grant = device.parse({
      id: randomUUID(), name, origin, createdAt, expiresAt: createdAt + this.sessionMs, digest: digest(bearer),
    })
    this.invitations.delete(id)
    const rows = await this.update(current => generation === this.generation ? [...current, grant] : current)
    if (generation !== this.generation) return
    if (!rows.some(row => row.id === grant.id && row.digest === grant.digest))
      throw new Error('Remote device enrollment was not confirmed')
    return { bearer, device: metadata(grant) }
  }

  /** Resolve only active grants issued for this origin.
   * @param origin - validated listener origin.
   * @param bearer - credential from the secure browser cookie.
   * @returns the admitted device, or undefined when denied.
   */
  async authenticate(origin: string, bearer: string): Promise<RemoteDevice | undefined> {
    const hash = digest(bearer)
    const grant = decode(await this.store.readRecord(key)).find(row => row.origin === origin && row.digest === hash)
    return grant && metadata(grant)
  }

  /** List active devices without exposing credential digests.
   * @returns devices available to the local manager.
   */
  async devices(): Promise<RemoteDevice[]> {
    return decode(await this.store.readRecord(key)).map(metadata)
  }

  /** Change a browser display label without rotating its login.
   * @param id - approved installation.
   * @param name - nonempty owner-selected label.
   */
  async rename(id: RemoteDeviceId, name: string): Promise<void> {
    const label = device.shape.name.parse(name)
    const rows = await this.update(current => current.map(row => row.id === id ? { ...row, name: label } : row))
    if (!rows.some(row => row.id === id && row.name === label)) throw new Error('Device rename was not confirmed')
  }

  /** Remove one device or invalidate all devices and pending invitations.
   * @param target - device id or explicit all-devices selection.
   */
  async revoke(target: RemoteDeviceId | 'all'): Promise<void> {
    if (target === 'all') this.reset()
    const rows = await this.update(current => current.filter(row => target !== 'all' && row.id !== target))
    if (rows.some(row => target === 'all' || row.id === target))
      throw new Error('Remote device revocation was not confirmed')
  }
}
