import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { AdminController } from "./admin.controller";
import { ADMIN_REPOSITORY, AdminService } from "./admin.service";
import { PrismaAdminRepository } from "./prisma-admin.repository";

@Module({
  imports: [AuthModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    PrismaAdminRepository,
    { provide: ADMIN_REPOSITORY, useExisting: PrismaAdminRepository },
  ],
  exports: [AdminService],
})
export class AdminModule {}
