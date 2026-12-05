import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, inject, input, untracked } from '@angular/core';
import * as L from 'leaflet';
import { Punto, metros } from '../mapa-ciudad/animar-por-ruta';
import { BUENAVENTURA, girarHacia } from '../mapa-ciudad/mapa-ciudad.component';

/** Mismos mosaicos de OpenStreetMap del resto de la app (de noche se oscurecen con un filtro). */
const MOSAICOS = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const ATRIBUCION = '© OpenStreetMap contributors';
/** Lo que tarda el vehículo en alcanzar la posición nueva (el GPS da una por segundo). */
const SEGUIR_MS = 950;
/** Saltos más grandes no se animan (volvió la señal). */
const SALTO_M = 400;

/**
 * Mapa de la navegación giro a giro:
 *  - Modo seguir: el mapa gira para que el camino quede "hacia arriba", el vehículo queda fijo abajo
 *    (en `pivote` del alto) y se mueve suave entre posiciones del GPS. No se arrastra.
 *  - Vista general: norte arriba, se ve toda la ruta y se puede mover con los dedos.
 *
 * Leaflet no sabe girar el mapa: se gira con CSS un cuadro más grande que la pantalla (cubre las esquinas
 * en cualquier ángulo) cuyo centro es el punto del vehículo.
 */
