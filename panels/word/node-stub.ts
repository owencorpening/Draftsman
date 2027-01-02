// What the side panel's bundle gets in place of Node's modules. The Word
// reader imports them for reading .docx files from disk, which the panel never
// does; anything that reaches one is a bug, so it says so.
const missing = (name: string) => () => {
  throw new Error(`${name} isn’t available in the side panel.`);
};
export const createHash = missing('createHash');
export const readFile = missing('readFile');
export const stat = missing('stat');
export default new Proxy({}, { get: (_t, key) => missing(`path.${String(key)}`) });
