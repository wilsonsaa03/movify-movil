import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { ActionSheetController, IonContent, NavController, ToastController, ViewDidEnter, ViewWillLeave } from '@ionic/angular';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { navegarA } from '../../../core/navegacion';
import { TiempoRealService } from '../../../core/tiempo-real.service';
import { BotonSosComponent } from '../../../componentes/boton-sos/boton-sos.component';
import { FlechaManiobraComponent } from '../../../componentes/flecha-maniobra/flecha-maniobra.component';
import { MapaNavegacionComponent } from '../../../componentes/mapa-navegacion/mapa-navegacion.component';
import { Punto, metros } from '../../../componentes/mapa-ciudad/animar-por-ruta';
import { UbicacionService } from '../../../servicios/ubicacion.service';
import { ViajeActivo, ViajeActivoService, primerNombre } from '../../../servicios/viaje-activo.service';
import { SimulacionViajeService } from '../../../servicios/simulacion-viaje.service';
import { EstadoGuia, FUERA_DE_RUTA_M, GuiaRuta } from '../../../servicios/navegacion/guia-ruta';
import { pedirRutaGuiada } from '../../../servicios/navegacion/pedir-ruta';
import { Anunciador } from '../../../servicios/navegacion/anunciador';
import { VozNavegacionService } from '../../../servicios/navegacion/voz-navegacion.service';
import { FuenteCombinada, FuenteGps, FuenteSimulada } from '../../../servicios/navegacion/fuente-ubicacion';
import { distanciaManiobra, distanciaTotal, horaLlegada, tiempoRestante } from '../../../servicios/navegacion/maniobras';

/** Cada cuánto se recalcula dónde va (el mapa anima entre lecturas). */
const TICK_MS = 1000;
/** Cada cuánto se revisa el viaje (etapa, cancelado, destino cambiado…) si no llega nada por WebSocket. */
const REVISAR_MS = 8000;
/** Lecturas seguidas fuera de la ruta antes de recalcular (un salto del GPS no cuenta). */
const LECTURAS_FUERA = 2;
const ENTRE_RECALCULOS_MS = 8000;
const REINTENTO_MS = 5000;
/** Por debajo de esto el rumbo del GPS no sirve (detenido o muy despacio): se usa el de la ruta. */
const VELOCIDAD_RUMBO_MS = 1.5;
/** Si el punto marcado queda más lejos que esto de la calle, se avisa que se llega al acceso más cercano. */
const SIN_ACCESO_M = 20;

/** Etapa del viaje según su estado: hacia la recogida o hacia el destino. */
type Fase = 'recogida' | 'destino';

/**
 * Navegación giro a giro del conductor (inspirada en Google Maps y Waze, identidad MoviFY, mapa siempre claro).
 *
 *  - Arriba: flecha de la maniobra, distancia al giro, calle e instrucción; debajo, la maniobra que sigue.
 *  - Mapa que gira con el rumbo, vehículo fijo abajo, ruta turquesa, recogida y destino. Recalcula si se sale.
 *  - Abajo: tiempo y distancia restantes, hora de llegada, velocidad y estado del viaje.
 *  - Voz con las indicaciones (se silencia con el parlante).
 *  - Sigue el ciclo del viaje: hacia la recogida → llegó (confirmar recogida) → hacia el destino → llegó.
 *  - Viaje simulado: la posición sale de la simulación (backend) y hay controles de prueba (pausa, 1x/2x/4x).
 *
 * Query: id (servicio), lat, lng, nombre, plat/plng (parada), fase (recogida | destino) para arrancar al instante;
 * después manda el estado del viaje.
 */
@Component({
  selector: 'app-conductor-navegar',
  templateUrl: 'conductor-navegar.page.html',
  styleUrls: ['conductor-navegar.page.scss'],
  imports: [IonContent, DecimalPipe, MapaNavegacionComponent, FlechaManiobraComponent, BotonSosComponent],
  providers: [SimulacionViajeService],
})
export class ConductorNavegarPage implements ViewDidEnter, ViewWillLeave, OnDestroy {
  private readonly nav = inject(NavController);
  private readonly ruta = inject(ActivatedRoute);
  private readonly hojas = inject(ActionSheetController);
  private readonly avisos = inject(ToastController);
  private readonly gps = inject(UbicacionService);
  private readonly viajes = inject(ViajeActivoService);
  private readonly tiempoReal = inject(TiempoRealService);
  readonly sim = inject(SimulacionViajeService);
  readonly voz = inject(VozNavegacionService);

