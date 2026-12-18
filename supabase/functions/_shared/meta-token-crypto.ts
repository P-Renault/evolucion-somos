/**
 * Shared Meta token crypto for OAuth callbacks, Insights and publication worker.
 * Canonical writes use AES-GCM with decoded hex/base64 key material.
 * Reads also support the legacy interpretation of a 32/48/64-char hex secret
 * as UTF-8 text, so tokens written by older deployments can be migrated.
 */
function cleanSecret(secret: string): string {
  let value = String(secret ?? "").trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function keyCandidates(secret: string): Uint8Array[] {
  const value = cleanSecret(secret);
  if (!value) throw new Error("META_TOKEN_ENCRYPTION_KEY está vacía.");
  const candidates: Uint8Array[] = [];
  const add = (bytes: Uint8Array) => {
    if ([16, 24, 32].includes(bytes.length) && !candidates.some((x) =>
      x.length === bytes.length && x.every((v, i) => v === bytes[i]))) candidates.push(bytes);
  };
  const hexValue = value.replace(/^(?:hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(hexValue)) {
    add(Uint8Array.from(hexValue.match(/.{2}/g)!.map((b) => parseInt(b, 16))));
    // Legacy deployments treated hex text itself as raw UTF-8 AES material.
    add(new TextEncoder().encode(value));
    return candidates;
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    try {
      const decoded = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      add(decoded);
    } catch { /* fall through to UTF-8 */ }
  }
  add(new TextEncoder().encode(value));
  if (!candidates.length) {
    const length = new TextEncoder().encode(value).length;
    throw new Error(`Clave AES inválida: ${length} bytes. Debe representar 16, 24 o 32 bytes.`);
  }
  return candidates;
}

function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("Formato hexadecimal de token cifrado inválido.");
  return Uint8Array.from(value.match(/.{2}/g)!.map((x) => parseInt(x, 16)));
}
function toHex(value: Uint8Array): string {
  return Array.from(value).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function decryptWithCandidates(ciphertext: string, candidates: Uint8Array[]): Promise<string> {
  const parts = ciphertext.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Formato de token cifrado no compatible.");
  const iv = hexToBytes(parts[1]);
  const encrypted = hexToBytes(parts[2]);
  if (iv.length !== 12) throw new Error("Vector IV AES-GCM inválido.");
  let lastError: unknown;
  for (const raw of candidates) {
    try {
      const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, encrypted);
      return new TextDecoder().decode(clear);
    } catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new Error("No se pudo descifrar el token Meta.");
}

export async function encryptMetaToken(token: string, secret: string): Promise<string> {
  const raw = keyCandidates(secret)[0];
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  return `v1.${toHex(iv)}.${toHex(new Uint8Array(encrypted))}`;
}

export async function decryptMetaTokenWithRotation(
  ciphertext: string,
  currentSecret: string,
  previousSecret = "",
): Promise<{ token: string; migrated: boolean; keyFormat: "current" | "legacy-current" | "previous" | "legacy-previous" }> {
  const currentCandidates = keyCandidates(currentSecret);
  try {
    const token = await decryptWithCandidates(ciphertext, [currentCandidates[0]]);
    return { token, migrated: false, keyFormat: "current" };
  } catch {
    if (currentCandidates.length > 1) {
      try {
        const token = await decryptWithCandidates(ciphertext, currentCandidates.slice(1));
        return { token, migrated: true, keyFormat: "legacy-current" };
      } catch { /* try a valid previous key */ }
    }
    if (previousSecret && cleanSecret(previousSecret) !== cleanSecret(currentSecret)) {
      let previousCandidates: Uint8Array[] = [];
      try { previousCandidates = keyCandidates(previousSecret); }
      catch (error) {
        console.warn("META_PREVIOUS_ENCRYPTION_KEY_IGNORED", {
          reason: error instanceof Error ? error.message : "Clave anterior inválida",
        });
      }
      if (previousCandidates.length) {
        try {
          const token = await decryptWithCandidates(ciphertext, [previousCandidates[0]]);
          return { token, migrated: true, keyFormat: "previous" };
        } catch {
          if (previousCandidates.length > 1) {
            try {
              const token = await decryptWithCandidates(ciphertext, previousCandidates.slice(1));
              return { token, migrated: true, keyFormat: "legacy-previous" };
            } catch { /* return a controlled error below */ }
          }
        }
      }
    }
    throw new Error("TOKEN_DECRYPTION_FAILED: el token no se pudo descifrar con la clave actual ni con los formatos heredados compatibles. Si fue cifrado con una clave distinta que ya no está disponible, será necesario renovar la autorización Meta para guardar un token nuevo.");
  }
}
