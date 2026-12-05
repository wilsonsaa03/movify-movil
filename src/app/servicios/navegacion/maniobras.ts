import { UbicacionService } from '../ubicacion.service';

/**
 * Maniobras de la navegación giro a giro: lo que responde OSRM (`steps=true`) pasado a español.
 * OSRM: https://project-osrm.org/docs/v5.24.0/api/#stepmaneuver-object
 */

/** Paso de OSRM (solo lo que se usa). */
export interface PasoOsrm {
  distance: number;
  duration: number;
  name?: string;
  ref?: string;
  geometry: { coordinates: [number, number][] };
  maneuver: { type: string; modifier?: string; exit?: number; location: [number, number] };
}

export interface RutaOsrm {
  distance: number;
  duration: number;
  legs: { steps: PasoOsrm[] }[];
}

/** Dibujo de la flecha. Las de la derecha son el espejo de las de la izquierda. */
export type IconoManiobra =
  | 'recto'
  | 'leve-izquierda'
  | 'izquierda'
  | 'fuerte-izquierda'
  | 'leve-derecha'
  | 'derecha'
  | 'fuerte-derecha'
  | 'vuelta-u'
  | 'glorieta'
  | 'parada'
  | 'llegada';

export interface Maniobra {
  tipo: string;
  modificador: string | null;
  /** Calle a la que entra ("Cra. 25"); null si en OpenStreetMap no tiene nombre. */
  calle: string | null;
  /** "Gira a la izquierda en Cra. 25". */
  texto: string;
  /** Lo corto para la tarjeta cuando la calle no tiene nombre: "Gira a la izquierda". */
  accion: string;
  icono: IconoManiobra;
  /** Metros desde el inicio de la ruta hasta donde se hace la maniobra. */
  en: number;
  /** Metros y segundos del tramo que sigue después de la maniobra (según OSRM). */
  distancia: number;
  duracion: number;
  /** La llegada a la parada (fin de un tramo que no es el último). */
  esParada: boolean;
}

const LADO: Record<string, string> = { left: 'izquierda', right: 'derecha' };

/** "Carrera 25" → "Cra. 25", "Calle 23" → "Cl. 23" (como en los letreros de Colombia). */
export function calleCorta(nombre?: string | null, ref?: string | null): string | null {
  const n = (nombre ?? '').trim() || (ref ?? '').trim();
  if (!n) return null;
  const corta = UbicacionService.abreviarVia(n);
  return corta.replace(/^Cra\b(?!\.)/, 'Cra.');
}

/** Ícono según el tipo y el giro. */
export function iconoDe(tipo: string, modificador: string | null): IconoManiobra {
  if (tipo === 'arrive') return 'llegada';
  if (tipo === 'roundabout' || tipo === 'rotary' || tipo === 'roundabout turn' || tipo === 'exit roundabout' || tipo === 'exit rotary') {
    return 'glorieta';
  }
  switch (modificador) {
    case 'uturn':
      return 'vuelta-u';
    case 'sharp left':
      return 'fuerte-izquierda';
    case 'left':
      return 'izquierda';
    case 'slight left':
      return 'leve-izquierda';
    case 'sharp right':
      return 'fuerte-derecha';
    case 'right':
      return 'derecha';
    case 'slight right':
      return 'leve-derecha';
    default:
      return 'recto';
  }
}

/** Lo que hay que hacer, sin la calle: "Gira a la izquierda", "En la glorieta, toma la 2.ª salida"… */
export function accionDe(tipo: string, modificador: string | null, salida?: number): string {
  const lado = modificador ? LADO[modificador.replace(/^(slight|sharp) /, '')] : undefined;
  const giro = (): string => {
    if (modificador === 'uturn') return 'Da la vuelta en U';
    if (!lado) return 'Sigue derecho';
    if (modificador?.startsWith('slight')) return `Gira levemente a la ${lado}`;
    if (modificador?.startsWith('sharp')) return `Gira cerrado a la ${lado}`;
    return `Gira a la ${lado}`;
  };
  switch (tipo) {
    case 'depart':
      return 'Arranca';
    case 'arrive':
      return 'Llegas al destino';
    case 'turn':
    case 'end of road':
      return tipo === 'end of road' && lado ? `Al final de la vía, gira a la ${lado}` : giro();
    case 'new name':
    case 'continue':
      return modificador && modificador !== 'straight' ? giro() : 'Continúa';
    case 'merge':
      return lado ? `Incorpórate por la ${lado}` : 'Incorpórate';
    case 'fork':
    case 'use lane':
      return lado ? `Mantente a la ${lado}` : 'Sigue derecho';
    case 'on ramp':
      return lado ? `Toma la rampa a la ${lado}` : 'Toma la rampa';
    case 'off ramp':
      return lado ? `Sal por la ${lado}` : 'Toma la salida';
    case 'roundabout':
    case 'rotary':
      return salida ? `En la glorieta, toma la ${salida}.ª salida` : 'Entra a la glorieta';
    case 'roundabout turn':
      return giro();
    case 'exit roundabout':
    case 'exit rotary':
      return 'Sal de la glorieta';
    default:
      return giro();
  }
}

