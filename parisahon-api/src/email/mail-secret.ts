import * as CryptoJS from 'crypto-js';

/**
 * Passwords of the employees' mailboxes (email_transporter.password): reversible (AES with HASH_SECRET),
 * not a hash, because SMTP and IMAP need the password in plain text. A file of its own: the mailbox
 * settings and the IMAP connections both use it and must not import each other.
 */
export function encryptMailPassword(password: string): string {
  return CryptoJS.AES.encrypt(password, process.env.HASH_SECRET).toString();
}

/** '' when the stored value cannot be read (another HASH_SECRET, a damaged row): the login then fails. */
export function decryptMailPassword(encrypted: string): string {
  try {
    return CryptoJS.AES.decrypt(encrypted ?? '', process.env.HASH_SECRET).toString(CryptoJS.enc.Utf8);
  } catch {
    return '';
  }
}
