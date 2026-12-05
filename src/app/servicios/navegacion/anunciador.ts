import { EstadoGuia } from './guia-ruta';
import { Maniobra } from './maniobras';

/** Momentos en que se anuncia cada maniobra. */
type Momento = 'aviso' | 'cerca' | 'ahora';

/**
 * Decide qué decir en voz alta y cuándo, como un navegador:
 *  - "aviso": apenas la maniobra queda como la próxima y está lejos ("En 600 metros, gira a la derecha en Cl. 5").
 *  - "cerca": a unos 8 s (mínimo 80 m) → "En 100 metros, …".
 *  - "ahora": a unos 3 s (mínimo 25 m) → "Gira a la derecha".
 * Cada maniobra se dice una vez por momento. Con ruta nueva se empieza de cero (`reiniciar`).
 */
export class Anunciador {
  private dichos = new Set<string>();
  private llegadaDicha = false;

  /** Ruta nueva (recálculo o destino cambiado): todo se vuelve a anunciar. */
  reiniciar(): void {
    this.dichos.clear();
    this.llegadaDicha = false;
  }

  /** Texto a decir con este estado (o null). `velocidad` en m/s. */
  frase(e: EstadoGuia, velocidad: number | null): string | null {
    if (e.llego) {
      if (this.llegadaDicha) return null;
      this.llegadaDicha = true;
      return 'Llegaste a tu destino';
    }
    const m = e.proxima;
    if (!m) return null;
    const d = e.metrosAProxima;
    const v = Math.max(velocidad ?? 0, 4); // ~15 km/h como mínimo (en la ciudad)
    const umbralAhora = Math.max(25, v * 3);
    const umbralCerca = Math.max(80, v * 8);
    const clave = (momento: Momento) => `${m.en.toFixed(0)}:${m.tipo}:${momento}`;

    if (d <= umbralAhora) {
      if (this.dichos.has(clave('ahora'))) return null;
      this.marcar(clave, ['aviso', 'cerca', 'ahora']);
      // La llegada al destino se dice sola cuando llega ("Llegaste a tu destino")
      if (m.tipo === 'arrive' && !m.esParada) return null;
      return conLuego(fraseAhora(m), e);
    }
    if (d <= umbralCerca) {
      if (this.dichos.has(clave('cerca'))) return null;
      this.marcar(clave, ['aviso', 'cerca']);
      return `En ${metrosHablados(d)}, ${minuscula(m.texto)}`;
    }
    // Si ya va a tocar el aviso "cerca", no se dice dos veces casi seguido
    if (this.dichos.has(clave('aviso')) || d < umbralCerca + 120) return null;
    this.marcar(clave, ['aviso']);
    return `En ${metrosHablados(d)}, ${minuscula(m.texto)}`;
  }

  private marcar(clave: (m: Momento) => string, momentos: Momento[]): void {
    for (const m of momentos) this.dichos.add(clave(m));
  }
}

/** Lo que se dice justo en la maniobra. La llegada se dice aparte. */
function fraseAhora(m: Maniobra): string {
  return m.esParada ? 'Llegaste a la parada' : m.texto;
}

/** Si la siguiente maniobra viene casi pegada, se avisa de una vez: "…, y luego gira a la izquierda". */
function conLuego(frase: string, e: EstadoGuia): string {
  const l = e.luego;
  if (!l || !e.proxima || l.tipo === 'arrive') return frase;
  return l.en - e.proxima.en <= 60 ? `${frase}, y luego ${minuscula(l.accion)}` : frase;
}

/** "50 metros", "300 metros", "1 kilómetro", "1,5 kilómetros" (redondeado para que suene natural). */
export function metrosHablados(m: number): string {
  if (m < 1000) {
    const r = m < 200 ? Math.round(m / 10) * 10 : Math.round(m / 50) * 50;
    return `${Math.max(10, r)} metros`;
  }
  const km = Math.round(m / 100) / 10;
  if (km === 1) return '1 kilómetro';
  return `${String(km).replace('.', ',')} kilómetros`;
}

function minuscula(t: string): string {
  return t ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}
