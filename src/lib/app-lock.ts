import { invokeShell } from '@nimiplatform/kit/shell/renderer/bridge'

// Device-local UI privacy only; never include this file in settings sync/export.
const STORE_PATH = 'app-lock.json'
const ITERATIONS = 600_000
const REMEMBER_DURATION_MS = 24 * 60 * 60 * 1000

export interface AppLockCredential {
  version: 1
  salt: string
  hash: string
}

type DeviceLock = { credential: AppLockCredential | null; rememberUntil: number | null }

async function loadDeviceLock(): Promise<DeviceLock> {
  if (!process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG) return invokeShell<DeviceLock>('notegen.lock.read', {})
  const saved = localStorage.getItem(STORE_PATH)
  return saved === null ? { credential: null, rememberUntil: null } : JSON.parse(saved)
}

async function saveDeviceLock(lock: DeviceLock) {
  if (process.env.NEXT_PUBLIC_NOTEGEN_WEB_CONFIG) localStorage.setItem(STORE_PATH, JSON.stringify(lock))
  else await invokeShell('notegen.lock.write', lock)
}

export async function readAppLock(): Promise<AppLockCredential | null> {
  const value = (await loadDeviceLock()).credential
  if (value === undefined || value === null) return null
  if (typeof value !== 'object'
    || !('version' in value) || value.version !== 1
    || !('salt' in value) || typeof value.salt !== 'string' || !/^[0-9a-f]{32}$/.test(value.salt)
    || !('hash' in value) || typeof value.hash !== 'string' || !/^[0-9a-f]{64}$/.test(value.hash)) {
    throw new Error('Invalid app lock configuration')
  }
  return { version: 1, salt: value.salt, hash: value.hash }
}

export async function isAppLockRemembered(): Promise<boolean> {
  const expiresAt = (await loadDeviceLock()).rememberUntil
  return typeof expiresAt === 'number' && Number.isFinite(expiresAt) && expiresAt > Date.now()
}

export async function setAppLockRemembered(remember: boolean): Promise<void> {
  const lock = await loadDeviceLock()
  await saveDeviceLock({ ...lock, rememberUntil: remember ? Date.now() + REMEMBER_DURATION_MS : null })
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function derive(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bytes = Uint8Array.from(salt.match(/../g) ?? [], byte => parseInt(byte, 16))
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes, iterations: ITERATIONS }, key, 256)
  return hex(new Uint8Array(bits))
}

export async function verifyAppLock(password: string, credential: AppLockCredential): Promise<boolean> {
  return await derive(password, credential.salt) === credential.hash
}

export async function saveAppLock(password: string | null): Promise<void> {
  const salt = password === null ? '' : hex(crypto.getRandomValues(new Uint8Array(16)))
  const credential: AppLockCredential | null = password === null
    ? null
    : { version: 1, salt, hash: await derive(password, salt) }
  await saveDeviceLock({ credential, rememberUntil: null })
}
