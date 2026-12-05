import { signal } from '@angular/core';

/**
 * App con la que el conductor quiere navegar: la navegación giro a giro de MoviFY (por defecto) o, con un
 * toque, Google Maps o Waze (como WayCali).
 */
export type AppNavegacion = 'movify' | 'google' | 'waze';
export type AppExterna = Exclude<AppNavegacion, 'movify'>;

const CLAVE = 'movify.app_navegacion';

function leer(): AppNavegacion {
  try {
    const v = localStorage.getItem(CLAVE);
    return v === 'waze' || v === 'google' ? v : 'movify';
  } catch {
    return 'movify';
  }
}

/** La preferencia se guarda en este celular. */
export const appNavegacion = signal<AppNavegacion>(leer());

export function guardarAppNavegacion(app: AppNavegacion): void {
  appNavegacion.set(app);
  try {
    localStorage.setItem(CLAVE, app);
  } catch {
    // sin almacenamiento: dura mientras la app esté abierta
  }
}

/**
 * Enlace universal: en el celular abre la app (si está instalada) y si no, la página web.
 * Google: https://developers.google.com/maps/documentation/urls/get-started · Waze: https://developers.google.com/waze/deeplinks
 */
export function urlNavegacion(app: AppExterna, lat: number, lng: number): string {
  const punto = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  return app === 'waze'
    ? `https://waze.com/ul?ll=${punto}&navigate=yes`
    : `https://www.google.com/maps/dir/?api=1&destination=${punto}&travelmode=driving`;
}

function valido(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng));
}

/** Abre la navegación hasta el punto en Google Maps o Waze (la preferida si es externa; si no, Google Maps). */
export function navegarA(lat: number | null | undefined, lng: number | null | undefined, app?: AppExterna): boolean {
  if (!valido(lat, lng)) return false;
  const pref = appNavegacion();
  const externa: AppExterna = app ?? (pref === 'movify' ? 'google' : pref);
  window.open(urlNavegacion(externa, Number(lat), Number(lng)), '_blank', 'noopener');
  return true;
}

/** Datos para abrir la navegación de MoviFY (/conductor/viaje/navegar). */
export interface DestinoNavegacion {
  id: number;
  lat: number | null | undefined;
  lng: number | null | undefined;
  nombre?: string | null;
  /** Parada pendiente en el camino (solo durante el viaje). */
  parada?: { lat: number; lng: number } | null;
  /** Fase de la simulación que corresponde (para seguir el viaje simulado). */
  fase: 'recogida' | 'destino';
}

/** Query params de la pantalla de navegación de MoviFY; null si el punto no es válido. */
export function paramsNavegacion(d: DestinoNavegacion): Record<string, string | number> | null {
  if (!valido(d.lat, d.lng)) return null;
  const q: Record<string, string | number> = { id: d.id, lat: Number(d.lat), lng: Number(d.lng), fase: d.fase };
  if (d.nombre) q['nombre'] = d.nombre;
  if (d.parada) {
    q['plat'] = d.parada.lat;
    q['plng'] = d.parada.lng;
  }
  return q;
}

/**
 * ¿Hay que abrir sola la navegación de MoviFY en esta etapa del servicio? Solo con MoviFY elegido y una vez por
 * etapa (si el conductor vuelve a la pantalla del viaje, no se le vuelve a abrir encima).
 */
export function abrirNavegacionUnaVez(id: number, etapa: string): boolean {
  if (appNavegacion() !== 'movify' || !id) return false;
  const clave = `movify.navegacion.abierta.${id}.${etapa}`;
  try {
    if (sessionStorage.getItem(clave)) return false;
    sessionStorage.setItem(clave, '1');
  } catch {
    // sin almacenamiento: se abre (mejor de más que de menos)
  }
  return true;
}

export function nombreAppNavegacion(app: AppNavegacion): string {
  return app === 'waze' ? 'Waze' : app === 'google' ? 'Google Maps' : 'MoviFY';
}
