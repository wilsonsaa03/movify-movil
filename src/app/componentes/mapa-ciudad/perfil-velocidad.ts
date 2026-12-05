import { RutaMedida, rumbo } from './animar-por-ruta';

/**
 * Perfil de velocidad del viaje simulado: arranca suave, frena antes de cada giro (más mientras más cerrado),
 * acelera al salir y frena al llegar. Es la MISMA cuenta que PerfilVelocidad.java del backend: con los mismos
 * metros y el mismo tiempo, la app y el backend ponen el vehículo en el mismo punto.
 *
 * "Metros virtuales" = metros a velocidad de crucero: u(s) = ∫ ds / f(s). La fórmula de siempre
 * (marca + velocidad × tiempo) avanza en metros virtuales y aquí se pasan a metros reales.
 */
export const PASO_M = 2;
const RAMPA_GIRO_M = 35;
const ARRANQUE_M = 40;
const FRENADO_M = 45;
const MIN_ARRANQUE = 0.2;
const MIN_FRENADO = 0.15;
const MIRAR_GIRO_M = 12;

/** Cuánto se frena según el giro (grados): recto no frena; una vuelta en U, a 30 %. */
export function factorGiro(giro: number): number {
  if (giro < 25) return 1;
  if (giro < 60) return 0.6;
  if (giro < 120) return 0.4;
  return 0.3;
}

/** Diferencia entre dos rumbos (0–180°). */
export function diferenciaRumbo(a: number, b: number): number {
  return Math.abs(((b - a + 540) % 360) - 180);
}

export class PerfilVelocidad {
  readonly largo: number;
  private readonly factor: number[];
  private readonly virtual: number[];

  constructor(ruta: RutaMedida) {
    this.largo = ruta.largo;
    const n = this.largo <= 0 ? 1 : Math.ceil(this.largo / PASO_M) + 1;
    this.factor = new Array<number>(n);
    this.virtual = new Array<number>(n).fill(0);
    for (let j = 0; j < n; j++) {
      const s = this.muestra(j);
      const arranque = MIN_ARRANQUE + (1 - MIN_ARRANQUE) * Math.min(1, s / ARRANQUE_M);
      const frenado = MIN_FRENADO + (1 - MIN_FRENADO) * Math.min(1, (this.largo - s) / FRENADO_M);
      this.factor[j] = Math.min(1, Math.min(arranque, frenado));
    }
    // Giros: en cada vértice interior se mide cuánto cambia el rumbo y se frena alrededor
    for (let i = 1; i < ruta.puntos.length - 1; i++) {
      const c = ruta.acumuladoEn(i);
      if (c < 1 || c > this.largo - 1) continue;
      const antes = ruta.en(c - MIRAR_GIRO_M).punto;
      const aqui = ruta.en(c).punto;
      const despues = ruta.en(c + MIRAR_GIRO_M).punto;
      const k = factorGiro(diferenciaRumbo(rumbo(antes, aqui), rumbo(aqui, despues)));
      if (k >= 1) continue;
      const desde = Math.max(0, Math.floor((c - RAMPA_GIRO_M) / PASO_M));
      const hasta = Math.min(n - 1, Math.ceil((c + RAMPA_GIRO_M) / PASO_M));
      for (let j = desde; j <= hasta; j++) {
        const d = Math.abs(this.muestra(j) - c);
        if (d >= RAMPA_GIRO_M) continue;
        this.factor[j] = Math.min(this.factor[j], k + ((1 - k) * d) / RAMPA_GIRO_M);
      }
    }
    for (let j = 1; j < n; j++) {
      const ds = this.muestra(j) - this.muestra(j - 1);
      this.virtual[j] = this.virtual[j - 1] + (ds * (1 / this.factor[j - 1] + 1 / this.factor[j])) / 2;
    }
  }

  get largoVirtual(): number {
    return this.virtual[this.virtual.length - 1];
  }

  /** Metros reales → virtuales. */
  aVirtual(s: number): number {
    if (this.virtual.length === 1) return 0;
    const x = Math.max(0, Math.min(this.largo, s));
    const j = Math.min(this.virtual.length - 2, Math.floor(x / PASO_M));
    const a = this.muestra(j);
    const b = this.muestra(j + 1);
    const t = b - a <= 0 ? 0 : (x - a) / (b - a);
    return this.virtual[j] + (this.virtual[j + 1] - this.virtual[j]) * t;
  }

  /** Metros virtuales → reales. */
  aReal(u: number): number {
    if (this.virtual.length === 1) return 0;
    const x = Math.max(0, Math.min(this.largoVirtual, u));
    let lo = 0;
    let hi = this.virtual.length - 1;
    if (x >= this.virtual[hi]) return this.largo;
    while (hi - lo > 1) {
      const m = (lo + hi) >>> 1;
      if (this.virtual[m] <= x) lo = m;
      else hi = m;
    }
    const dv = this.virtual[hi] - this.virtual[lo];
    const t = dv <= 0 ? 0 : (x - this.virtual[lo]) / dv;
    return this.muestra(lo) + (this.muestra(hi) - this.muestra(lo)) * t;
  }

  /** Fracción de la velocidad de crucero en ese punto (0,15–1). */
  factorEn(s: number): number {
    if (this.factor.length === 1) return this.factor[0];
    const x = Math.max(0, Math.min(this.largo, s));
    const j = Math.min(this.factor.length - 2, Math.floor(x / PASO_M));
    const a = this.muestra(j);
    const b = this.muestra(j + 1);
    const t = b - a <= 0 ? 0 : (x - a) / (b - a);
    return this.factor[j] + (this.factor[j + 1] - this.factor[j]) * t;
  }

  private muestra(j: number): number {
    return Math.min(j * PASO_M, this.largo);
  }
}
