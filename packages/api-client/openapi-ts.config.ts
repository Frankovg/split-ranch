import { defineConfig } from '@hey-api/openapi-ts';

/**
 * Zod schemas generated from the API's OpenAPI document (exported from the Pydantic models),
 * so forms validate with the API's own limits and formats. Only the Zod plugin runs: requests
 * go through openapi-fetch with the types from openapi-typescript (src/schema.d.ts).
 */
export default defineConfig({
  input: 'openapi.json',
  output: { path: 'src/zod', clean: true },
  plugins: [{ name: 'zod', definitions: true, requests: false, responses: false }],
});
