import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { IonContent, IonFooter, NavController, ViewDidEnter } from '@ionic/angular';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { IconoComponent, NombreIcono } from '../../../../componentes/icono/icono.component';
import {
  BultoBorrador,
  EncomiendaService,
  MAX_BULTOS,
  PESO_TIPICO,
  PROHIBIDOS,
  TAMANOS,
  Tamano,
  numero,
} from '../../../../servicios/encomienda.service';
import { contenidoProhibido } from '../../../../servicios/contenido-prohibido';

/**
 * Encomienda 2 · ¿Qué vas a enviar?
 * Tamaño (sobre / pequeño = moto, mediano = taxi), qué hay adentro y si es frágil, como en el Figma.
 * V25: peso aproximado, medidas y valor declarado opcionales (plegados) y "Agregar otro paquete"
 * para enviar varios bultos en la misma encomienda. "Ver tarifa" → Encomienda 3.
 */
@Component({
  selector: 'app-encomienda-paquete',
  templateUrl: 'encomienda-paquete.page.html',
  styleUrls: ['encomienda-paquete.page.scss'],
  imports: [IonContent, IonFooter, IconoComponent],
})
export class EncomiendaPaquetePage implements ViewDidEnter {
  private readonly nav = inject(NavController);
  private readonly contenidoRef = viewChild(IonContent);
  readonly envio = inject(EncomiendaService);

  readonly tamanos = TAMANOS;
  readonly prohibidos = PROHIBIDOS;
  readonly maxBultos = MAX_BULTOS;
  readonly verLista = signal(false);
  readonly verMas = signal(false);
  readonly intento = signal(false);
  /** "Paquete agregado" (se anuncia al lector de pantalla y se ve un momento). */
  readonly aviso = signal('');

  readonly agregados = computed(() => this.envio.bultos());
  readonly numeroActual = computed(() => this.agregados().length + 1);
  readonly pesoTipico = computed(() => PESO_TIPICO[this.envio.tamano()].toString().replace('.', ','));
  /** Con paquetes ya agregados, el formulario vacío no es un error: solo se envían los agregados. */
  readonly actualVacio = computed(() => !this.envio.contenido().trim());
  readonly faltaContenido = computed(() => this.actualVacio() && this.agregados().length === 0);
  /** Drogas, armas, dinero, robado…: se avisa al escribir y no se deja seguir (el backend también lo rechaza). */
  readonly prohibido = computed(() => contenidoProhibido(this.envio.contenido()));

  readonly errorPeso = computed(() => {
    const p = numero(this.envio.peso());
    if (p === null) return '';
    if (Number.isNaN(p) || p <= 0) return 'Escribe el peso en kilos, por ejemplo 2,5';
    if (p > 100) return 'Cada paquete puede pesar hasta 100 kg';
    return '';
  });
  readonly errorMedidas = computed(() => {
    const m = [this.envio.largo(), this.envio.ancho(), this.envio.alto()].map(numero);
    const escritas = m.filter((x) => x !== null).length;
    if (escritas === 0) return '';
    if (escritas < 3) return 'Escribe largo, ancho y alto, o deja las tres vacías';
    if (m.some((x) => Number.isNaN(x) || x! <= 0 || x! > 300)) return 'Cada medida va entre 1 y 300 cm';
    return '';
  });
  readonly errorValor = computed(() => {
    const v = numero(this.envio.valorDeclarado().replace(/\./g, ''));
    return v !== null && Number.isNaN(v) ? 'Escribe solo números, sin puntos ni signos' : '';
  });
  readonly formularioInvalido = computed(
    () => !!this.prohibido() || !!this.errorPeso() || !!this.errorMedidas() || !!this.errorValor(),
  );
  readonly puedeAgregarOtro = computed(() => this.agregados().length + 1 < MAX_BULTOS);

  ionViewDidEnter(): void {
    // Si se llegó sin la entrega (recargando la página), se vuelve al paso 1
    if (!this.envio.origen() || !this.envio.destino()) {
      this.nav.navigateRoot('/cliente/encomienda', { animationDirection: 'back' });
    }
  }

  volver(): void {
    this.nav.back();
  }

  icono(t: Tamano): NombreIcono {
    return t === 'sobre' ? 'mensaje' : t === 'pequeno' ? 'encomienda' : 'trabajo';
  }

  nombreTamano(t: Tamano): string {
    return TAMANOS.find((x) => x.id === t)?.nombre ?? '';
  }

  /** "2 kg · 40 × 30 × 20 cm · Frágil" */
  resumen(b: BultoBorrador): string {
    const partes = [`${b.peso_kg.toString().replace('.', ',')} kg`];
    if (b.largo_cm) partes.push(`${b.largo_cm} × ${b.ancho_cm} × ${b.alto_cm} cm`);
    if (b.fragil) partes.push('Frágil');
    return partes.join(' · ');
  }

  elegir(t: Tamano): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    this.envio.tamano.set(t);
  }

  alternarFragil(): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    this.envio.fragil.update((v) => !v);
  }

  /** Valor declarado: solo dígitos (se muestra con puntos de miles). */
  escribirValor(v: string): void {
    this.envio.valorDeclarado.set(v.replace(/\D/g, '').slice(0, 9));
  }

  valorConPuntos(): string {
    const v = this.envio.valorDeclarado();
    return v ? Number(v).toLocaleString('es-CO') : '';
  }

  quitar(i: number): void {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    this.envio.quitar(i);
    this.aviso.set('Paquete quitado');
  }

  agregarOtro(): void {
    if (this.actualVacio() || this.formularioInvalido()) {
      this.intento.set(true);
      Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined);
      return;
    }
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => undefined);
    this.envio.agregarActual();
    this.intento.set(false);
    this.verMas.set(false);
    this.aviso.set(`Paquete agregado. Ahora el paquete ${this.numeroActual()}.`);
    this.contenidoRef()?.scrollToTop(300);
  }

  verTarifa(): void {
    if (this.faltaContenido() || this.formularioInvalido()) {
      this.intento.set(true);
      Haptics.impact({ style: ImpactStyle.Medium }).catch(() => undefined);
      return;
    }
    this.nav.navigateForward('/cliente/encomienda/confirmar');
  }
}
