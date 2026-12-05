import { Punto, RutaMedida, metros } from '../../componentes/mapa-ciudad/animar-por-ruta';
import { Maniobra } from './maniobras';

/** Más lejos que esto de la línea (y por encima del error del GPS) = se salió de la ruta. */
export const FUERA_DE_RUTA_M = 45;
/** A menos de esto del final ya llegó. */
export const LLEGADA_M = 25;
/** Al buscar dónde va, primero se mira cerca de donde iba (evita "saltar" a otra parte de la ruta que pasa al lado). */
const VENTANA_ATRAS_M = 60;
const VENTANA_ADELANTE_M = 500;

export interface EstadoGuia {
  /** Punto sobre la ruta donde va (o la posición del GPS si se salió). */
  punto: Punto;
  /** Metros recorridos desde el inicio de la ruta. */
  recorrido: number;
  /** A cuántos metros de la línea está. */
  fuera: number;
  /** Hacia dónde va la ruta en ese punto (0 = norte). */
  rumboRuta: number;
  /** Próxima maniobra y la siguiente a esa (null si ya no hay). */
  proxima: Maniobra | null;
  luego: Maniobra | null;
  metrosAProxima: number;
  restanteM: number;
  restanteS: number;
  llego: boolean;
}

/**
 * Ruta con sus maniobras: dada la posición del GPS dice dónde va, qué maniobra sigue y a cuántos metros,
 * cuánto falta (metros y segundos según OSRM) y si se salió de la ruta.
 */
export class GuiaRuta {
  readonly medida: RutaMedida;
  private recorridoPrevio = 0;

  constructor(
    puntos: Punto[],
    readonly maniobras: Maniobra[],
    /** Segundos totales que estima OSRM (el tiempo restante se reparte por tramos). */
    readonly duracionTotal: number,
  ) {
    this.medida = new RutaMedida(puntos);
  }

  get largo(): number {
    return this.medida.largo;
  }

  /** Dónde va con esta posición del GPS. `precision` = error del GPS en metros. */
  ubicar(p: Punto, precision: number | null = null): EstadoGuia {
    const cerca = this.proyectar(p, this.recorridoPrevio - VENTANA_ATRAS_M, this.recorridoPrevio + VENTANA_ADELANTE_M);
    const limite = FUERA_DE_RUTA_M + Math.min(precision ?? 0, 40);
    // Si cerca de donde iba no cuadra, se busca en toda la ruta (pudo tomar un atajo o volver a entrar más adelante)
    const pos = cerca.distancia <= limite ? cerca : this.proyectar(p, 0, this.largo);
    const recorrido = pos.distancia <= limite ? pos.recorrido : this.recorridoPrevio;
    this.recorridoPrevio = recorrido;
    return this.estadoEn(recorrido, pos.distancia > limite ? p : pos.punto, pos.distancia);
  }

  /** Estado en unos metros dados de la ruta (viaje simulado: la posición ya va sobre la línea). */
  estadoEn(recorrido: number, punto?: Punto, fuera = 0): EstadoGuia {
    const s = Math.max(0, Math.min(this.largo, recorrido));
    // La próxima maniobra es la primera que todavía está adelante (la de salida no cuenta)
    const i = this.maniobras.findIndex((m) => m.tipo !== 'depart' && m.en > s + 1);
    const proxima = i >= 0 ? this.maniobras[i] : null;
    const luego = i >= 0 ? this.maniobras[i + 1] ?? null : null;
    const restanteM = Math.max(0, this.largo - s);
    return {
      punto: punto ?? this.medida.en(s).punto,
      recorrido: s,
      fuera,
      rumboRuta: this.medida.rumboEn(s),
      proxima,
      luego,
      metrosAProxima: proxima ? Math.max(0, proxima.en - s) : restanteM,
      restanteM,
      restanteS: this.segundosDesde(s),
      llego: restanteM <= LLEGADA_M,
    };
  }

  /** Lo que falta de la ruta, desde el punto donde va (para pintar solo eso). */
  restante(recorrido: number): Punto[] {
    const p = this.medida.en(recorrido);
    return [p.punto, ...this.medida.puntos.slice(p.tramo + 1)];
  }

  /** Segundos que faltan: lo que queda del tramo actual (proporcional) + los tramos que siguen (según OSRM). */
  private segundosDesde(s: number): number {
    let total = 0;
    for (const m of this.maniobras) {
      const fin = m.en + m.distancia;
      if (fin <= s) continue;
      if (m.en >= s) total += m.duracion;
      else if (m.distancia > 0) total += m.duracion * ((fin - s) / m.distancia);
    }
    // Sin maniobras (ruta de respaldo): proporcional a la distancia
    if (!this.maniobras.length && this.largo > 0) total = this.duracionTotal * ((this.largo - s) / this.largo);
    return total;
  }

  /** Punto de la ruta más cercano a p, buscando solo entre los metros `desde` y `hasta`. */
  private proyectar(p: Punto, desde: number, hasta: number): { recorrido: number; punto: Punto; distancia: number } {
    const puntos = this.medida.puntos;
    let mejor = { recorrido: 0, punto: puntos[0], distancia: Number.POSITIVE_INFINITY };
    const cosLat = Math.cos(p.lat * (Math.PI / 180));
    for (let i = 0; i < puntos.length - 1; i++) {
      const ini = this.medida.acumuladoEn(i);
      const fin = this.medida.acumuladoEn(i + 1);
      if (fin < desde || ini > hasta) continue;
      const a = puntos[i];
      const b = puntos[i + 1];
      const ax = (b.lng - a.lng) * cosLat;
      const ay = b.lat - a.lat;
      const largo2 = ax * ax + ay * ay;
      const t = largo2 === 0 ? 0 : Math.max(0, Math.min(1, (((p.lng - a.lng) * cosLat) * ax + (p.lat - a.lat) * ay) / largo2));
      const q = { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
      const d = metros(p, q);
      if (d < mejor.distancia) mejor = { recorrido: ini + (fin - ini) * t, punto: q, distancia: d };
    }
    return mejor;
  }
}
