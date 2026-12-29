/**
 * Random passwords for new accounts: groups of letters and digits ("k7Tm-qX4p-Wz9e-hB3c"),
 * without the characters that are easy to mix up when read or typed (0 O o 1 l I). 16 random
 * characters from 54: about 92 bits.
 */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generatePassword(groups = 4, size = 4): string {
  const out: string[] = []
  // rejection sampling: no bias towards the first characters of the alphabet
  const limit = 256 - (256 % ALPHABET.length)
  const buf = new Uint8Array(64)
  let chars = ''
  while (chars.length < groups * size) {
    crypto.getRandomValues(buf)
    for (const b of buf) if (b < limit && chars.length < groups * size) chars += ALPHABET[b % ALPHABET.length]
  }
  for (let i = 0; i < groups; i++) out.push(chars.slice(i * size, (i + 1) * size))
  return out.join('-')
}