/**
 * Convierte la ruta de OSRM en la polilínea completa y la lista de maniobras, cada una con los metros
 * (medidos sobre esa misma polilínea) en los que ocurre. `metrosDe` mide igual que RutaMedida.
 */
export function leerRuta(
  ruta: RutaOsrm,
  metrosDe: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number,
): { puntos: { lat: number; lng: number }[]; maniobras: Maniobra[] } {
  const puntos: { lat: number; lng: number }[] = [];
  const maniobras: Maniobra[] = [];
  let acumulado = 0;
  ruta.legs.forEach((tramo, t) => {
    const ultimoTramo = t === ruta.legs.length - 1;
    for (const paso of tramo.steps) {
      const tipo = paso.maneuver.type;
      // La llegada a la parada (fin de un tramo intermedio) y la salida desde ella son la misma esquina
      if (tipo === 'depart' && t > 0) {
        agregarGeometria(paso);
        continue;
      }
      const modificador = paso.maneuver.modifier ?? null;
      const calle = tipo === 'arrive' ? null : calleCorta(paso.name, paso.ref);
      const esParada = tipo === 'arrive' && !ultimoTramo;
      const accion = esParada ? 'Llegas a la parada' : accionDe(tipo, modificador, paso.maneuver.exit);
      maniobras.push({
        tipo,
        modificador,
        calle,
        accion,
        texto: calle && tipo !== 'arrive' ? `${accion} ${tipo === 'depart' ? 'por' : 'en'} ${calle}` : accion,
        icono: esParada ? 'parada' : iconoDe(tipo, modificador),
        en: acumulado,
        distancia: paso.distance,
        duracion: paso.duration,
        esParada,
      });
      agregarGeometria(paso);
    }
  });
  return { puntos, maniobras };

  function agregarGeometria(paso: PasoOsrm): void {
    for (const [lng, lat] of paso.geometry.coordinates) {
      const p = { lat, lng };
      const previo = puntos[puntos.length - 1];
      if (previo) {
        const d = metrosDe(previo, p);
        if (d < 0.01) continue;
        acumulado += d;
      }
      puntos.push(p);
    }
  }
}

/** Distancia a la próxima maniobra, redondeada como la dice un navegador: "8 m", "150 m", "1,2 km". */
export function distanciaManiobra(m: number): string {
  if (!Number.isFinite(m) || m < 0) return '';
  if (m < 100) return `${Math.max(0, Math.round(m / 5) * 5)} m`;
  if (m < 300) return `${Math.round(m / 10) * 10} m`;
  if (m < 1000) return `${Math.round(m / 50) * 50} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0).replace('.', ',')} km`;
}

/** "36 min", "1 h 5 min"; "0 min" cuando ya está llegando (menos de medio minuto). */
export function tiempoRestante(segundos: number): string {
  if (!(segundos >= 30)) return '0 min';
  const min = Math.max(1, Math.round(segundos / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const resto = min % 60;
  return resto ? `${h} h ${resto} min` : `${h} h`;
}

/** "17,5 km", "850 m". */
export function distanciaTotal(m: number): string {
  if (m < 1000) return `${Math.max(0, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

/** "9:53 p. m." (hora de Colombia, como la muestra el celular). */
export function horaLlegada(segundos: number, ahora = Date.now()): string {
  return new Intl.DateTimeFormat('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'America/Bogota' })
    .format(new Date(ahora + segundos * 1000))
    .replace(/ | /g, ' ');
}
