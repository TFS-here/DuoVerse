import { Global, Module } from "@nestjs/common";
import { validateEnv, type AppEnv } from "./env.schema";

export const APP_ENV = Symbol("APP_ENV");

@Global()
@Module({
  providers: [
    {
      provide: APP_ENV,
      useFactory: (): AppEnv => validateEnv(process.env),
    },
  ],
  exports: [APP_ENV],
})
export class ConfigModule {}
