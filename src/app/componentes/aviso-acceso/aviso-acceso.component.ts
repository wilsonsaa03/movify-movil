import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconoComponent } from '../icono/icono.component';
import { SimulacionViajeService } from '../../servicios/simulacion-viaje.service';

/** Más lejos que esto de la calle, el punto marcado no tiene acceso para el vehículo (igual que app.simulacion.acceso-directo-m). */
export const SIN_ACCESO_M = 20;

export type TipoServicio = 'transporte' | 'domicilio' | 'encomienda';

/**
 * Texto para el pasajero/cliente cuando el punto que marcó queda lejos de la calle (edificio, zona privada, sin vía):
 * el vehículo llega al acceso más cercano, nunca se dice que llegó al punto exacto. null = no hay que avisar.
 */
export function textoAcceso(fase: 'recogida' | 'destino', tipo: TipoServicio, metros: number | null | undefined): string | null {
  if (metros == null || !Number.isFinite(metros) || metros <= SIN_ACCESO_M) return null;
  const m = `${Math.round(metros)} m`;
  if (fase === 'recogida') {
    // En el domicilio la recogida es la tienda: al cliente no le toca moverse
    if (tipo === 'domicilio') return null;
    if (tipo === 'encomienda') return `El punto de recogida está a ${m} de la calle. El conductor recogerá el paquete en el acceso más cercano: ten el paquete listo allí.`;
    return `Tu punto de recogida está a ${m} de la calle. El conductor te esperará en el acceso más cercano: acércate a la vía.`;
  }
  if (tipo === 'domicilio') return `Tu dirección está a ${m} de la calle. El domiciliario te entregará en el acceso más cercano: sal a recibirlo.`;
  if (tipo === 'encomienda') return `La dirección de entrega está a ${m} de la calle. El paquete se entrega en el acceso más cercano.`;
  return `Tu destino está a ${m} de la calle. El viaje termina en el acceso más cercano.`;
}

/**
 * Aviso de "punto sin acceso por la calle" en las pantallas de seguimiento del cliente. Lo calcula el backend
 * (GET /servicios/{id}/simulacion → distancia_al_punto_m) para la etapa en curso.
 *
 *   <app-aviso-acceso [sim]="sim" tipo="domicilio" />
 */
@Component({
  selector: 'app-aviso-acceso',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconoComponent],
  template: `
    @if (texto(); as t) {
      <p class="aviso" role="status"><app-icono nombre="alerta" /> <span>{{ t }}</span></p>
    }
  `,
  styles: `
    :host { display: block; }
    .aviso {
      display: flex; align-items: flex-start; gap: 8px; margin: 0 0 12px; padding: 10px 12px; border-radius: 12px;
      background: #fff4e5; color: #7a4300; font: 700 13px/1.35 'Nunito', system-ui, sans-serif;
    }
    app-icono { flex: none; width: 18px; height: 18px; margin-top: 1px; }
  `,
})
export class AvisoAccesoComponent {
  readonly sim = input.required<SimulacionViajeService>();
  readonly tipo = input<TipoServicio>('transporte');

  readonly texto = computed(() => {
    const e = this.sim().estado();
    return e ? textoAcceso(e.fase, this.tipo(), e.distancia_al_punto_m) : null;
  });
}
