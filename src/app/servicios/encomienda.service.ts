import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from '../core/api.service';
import { PagosService } from './pagos.service';
import { SesionService } from '../core/sesion.service';
import { Lugar } from './lugares.service';
import { TipoVehiculo } from './viaje.service';

/** Tamaños del Figma (Encomienda 2 · Paquete). El mediano no cabe en la moto: va en taxi. */
export type Tamano = 'sobre' | 'pequeno' | 'mediano';

export interface OpcionTamano {
  id: Tamano;
  nombre: string;
  detalle: string;
  vehiculo: TipoVehiculo;
}

export const TAMANOS: OpcionTamano[] = [
  { id: 'sobre', nombre: 'Sobre', detalle: 'Documentos o cartas', vehiculo: 'moto' },
  { id: 'pequeno', nombre: 'Pequeño', detalle: 'Cabe en una mochila', vehiculo: 'moto' },
  { id: 'mediano', nombre: 'Mediano', detalle: 'Cabe en el baúl de un carro', vehiculo: 'taxi' },
];

/** Lo que no se lleva (se muestra en "Ver la lista"). */
export const PROHIBIDOS = [
  'Dinero en efectivo, joyas o títulos valores',
  'Armas, municiones o explosivos',
  'Animales vivos',
  'Drogas o sustancias prohibidas',
  'Líquidos inflamables o productos peligrosos',
];

/** Peso que se asume si la persona no lo escribe (kg). */
export const PESO_TIPICO: Record<Tamano, number> = { sobre: 0.5, pequeno: 2, mediano: 5 };
/** Bultos que la app deja agregar (el backend tiene su propio tope configurable). */
export const MAX_BULTOS = 10;

/** Un paquete ya agregado a la encomienda (V25: varios bultos). */
export interface BultoBorrador {
  tipo: Tamano;
  contenido: string;
  fragil: boolean;
  peso_kg: number;
  largo_cm: number | null;
  ancho_cm: number | null;
  alto_cm: number | null;
  valor_declarado: number | null;
}

/** POST /api/encomiendas/cotizar → una opción por vehículo. */
export interface LineaPrecio {
  concepto: string;
  detalle: string;
  valor: number;
}
export interface OpcionEncomienda {
  tipo_vehiculo: TipoVehiculo;
  disponible: boolean;
  motivo: string | null;
  bultos: number;
  peso_real_kg: number;
  peso_volumetrico_kg: number;
  peso_facturable_kg: number;
  desglose: LineaPrecio[];
  valor_estimado: number;
}
export interface CotizacionEncomienda {
  distancia_km: number;
  duracion_min: number;
  opciones: OpcionEncomienda[];
  kg_incluidos: number;
  max_bultos: number;
}

/** "2,5" o "2.5" → 2.5; vacío → null; texto inválido → NaN. */
export function numero(v: string): number | null {
  const t = v.trim().replace(',', '.');
  if (!t) return null;
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}

/** POST /api/servicios con tipo "encomienda". */
export interface EncomiendaCreada {
  id: number;
  tarifa: number;
  conductores_notificados: number;
  expira_busqueda_en: string;
  codigo_entrega: string;
}

/** GET /api/servicios/{id} (lo que usan Seguimiento y Entregada). */
export interface DetalleEnvio {
  id: number;
  tipo_servicio: string;
  tipo_vehiculo: TipoVehiculo;
  estado_codigo: 'buscando' | 'asignado' | 'en_origen' | 'en_curso' | 'finalizado' | 'cancelado' | 'expirado';
  origen: string;
  origen_barrio: string | null;
  destino: string;
  destino_barrio: string | null;
  origen_lat: number;
  origen_lng: number;
  destino_lat: number;
  destino_lng: number;
  tarifa: number;
  codigo_entrega: string | null;
  conductor_nombre: string | null;
  conductor_telefono: string | null;
  conductor_calificacion: number | null;
  conductor_placa: string | null;
  conductor_modelo: string | null;
  conductor_color: string | null;
  conductor_lat: number | null;
  conductor_lng: number | null;
  // V22
  metodo_pago?: 'efectivo' | 'nequi' | 'daviplata' | 'tarjeta' | 'pse' | 'bancolombia' | null;
  foto_entrega_id?: number | null;
}

