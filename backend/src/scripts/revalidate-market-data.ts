/**
 * SPEC-001 RF-13 · Revalida los activos con mapeos heredados (LEGACY) o con resolución pendiente.
 * Uso:  npm run market-data:revalidate -w backend            (pendientes y heredados)
 *       npm run market-data:revalidate -w backend -- --all   (todos: agrega respaldos nuevos, por ejemplo Finnhub)
 * Respeta los límites de los planes gratuitos: si un proveedor no tiene cupo, espera y reintenta.
 */
import { prisma } from '../shared/database/prisma.js';
import { marketDataRepository } from '../modules/market-data/market-data.repository.js';
import { providerStatus } from '../modules/market-data/providers/provider-registry.js';
import { assetPriceResolver } from '../modules/market-data/services/asset-price-resolver.service.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const all = process.argv.includes('--all');
  const assets = all
    ? await prisma.asset.findMany({ where: { isActive: true, transactions: { some: {} } }, select: { id: true, ticker: true, name: true }, orderBy: { ticker: 'asc' } })
    : await marketDataRepository.findAssetsToRevalidate();
  console.log(`Proveedores: ${providerStatus().map((item) => `${item.key}${item.configured ? '' : ' (sin key)'}`).join(' → ')}`);
  console.log(`Activos por revalidar: ${assets.length}`);
  const summary: Record<string, number> = { RESOLVED: 0, UNSUPPORTED: 0, PENDING: 0 };
  for (const asset of assets) {
    let outcome = await assetPriceResolver.resolve(asset.id);
    // PENDING = sin cupo o proveedor caído: espera un minuto (ventana del límite por minuto) y reintenta una vez.
    if (outcome === 'PENDING') { await sleep(61_000); outcome = await assetPriceResolver.resolve(asset.id); }
    summary[outcome] = (summary[outcome] ?? 0) + 1;
    console.log(`  ${asset.ticker.padEnd(10)} ${outcome}`);
  }
  console.log(`Resultado: ${summary['RESOLVED']} con precio, ${summary['UNSUPPORTED']} sin cobertura, ${summary['PENDING']} pendientes.`);
}

main().catch((error) => { console.error(error); process.exitCode = 1; }).finally(() => prisma.$disconnect());
