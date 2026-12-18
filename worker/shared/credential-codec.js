export async function createCredentialCodec(secret) {
  if (typeof secret !== 'string' || !/^[0-9a-f]{64}$/i.test(secret)) throw new Error('Invalid encryption key')
  const bytes = Uint8Array.from(secret.match(/../g), (byte) => parseInt(byte, 16))
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt'])
  const encoder = new TextEncoder()
  return {
    async encode(value, address, field) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(address + ':' + field) }, key, encoder.encode(value))
      return { iv: Array.from(iv), data: Array.from(new Uint8Array(data)) }
    },
    async decode(value, address, field) {
      const data = await crypto.subtle.decrypt({
        name: 'AES-GCM', iv: Uint8Array.from(value.iv), additionalData: encoder.encode(address + ':' + field),
      }, key, Uint8Array.from(value.data))
      return new TextDecoder().decode(data)
    },
  }
}
