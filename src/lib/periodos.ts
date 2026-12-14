import type { SupabaseClient } from '@supabase/supabase-js';

export interface Periodo {
  id: number;
  nombre: string;
  inicio: string;
  cierre: string;
  estado: 'preparacion' | 'abierto' | 'cerrado';
  historico: boolean;
  padron_congelado_en: string | null;
}

const CAMPOS = 'id, nombre, inicio, cierre, estado, historico, padron_congelado_en';

// Período en curso: el abierto o, si no hay, el que se está preparando.
export async function periodoActual(supabase: SupabaseClient): Promise<Periodo | null> {
  const { data } = await supabase
    .from('periodos')
    .select(CAMPOS)
    .in('estado', ['abierto', 'preparacion'])
    .order('creado_en', { ascending: false });
  const lista = (data ?? []) as Periodo[];
  return lista.find((p) => p.estado === 'abierto') ?? lista[0] ?? null;
}

// Período que muestra el panel de Capital Humano: el que está en curso o, si no hay, el último que se cerró (no histórico).
// Así, después de «Cerrar período», el tablero, el listado de evaluaciones y las descargas siguen mostrando sus resultados.
export async function periodoParaVer(supabase: SupabaseClient): Promise<Periodo | null> {
  const actual = await periodoActual(supabase);
  if (actual) return actual;
  const { data } = await supabase.from('periodos').select(CAMPOS).eq('estado', 'cerrado').eq('historico', false)
    .order('cierre', { ascending: false }).limit(1);
  return ((data ?? [])[0] as Periodo | undefined) ?? null;
}

// Período anterior con resultados, para comparar (cerrado o histórico importado).
export async function periodoAnterior(supabase: SupabaseClient, actual: Periodo | null): Promise<Periodo | null> {
  let q = supabase.from('periodos').select(CAMPOS).eq('estado', 'cerrado').order('cierre', { ascending: false }).limit(1);
  if (actual) q = q.neq('id', actual.id);
  const { data } = await q;
  return ((data ?? [])[0] as Periodo | undefined) ?? null;
}

export const fecha = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

// Las fechas se cuentan en la hora de Tucumán (no la del servidor ni UTC): algo enviado el viernes a las 23:30 es del viernes.
const ZONA = 'America/Argentina/Tucuman';
const formatoDia = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' });
/** Día (AAAA-MM-DD) en Tucumán de un instante. */
export const diaEnTucuman = (instante: string | Date) => formatoDia.format(typeof instante === 'string' ? new Date(instante) : instante);
const diasEntre = (desde: string, hasta: string) => Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 864e5);

export function diasParaCierre(p: Periodo, hoy = new Date()): number {
  return diasEntre(diaEnTucuman(hoy), p.cierre);
}

// La fecha de cierre es un VENCIMIENTO, no un cierre (pedido de CH, 02/12/2026): vence ese día a las 23:59 de Tucumán,
// pero se puede seguir evaluando «fuera de término» hasta que Capital Humano cierre el período desde Configuración.
// (El cierre automático por cron, /api/cron/cerrar-periodo, quedó sin programar.)
export const HORA_CIERRE = '23:59';

/** Días de demora de una evaluación enviada (por la fecha del primer envío): 0 si se envió en término. */
export function diasFueraDeTermino(enviadaEn: string | null | undefined, cierre: string): number {
  if (!enviadaEn) return 0;
  return Math.max(0, diasEntre(cierre, diaEnTucuman(enviadaEn)));
}

export const textoDias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const diaDeLaSemana = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return DIAS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

export function textoCierre(p: Periodo): string {
  const d = diasParaCierre(p);
  const f = fecha(p.cierre);
  if (p.estado === 'cerrado') return `está cerrado (venció el ${f})`;
  if (d > 1) return `vence el ${f} a las ${HORA_CIERRE} (faltan ${d} días)`;
  if (d === 1) return `vence mañana, ${f}, a las ${HORA_CIERRE}`;
  if (d === 0) return `vence hoy, ${f}, a las ${HORA_CIERRE}`;
  if (p.estado === 'abierto') return `venció el ${f}, hace ${textoDias(-d)}; se sigue evaluando fuera de término`;
  return `cerró el ${f}`;
}

// Cartel para quien entra a evaluar. Antes del vencimiento: cuándo vence (más fuerte el día anterior y el mismo día).
// Después: que está evaluando fuera de término y hace cuántos días venció.
export function avisoCierre(p: Periodo): { titulo: string; detalle: string; urgente: boolean } | null {
  if (p.estado !== 'abierto') return null;
  const d = diasParaCierre(p);
  const f = `${diaDeLaSemana(p.cierre)} ${fecha(p.cierre).slice(0, 5)}`;
  if (d < 0) {
    return {
      titulo: `Estás evaluando fuera de término: la evaluación venció el ${f}, hace ${textoDias(-d)}.`,
      detalle: 'Podés seguir evaluando, pero las evaluaciones que envíes ahora quedan registradas como fuera de término.',
      urgente: true,
    };
  }
  const cuando = d === 0 ? `hoy, ${f},` : d === 1 ? `mañana, ${f},` : `el ${f}`;
  return {
    titulo: `La evaluación vence ${cuando} a las ${HORA_CIERRE}.`,
    detalle: 'Enviá las evaluaciones que te falten antes de esa fecha.',
    urgente: d <= 1,
  };
}
