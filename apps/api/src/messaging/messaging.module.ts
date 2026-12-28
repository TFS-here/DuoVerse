import { Module } from "@nestjs/common";
import { MESSAGING_REPOSITORY } from "./messaging.constants";
import { PrismaMessagingRepository } from "./prisma-messaging.repository";

/**
 * M13.1 Messaging Persistence Module (repositories only — zero HTTP controllers or Socket.IO relay).
 * REST API arrives in M13.2; real-time reliable delivery arrives in M13.3.
 */
@Module({
  providers: [
    PrismaMessagingRepository,
    { provide: MESSAGING_REPOSITORY, useExisting: PrismaMessagingRepository },
  ],
  exports: [PrismaMessagingRepository, MESSAGING_REPOSITORY],
})
export class MessagingModule {}
