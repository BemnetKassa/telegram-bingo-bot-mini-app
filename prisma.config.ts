import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma CLI config (Prisma Studio, db pull). The app runtime does not use
// Prisma; it talks to Postgres through the pg driver in apps/api.
// Prefer the direct/unpooled Neon URL for schema introspection and Studio.
const databaseUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: databaseUrl ?? "",
  },
});