/** GET /api/servicios/{id}/encomienda */
export interface DatosPaquete {
  remitente_nombre: string;
  destinatario_nombre: string;
  destinatario_telefono?: string;
  descripcion_paquete: string;
  tamano: 'pequeno' | 'mediano' | 'grande';
  fragil: boolean;
  entregado_a: string | null;
  paga_destinatario: boolean;
  // V25
  numero_guia?: string | null;
  bultos?: number;
  peso_facturable_kg?: number | null;
  instrucciones_entrega?: string | null;
  paquetes?: { numero: number; tipo: string; descripcion: string | null; peso_kg: number; fragil: boolean }[];
  cotizacion?: { desglose: LineaPrecio[]; valor_estimado: number } | null;
  novedades?: Novedad[];
}

/** Algo que reportó el conductor en la recogida o la entrega (V25). */
export interface Novedad {
  tipo: string;
  etapa: 'recogida' | 'entrega';
  titulo: string;
  nota?: string;
  creado_en: string;
}

/** "MVF4K7Q2ZP9XT" → "MVF-4K7Q2-ZP9XT" (más fácil de dictar). */
export function guiaLegible(g: string | null | undefined): string {
  return g && g.length === 13 ? `${g.slice(0, 3)}-${g.slice(3, 8)}-${g.slice(8)}` : (g ?? '');
}

/** GET /api/servicios/{id}/historial */
export interface PasoHistorial {
  creado_en: string;
  estado_nuevo: string;
}

/**
 * La encomienda que el cliente está armando (Encomienda 1 → 2 → 3) y las llamadas para pedirla y seguirla.
 * El borrador vive en memoria; una vez pedida, las pantallas trabajan con el id del servicio.
 */
@Injectable({ providedIn: 'root' })
export class EncomiendaService {
  private readonly api = inject(ApiService);
  private readonly pagos = inject(PagosService);
  private readonly sesion = inject(SesionService);

  // Encomienda 1 · Destino
  readonly origen = signal<Lugar | null>(null);
  readonly destino = signal<Lugar | null>(null);
  readonly recibeYo = signal(false);
  readonly nombreRecibe = signal('');
  readonly celularRecibe = signal('');

  // Encomienda 2 · Paquete (el que se está escribiendo) y los que ya se agregaron
  readonly tamano = signal<Tamano>('pequeno');
  readonly contenido = signal('');
  readonly fragil = signal(false);
  readonly peso = signal('');
  readonly largo = signal('');
  readonly ancho = signal('');
  readonly alto = signal('');
  readonly valorDeclarado = signal('');
  readonly bultos = signal<BultoBorrador[]>([]);

  // Encomienda 3 · Confirmar
  readonly pagaDestinatario = signal(false);
  readonly precio = signal<number | null>(null);
  readonly cotizacion = signal<CotizacionEncomienda | null>(null);
  /** Vehículo que eligió el cliente (o el que propone la app según el tamaño). */
  readonly vehiculoElegido = signal<TipoVehiculo | null>(null);
  readonly pedido = signal<EncomiendaCreada | null>(null);

  readonly opcionTamano = computed(() => TAMANOS.find((t) => t.id === this.tamano())!);
  /** Lo que propone el tamaño: si algún paquete es mediano, va en taxi. */
  private readonly vehiculoPorTamano = computed<TipoVehiculo>(() =>
    this.bultos().some((b) => b.tipo === 'mediano') ? 'taxi' : this.opcionTamano().vehiculo,
  );
  readonly vehiculo = computed<TipoVehiculo>(() => this.vehiculoElegido() ?? this.vehiculoPorTamano());
  readonly opcionElegida = computed(() => this.cotizacion()?.opciones.find((o) => o.tipo_vehiculo === this.vehiculo()) ?? null);
  /** Primer nombre de quien recibe ("Luisa"), para los textos. */
  readonly primerNombre = computed(() => (this.recibeYo() ? 'ti' : this.nombreRecibe().trim().split(/\s+/)[0] || 'quien recibe'));