@Component({
  selector: 'app-mapa-navegacion',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `
    <div class="mv-nav-giro"><div class="mv-nav-mapa"></div></div>
    <span class="mv-nav-vehiculo" aria-hidden="true"><i></i></span>
  `,
  styles: `
    /* Siempre claro: los mismos mosaicos de OpenStreetMap del resto de la app, sin filtros ni modo noche */
    app-mapa-navegacion { position: relative; display: block; overflow: hidden; background: #f2efe9; --contra: 0deg; }
    app-mapa-navegacion .mv-nav-giro { position: absolute; will-change: transform; }
    /* Leaflet le pone position: relative al contenedor al crearlo: el alto y el ancho tienen que ser explícitos */
    app-mapa-navegacion .mv-nav-mapa { position: absolute; inset: 0; width: 100%; height: 100%; background: inherit; font-family: 'Nunito', system-ui, sans-serif; }
    app-mapa-navegacion .leaflet-container { background: inherit; }
    app-mapa-navegacion .leaflet-control-attribution { display: none; }

    /* Vehículo fijo abajo, apuntando hacia arriba (el mapa gira por debajo) */
    app-mapa-navegacion .mv-nav-vehiculo {
      position: absolute; left: 50%; top: calc(var(--pivote, 0.7) * 100%); width: 50px; height: 50px; margin: -25px 0 0 -25px;
      border-radius: 50%; display: grid; place-items: center; box-sizing: border-box; z-index: 500; pointer-events: none;
      background: #03274d; border: 3px solid #ffffff; box-shadow: 0 0 0 6px rgba(2, 170, 180, 0.28), 0 6px 16px rgba(0, 0, 0, 0.45);
    }
    app-mapa-navegacion .mv-nav-vehiculo i {
      width: 0; height: 0; border-left: 10px solid transparent; border-right: 10px solid transparent;
      border-bottom: 22px solid #02aab4; transform: translateY(-2px);
    }
    /* Recogida: punto turquesa con borde blanco (se contra-gira con el mapa) */
    .mv-nav-recogida { display: block; width: 22px; height: 22px; border-radius: 50%; background: #02aab4; border: 4px solid #ffffff; box-sizing: border-box; box-shadow: 0 2px 8px rgba(3, 39, 77, .4); }
    app-mapa-navegacion.general .mv-nav-vehiculo { display: none; }

    /* Vista general: el vehículo es un punto del mapa */
    .mv-nav-punto { display: block; width: 22px; height: 22px; border-radius: 50%; background: #03274d; border: 4px solid #ffffff; box-shadow: 0 2px 8px rgba(0,0,0,.45); box-sizing: border-box; }
    /* Destino y parada: se contra-giran para quedar siempre derechos */
    .mv-nav-destino { position: relative; display: block; width: 34px; height: 42px; transform-origin: 50% 100%; transform: rotate(var(--contra)); }
    .mv-nav-destino::before {
      content: ''; position: absolute; left: 0; top: 0; width: 34px; height: 34px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg);
      background: #fe7b13; border: 3px solid #ffffff; box-sizing: border-box; box-shadow: 0 4px 10px rgba(0,0,0,.4);
    }
    .mv-nav-destino::after { content: ''; position: absolute; left: 12px; top: 11px; width: 10px; height: 10px; border-radius: 50%; background: #ffffff; }
    .mv-nav-parada { display: block; width: 18px; height: 18px; transform: rotate(calc(45deg + var(--contra))); border-radius: 4px; background: #fe7b13; border: 3px solid #fff; box-sizing: border-box; }
  `,
})
export class MapaNavegacionComponent implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Posición del vehículo (ya pegada a la ruta si va por ella). */
  readonly posicion = input<Punto | null>(null);
  /** Hacia dónde va (0 = norte). */
  readonly rumbo = input(0);
  /** Lo que falta de la ruta. */
  readonly ruta = input<Punto[]>([]);
  readonly destino = input<Punto | null>(null);
  readonly parada = input<Punto | null>(null);
  readonly general = input(false);
  readonly zoom = input(17);
  /** Marca de recogida (en la etapa hacia el destino ya no se muestra). */
  readonly recogida = input<Punto | null>(null);
  /** Dónde queda el vehículo, como fracción del alto (abajo para ver más camino adelante). */
  readonly pivote = input(0.7);
  /** Píxeles tapados arriba y abajo (tarjetas), para la vista general. */
  readonly margenArriba = input(150);
  readonly margenAbajo = input(110);

  private mapa?: L.Map;
  private giro?: HTMLElement;
  private capaRuta?: L.LayerGroup;
  private punto?: L.Marker;
  private observador?: ResizeObserver;
  private bucle: number | null = null;
  /** Lo que se ve ahora (se acerca suave a la posición y el rumbo pedidos). */
  private visible: Punto | null = null;
  private desde: Punto | null = null;
  private meta: Punto | null = null;
  private metaEn = 0;
  private rumboVisible: number | null = null;
  private radio = 0;
  private ancho = 0;
  private alto = 0;
  private yaEncuadro = false;

  constructor() {
    effect(() => this.host.nativeElement.style.setProperty('--pivote', String(this.pivote())));
    effect(() => {
      const p = this.posicion();
      untracked(() => this.nuevaPosicion(p));
    });
    effect(() => {
      this.recogida();
      this.pintarRuta(this.ruta(), this.destino(), this.parada());
    });
    effect(() => {
      const g = this.general();
      untracked(() => this.cambiarModo(g));
    });
    effect(() => {
      const z = this.zoom();
      untracked(() => {
        if (this.mapa && !this.general() && this.visible) this.mapa.setView([this.visible.lat, this.visible.lng], z, { animate: true });
      });
    });
  }

  ngAfterViewInit(): void {
    const el = this.host.nativeElement;
    this.giro = el.querySelector<HTMLElement>('.mv-nav-giro')!;
    this.medir();
    const inicio = this.posicion() ?? BUENAVENTURA;
    this.mapa = L.map(el.querySelector<HTMLElement>('.mv-nav-mapa')!, {
      center: [inicio.lat, inicio.lng],
      zoom: this.zoom(),
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: false,
      dragging: false,
      touchZoom: false,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
      tap: false,
      // Se pide "fadeAnimation" en falso: al girar, el desvanecido de los mosaicos se ve como parpadeo
      fadeAnimation: false,
    } as L.MapOptions);
    L.tileLayer(MOSAICOS, { attribution: ATRIBUCION, maxZoom: 19, keepBuffer: 4 }).addTo(this.mapa);
    this.capaRuta = L.layerGroup().addTo(this.mapa);
    this.observador = new ResizeObserver(() => this.medir());
    this.observador.observe(el);
    this.pintarRuta(this.ruta(), this.destino(), this.parada());
    this.nuevaPosicion(this.posicion());
    this.cambiarModo(this.general());
    this.bucle = requestAnimationFrame(this.cuadro);
  }

  ngOnDestroy(): void {
    if (this.bucle !== null) cancelAnimationFrame(this.bucle);
    this.observador?.disconnect();
    this.mapa?.remove();
    this.mapa = undefined;
  }

  /** Muestra toda la ruta (vista general). */
  encuadrar(): void {
    if (!this.mapa) return;
    const puntos: L.LatLngExpression[] = this.ruta().map((p) => [p.lat, p.lng] as [number, number]);
    const v = this.visible ?? this.posicion();
    if (v) puntos.push([v.lat, v.lng]);
    const d = this.destino();
    if (d) puntos.push([d.lat, d.lng]);
    if (!puntos.length) return;
    // El mapa es un cuadro más grande que la pantalla: el margen incluye lo que queda por fuera
    const izq = this.radio - this.ancho / 2;
    const arriba = this.radio - this.alto * this.pivote();
    const der = 2 * this.radio - izq - this.ancho;
    const abajo = 2 * this.radio - arriba - this.alto;
    this.mapa.fitBounds(L.latLngBounds(puntos), {
      paddingTopLeft: [izq + 40, arriba + this.margenArriba()],
      paddingBottomRight: [der + 40, abajo + this.margenAbajo()],
      maxZoom: 17,
      animate: true,
    });
  }

  /** Tamaño del cuadro que gira: cubre la pantalla en cualquier ángulo alrededor del vehículo. */
  private medir(): void {
    const el = this.host.nativeElement;
    this.ancho = el.clientWidth;
    this.alto = el.clientHeight;
    const px = this.ancho / 2;
    const py = this.alto * this.pivote();
    this.radio = Math.ceil(Math.max(Math.hypot(px, py), Math.hypot(px, this.alto - py))) + 8;
    if (this.giro) {
      Object.assign(this.giro.style, {
        width: `${this.radio * 2}px`,
        height: `${this.radio * 2}px`,
        left: `${px - this.radio}px`,
        top: `${py - this.radio}px`,
      });
    }
    this.mapa?.invalidateSize({ pan: false });
    if (this.general()) this.encuadrar();
  }

  private nuevaPosicion(p: Punto | null): void {
    if (!p) return;
    const lejos = !this.visible || metros(this.visible, p) > SALTO_M;
    this.desde = lejos ? p : this.visible;
    this.visible ??= p;
    if (lejos) this.visible = p;
    this.meta = p;
    this.metaEn = performance.now();
    if (this.punto) this.punto.setLatLng([p.lat, p.lng]);
    else if (this.mapa) {
      this.punto = L.marker([p.lat, p.lng], {
        interactive: false,
        keyboard: false,
        zIndexOffset: 800,
        icon: L.divIcon({ className: '', html: '<span class="mv-nav-punto"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      });
      if (this.general()) this.punto.addTo(this.mapa);
    }
    if (this.mapa && !this.general() && lejos) this.mapa.setView([p.lat, p.lng], this.zoom(), { animate: false });
  }

  private cambiarModo(general: boolean): void {
    const m = this.mapa;
    if (!m) return;
    this.host.nativeElement.classList.toggle('general', general);
    if (general) {
      this.giro!.style.transform = 'rotate(0deg)';
      this.host.nativeElement.style.setProperty('--contra', '0deg');
      m.dragging.enable();
      m.touchZoom.enable();
      if (this.punto) this.punto.addTo(m);
      this.encuadrar();
    } else {
      m.dragging.disable();
      m.touchZoom.disable();
      this.punto?.remove();
      const v = this.visible;
      if (v) m.setView([v.lat, v.lng], this.zoom(), { animate: false });
    }
    this.yaEncuadro = general;
  }

  /** 60 por segundo: acerca la posición y el rumbo, gira el mapa y lo mantiene centrado en el vehículo. */
  private readonly cuadro = (): void => {
    this.bucle = requestAnimationFrame(this.cuadro);
    const m = this.mapa;
    if (!m || !this.meta || !this.desde) return;
    const f = Math.min(1, (performance.now() - this.metaEn) / SEGUIR_MS);
    const suave = 1 - Math.pow(1 - f, 2);
    this.visible = {
      lat: this.desde.lat + (this.meta.lat - this.desde.lat) * suave,
      lng: this.desde.lng + (this.meta.lng - this.desde.lng) * suave,
    };
    if (this.general()) return;
    const meta = this.rumbo();
    this.rumboVisible = this.rumboVisible === null ? meta : girarHacia(this.rumboVisible, meta, 0.12);
    const r = this.rumboVisible;
    this.giro!.style.transform = `rotate(${(-r).toFixed(2)}deg)`;
    this.host.nativeElement.style.setProperty('--contra', `${r.toFixed(2)}deg`);
    // El centro del cuadro que gira es el vehículo: se corre el mapa lo que haga falta (barato, sin recargar)
    const enPantalla = m.latLngToContainerPoint([this.visible.lat, this.visible.lng]);
    const centro = m.getSize().divideBy(2);
    const dx = enPantalla.x - centro.x;
    const dy = enPantalla.y - centro.y;
    if (Math.abs(dx) > 0.3 || Math.abs(dy) > 0.3) m.panBy([dx, dy], { animate: false });
  };

  private pintarRuta(ruta: Punto[], destino: Punto | null, parada: Punto | null): void {
    if (!this.capaRuta) return;
    this.capaRuta.clearLayers();
    if (ruta.length > 1) {
      const linea = ruta.map((p) => L.latLng(p.lat, p.lng));
      // Turquesa MoviFY con borde azul oscuro (se lee bien sobre el mapa claro)
      L.polyline(linea, { color: '#03274d', weight: 12, opacity: 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.capaRuta);
      L.polyline(linea, { color: '#02aab4', weight: 8, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(this.capaRuta);
    }
    const recogida = untracked(this.recogida);
    if (recogida) {
      L.marker([recogida.lat, recogida.lng], {
        interactive: false,
        keyboard: false,
        zIndexOffset: 400,
        icon: L.divIcon({ className: '', html: '<span class="mv-nav-recogida"></span>', iconSize: [22, 22], iconAnchor: [11, 11] }),
      }).addTo(this.capaRuta);
    }
    if (parada) {
      L.marker([parada.lat, parada.lng], {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({ className: '', html: '<span class="mv-nav-parada"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }),
      }).addTo(this.capaRuta);
    }
    if (destino) {
      L.marker([destino.lat, destino.lng], {
        interactive: false,
        keyboard: false,
        zIndexOffset: 500,
        icon: L.divIcon({ className: '', html: '<span class="mv-nav-destino"></span>', iconSize: [34, 42], iconAnchor: [17, 42] }),
      }).addTo(this.capaRuta);
    }
    // La primera ruta en vista general se encuadra; después el conductor mueve el mapa a su gusto
    if (untracked(this.general) && !this.yaEncuadro) {
      this.yaEncuadro = true;
      this.encuadrar();
    }
  }
}
