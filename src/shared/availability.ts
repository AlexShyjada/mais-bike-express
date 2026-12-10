/**
 * Horários livres de uma agenda num dia — regra única usada pela API (ao listar e ao marcar)
 * e, se precisar, pelo front-end. Tudo em minutos desde 00:00 do dia, no fuso da oficina.
 *
 * Um horário t está livre se existe ao menos UM profissional da agenda que:
 *   1. está de escala cobrindo [t, t + duração);
 *   2. não tem folga nesse intervalo;
 *   3. não tem compromisso ativo que se sobreponha a [t, t + duração + folga).
 * E o intervalo [t, t + duração) cabe dentro de um turno do expediente da agenda.
 *
 * Ex.: coleta de 120 min, horários de 30 em 30. Com um só coletor, marcar 8h bloqueia
 * 8h30, 9h e 9h30 (e também 6h30–7h30, se existissem). Com dois coletores, esses horários
 * continuam livres até o segundo também ser ocupado.
 */

export interface Range { start: number; end: number } // [start, end) em minutos

export interface DayInput {
  /** Turnos do expediente da agenda neste dia (já com exceções aplicadas; vazio = fechado). */
  hours: Range[];
  /** Escala de cada profissional neste dia. */
  staff: { userId: string; shifts: Range[]; busy: Range[] }; // busy = folgas + compromissos ativos
}

export interface SlotRule {
  durationMin: number;
  stepMin: number;
  bufferMin: number;
  /** Primeiro minuto permitido (antecedência mínima; para hoje, "agora" + aviso). */
  notBeforeMin?: number;
}

export interface FreeSlot {
  start: number;
  /** Profissionais livres nesse horário; o sistema marca com o primeiro (o menos ocupado). */
  userIds: string[];
}

const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;
const covers = (outer: Range, inner: Range) => outer.start <= inner.start && inner.end <= outer.end;

export function freeSlots(hours: Range[], staff: DayInput["staff"][], rule: SlotRule): FreeSlot[] {
  const out: FreeSlot[] = [];
  const load = new Map(staff.map((p) => [p.userId, p.busy.reduce((n, b) => n + (b.end - b.start), 0)]));
  for (const turn of hours) {
    for (let t = turn.start; t + rule.durationMin <= turn.end; t += rule.stepMin) {
      if (rule.notBeforeMin !== undefined && t < rule.notBeforeMin) continue;
      const work: Range = { start: t, end: t + rule.durationMin };
      const blocked: Range = { start: t, end: t + rule.durationMin + rule.bufferMin };
      const userIds = staff
        .filter((p) => p.shifts.some((s) => covers(s, work)) && !p.busy.some((b) => overlaps(b, blocked)))
        .sort((a, b) => (load.get(a.userId) ?? 0) - (load.get(b.userId) ?? 0))
        .map((p) => p.userId);
      if (userIds.length) out.push({ start: t, userIds });
    }
  }
  return out;
}
