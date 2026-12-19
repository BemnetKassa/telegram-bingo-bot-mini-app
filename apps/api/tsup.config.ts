import { defineConfig } from "tsup";

export default defineConfig({
  // @bingo/shared is consumed as TypeScript source (`exports: ./src/index.ts`),
  // which Node cannot import from the compiled dist. Bundle it into the API
  // output so `npm run start` works without a separate shared build step.
  noExternal: ["@bingo/shared"],
});
