// The package ships no types; only the default export is used (src/lib/polyfills.ts).
declare module '@ungap/structured-clone' {
  export default function structuredClone<T>(value: T): T;
}
