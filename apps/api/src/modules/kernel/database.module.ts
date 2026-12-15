import { Global, Module } from "@nestjs/common";
import { createDbFromConnectionString, type DbLike } from "@erp/db";
import { DRIZZLE_DB } from "./types.js";

export type DbProvider = DbLike;

@Global()
@Module({
  providers: [
    {
      provide: DRIZZLE_DB,
      useFactory: (): DbLike => {
        const url =
          process.env.DATABASE_URL_APP ??
          process.env.DATABASE_URL ??
          "postgres://erp:erp@localhost:5432/erp";
        return createDbFromConnectionString(url).db;
      },
    },
  ],
  exports: [DRIZZLE_DB],
})
export class DatabaseModule {}
