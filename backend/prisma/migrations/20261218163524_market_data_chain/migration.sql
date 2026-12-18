-- CreateEnum
CREATE TYPE "PriceResolution" AS ENUM ('PENDING', 'RESOLVED', 'UNSUPPORTED');

-- CreateEnum
CREATE TYPE "MappingOrigin" AS ENUM ('AUTO', 'MANUAL', 'LEGACY');

-- AlterTable
ALTER TABLE "asset_provider_symbols" ADD COLUMN     "origin" "MappingOrigin" NOT NULL DEFAULT 'AUTO',
ADD COLUMN     "quote_currency" VARCHAR(8),
ADD COLUMN     "validated_at" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "price_resolution" "PriceResolution" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "price_resolved_at" TIMESTAMPTZ(3);

-- SPEC-001 RF-13: los mapeos existentes no fueron validados contra el proveedor; se marcan para revalidar.
UPDATE "asset_provider_symbols" SET "origin" = 'LEGACY';