  /** De dónde sale la posición: la simulación si el viaje se simula; si no, el GPS del celular. */
  private readonly simulada = new FuenteSimulada(this.sim);
  private readonly fuente = new FuenteCombinada(this.simulada, new FuenteGps(this.gps));

  id = 0;
  readonly fase = signal<Fase>('destino');
  readonly viaje = signal<ViajeActivo | null>(null);
  /** A dónde va ahora (recogida o destino) y la parada pendiente. */
  readonly meta = signal<(Punto & { nombre: string }) | null>(null);
  readonly parada = signal<Punto | null>(null);
  /** Destino final (en la etapa de recogida se muestra también, para ubicarse). */
  readonly destinoFinal = signal<Punto | null>(null);

  readonly guia = signal<GuiaRuta | null>(null);
  readonly estado = signal<EstadoGuia | null>(null);
  readonly punto = signal<Punto | null>(null);
  readonly rumbo = signal(0);
  readonly velocidad = signal(0); // m/s
  readonly restante = signal<Punto[]>([]);
  readonly buscando = signal(true);
  readonly recalculando = signal(false);
  readonly sinUbicacion = signal(false);
  readonly general = signal(false);
  readonly hora = signal(Date.now());

  readonly kmh = computed(() => Math.round(this.velocidad() * 3.6));
  readonly zoom = computed(() => (this.velocidad() > 11 ? 16 : 17));
  readonly simulado = computed(() => !!this.sim.estado());
  /** Llegó: por la simulación (en esta fase) o porque está a pocos metros del final de la ruta. */
  readonly llego = computed(() => {
    const s = this.sim.estado();
    if (s && s.fase === this.fase()) return s.estado === 'llego' || s.restante_m <= 1;
    return !!this.estado()?.llego;
  });
  /** Metros entre el final de la ruta (la calle) y el punto marcado: > 20 = no tiene acceso por la calle. */
  readonly sinAcceso = computed(() => {
    const s = this.sim.estado();
    if (s && s.fase === this.fase() && s.distancia_al_punto_m != null) return s.distancia_al_punto_m > SIN_ACCESO_M ? s.distancia_al_punto_m : null;
    const g = this.guia();
    const m = this.meta();
    if (!g || !m) return null;
    const fin = g.medida.puntos[g.medida.puntos.length - 1];
    const d = metros(fin, m);
    return d > SIN_ACCESO_M ? d : null;
  });
  readonly proxima = computed(() => this.estado()?.proxima ?? null);
  readonly luego = computed(() => this.estado()?.luego ?? null);
  readonly distanciaProxima = computed(() => distanciaManiobra(this.estado()?.metrosAProxima ?? Number.NaN));
  /** Calle de la tarjeta; si OpenStreetMap no tiene el nombre, lo que hay que hacer. */
  readonly calleProxima = computed(() => {
    const p = this.proxima();
    if (!p) return '';
    if (p.tipo === 'arrive') return p.esParada ? 'Parada' : this.meta()?.nombre || 'Destino';
    return p.calle ?? p.accion;
  });
  readonly textoLuego = computed(() => {
    const l = this.luego();
    if (!l) return '';
    if (l.tipo === 'arrive') return l.esParada ? 'Parada' : this.meta()?.nombre || 'Destino';
    return l.calle ?? l.accion;
  });
  /** Tiempo y distancia: los de la simulación si la hay (cuentan cómo frena); si no, los de la ruta guiada. */
  private readonly restanteS = computed(() => {
    const s = this.sim.estado();
    if (s && s.fase === this.fase()) return s.eta_s;
    return this.estado()?.restanteS ?? null;
  });
  private readonly restanteM = computed(() => {
    const s = this.sim.estado();
    if (s && s.fase === this.fase()) return s.restante_m;
    return this.estado()?.restanteM ?? null;
  });
  readonly tiempo = computed(() => (this.restanteS() === null ? '—' : tiempoRestante(this.restanteS()!)));
  readonly km = computed(() => (this.restanteM() === null ? '—' : distanciaTotal(this.restanteM()!)));
  readonly llegada = computed(() => (this.restanteS() === null ? '' : horaLlegada(this.restanteS()!, this.hora())));
  /** "Hacia la recogida · Ana", "Llevando a Ana", "Llegaste al destino"… */
  readonly textoEstado = computed(() => {
    const v = this.viaje();
    const tipo = v?.tipo_servicio ?? 'transporte';
    const quien = primerNombre(v?.pasajero_nombre || v?.usuario_nombre, '');
    if (this.fase() === 'recogida') {
      if (this.llego()) return 'Llegaste a la recogida';
      if (tipo === 'domicilio') return 'Hacia la tienda';
      if (tipo === 'encomienda') return 'Hacia la recogida del paquete';
      return quien ? `Hacia la recogida · ${quien}` : 'Hacia la recogida';
    }
    if (this.llego()) return 'Llegaste al destino';
    if (tipo === 'domicilio') return 'Llevando el pedido';
    if (tipo === 'encomienda') return 'Llevando el paquete';
    return quien ? `Llevando a ${quien}` : 'En viaje';
  });
  /** Multiplicador actual de la simulación (1, 2, 4). */
  readonly multiplicador = computed(() => {
    const e = this.sim.estado();
    const m = e?.multiplicador ?? (e?.velocidad_base_kmh ? e.velocidad_kmh / e.velocidad_base_kmh : null);
    return m === null || m === undefined ? null : ([1, 2, 4].find((x) => Math.abs(x - m) < 0.05) ?? null);
  });
  readonly multiplicadores = [1, 2, 4] as const;

