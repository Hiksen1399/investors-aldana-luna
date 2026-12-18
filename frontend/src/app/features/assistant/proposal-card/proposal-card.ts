import { DatePipe, DecimalPipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AssistantService } from '../assistant.service';
import type { OperationKind, Proposal, ProposalEdit, ProposalResolution, ProposedOperation, TransactionSnapshot } from '../assistant.models';

type EditableField = 'fecha' | 'cantidad' | 'precio' | 'montoBruto' | 'comision' | 'impuestos';
interface RowState { incluir: boolean; values: Record<EditableField, string> }

const KIND_LABEL: Record<string, string> = {
  COMPRA: 'Compra', VENTA: 'Venta', DIVIDENDO: 'Dividendo', INTERES: 'Interés', COMISION: 'Comisión', IMPUESTO: 'Impuesto', DEPOSITO: 'Depósito', RETIRO: 'Retiro',
  DIVIDEND: 'Dividendo', INTEREST: 'Interés', FEE: 'Comisión', TAX: 'Impuesto', DEPOSIT: 'Depósito', WITHDRAWAL: 'Retiro',
};
const TRADE: OperationKind[] = ['COMPRA', 'VENTA'];

/** Tarjeta de confirmación de una propuesta del asistente (SPEC-002 RF-09). Nada se escribe hasta pulsar Confirmar. */
@Component({
  selector: 'app-proposal-card',
  imports: [DatePipe, DecimalPipe, RouterLink],
  templateUrl: './proposal-card.html',
  styleUrl: './proposal-card.scss',
})
export class ProposalCard {
  private readonly api = inject(AssistantService);
  readonly proposal = input.required<Proposal>();
  readonly resolved = output<ProposalResolution>();
  readonly busy = signal(false);
  readonly error = signal('');

  readonly pending = computed(() => this.proposal().status === 'PENDING');
  readonly operations = computed<ProposedOperation[]>(() => {
    const payload = this.proposal().payload;
    return payload.kind === 'CREATE' ? payload.operaciones : payload.kind === 'REPLACE' ? [payload.nueva] : [];
  });
  readonly title = computed(() => {
    const payload = this.proposal().payload;
    if (payload.kind === 'CREATE') return payload.operaciones.length === 1 ? 'Propuesta de registro' : `Propuesta de registro · ${payload.operaciones.length} operaciones`;
    return { UPDATE: 'Propuesta de modificación', DELETE: 'Propuesta de eliminación', REPLACE: 'Propuesta de reemplazo' }[payload.kind];
  });
  readonly icon = computed(() => ({ CREATE: 'bi bi-journal-plus', UPDATE: 'bi bi-pencil-square', DELETE: 'bi bi-trash3', REPLACE: 'bi bi-arrow-left-right' })[this.proposal().kind]);
  readonly statusLabel = computed(() => ({ PENDING: 'Pendiente de confirmar', CONFIRMED: 'Confirmada', DISCARDED: 'Descartada', FAILED: 'No aplicada' })[this.proposal().status]);
  /** Estado editable de cada fila; se reinicia si cambia la propuesta. */
  readonly rows = linkedSignal<RowState[]>(() => this.operations().map((operation) => ({
    incluir: operation.incluir,
    values: { fecha: this.localDay(operation.fecha), cantidad: operation.cantidad ?? '', precio: operation.precio ?? '', montoBruto: operation.montoBruto, comision: operation.comision, impuestos: operation.impuestos },
  })));
  readonly selectedCount = computed(() => this.rows().filter((row) => row.incluir).length);
  readonly avisos = computed(() => { const payload = this.proposal().payload; return 'avisos' in payload ? payload.avisos : []; });
  readonly before = computed<TransactionSnapshot | null>(() => { const payload = this.proposal().payload; return payload.kind === 'CREATE' ? null : payload.antes; });
  readonly after = computed<TransactionSnapshot | null>(() => { const payload = this.proposal().payload; return payload.kind === 'UPDATE' ? payload.despues : null; });
  readonly changedFields = computed(() => {
    const before = this.before(); const after = this.after();
    if (!before || !after) return [] as Array<{ label: string; antes: string; despues: string }>;
    const fields: Array<[keyof TransactionSnapshot, string]> = [['fecha', 'Fecha'], ['cantidad', 'Cantidad'], ['precio', 'Precio'], ['montoBruto', 'Monto bruto'], ['comision', 'Comisión'], ['impuestos', 'Impuestos'], ['notas', 'Notas']];
    return fields.filter(([key]) => (before[key] ?? '') !== (after[key] ?? '')).map(([key, label]) => ({
      label,
      antes: key === 'fecha' ? this.formatDate(before[key] as string) : String(before[key] ?? '—'),
      despues: key === 'fecha' ? this.formatDate(after[key] as string) : String(after[key] ?? '—'),
    }));
  });

  kindLabel(kind: OperationKind | string) { return KIND_LABEL[kind] ?? kind; }
  isTrade(kind: OperationKind) { return TRADE.includes(kind); }

  state(index: number): RowState { return this.rows()[index]!; }

  toggle(index: number, value: boolean) {
    this.rows.update((rows) => rows.map((row, i) => i === index ? { ...row, incluir: value } : row));
  }

  edit(index: number, field: EditableField, value: string) {
    this.rows.update((rows) => rows.map((row, i) => i === index ? { ...row, values: { ...row.values, [field]: value } } : row));
  }

  total(index: number) {
    const row = this.state(index); const operation = this.operations()[index]!;
    if (!this.isTrade(operation.tipo)) return Number(row.values.montoBruto || 0);
    return Number(row.values.cantidad || 0) * Number(row.values.precio || 0);
  }

  confirm() {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.confirm(this.proposal().id, this.buildEdits()).subscribe({
      next: ({ data }) => { this.busy.set(false); this.resolved.emit(data); },
      error: (error) => { this.busy.set(false); this.error.set(error.error?.error?.message ?? 'No pudimos confirmar la propuesta.'); },
    });
  }

  discard() {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.discard(this.proposal().id).subscribe({
      next: ({ data }) => { this.busy.set(false); this.resolved.emit(data); },
      error: (error) => { this.busy.set(false); this.error.set(error.error?.error?.message ?? 'No pudimos descartar la propuesta.'); },
    });
  }

  resultFor(index: number) { return this.proposal().result?.items?.find((item) => item.index === index); }

  private buildEdits(): ProposalEdit[] {
    const rows = this.rows();
    return this.operations().map((operation, index) => {
      const row = rows[index]!;
      const original: Record<EditableField, string> = { fecha: this.localDay(operation.fecha), cantidad: operation.cantidad ?? '', precio: operation.precio ?? '', montoBruto: operation.montoBruto, comision: operation.comision, impuestos: operation.impuestos };
      const cambios = Object.fromEntries((Object.keys(row.values) as EditableField[]).filter((key) => row.values[key] !== original[key]).map((key) => [key, row.values[key]]));
      return { index, incluir: row.incluir, ...(Object.keys(cambios).length ? { cambios } : {}) };
    });
  }

  /** Fecha local YYYY-MM-DD para el input de fecha. */
  private localDay(iso: string) {
    const date = new Date(iso);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  private formatDate(iso: string) { return new Date(iso).toLocaleDateString('es-CO', { day: '2-digit', month: '2-digit', year: 'numeric' }); }
}
