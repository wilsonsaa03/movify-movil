import { Punto, metros } from '../../componentes/mapa-ciudad/animar-por-ruta';
import { GuiaRuta } from './guia-ruta';
import { RutaOsrm, leerRuta } from './maniobras';

/** El mismo motor de rutas de toda la app (LugaresService, la web y el backend). */
const OSRM = 'https://router.project-osrm.org/route/v1/driving';

/**
 * Ruta con instrucciones giro a giro (OSRM `steps=true`) desde `desde`, pasando por los puntos que siga
 * (parada) hasta el último. Si OSRM no responde lanza error: la navegación NO usa línea recta (diría giros
 * que no existen); la pantalla reintenta.
 *
 * `rumbo` (grados) ayuda a OSRM a no mandar al conductor a dar la vuelta cuando ya va en un sentido.
 */
export async function pedirRutaGuiada(desde: Punto, hacia: Punto[], rumbo: number | null = null, senal?: AbortSignal): Promise<GuiaRuta> {
  const puntos = [desde, ...hacia];
  const coords = puntos.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const params = new URLSearchParams({ overview: 'false', steps: 'true', geometries: 'geojson' });
  if (rumbo !== null && Number.isFinite(rumbo)) {
    // Solo el punto de salida lleva rumbo (±60°); los demás quedan libres
    params.set('bearings', [`${Math.round(((rumbo % 360) + 360) % 360)},60`, ...hacia.map(() => '')].join(';'));
  }
  const resp = await fetch(`${OSRM}/${coords}?${params}`, { signal: senal ?? AbortSignal.timeout(9000) });
  if (resp.status === 400 && rumbo !== null) return pedirRutaGuiada(desde, hacia, null, senal);
  if (!resp.ok) throw new Error('OSRM ' + resp.status);
  const r = (await resp.json()) as { code?: string; routes?: RutaOsrm[] };
  const ruta = r.routes?.[0];
  // Con el rumbo puede no encontrar calle en ese sentido (p. ej. está detenido de lado): se pide sin rumbo
  if ((r.code !== 'Ok' || !ruta) && rumbo !== null) return pedirRutaGuiada(desde, hacia, null, senal);
  if (r.code !== 'Ok' || !ruta) throw new Error('OSRM sin ruta');
  const { puntos: linea, maniobras } = leerRuta(ruta, metros);
  if (linea.length < 2) throw new Error('OSRM ruta vacía');
  return new GuiaRuta(linea, maniobras, ruta.duration);
}
