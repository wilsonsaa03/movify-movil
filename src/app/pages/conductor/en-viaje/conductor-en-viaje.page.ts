import { AfterViewInit, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild, effect, untracked } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { AlertController, IonContent, IonFooter, NavController, ToastController, ViewDidEnter, ViewWillLeave } from '@ionic/angular';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { ErrorApi } from '../../../core/api.service';
import { distancia, pesos } from '../../../core/formato';
import { abrirNavegacionUnaVez, appNavegacion, navegarA, nombreAppNavegacion, paramsNavegacion } from '../../../core/navegacion';
import { IconoComponent } from '../../../componentes/icono/icono.component';
import { MapaCiudadComponent, PuntoMapa } from '../../../componentes/mapa-ciudad/mapa-ciudad.component';
import { BotonSosComponent } from '../../../componentes/boton-sos/boton-sos.component';
import { LugaresService, distanciaKm } from '../../../servicios/lugares.service';
import { UbicacionService } from '../../../servicios/ubicacion.service';
import { ViajeActivo, ViajeActivoService, iniciales, primerNombre } from '../../../servicios/viaje-activo.service';
import { SimulacionViajeService } from '../../../servicios/simulacion-viaje.service';
import { ControlesSimulacionComponent } from '../../../componentes/controles-simulacion/controles-simulacion.component';
import { FotoEntregaComponent } from '../../../componentes/foto-entrega/foto-entrega.component';
import { NovedadEncomiendaComponent } from '../../../componentes/novedad-encomienda/novedad-encomienda.component';
import { TiempoRealService } from '../../../core/tiempo-real.service';
import { LlamadaService } from '../../../servicios/llamada.service';
import { MetodoPago, NOMBRE_METODO } from '../../../servicios/pagos.service';

const CADA_MS = 5000;
const RECALCULAR_KM = 0.1;
/** Al pasar a menos de esto de la parada, se da por hecha. */
const PARADA_HECHA_KM = 0.12;

/**
 * Conductor app 5 · En viaje (?id=servicio).
 * Tarjeta "LLEVANDO A ANA · Muelle turístico · 8 min · 2,9 km" con barra de avance, mapa con la ruta al destino,
 * SOS, el pasajero y el valor del viaje. "Finalizar viaje" → Calificar.
 * Domicilio y encomienda: primero "Ya lo recogí" (en_origen → en_curso); al entregar, el domicilio con compra pide
 * el valor de la factura y la encomienda el código de entrega (PIN).
 */
@Component({
  selector: 'app-conductor-en-viaje',
  templateUrl: 'conductor-en-viaje.page.html',
  styleUrls: ['conductor-en-viaje.page.scss'],
  imports: [
    IonContent,
    IonFooter,
    IconoComponent,
    MapaCiudadComponent,
    BotonSosComponent,
    ControlesSimulacionComponent,
    FotoEntregaComponent,
    NovedadEncomiendaComponent,
  ],
  // Una simulación por pantalla (se detiene al salir)
  providers: [SimulacionViajeService],
})
export class ConductorEnViajePage implements ViewDidEnter, ViewWillLeave, AfterViewInit, OnDestroy {
  private readonly nav = inject(NavController);
  private readonly ruta = inject(ActivatedRoute);
  private readonly alertas = inject(AlertController);
  private readonly avisos = inject(ToastController);
  private readonly lugares = inject(LugaresService);
  readonly sim = inject(SimulacionViajeService);
  private readonly gps = inject(UbicacionService);
  private readonly viajes = inject(ViajeActivoService);
  private readonly hojaRef = viewChild.required<ElementRef<HTMLElement>>('hoja');
  private medidor?: ResizeObserver;

  readonly v = signal<ViajeActivo | null>(null);
  readonly camino = signal<PuntoMapa[]>([]);
  readonly minutos = signal<number | null>(null);
  readonly falta = signal<number | null>(null);
  readonly altoHoja = signal(0);
  readonly ocupado = signal(false);
  readonly error = signal('');
  /** Domicilio con compra: lo que dice la factura. */
  readonly factura = signal<number | null>(null);
  readonly pesos = pesos;

  id = 0;
  private sondeo?: ReturnType<typeof setInterval>;
  private vueltas = 0;
  private dejarDeSeguir: () => void = () => undefined;
  private readonly tiempoReal = inject(TiempoRealService);
  readonly llamada = inject(LlamadaService);
  /** Domicilio: ya subió la foto de la entrega (o ya había una). */
  readonly fotoLista = signal(false);
  private ultimaRuta: { desde: PuntoMapa; fase: string } | null = null;

