export function createMemoryStore() {
  const map = new Map();

  return {
    async get(key, opts = {}) {
      if (!map.has(key)) return null;
      const value = map.get(key);
      if (opts.type === "json") {
        return typeof value === "string" ? JSON.parse(value) : value;
      }
      if (opts.type === "arrayBuffer") {
        if (value instanceof ArrayBuffer) return value;
        if (Buffer.isBuffer(value)) {
          return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
        }
        return value;
      }
      return value;
    },
    async setJSON(key, value) {
      map.set(key, JSON.stringify(value));
    },
    async set(key, value) {
      map.set(key, value);
    },
    async delete(key) {
      map.delete(key);
    },
    async list({ prefix } = {}) {
      const blobs = [...map.keys()]
        .filter((key) => !prefix || key.startsWith(prefix))
        .map((key) => ({ key }));
      return { blobs };
    },
    async getMetadata(key) {
      if (!map.has(key)) return null;
      return { metadata: {} };
    }
  };
}
