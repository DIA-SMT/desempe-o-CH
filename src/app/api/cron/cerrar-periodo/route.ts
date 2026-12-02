import { revalidatePath } from 'next/cache';
import { NextResponse, type NextRequest } from 'next/server';
import { HORA_CIERRE } from '@/lib/periodos';
import { clienteAdmin } from '@/lib/supabase/admin';

// Cierra solo el período abierto cuando llega su día de cierre a las 23:59 (hora de Tucumán).
// SIN PROGRAMAR desde el 02/12/2026: CH decidió que la fecha sea un vencimiento y se siga evaluando fuera de término
// (el cron quedó en /root/cierre-evaluador.cron.desactivado en el servidor). Sirve si algún día se quiere volver al cierre solo.
// Lo llama todas las noches a las 23:59, con la cabecera Authorization: Bearer CRON_SECRET, el cron del servidor
// (/etc/cron.d/cierre-evaluador → /usr/local/bin/cierre-evaluador.sh). Los demás días no hace nada.
// nginx no deja llamar /api/cron/ desde afuera: se llama directo a 127.0.0.1:3012.
// Con ?prueba=1 dice qué cerraría, sin cerrar nada.
const ZONA = 'America/Argentina/Tucuman';

function ahoraEnTucuman() {
  const partes = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return { hoy: `${partes.year}-${partes.month}-${partes.day}`, hora: `${partes.hour}:${partes.minute}` };
}

export async function GET(request: NextRequest) {
  const secreto = process.env.CRON_SECRET;
  if (!secreto || request.headers.get('authorization') !== `Bearer ${secreto}`) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  }
  const prueba = request.nextUrl.searchParams.get('prueba') === '1';
  const { hoy, hora } = ahoraEnTucuman();
  const db = clienteAdmin();
  const { data, error } = await db.from('periodos').select('id, nombre, cierre')
    .eq('estado', 'abierto').eq('historico', false).lte('cierre', hoy);
  if (error) return NextResponse.json({ error: error.message }, { status: 502 });

  // Vence si el cierre ya pasó o si es hoy y ya son las 23:59 (no se cierra antes aunque alguien llame a mano)
  const vencidos = (data ?? []).filter((p) => p.cierre < hoy || hora >= HORA_CIERRE);
  if (prueba || vencidos.length === 0) {
    return NextResponse.json({ hoy, hora, prueba, abiertosConCierreHastaHoy: data, cerraria: vencidos.map((p) => p.id) });
  }
  const cerrados: number[] = [];
  for (const p of vencidos) {
    const { error: e } = await db.from('periodos').update({ estado: 'cerrado' }).eq('id', p.id).eq('estado', 'abierto');
    if (e) return NextResponse.json({ error: e.message, cerrados }, { status: 502 });
    cerrados.push(p.id);
    await db.from('auditoria').insert({ usuario_id: null, accion: 'cierre_automatico', detalle: { periodo_id: p.id, nombre: p.nombre, cierre: p.cierre, hoy, hora } });
  }
  revalidatePath('/', 'layout');
  return NextResponse.json({ hoy, hora, cerrados });
}