  /** Nombre y celular de la cuenta (para "Lo recibo yo mismo"). */
  miNombre(): string {
    return this.sesion.datos()?.nombre ?? '';
  }

  miCelular(): string {
    return (this.sesion.datos()?.telefono ?? '').replace(/^\+57/, '');
  }

  /** El paquete que se está escribiendo, ya con números (null si falta qué hay adentro). */
  bultoActual(): BultoBorrador | null {
    const contenido = this.contenido().trim();
    if (!contenido) return null;
    const medidas = [numero(this.largo()), numero(this.ancho()), numero(this.alto())];
    const completas = medidas.every((m) => m !== null && !Number.isNaN(m));
    return {
      tipo: this.tamano(),
      contenido,
      fragil: this.fragil(),
      peso_kg: numero(this.peso()) ?? PESO_TIPICO[this.tamano()],
      largo_cm: completas ? medidas[0] : null,
      ancho_cm: completas ? medidas[1] : null,
      alto_cm: completas ? medidas[2] : null,
      valor_declarado: numero(this.valorDeclarado()) || null,
    };
  }

  /** Guarda el paquete escrito en la lista y deja el formulario listo para el siguiente. */
  agregarActual(): void {
    const b = this.bultoActual();
    if (!b) return;
    this.bultos.update((l) => [...l, b]);
    this.limpiarActual();
  }

  quitar(i: number): void {
    this.bultos.update((l) => l.filter((_, j) => j !== i));
    this.cotizacion.set(null);
    this.precio.set(null);
  }

  /** Todos los paquetes que se van a enviar (los agregados + el que está escrito). */
  todos(): BultoBorrador[] {
    const actual = this.bultoActual();
    return actual ? [...this.bultos(), actual] : this.bultos();
  }

  /**
   * Precio con desglose por vehículo (POST /api/encomiendas/cotizar). Si el vehículo que propone el tamaño no
   * puede llevarla (peso, medidas), se elige el primero que sí. El backend cobra exactamente lo cotizado.
   */
  async cotizar(): Promise<{ precio: number; km: number; min: number }> {
    const o = this.origen()!;
    const d = this.destino()!;
    const c = await this.api.post<CotizacionEncomienda>('/encomiendas/cotizar', {
      origen_lat: o.lat,
      origen_lng: o.lng,
      destino_lat: d.lat,
      destino_lng: d.lng,
      paquetes: this.cuerpoBultos(),
    });
    this.cotizacion.set(c);
    const actual = c.opciones.find((x) => x.tipo_vehiculo === this.vehiculo());
    if (!actual?.disponible) {
      const otra = c.opciones.find((x) => x.disponible);
      if (otra) this.vehiculoElegido.set(otra.tipo_vehiculo);
    }
    const precio = this.opcionElegida()?.disponible ? Number(this.opcionElegida()!.valor_estimado) : 0;
    this.precio.set(precio || null);
    return { precio, km: Number(c.distancia_km), min: Number(c.duracion_min) };
  }

  elegirVehiculo(v: TipoVehiculo): void {
    const o = this.cotizacion()?.opciones.find((x) => x.tipo_vehiculo === v);
    if (!o?.disponible) return;
    this.vehiculoElegido.set(v);
    this.precio.set(Number(o.valor_estimado));
  }

  private cuerpoBultos(): Record<string, unknown>[] {
    return this.todos().map((b) => ({
      tipo: b.tipo,
      peso_kg: b.peso_kg,
      largo_cm: b.largo_cm,
      ancho_cm: b.ancho_cm,
      alto_cm: b.alto_cm,
      valor_declarado: b.valor_declarado,
      fragil: b.fragil,
      descripcion: b.contenido.slice(0, 120),
    }));
  }

