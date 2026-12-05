import { signal } from '@angular/core';
import { Gesture, GestureController } from '@ionic/angular';
import { Haptics, ImpactStyle } from '@capacitor/haptics';

/** Velocidad (px/ms) a partir de la cual un "lanzamiento" corto decide subir o bajar la hoja. */
const LANZAMIENTO = 0.35;
/** Aire debajo de la cabeza cuando la hoja está abajo (px). */
const AIRE = 14;

/**
 * Hoja blanca sobre el mapa que el usuario baja para ver el mapa completo y vuelve a subir
 * (seguimiento del viaje y de la encomienda). Abajo queda a la vista la barrita y la "cabeza"
 * (conductor y placa); se arrastra con el dedo o se toca la barrita.
 *
 *   readonly hoja = new HojaDeslizable(() => this.hojaRef().nativeElement, () => this.cabezaRef()?.nativeElement);
 *   ngAfterViewInit → this.hoja.iniciar(this.gestos, 'hoja-viaje');   ngOnDestroy → this.hoja.destruir();
 *
 * En la plantilla: <main class="hoja deslizable" [class.arrastrando]="hoja.arrastrando()" [class.plegada]="hoja.plegada()"
 * [style.transform]="hoja.transform()">, la barrita en <button class="agarre" (click)="hoja.alternar()">,
 * la cabeza con #cabeza y el mapa con [margenInferior]="hoja.visible()".
 */
export class HojaDeslizable {
  /** true = abajo: solo se ve la cabeza, el resto es mapa. */
  readonly plegada = signal(false);
  readonly arrastrando = signal(false);
  /** Cuánto baja la hoja (px). 0 = arriba del todo. */
  readonly desplazamiento = signal(0);
  /** Lo que tapa la hoja sobre el mapa (px): el mapa encuadra la ruta en lo que queda libre. */
  readonly visible = signal(0);

  /** Lo máximo que puede bajar: alto de la hoja menos lo que queda a la vista plegada. */
  private recorrido = 0;
  private inicioArrastre = 0;
  private gesto?: Gesture;
  private medidor?: ResizeObserver;

  constructor(
    private readonly hoja: () => HTMLElement,
    private readonly cabeza: () => HTMLElement | undefined,
  ) {}

  transform(): string {
    return `translateY(${this.desplazamiento()}px)`;
  }

  iniciar(gestos: GestureController, nombre: string): void {
    const hoja = this.hoja();
    // Se vuelve a medir si cambia el contenido (llega el conductor, el PIN, novedades) o la pantalla
    this.medidor = new ResizeObserver(() => this.medir());
    this.medidor.observe(hoja);

    this.gesto = gestos.create({
      el: hoja,
      gestureName: nombre,
      direction: 'y',
      threshold: 8,
      // Si la hoja abierta tiene contenido para desplazar, solo se arrastra desde la barrita o la cabeza
      canStart: (d) => {
        const desdeArriba = (d.event.target as HTMLElement | null)?.closest('.agarre, [data-agarre]');
        const desplazable = hoja.scrollHeight > hoja.clientHeight + 1;
        return !!desdeArriba || this.plegada() || !desplazable;
      },
      onStart: () => {
        this.inicioArrastre = this.desplazamiento();
        this.arrastrando.set(true);
      },
      onMove: (e) => {
        // Se estira un poco más allá de los topes, con resistencia (como una hoja nativa)
        const d = this.inicioArrastre + e.deltaY;
        const max = this.recorrido;
        let y = d;
        if (d < 0) y = d / 4;
        else if (d > max) y = max + (d - max) / 4;
        this.desplazamiento.set(y);
      },
      onEnd: (e) => {
        this.arrastrando.set(false);
        let plegar = this.desplazamiento() > this.recorrido / 2;
        if (e.velocityY > LANZAMIENTO) plegar = true;
        else if (e.velocityY < -LANZAMIENTO) plegar = false;
        this.fijar(plegar);
      },
    });
    this.gesto.enable();
  }

  destruir(): void {
    this.gesto?.destroy();
    this.medidor?.disconnect();
  }

  /** Toque en la barrita: sube o baja la hoja. */
  alternar(): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    this.fijar(!this.plegada());
  }

  private fijar(plegar: boolean): void {
    const hoja = this.hoja();
    if (plegar) hoja.scrollTop = 0;
    this.plegada.set(plegar && this.recorrido > 0);
    this.desplazamiento.set(this.plegada() ? this.recorrido : 0);
    this.visible.set(hoja.offsetHeight - this.desplazamiento());
  }

  private medir(): void {
    const hoja = this.hoja();
    const cabeza = this.cabeza();
    this.recorrido = cabeza ? Math.max(0, hoja.offsetHeight - (cabeza.offsetTop + cabeza.offsetHeight + AIRE)) : 0;
    if (!this.arrastrando()) this.fijar(this.plegada());
  }
}
