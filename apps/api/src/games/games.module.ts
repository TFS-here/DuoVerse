import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { SocialModule } from "../social/social.module";
import { GAMES_REPOSITORY } from "./games.constants";
import { GamesController } from "./games.controller";
import { GamesService } from "./games.service";
import { PrismaGamesRepository } from "./prisma-games.repository";

@Module({
  imports: [AuthModule, SocialModule],
  controllers: [GamesController],
  providers: [
    GamesService,
    PrismaGamesRepository,
    { provide: GAMES_REPOSITORY, useExisting: PrismaGamesRepository },
  ],
  exports: [GamesService, GAMES_REPOSITORY],
})
export class GamesModule {}
