import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

export type TokenCipher = {
  encrypt: (plaintext: string) => string;
  decrypt: (ciphertext: string) => string;
};

/**
 * Encrypts OAuth tokens before they reach the database, so a leaked backup or
 * read replica exposes nothing usable. AES-256-GCM authenticates as well as
 * encrypts: a tampered value fails to decrypt instead of decrypting to junk.
 * The version prefix leaves room to rotate keys or algorithms later.
 */
export function createTokenCipher(base64Key: string): TokenCipher {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32)",
    );
  }

  return {
    encrypt(plaintext) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv);
      const body = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
      ]);
      return [VERSION, iv, cipher.getAuthTag(), body]
        .map((part) =>
          typeof part === "string" ? part : part.toString("base64url"),
        )
        .join(".");
    },

    decrypt(ciphertext) {
      const [version, iv, tag, body] = ciphertext.split(".");
      if (version !== VERSION || !iv || !tag || !body) {
        throw new Error("Unrecognised token ciphertext format");
      }
      const decipher = createDecipheriv(
        ALGORITHM,
        key,
        Buffer.from(iv, "base64url"),
      );
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(body, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