  private tick?: ReturnType<typeof setInterval>;
  private revision?: ReturnType<typeof setInterval>;
  private dejarDeSeguir: () => void = () => undefined;
  private pidiendo = false;
  private ultimoIntento = 0;
  private ultimoRecalculo = 0;
  private lecturasFuera = 0;
  private readonly anunciador = new Anunciador();
  private llegadaAvisada = false;
  private fuera = false;
  private encendido = false;

  ionViewDidEnter(): void {
    if (this.encendido) return;
    const q = this.ruta.snapshot.queryParamMap;
    this.id = Number(q.get('id'));
    const lat = Number(q.get('lat'));
    const lng = Number(q.get('lng'));
    if (!this.id || !Number.isFinite(lat) || !Number.isFinite(lng) || (!lat && !lng)) {
      this.nav.back();
      return;
    }
    this.fase.set(q.get('fase') === 'recogida' ? 'recogida' : 'destino');
    this.meta.set({ lat, lng, nombre: q.get('nombre') || (this.fase() === 'recogida' ? 'Recogida' : 'Destino') });
    const plat = Number(q.get('plat'));
    const plng = Number(q.get('plng'));
    this.parada.set(q.get('plat') && Number.isFinite(plat) && Number.isFinite(plng) ? { lat: plat, lng: plng } : null);

    this.encendido = true;
    this.gps.seguir();
    this.sim.seguir(this.id);
    KeepAwake.keepAwake().catch(() => undefined);
    this.dejarDeSeguir = this.tiempoReal.seguir(this.id, (e) => {
      if (e.tipo === 'estado') void this.revisarViaje();
    });
    this.tick = setInterval(() => this.paso(), TICK_MS);
    this.revision = setInterval(() => void this.revisarViaje(), REVISAR_MS);
    this.paso();
    void this.revisarViaje();
  }

  ionViewWillLeave(): void {
    this.apagar();
  }

  ngOnDestroy(): void {
    this.apagar();
  }

  private apagar(): void {
    // Se llama al salir y al destruir: todo se suelta una sola vez (el GPS lleva la cuenta de quién lo usa)
    if (!this.encendido) return;
    this.encendido = false;
    clearInterval(this.tick);
    clearInterval(this.revision);
    this.tick = undefined;
    this.revision = undefined;
    this.dejarDeSeguir();
    this.dejarDeSeguir = () => undefined;
    this.sim.detener();
    this.voz.callar();
    KeepAwake.allowSleep().catch(() => undefined);
    this.gps.dejarDeSeguir();
  }

  /** Vuelve a la pantalla del viaje (ahí se confirma la recogida o se finaliza). */
  salir(): void {
    this.nav.back();
  }

  alternarVista(): void {
    this.general.update((g) => !g);
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
  }

  // ───────────── Controles de prueba (solo con viaje simulado; el pasajero no los ve) ─────────────

  pausarOSeguir(): void {
    const e = this.sim.estado()?.estado;
    if (e === 'corriendo') void this.sim.accion('pausar');
    else if (e === 'pausada') void this.sim.accion('reanudar');
    else if (e === 'lista') void this.sim.accion('iniciar');
  }

  multiplicar(m: 1 | 2 | 4): void {
    void this.sim.multiplicar(m);
  }