  async pedir(): Promise<EncomiendaCreada> {
    const o = this.origen()!;
    const d = this.destino()!;
    const s = await this.api.post<EncomiendaCreada>('/servicios', {
      tipo: 'encomienda',
      tipo_vehiculo: this.vehiculo(),
      // Si paga quien recibe, es en efectivo (el backend lo exige)
      metodo_pago: this.pagaDestinatario() ? 'efectivo' : this.pagos.preferida(),
      origen_lat: o.lat,
      origen_lng: o.lng,
      origen: o.detalle ?? o.nombre,
      origen_barrio: o.barrio,
      destino_lat: d.lat,
      destino_lng: d.lng,
      destino: d.detalle ? `${d.nombre}, ${d.detalle}` : d.nombre,
      destino_barrio: d.barrio,
      descripcion: this.todos()
        .map((b) => b.contenido)
        .join(', ')
        .slice(0, 300),
      nombre_remitente: this.miNombre(),
      nombre_destinatario: this.recibeYo() ? this.miNombre() : this.nombreRecibe().trim(),
      telefono_destinatario: this.recibeYo() ? this.miCelular() : this.celularRecibe(),
      paquetes: this.cuerpoBultos(),
      paga_destinatario: this.pagaDestinatario(),
    });
    this.pedido.set(s);
    return s;
  }

  detalle(id: number): Promise<DetalleEnvio> {
    return this.api.get<DetalleEnvio>(`/servicios/${id}`);
  }

  paquete(id: number): Promise<DatosPaquete> {
    return this.api.get<DatosPaquete>(`/servicios/${id}/encomienda`);
  }

  historial(id: number): Promise<PasoHistorial[]> {
    return this.api.get<PasoHistorial[]>(`/servicios/${id}/historial`);
  }

  cancelar(id: number): Promise<unknown> {
    return this.api.post(`/servicios/${id}/estado`, { estado: 'cancelado' });
  }

  calificar(id: number, puntuacion: number): Promise<unknown> {
    return this.api.post(`/servicios/${id}/calificar`, { puntuacion });
  }

  /** Después de pedir se limpia lo que se estaba armando (quién recibe y el paquete). */
  olvidar(): void {
    this.destino.set(null);
    this.recibeYo.set(false);
    this.nombreRecibe.set('');
    this.celularRecibe.set('');
    this.limpiarActual();
    this.bultos.set([]);
    this.pagaDestinatario.set(false);
    this.precio.set(null);
    this.cotizacion.set(null);
    this.vehiculoElegido.set(null);
  }

  private limpiarActual(): void {
    this.contenido.set('');
    this.fragil.set(false);
    this.peso.set('');
    this.largo.set('');
    this.ancho.set('');
    this.alto.set('');
    this.valorDeclarado.set('');
  }

  /** Registra una novedad de la recogida o la entrega (solo el conductor asignado). */
  reportarNovedad(id: number, tipo: string, nota: string | null, lat?: number, lng?: number): Promise<Novedad> {
    return this.api.post<Novedad>(`/servicios/${id}/encomienda/novedades`, { tipo, nota, lat: lat ?? null, lng: lng ?? null });
  }
}

/** Celular colombiano de 10 dígitos que empieza por 3 (o fijo 60x), con o sin espacios. Igual que el backend. */
export function celularValido(c: string): boolean {
  return /^(3\d{9}|60\d{8})$/.test(c.replace(/\D/g, ''));
}

/** "Pequeño · Frágil" */
export function nombrePaquete(tamano: string, fragil: boolean): string {
  const t = tamano === 'mediano' ? 'Mediano' : tamano === 'grande' ? 'Grande' : 'Pequeño';
  return fragil ? `${t} · Frágil` : t;
}

/** "4:19 p. m." */
export function hora(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit', hour12: true });
}
