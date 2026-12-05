import { Punto, metros } from '../../componentes/mapa-ciudad/animar-por-ruta';
import { SimulacionViajeService } from '../simulacion-viaje.service';
import { UbicacionService } from '../ubicacion.service';

/** Una lectura de posición para la navegación. */
export interface LecturaUbicacion {
  punto: Punto;
  /** m/s (0 si está quieto o no se sabe). */
  velocidad: number;
  /** Grados (0 = norte); null si no se sabe. */
  rumbo: number | null;
  /** Error en metros (0 en la simulación). */
  precision: number | null;
  simulada: boolean;
}

/**
 * De dónde sale la posición del vehículo. La navegación solo conoce esta interfaz: hoy la da el simulador y,
 * cuando los viajes sean reales, el GPS del celular (Geolocation API), sin cambiar la pantalla ni el motor.
 */
export interface FuenteUbicacion {
  leer(): LecturaUbicacion | null;
}

/**
 * El viaje simulado del backend (SimulacionViajeService). Mientras el viaje se simule, manda la simulación en
 * cualquier fase: el GPS del celular no pisa la posición (igual que en el backend).
 */
export class FuenteSimulada implements FuenteUbicacion {
  constructor(private readonly sim: SimulacionViajeService) {}

  activa(): boolean {
    return !!this.sim.estado() && !!this.sim.recorrido();
  }

  leer(): LecturaUbicacion | null {
    const r = this.sim.recorrido();
    if (!this.activa() || !r) return null;
    const ahora = performance.now();
    const pos = r.posicion(ahora);
    return { punto: pos.punto, velocidad: this.sim.velocidadEn(ahora) / 3.6, rumbo: pos.rumbo, precision: 0, simulada: true };
  }
}

/** El GPS del celular (UbicacionService: watchPosition). Si no da la velocidad, se calcula con la lectura anterior. */
export class FuenteGps implements FuenteUbicacion {
  private anterior: { p: Punto; t: number } | null = null;

  constructor(private readonly gps: UbicacionService) {}

  leer(): LecturaUbicacion | null {
    const u = this.gps.ubicacion();
    if (!u) return null;
    const p = { lat: u.lat, lng: u.lng };
    const ahora = Date.now();
    const mov = this.gps.movimiento();
    const fresco = mov && ahora - mov.en < 5000 ? mov : null;
    let velocidad = fresco?.velocidad ?? null;
    if (velocidad === null && this.anterior) {
      const dt = (ahora - this.anterior.t) / 1000;
      velocidad = dt > 0.5 ? metros(this.anterior.p, p) / dt : null;
    }
    if (!this.anterior || metros(this.anterior.p, p) > 0.5 || ahora - this.anterior.t > 4000) this.anterior = { p, t: ahora };
    const v = Math.max(0, velocidad ?? 0);
    return { punto: p, velocidad: v > 0.6 ? v : 0, rumbo: fresco?.rumbo ?? null, precision: u.precision, simulada: false };
  }
}

/** La simulación si el viaje está simulado en esta fase; si no, el GPS. */
export class FuenteCombinada implements FuenteUbicacion {
  constructor(
    private readonly simulada: FuenteSimulada,
    private readonly gps: FuenteGps,
  ) {}

  leer(): LecturaUbicacion | null {
    return this.simulada.leer() ?? this.gps.leer();
  }
}
