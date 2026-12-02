import { avisoCierre, type Periodo } from '@/lib/periodos';

// Cartel con la fecha y hora de cierre del período, para quien entra a evaluar.
export function AvisoCierre({ periodo }: { periodo: Periodo }) {
  const aviso = avisoCierre(periodo);
  if (!aviso) return null;
  return (
    <p className={`aviso-cierre${aviso.urgente ? ' urgente' : ''}`} role="status">
      <strong>{aviso.titulo}</strong> {aviso.detalle}
    </p>
  );
}