  /** El pasajero cambió el destino durante el viaje (se resalta hasta terminar). */
  readonly destinoCambiado = signal(false);
  readonly paradaHecha = signal(false);
  readonly parada = computed<PuntoMapa | null>(() => {
    const v = this.v();
    return v?.parada_lat != null && v.parada_lng != null ? { lat: Number(v.parada_lat), lng: Number(v.parada_lng) } : null;
  });
  readonly sinLeer = computed(() => Number(this.v()?.mensajes_sin_leer) || 0);
  readonly appNav = computed(() => nombreAppNavegacion(appNavegacion()));

  /** Domicilio/encomienda en la tienda o donde se recoge: todavía falta recoger. */
  readonly porRecoger = computed(() => this.v()?.estado_codigo === 'en_origen');
  readonly tipo = computed(() => this.v()?.tipo_servicio ?? 'transporte');
  readonly compra = computed(() => this.tipo() === 'domicilio' && !!this.v()?.requiere_compra);
  readonly yo = computed<PuntoMapa | null>(() => {
    const u = this.gps.ubicacion();
    return u ? { lat: u.lat, lng: u.lng } : null;
  });
  readonly meta = computed(() => {
    const v = this.v();
    if (!v) return null;
    return this.porRecoger()
      ? { lat: Number(v.origen_lat), lng: Number(v.origen_lng), nombre: v.establecimiento ?? 'Recogida' }
      : { lat: Number(v.destino_lat), lng: Number(v.destino_lng), nombre: v.destino.split(',')[0] };
  });
  readonly pasajero = computed(() => this.v()?.pasajero_nombre?.trim() || this.v()?.usuario_nombre?.trim() || 'Pasajero');
  readonly inicial = computed(() => iniciales(this.pasajero()).charAt(0));
  readonly calificacion = computed(() => {
    const c = Number(this.v()?.usuario_calificacion);
    return c ? c.toFixed(1).replace('.', ',') : null;
  });
  /** "LLEVANDO A ANA", "LLEVANDO EL PEDIDO"… */
  readonly etiqueta = computed(() => {
    if (this.porRecoger()) return this.tipo() === 'domicilio' ? (this.compra() ? 'Compra el pedido' : 'Recoge el pedido') : 'Recoge el paquete';
    if (this.tipo() === 'domicilio') return 'Llevando el pedido';
    if (this.tipo() === 'encomienda') return 'Llevando el paquete';
    return `Llevando a ${primerNombre(this.v()?.pasajero_nombre || this.v()?.usuario_nombre, 'tu pasajero')}`;
  });
  readonly lugar = computed(() => this.meta()?.nombre ?? '');
  /** Avance del viaje: lo recorrido sobre la distancia total. */
  readonly avance = computed(() => {
    const total = Number(this.v()?.distancia_km) || 0;
    const f = this.falta();
    if (!total || f === null || this.porRecoger()) return 0;
    return Math.max(0.04, Math.min(1, 1 - f / total));
  });
  /** Lo que cobra en efectivo al entregar. */
  /** Domicilio + factura − cupón (el cupón del catálogo lo asume MoviFY). */
  readonly cobrar = computed(() =>
    Math.max(0, Number(this.v()?.tarifa ?? 0) + (this.compra() ? this.factura() ?? 0 : 0) - Number(this.v()?.descuento ?? 0)),
  );
  readonly textoBoton = computed(() => {
    if (this.porRecoger()) return this.compra() ? 'Ya lo compré' : 'Ya lo recogí';
    if (this.tipo() === 'encomienda') return 'Entregar paquete';
    if (this.tipo() === 'domicilio') return 'Entregar pedido';
    return 'Finalizar viaje';
  });

  constructor() {
    // Viaje simulado: la ruta, los minutos y los metros salen de la simulación (backend), no del GPS
    effect(() => {
      const e = this.sim.estado();
      if (!e || !this.v() || e.fase !== (this.porRecoger() ? 'recogida' : 'destino')) return;
      this.camino.set(this.sim.ruta());
      this.minutos.set(this.sim.minutos());
      this.falta.set(this.sim.restanteKm());
      const parada = this.parada();
      if (parada && e.fase === 'destino' && !untracked(this.paradaHecha) && distanciaKm({ lat: e.lat, lng: e.lng }, parada) < PARADA_HECHA_KM) {
        this.paradaHecha.set(true);
      }
    });
  }