  async menu(): Promise<void> {
    const m = this.meta();
    const botones: { text: string; role?: string; handler?: () => void }[] = [
      { text: this.general() ? 'Volver a seguir el vehículo' : 'Ver toda la ruta', handler: () => this.alternarVista() },
      { text: this.voz.activa() ? 'Silenciar la voz' : 'Activar la voz', handler: () => this.voz.alternar() },
    ];
    if (this.simulado()) {
      botones.push(
        { text: 'Reiniciar la simulación de esta etapa', handler: () => void this.sim.accion('reiniciar') },
        { text: 'Llegar ya (simulación)', handler: () => void this.sim.accion('finalizar') },
      );
    }
    botones.push(
      { text: 'Abrir en Google Maps', handler: () => void navegarA(this.destinoExterno()?.lat, this.destinoExterno()?.lng, 'google') },
      { text: 'Abrir en Waze', handler: () => void navegarA(this.destinoExterno()?.lat, this.destinoExterno()?.lng, 'waze') },
      { text: 'Volver al viaje', handler: () => this.salir() },
      { text: 'Cancelar', role: 'cancel' },
    );
    const hoja = await this.hojas.create({ header: m ? `Hacia ${m.nombre}` : 'Navegación', buttons: botones });
    await hoja.present();
  }

  /** En la app externa se navega primero a la parada (si falta). */
  private destinoExterno(): Punto | null {
    return this.paradaPendiente() ?? this.meta();
  }

  // ───────────── Cada segundo ─────────────

  /** Dónde va, qué maniobra sigue, si se salió de la ruta y qué decir. */
  private paso(): void {
    this.hora.set(Date.now());
    const lectura = this.fuente.leer();
    if (!lectura) {
      this.sinUbicacion.set(true);
      return;
    }
    this.sinUbicacion.set(false);
    const { punto: p, velocidad, rumbo: rumboFuente, precision, simulada } = lectura;
    this.velocidad.set(velocidad);

    const guia = this.guia();
    if (!guia) {
      this.punto.set(p);
      if (rumboFuente !== null) this.rumbo.set(rumboFuente);
      void this.pedirRuta(p, rumboFuente);
      return;
    }

    // La simulación va sobre su propia línea (misma calle, otros vértices): se proyecta igual que el GPS
    const e = guia.ubicar(p, precision);
    this.estado.set(e);
    this.punto.set(simulada ? p : e.punto);
    this.restante.set(guia.restante(e.recorrido));

    const limite = FUERA_DE_RUTA_M + Math.min(precision ?? 0, 40);
    const fuera = e.fuera > limite;
    // Rumbo del mapa: el de la simulación o el del GPS en movimiento; si no, el de la calle por la que va
    if (simulada && rumboFuente !== null) this.rumbo.set(rumboFuente);
    else if (velocidad >= VELOCIDAD_RUMBO_MS && rumboFuente !== null) this.rumbo.set(rumboFuente);
    else if (!fuera) this.rumbo.set(e.rumboRuta);

    if (this.llego()) {
      if (!this.llegadaAvisada) {
        this.llegadaAvisada = true;
        Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
        void this.voz.decir(this.fraseLlegada());
      }
      return;
    }

    // Se salió de la ruta: después de dos lecturas seguidas se pide una ruta nueva desde donde está
    this.lecturasFuera = fuera ? this.lecturasFuera + 1 : 0;
    if (this.lecturasFuera >= LECTURAS_FUERA && Date.now() - this.ultimoRecalculo > ENTRE_RECALCULOS_MS) {
      this.ultimoRecalculo = Date.now();
      if (!this.fuera) void this.voz.decir('Recalculando la ruta');
      this.fuera = true;
      this.recalculando.set(true);
      void this.pedirRuta(p, rumboFuente, true);
      return;
    }
    if (!fuera) this.fuera = false;

    // La llegada la dice fraseLlegada (sabe si el punto no tiene acceso); el anunciador, las maniobras
    const frase = this.anunciador.frase({ ...e, llego: false }, velocidad);
    if (frase) void this.voz.decir(frase);
  }

  private fraseLlegada(): string {
    const lejos = this.sinAcceso();
    const donde = this.fase() === 'recogida' ? 'a la recogida' : 'a tu destino';
    if (lejos) return `Llegaste al acceso más cercano. El punto marcado está a ${Math.round(lejos)} metros de la calle`;
    return `Llegaste ${donde}`;
  }

  /** Parada que falta (solo hacia el destino y si no ha pasado por ella). */
  private paradaPendiente(): Punto | null {
    const par = this.parada();
    if (!par || this.fase() !== 'destino') return null;
    const guia = this.guia();
    const e = this.estado();
    const m = guia?.maniobras.find((x) => x.esParada);
    if (m && e && e.recorrido > m.en - 30) return null;
    return par;
  }

