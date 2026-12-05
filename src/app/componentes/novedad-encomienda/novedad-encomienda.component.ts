import { Component, inject, input, signal } from '@angular/core';
import { ActionSheetController, AlertController, ToastController } from '@ionic/angular';
import { Haptics, NotificationType } from '@capacitor/haptics';
import { ErrorApi } from '../../core/api.service';
import { IconoComponent } from '../icono/icono.component';
import { EncomiendaService } from '../../servicios/encomienda.service';

interface Motivo {
  tipo: string;
  texto: string;
}

/** Qué puede pasar en cada etapa (el backend valida lo mismo). */
const MOTIVOS: Record<'recogida' | 'entrega', Motivo[]> = {
  recogida: [
    { tipo: 'remitente_ausente', texto: 'No encuentro a quien envía' },
    { tipo: 'direccion_incorrecta', texto: 'La dirección no coincide' },
    { tipo: 'sin_acceso', texto: 'No puedo llegar al lugar' },
    { tipo: 'paquete_danado', texto: 'El paquete está dañado' },
    { tipo: 'retraso', texto: 'Voy a llegar tarde' },
    { tipo: 'otro', texto: 'Otra novedad' },
  ],
  entrega: [
    { tipo: 'destinatario_ausente', texto: 'No encuentro a quien recibe' },
    { tipo: 'direccion_incorrecta', texto: 'La dirección no coincide' },
    { tipo: 'sin_acceso', texto: 'No puedo llegar al lugar' },
    { tipo: 'rechazado', texto: 'No quiere recibir el paquete' },
    { tipo: 'paquete_danado', texto: 'El paquete se dañó' },
    { tipo: 'retraso', texto: 'Voy a llegar tarde' },
    { tipo: 'otro', texto: 'Otra novedad' },
  ],
};

/**
 * "Reportar novedad" del conductor en una encomienda (V25). Queda registrada con la hora y la ubicación GPS
 * (no se puede editar) y le llega un aviso al cliente. No cambia el estado del servicio: si hay que cancelar o
 * devolver, lo decide soporte con el registro.
 */
@Component({
  selector: 'app-novedad-encomienda',
  imports: [IconoComponent],
  template: `
    <button type="button" class="novedad" [disabled]="enviando()" (click)="abrir()">
      <app-icono nombre="alerta" />
      {{ enviando() ? 'Enviando…' : 'Reportar novedad' }}
    </button>
  `,
  styles: [
    `
      .novedad {
        width: 100%;
        min-height: 44px;
        border: 2px solid #f3c7a2;
        border-radius: 14px;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        background: #fff7f0;
        font-family: inherit;
        font-size: 14px;
        font-weight: 800;
        color: #8a3b07;
        cursor: pointer;
      }
      .novedad app-icono {
        width: 18px;
        height: 18px;
        color: #d9620a;
      }
      .novedad:disabled {
        opacity: 0.6;
      }
      .novedad:focus-visible {
        outline: 3px solid #02aab4;
        outline-offset: 2px;
      }
    `,
  ],
})
export class NovedadEncomiendaComponent {
  private readonly hojas = inject(ActionSheetController);
  private readonly alertas = inject(AlertController);
  private readonly avisos = inject(ToastController);
  private readonly envio = inject(EncomiendaService);

  readonly servicioId = input.required<number>();
  readonly etapa = input.required<'recogida' | 'entrega'>();
  readonly enviando = signal(false);

  async abrir(): Promise<void> {
    const hoja = await this.hojas.create({
      header: '¿Qué pasó?',
      subHeader: 'El cliente recibe un aviso y queda registrado con la hora y tu ubicación.',
      buttons: [
        ...MOTIVOS[this.etapa()].map((m) => ({ text: m.texto, data: m.tipo })),
        { text: 'Cancelar', role: 'cancel' },
      ],
    });
    await hoja.present();
    const { data, role } = await hoja.onDidDismiss<string>();
    if (role === 'cancel' || !data) return;
    const nota = await this.pedirNota(data);
    if (nota === undefined) return;
    await this.enviar(data, nota);
  }

  /** "Otro" exige explicar; en los demás la nota es opcional. undefined = la persona se arrepintió. */
  private async pedirNota(tipo: string): Promise<string | null | undefined> {
    const obligatoria = tipo === 'otro';
    const alerta = await this.alertas.create({
      header: obligatoria ? 'Cuéntanos qué pasó' : 'Agrega un detalle (opcional)',
      inputs: [{ name: 'nota', type: 'textarea', placeholder: 'Ej.: Toqué y llamé, nadie abre', attributes: { maxlength: 300 } }],
      buttons: [
        { text: 'Volver', role: 'cancel' },
        { text: 'Reportar', role: 'confirm' },
      ],
    });
    await alerta.present();
    const r = await alerta.onDidDismiss<{ values: { nota: string } }>();
    if (r.role !== 'confirm') return undefined;
    const nota = (r.data?.values?.nota ?? '').trim();
    if (obligatoria && nota.length < 5) {
      await this.mostrar('Escribe qué pasó (al menos 5 letras).');
      return undefined;
    }
    return nota || null;
  }

  private async enviar(tipo: string, nota: string | null): Promise<void> {
    this.enviando.set(true);
    try {
      await this.envio.reportarNovedad(this.servicioId(), tipo, nota);
      Haptics.notification({ type: NotificationType.Success }).catch(() => undefined);
      await this.mostrar('Novedad reportada. Le avisamos al cliente.');
    } catch (e) {
      await this.mostrar((e as ErrorApi).message || 'No pudimos reportar la novedad. Intenta de nuevo.');
    } finally {
      this.enviando.set(false);
    }
  }

  private async mostrar(mensaje: string): Promise<void> {
    const t = await this.avisos.create({ message: mensaje, duration: 2600, position: 'top' });
    await t.present();
  }
}