  ngAfterViewInit(): void {
    this.medidor = new ResizeObserver(() => this.altoHoja.set(this.hojaRef().nativeElement.offsetHeight));
    this.medidor.observe(this.hojaRef().nativeElement);
  }

  ngOnDestroy(): void {
    this.medidor?.disconnect();
    clearInterval(this.sondeo);
  }

  ionViewDidEnter(): void {
    this.id = Number(this.ruta.snapshot.queryParamMap.get('id'));
    if (!this.id) {
      this.nav.navigateRoot('/conductor/inicio');
      return;
    }
    this.viajes.empezarReporte();
    this.revisar();
    this.sim.seguir(this.id);
    // Chat, cambio de destino o cancelación llegan al instante (WebSocket); el sondeo queda de respaldo
    this.dejarDeSeguir = this.tiempoReal.seguir(this.id, (e) => {
      if (e.tipo !== 'ubicacion' && e.tipo !== 'simulacion') this.revisar();
    });
    this.sondeo = setInterval(() => {
      if (!this.tiempoReal.conectado() || ++this.vueltas % 3 === 0) this.revisar();
    }, CADA_MS);
  }

  ionViewWillLeave(): void {
    this.sim.detener();
    this.dejarDeSeguir();
    clearInterval(this.sondeo);
  }

  escribirFactura(texto: string): string {
    const n = Number(texto.replace(/\D/g, '').slice(0, 9));
    this.factura.set(texto.replace(/\D/g, '') ? n : null);
    this.error.set('');
    return this.factura() !== null ? new Intl.NumberFormat('es-CO').format(n) : '';
  }

  async siguiente(): Promise<void> {
    if (this.ocupado() || !this.v()) return;
    // Domicilio/encomienda en el origen: ya tiene el pedido, sigue a la entrega
    if (this.porRecoger()) {
      await this.avanzar({ estado: 'en_curso' });
      return;
    }
    // Encomienda: se entrega con el código de quien recibe
    if (this.tipo() === 'encomienda') {
      this.nav.navigateForward('/conductor/viaje/pin', { queryParams: { id: this.id, para: 'entrega' } });
      return;
    }
    if (this.compra() && this.factura() === null) {
      this.error.set('Escribe cuánto pagaste en la tienda (lo que dice la factura).');
      return;
    }
    // Domicilio: la foto de la entrega es obligatoria (la encomienda la pide en la pantalla del código)
    if (this.tipo() === 'domicilio' && !this.fotoLista()) {
      this.error.set('Toma la foto de la entrega antes de finalizar.');
      return;
    }
    const alerta = await this.alertas.create({
      header: this.tipo() === 'domicilio' ? '¿Entregaste el pedido?' : '¿Terminaste el viaje?',
      message: this.textoCobro(),
      buttons: [
        { text: 'Todavía no', role: 'cancel' },
        { text: 'Sí, finalizar', role: 'confirmar' },
      ],
    });
    await alerta.present();
    if ((await alerta.onDidDismiss()).role !== 'confirmar') return;
    const ok = await this.avanzar({ estado: 'finalizado', ...(this.compra() ? { valor_compra_real: this.factura()! } : {}) });
    if (ok) {
      this.viajes.pararReporte();
      Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
      this.nav.navigateRoot('/conductor/viaje/calificar', { queryParams: { id: this.id } });
    }
  }

  /** Efectivo: "Cóbrale $X". Nequi/Daviplata: el cliente paga en la app; si no se aprueba, en efectivo. */
  textoCobro(): string {
    const m = this.v()?.metodo_pago;
    const total = pesos(this.cobrar());
    if (m && m !== 'efectivo') {
      const app = NOMBRE_METODO[m];
      return `El cliente paga ${total} con ${app} desde la app. Te avisamos cuando se apruebe; si no se aprueba, cóbrale en efectivo.`;
    }
    return `Cóbrale ${total} en efectivo.`;
  }

  nombreMetodo(m: MetodoPago): string {
    return NOMBRE_METODO[m];
  }

  /** Llamada con número protegido: ninguno ve el celular del otro. */
  llamar(): void {
    this.llamada.llamar(this.id);
  }

