import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

function concatBytes(...parts) {
  return Buffer.concat(parts.map((part) => Buffer.from(part)));
}

function sha256(value) {
  return createHash("sha256").update(value).digest();
}

function b64url(value) {
  return Buffer.from(value).toString("base64url");
}

function encodeLen(major, len) {
  const mt = major << 5;
  if (len < 24) return Buffer.from([mt | len]);
  if (len < 256) return Buffer.from([mt | 24, len]);
  if (len < 65536) {
    const buf = Buffer.alloc(3);
    buf[0] = mt | 25;
    buf.writeUInt16BE(len, 1);
    return buf;
  }
  const buf = Buffer.alloc(5);
  buf[0] = mt | 26;
  buf.writeUInt32BE(len, 1);
  return buf;
}

function encodeCbor(value) {
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    const bytes = Buffer.from(value);
    return concatBytes(encodeLen(2, bytes.length), bytes);
  }
  if (typeof value === "string") {
    const bytes = Buffer.from(value, "utf8");
    return concatBytes(encodeLen(3, bytes.length), bytes);
  }
  if (typeof value === "number") {
    if (!Number.isInteger(value)) throw new Error("CBOR encoder only supports integers");
    if (value >= 0) return encodeLen(0, value);
    return encodeLen(1, -1 - value);
  }
  if (value instanceof Map) {
    const parts = [encodeLen(5, value.size)];
    for (const [key, entry] of value.entries()) {
      parts.push(encodeCbor(key), encodeCbor(entry));
    }
    return concatBytes(...parts);
  }
  if (Array.isArray(value)) {
    const parts = [encodeLen(4, value.length)];
    for (const entry of value) parts.push(encodeCbor(entry));
    return concatBytes(...parts);
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value);
    const parts = [encodeLen(5, entries.length)];
    for (const [key, entry] of entries) {
      parts.push(encodeCbor(key), encodeCbor(entry));
    }
    return concatBytes(...parts);
  }
  throw new Error("Unsupported CBOR value");
}

function coseEs256Key(jwk) {
  const x = Buffer.from(jwk.x, "base64url");
  const y = Buffer.from(jwk.y, "base64url");
  return encodeCbor(new Map([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, x],
    [-3, y]
  ]));
}

function clientDataJSON({ type, challenge, origin }) {
  return Buffer.from(JSON.stringify({
    type,
    challenge,
    origin,
    crossOrigin: false
  }), "utf8");
}

function authData({ rpID, flags, counter, attested }) {
  const rpIdHash = sha256(Buffer.from(rpID, "utf8"));
  const count = Buffer.alloc(4);
  count.writeUInt32BE(counter >>> 0, 0);
  if (!attested) return concatBytes(rpIdHash, Buffer.from([flags]), count);
  const credIdLen = Buffer.alloc(2);
  credIdLen.writeUInt16BE(attested.credentialId.length, 0);
  return concatBytes(
    rpIdHash,
    Buffer.from([flags]),
    count,
    attested.aaguid,
    credIdLen,
    attested.credentialId,
    attested.coseKey
  );
}

export function createSoftwareAuthenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const credentialId = randomBytes(32);
  const coseKey = coseEs256Key(jwk);
  let counter = 0;

  return {
    credentialId: b64url(credentialId),
    register({ challenge, origin, rpID }) {
      counter += 1;
      const attested = authData({
        rpID,
        flags: 0x45,
        counter,
        attested: {
          aaguid: Buffer.alloc(16),
          credentialId,
          coseKey
        }
      });
      const attestationObject = encodeCbor({
        fmt: "none",
        attStmt: {},
        authData: attested
      });
      const clientData = clientDataJSON({
        type: "webauthn.create",
        challenge,
        origin
      });
      const id = b64url(credentialId);
      return {
        id,
        rawId: id,
        type: "public-key",
        authenticatorAttachment: "platform",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(clientData),
          attestationObject: b64url(attestationObject),
          transports: ["internal"]
        }
      };
    },
    authenticate({ challenge, origin, rpID, userHandle }) {
      counter += 1;
      const authenticatorData = authData({
        rpID,
        flags: 0x05,
        counter
      });
      const clientData = clientDataJSON({
        type: "webauthn.get",
        challenge,
        origin
      });
      const signature = sign("sha256", concatBytes(authenticatorData, sha256(clientData)), {
        key: privateKey,
        dsaEncoding: "der"
      });
      const id = b64url(credentialId);
      return {
        id,
        rawId: id,
        type: "public-key",
        authenticatorAttachment: "platform",
        clientExtensionResults: {},
        response: {
          clientDataJSON: b64url(clientData),
          authenticatorData: b64url(authenticatorData),
          signature: b64url(signature),
          userHandle: userHandle || null
        }
      };
    }
  };
}
