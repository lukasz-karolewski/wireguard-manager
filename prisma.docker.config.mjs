// Prisma config used inside the release Docker image to run `prisma migrate deploy`.
// It has no imports: the image only ships the Prisma CLI (in /app/migrate), not
// `prisma/config` or `dotenv`, so this file must resolve on its own.
// Keep in sync with prisma.config.ts.
export default {
  datasource: {
    url: process.env.DATABASE_URL,
  },
  migrations: {
    path: "prisma/migrations",
  },
  schema: "prisma/schema.prisma",
};
