import { describe, expect, it } from 'vitest'
import { generatePassword } from './password'

describe('generatePassword', () => {
  it('makes groups of unambiguous letters and digits, different each time', () => {
    const p = generatePassword()
    expect(p).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{4}(-[a-km-zA-HJ-NP-Z2-9]{4}){3}$/)
    expect(new Set(Array.from({ length: 50 }, () => generatePassword())).size).toBe(50)
    expect(generatePassword(2, 5)).toMatch(/^\S{5}-\S{5}$/)
  })
})
