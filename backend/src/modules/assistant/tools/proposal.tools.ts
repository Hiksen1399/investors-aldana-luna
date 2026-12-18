import { proposalService } from '../proposal.service.js';
import type { AssistantTool } from './tool.types.js';

const assetSchema = {
  type: 'object',
  description: 'Activo homologado con buscar_activo (obligatorio en compras y ventas; recomendado en dividendos).',
  properties: {
    ticker: { type: 'string' },
    nombre: { type: 'string' },
    bolsa: { type: 'string' },
    moneda: { type: 'string', description: 'ISO de 3 letras.' },
    simboloProveedor: { type: 'string', description: 'Exactamente el simboloProveedor devuelto por buscar_activo, por ejemplo NVDA:NASDAQ.' },
    sinHomologar: { type: 'boolean', description: 'Solo true si Twelve Data no lo encontró y el usuario confirmó explícitamente registrarlo igual.' },
  },
  required: ['ticker'],
};

const operationSchema = {
  type: 'object',
  properties: {
    tipo: { type: 'string', enum: ['COMPRA', 'VENTA', 'DIVIDENDO', 'INTERES', 'COMISION', 'IMPUESTO', 'DEPOSITO', 'RETIRO'] },
    cuentaId: { type: 'string', description: 'cuentaId de la cuenta de broker (ver contexto o listar_cuentas).' },
    fecha: { type: 'string', description: 'Fecha de la operación en YYYY-MM-DD (o YYYY-MM-DDTHH:mm si se conoce la hora).' },
    cantidad: { type: 'string', description: 'Compras y ventas: número de acciones o unidades.' },
    precio: { type: 'string', description: 'Compras y ventas: precio unitario.' },
    montoBruto: { type: 'string', description: 'Dividendos y demás tipos: monto bruto. En compras y ventas se calcula como cantidad × precio si se omite.' },
    comision: { type: 'string', description: 'Comisión; 0 si no se menciona.' },
    impuestos: { type: 'string', description: 'Impuestos o retención; 0 si no se menciona.' },
    moneda: { type: 'string', description: 'ISO de 3 letras; por defecto la del activo o la cuenta.' },
    notas: { type: 'string' },
    activo: assetSchema,
  },
  required: ['tipo', 'cuentaId', 'fecha'],
};

export const proposalTools: AssistantTool[] = [
  {
    name: 'proponer_operaciones',
    label: 'Preparando la tarjeta de confirmación…',
    description: 'Crea una PROPUESTA para registrar una o varias operaciones nuevas. No registra nada: el usuario revisa la tarjeta y pulsa Confirmar. Requiere activo homologado (buscar_activo) en compras y ventas.',
    inputSchema: { type: 'object', properties: { operaciones: { type: 'array', items: operationSchema, minItems: 1, maxItems: 20 } }, required: ['operaciones'] },
    async handler(args, context) {
      const proposal = await proposalService.proposeCreate(context, args);
      return { proposal, data: { propuestaId: proposal.id, estado: 'PENDIENTE_DE_CONFIRMACION', operaciones: proposal.payload.kind === 'CREATE' ? proposal.payload.operaciones.map((item) => ({ tipo: item.tipo, ticker: item.activo?.ticker, cantidad: item.cantidad, precio: item.precio, montoBruto: item.montoBruto, fecha: item.fecha, avisos: item.avisos, incluida: item.incluir })) : [], nota: 'Aún NO está registrada. Pide al usuario revisar la tarjeta y pulsar Confirmar.' } };
    },
  },
  {
    name: 'proponer_modificacion',
    label: 'Preparando la modificación…',
    description: 'Crea una PROPUESTA para modificar una operación existente (fecha, cantidad, precio, montoBruto, comision, impuestos o notas). Para cambiar activo, cuenta o compra/venta usa proponer_reemplazo. No modifica nada hasta que el usuario confirme.',
    inputSchema: {
      type: 'object',
      properties: {
        operacionId: { type: 'string' },
        cambios: { type: 'object', properties: { fecha: { type: 'string' }, cantidad: { type: 'string' }, precio: { type: 'string' }, montoBruto: { type: 'string' }, comision: { type: 'string' }, impuestos: { type: 'string' }, notas: { type: 'string' } } },
        motivo: { type: 'string' },
      },
      required: ['operacionId', 'cambios'],
    },
    async handler(args, context) {
      const proposal = await proposalService.proposeUpdate(context, args);
      return { proposal, data: { propuestaId: proposal.id, estado: 'PENDIENTE_DE_CONFIRMACION', avisos: 'avisos' in proposal.payload ? proposal.payload.avisos : [], nota: 'Aún NO está modificada. Pide al usuario confirmar en la tarjeta.' } };
    },
  },
  {
    name: 'proponer_eliminacion',
    label: 'Preparando la eliminación…',
    description: 'Crea una PROPUESTA para eliminar una operación existente. No elimina nada hasta que el usuario confirme.',
    inputSchema: { type: 'object', properties: { operacionId: { type: 'string' }, motivo: { type: 'string' } }, required: ['operacionId'] },
    async handler(args, context) {
      const proposal = await proposalService.proposeDelete(context, args);
      return { proposal, data: { propuestaId: proposal.id, estado: 'PENDIENTE_DE_CONFIRMACION', avisos: 'avisos' in proposal.payload ? proposal.payload.avisos : [], nota: 'Aún NO está eliminada. Pide al usuario confirmar en la tarjeta.' } };
    },
  },
  {
    name: 'proponer_reemplazo',
    label: 'Preparando el reemplazo…',
    description: 'Crea una PROPUESTA que elimina una operación y crea otra en su lugar, en una sola tarjeta (para cambiar activo, cuenta o compra/venta). Se ejecutan ambas acciones o ninguna, solo cuando el usuario confirme.',
    inputSchema: { type: 'object', properties: { operacionId: { type: 'string' }, nueva: operationSchema, motivo: { type: 'string' } }, required: ['operacionId', 'nueva'] },
    async handler(args, context) {
      const proposal = await proposalService.proposeReplace(context, args);
      return { proposal, data: { propuestaId: proposal.id, estado: 'PENDIENTE_DE_CONFIRMACION', nota: 'Aún NO se aplicó. Pide al usuario confirmar en la tarjeta.' } };
    },
  },
];
