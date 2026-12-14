import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ChipCategoria } from '@/components/Escala';
import { Leyenda } from '@/components/Graficos';
import { nombreCorto } from '@/lib/competencias';
import { nombreAgrupamiento, respondidas } from '@/lib/escala';
import { diaEnTucuman, diasFueraDeTermino, fecha, periodoAnterior, periodoParaVer, textoDias } from '@/lib/periodos';
import { puedeVerRespuestas, requerirCH } from '@/lib/sesion';
import { clienteServidor } from '@/lib/supabase/servidor';
import type { FilaCompetencia } from '@/lib/tipos';

interface Historial {
  periodo_id: number; total: number; enviada_en: string; evaluador_nombre: string | null; funcion: string | null;
}

// Diferencia contra el período anterior, con flecha y signo (no solo color)
function Cambio({ d }: { d: number | null }) {
  if (d == null) return <span className="muted">—</span>;
  if (d === 0) return <span className="delta flat">=</span>;
  return <span className={`delta ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? '▲ +' : '▼ −'}{Math.abs(d)}</span>;
}

// Detalle de una evaluación. Se lee con la sesión del usuario (RLS) y queda registrado en auditoría.
export default async function Detalle({ params }: { params: Promise<{ legajo: string }> }) {
  const usuario = await requerirCH();
  if (!puedeVerRespuestas(usuario)) redirect('/ch/evaluaciones');
  const { legajo } = await params;
  const supabase = await clienteServidor();
  const periodo = await periodoParaVer(supabase);
  if (!periodo) notFound();
  const anterior = await periodoAnterior(supabase, periodo);

  const [{ data: agente }, { data: ev }, { data: comps }, prevRes, compsPrevRes, { data: hist }, { data: periodos }] = await Promise.all([
    supabase.from('padron_periodo').select('legajo, nombre, unidad_nombre, secretaria, evaluador_id').eq('periodo_id', periodo.id).eq('legajo', legajo).maybeSingle(),
    supabase.from('evaluaciones').select('puntajes, total, estado, agrupamiento, observaciones, enviada_en, actualizada_en, evaluador_id').eq('periodo_id', periodo.id).eq('legajo', legajo).maybeSingle(),
    supabase.from('competencias').select('orden, tipo, nombre, descripcion').eq('periodo_id', periodo.id).order('orden'),
    anterior ? supabase.from('evaluaciones').select('puntajes, total, estado').eq('periodo_id', anterior.id).eq('legajo', legajo).maybeSingle() : Promise.resolve({ data: null }),
    anterior ? supabase.from('competencias').select('orden, nombre').eq('periodo_id', anterior.id).order('orden') : Promise.resolve({ data: [] }),
    // evaluaciones no tiene clave foránea directa a periodos: los nombres se cruzan aparte
    supabase.from('evaluaciones').select('periodo_id, total, enviada_en, evaluador_nombre, funcion')
      .eq('legajo', legajo).eq('estado', 'enviada').overrideTypes<Historial[], { merge: false }>(),
    supabase.from('periodos').select('id, nombre, cierre'),
  ]);
  if (!agente) notFound();

  const { data: evaluador } = agente.evaluador_id
    ? await supabase.from('usuarios').select('nombre').eq('id', agente.evaluador_id).maybeSingle()
    : { data: null };
  await supabase.from('auditoria').insert({ usuario_id: usuario.id, accion: 'ver_evaluacion', detalle: { periodo_id: periodo.id, legajo } });

  const competencias = (comps ?? []) as FilaCompetencia[];
  const prev = prevRes.data?.estado === 'enviada' ? (prevRes.data.puntajes as number[]) : null;
  const idxPrev = new Map(((compsPrevRes.data ?? []) as { nombre: string }[]).map((c, i) => [c.nombre, i]));
  const enviada = ev?.estado === 'enviada';
  const periodoDe = new Map(((periodos ?? []) as { id: number; nombre: string; cierre: string }[]).map((p) => [p.id, p]));
  const historial = (hist ?? [])
    .map((h) => ({ ...h, periodo: periodoDe.get(h.periodo_id) ?? { nombre: '—', cierre: '' } }))
    .sort((a, b) => b.periodo.cierre.localeCompare(a.periodo.cierre));

  return (
    <>
      <Link href="/ch/evaluaciones" className="btn ghost">← Volver a evaluaciones</Link>
      <section className="card modal" style={{ width: '100%', maxWidth: 760, boxShadow: 'none' }}>
        <div style={{ display: 'grid', gap: 4 }}>
          <p className="eyebrow">Legajo {agente.legajo} · {nombreAgrupamiento(ev?.agrupamiento)}</p>
          <h1 style={{ fontSize: '1.5rem' }}>{agente.nombre}</h1>
          <p className="sub" style={{ fontSize: '.88rem' }}>{agente.unidad_nombre} · evalúa {evaluador?.nombre ?? 'sin evaluador asignado'}</p>
        </div>
        <dl className="d-tot" style={{ margin: 0 }}>
          <div>
            <dt><i className="sw k-now" />{periodo.nombre}</dt>
            {enviada ? <><b>{ev!.total}</b><ChipCategoria total={ev!.total} /></> : <span className="muted">{ev ? `Borrador, ${respondidas(ev.puntajes)} de 10` : 'Sin evaluar'}</span>}
          </div>
          {anterior && (
            <div>
              <dt><i className="sw dot k-prev" />{anterior.nombre}</dt>
              {prevRes.data?.estado === 'enviada' ? <><b>{prevRes.data.total}</b><ChipCategoria total={prevRes.data.total} /></> : <span className="muted">Sin evaluación anterior</span>}
            </div>
          )}
          {enviada && prevRes.data?.estado === 'enviada' && (
            <div><dt>Cambio</dt><b><Cambio d={ev!.total - prevRes.data.total} /></b><span className="muted" style={{ fontSize: '.8rem' }}>puntos</span></div>
          )}
          {ev && (
            <div>
              <dt>{enviada ? 'Enviada' : 'Guardada'}</dt>
              <dd className="num">{fecha(diaEnTucuman(enviada ? ev.enviada_en! : ev.actualizada_en))}</dd>
              {enviada && diasFueraDeTermino(ev.enviada_en, periodo.cierre) > 0 && (
                <span className="pill warn">Fuera de término (+{textoDias(diasFueraDeTermino(ev.enviada_en, periodo.cierre))})</span>
              )}
            </div>
          )}
        </dl>
        <Leyenda actual={periodo.nombre} anterior={anterior && prev ? anterior.nombre : null} />
        <div className="d-rows">
          <div className="d-row h">
            <span>Competencia</span><span className="bar-track" /><span className="num">Actual</span><span className="num">Anterior</span><span className="num">Cambio</span>
          </div>
          {competencias.map((c, i) => {
            const v = (ev?.puntajes as (number | null)[] | undefined)?.[i] ?? null;
            const j = idxPrev.get(c.nombre);
            const pv = prev && j != null ? prev[j] : null;
            return (
              <div key={c.orden} className="d-row">
                <span>{nombreCorto(c.nombre)}</span>
                <span className="bar-track">
                  <span className="gl base" style={{ left: 0 }} />
                  {v != null && pv != null && <span className="bar-gap" style={{ left: `${Math.min(v, pv) * 10}%`, width: `${Math.abs(v - pv) * 10}%` }} />}
                  {v != null && <span className="bar-fill" style={{ width: `${v * 10}%` }} />}
                  {pv != null && <span className="bar-prev" style={{ left: `${pv * 10}%` }} />}
                </span>
                <span className="num">{v ?? '—'}</span>
                <span className="num ant">{pv ?? '—'}</span>
                <span className="num"><Cambio d={v != null && pv != null ? v - pv : null} /></span>
              </div>
            );
          })}
        </div>
        {historial.length > 0 && (
          <div style={{ display: 'grid', gap: 8 }}>
            <p className="lbl">Historial de evaluaciones</p>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Semestre</th><th className="num">Puntaje</th><th>Categoría</th><th>Evaluó</th><th>Enviada</th></tr></thead>
                <tbody>
                  {historial.map((h) => (
                    <tr key={h.periodo_id}>
                      <td><strong>{h.periodo.nombre}</strong></td>
                      <td className="num">{h.total}</td>
                      <td><ChipCategoria total={h.total} /></td>
                      <td>
                        {h.evaluador_nombre ?? (h.periodo_id === periodo.id ? evaluador?.nombre : null) ?? '—'}
                        {h.funcion && <span className="sm">{h.funcion}</span>}
                      </td>
                      <td className="num">{fecha(h.enviada_en)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        {ev?.observaciones && (
          <div style={{ display: 'grid', gap: 4 }}>
            <p className="lbl">Observaciones del director</p>
            <p style={{ whiteSpace: 'pre-wrap' }}>{ev.observaciones}</p>
          </div>
        )}
      </section>
    </>
  );
}