  private async avanzar(a: Parameters<ViajeActivoService['avanzar']>[1]): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set('');
    try {
      await this.viajes.avanzar(this.id, a);
      Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined);
      await this.revisar();
      return true;
    } catch (e) {
      this.error.set((e as ErrorApi).message || 'No pudimos actualizar el viaje. Intenta de nuevo.');
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  chat(): void {
    this.nav.navigateForward('/conductor/viaje/chat', { queryParams: { id: this.id } });
  }

  private async revisar(): Promise<void> {
    try {
      const v = await this.viajes.detalle(this.id);
      const antes = this.v();
      this.v.set(v);
      if (v.foto_entrega_id) this.fotoLista.set(true);
      // El pasajero cambió el destino o la parada: aviso fuerte y ruta nueva (Uber hace lo mismo)
      if (antes && v.destino_cambiado_en && v.destino_cambiado_en !== antes.destino_cambiado_en) {
        Haptics.notification({ type: NotificationType.Warning }).catch(() => undefined);
        this.destinoCambiado.set(true);
        this.paradaHecha.set(false);
        this.ultimaRuta = null;
        const t = await this.avisos.create({
          message: `El pasajero cambió el destino: ${v.destino.split(',')[0]} · ${pesos(v.tarifa)}`,
          duration: 5000,
          position: 'top',
          color: 'warning',
        });
        t.present();
      }
      if (antes && (Number(v.mensajes_sin_leer) || 0) > (Number(antes.mensajes_sin_leer) || 0)) {
        Haptics.notification({ type: NotificationType.Warning }).catch(() => undefined);
      }
      if (v.estado_codigo === 'cancelado' || v.estado_codigo === 'expirado') {
        clearInterval(this.sondeo);
        this.viajes.pararReporte();
        const t = await this.avisos.create({ message: 'El servicio fue cancelado.', duration: 3000, position: 'top', color: 'dark' });
        t.present();
        this.nav.navigateRoot('/conductor/inicio', { animationDirection: 'back' });
        return;
      }
      if (v.estado_codigo === 'finalizado') {
        clearInterval(this.sondeo);
        this.viajes.pararReporte();
        this.nav.navigateRoot('/conductor/viaje/calificar', { queryParams: { id: this.id } });
        return;
      }
      this.actualizarRuta();
      // Etapa nueva (hacia la tienda/recogida o, ya recogido, hacia el destino): arranca la navegación una vez
      if (abrirNavegacionUnaVez(this.id, v.estado_codigo)) this.navegar();
    } catch (e) {
      if ((e as ErrorApi).status === 404 || (e as ErrorApi).status === 403) {
        clearInterval(this.sondeo);
        this.nav.navigateRoot('/conductor/inicio');
        return;
      }
      this.error.set('Sin conexión. Seguimos intentando…');
    }
  }

  private async actualizarRuta(): Promise<void> {
    // Con viaje simulado la ruta y el tiempo los pone el efecto de la simulación
    if (this.sim.activa()) return;
    const desde = this.yo();
    const meta = this.meta();
    const fase = this.v()?.estado_codigo ?? '';
    if (!desde || !meta) return;
    // Pasó por la parada: desde ahí la ruta va directo al destino
    const parada = this.parada();
    if (parada && !this.paradaHecha() && distanciaKm(desde, parada) < PARADA_HECHA_KM) {
      this.paradaHecha.set(true);
      this.ultimaRuta = null;
    }
    const u = this.ultimaRuta;
    if (u && u.fase === fase && distanciaKm(u.desde, desde) < RECALCULAR_KM) return;
    this.ultimaRuta = { desde, fase };
    const r = await this.lugares.ruta(desde, meta, this.porRecoger() || this.paradaHecha() ? null : parada);
    this.camino.set(r.puntos);
    this.minutos.set(r.duracionMin);
    this.falta.set(r.distanciaKm);
  }

  readonly distancia = distancia;
  readonly miles = (n: number) => new Intl.NumberFormat('es-CO').format(Number(n));

  /**
   * Navegación de MoviFY (pasando por la parada si falta) o, según Perfil › Ajustes, Google Maps / Waze
   * (primero a la parada si falta; si no, a donde va ahora: recogida o destino).
   */
  navegar(): void {
    const p = !this.porRecoger() && !this.paradaHecha() ? this.parada() : null;
    const meta = this.meta();
    if (appNavegacion() === 'movify') {
      const q = paramsNavegacion({
        id: this.id,
        lat: meta?.lat,
        lng: meta?.lng,
        nombre: meta?.nombre,
        parada: p,
        fase: this.porRecoger() ? 'recogida' : 'destino',
      });
      if (q) this.nav.navigateForward('/conductor/viaje/navegar', { queryParams: q });
      return;
    }
    const m = p ?? meta;
    navegarA(m?.lat, m?.lng);
  }
}
