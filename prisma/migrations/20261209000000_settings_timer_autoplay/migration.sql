-- AlterTable
ALTER TABLE "settings" ADD COLUMN "timer_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "autoplay_enabled" BOOLEAN NOT NULL DEFAULT false;
