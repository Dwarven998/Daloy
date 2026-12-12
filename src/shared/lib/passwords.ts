import bcrypt from 'bcryptjs';

export const BCRYPT_ROUNDS = 12;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// Compared against when a username doesn't exist, so a failed sign-in takes
// the same time whether or not the account exists (no username enumeration).
let dummyHash: string | null = null;
export function dummyPasswordHash(): string {
  dummyHash ??= bcrypt.hashSync('not-a-real-password-0000', BCRYPT_ROUNDS);
  return dummyHash;
}