  /** Pide la ruta guiada desde p (si falla, reintenta en unos segundos; nunca línea recta). */
  private async pedirRuta(p: Punto, rumbo: number | null, recalculo = false): Promise<void> {
    const meta = this.meta();
    if (!meta || this.pidiendo) return;
    if (!recalculo && Date.now() - this.ultimoIntento < REINTENTO_MS) return;
    this.pidiendo = true;
    this.ultimoIntento = Date.now();
    const parada = this.paradaPendiente();
    const fase = this.fase();
    try {
      const guia = await pedirRutaGuiada(p, parada ? [parada, meta] : [meta], rumbo);
      if (fase !== this.fase() || meta !== this.meta()) return; // cambió la etapa mientras respondía
      this.guia.set(guia);
      this.anunciador.reiniciar();
      this.lecturasFuera = 0;
      const e = guia.ubicar(p, 0);
      this.estado.set(e);
      this.restante.set(guia.restante(e.recorrido));
      if (!recalculo && !this.llego()) void this.voz.decir(`Vamos hacia ${meta.nombre}`);
    } catch {
      // Sin internet u OSRM no respondió: se reintenta solo
    } finally {
      this.pidiendo = false;
      this.buscando.set(!this.guia());
      this.recalculando.set(false);
    }
  }

  // ───────────── El viaje ─────────────

  /**
   * Sigue el ciclo del viaje: cancelado o terminado → sale; recogido (en curso) → etapa hacia el destino con ruta
   * nueva; destino o parada cambiados → ruta nueva (nunca se reutiliza la anterior si cambian los puntos).
   */
  private async revisarViaje(): Promise<void> {
    let v: ViajeActivo;
    try {
      v = await this.viajes.detalle(this.id);
    } catch {
      return; // sin conexión: sigue navegando con lo que tiene
    }
    if (!this.encendido) return;
    this.viaje.set(v);
    if (v.estado_codigo === 'cancelado' || v.estado_codigo === 'expirado') {
      this.apagar();
      const t = await this.avisos.create({ message: 'El servicio fue cancelado.', duration: 3000, position: 'top', color: 'dark' });
      void t.present();
      void this.nav.navigateRoot('/conductor/inicio', { animationDirection: 'back' });
      return;
    }
    if (v.estado_codigo === 'finalizado') {
      this.apagar();
      void this.nav.navigateRoot('/conductor/viaje/calificar', { queryParams: { id: this.id } });
      return;
    }
    const fase: Fase = v.estado_codigo === 'en_curso' ? 'destino' : 'recogida';
    const destino = { lat: Number(v.destino_lat), lng: Number(v.destino_lng) };
    const recogida = { lat: Number(v.origen_lat), lng: Number(v.origen_lng) };
    if (!valido(destino) || !valido(recogida)) return;
    this.destinoFinal.set(fase === 'recogida' ? destino : null);
    const nueva = fase === 'recogida' ? recogida : destino;
    const nombre =
      fase === 'recogida'
        ? v.tipo_servicio === 'domicilio'
          ? v.establecimiento || 'la tienda'
          : `la recogida`
        : v.destino.split(',')[0];
    const nuevaParada =
      fase === 'destino' && v.parada_lat != null && v.parada_lng != null ? { lat: Number(v.parada_lat), lng: Number(v.parada_lng) } : null;

    const actual = this.meta();
    const cambioFase = fase !== this.fase();
    const cambioMeta = !actual || metros(actual, nueva) > 15;
    const antesParada = this.parada();
    const cambioParada =
      (antesParada === null) !== (nuevaParada === null) || (!!antesParada && !!nuevaParada && metros(antesParada, nuevaParada) > 15);
    if (!cambioFase && !cambioMeta && !cambioParada) return;

    this.fase.set(fase);
    this.meta.set({ ...nueva, nombre });
    this.parada.set(nuevaParada);
    this.llegadaAvisada = false;
    this.guia.set(null);
    this.estado.set(null);
    this.restante.set([]);
    this.buscando.set(true);
    if (cambioFase && fase === 'destino') void this.voz.decir(`Recogida confirmada. Vamos hacia ${nombre}`);
    else if (actual && !cambioFase) void this.voz.decir(`El destino cambió. Vamos hacia ${nombre}`);
    const p = this.punto();
    if (p) void this.pedirRuta(p, this.rumbo(), true);
  }
}

function valido(p: Punto): boolean {
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) && !(p.lat === 0 && p.lng === 0);
}
