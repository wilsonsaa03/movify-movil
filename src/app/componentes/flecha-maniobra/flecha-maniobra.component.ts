import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { IconoManiobra } from '../../servicios/navegacion/maniobras';

/** Trazos de cada flecha (viewBox 48×48, hacia arriba = seguir). Las de la derecha son el espejo. */
const TRAZOS: Record<string, string[]> = {
  recto: ['M24 44V8', 'M13 19L24 8l11 11'],
  'leve-izquierda': ['M30 44V28L15 13', 'M14 26V12h14'],
  izquierda: ['M32 44V26a8 8 0 0 0-8-8H9', 'M17 10l-8 8 8 8'],
  'fuerte-izquierda': ['M32 6v20L14 40', 'M12 28v13h13'],
  'vuelta-u': ['M32 44V18a8 8 0 0 0-16 0v22', 'M8 33l8 8 8-8'],
  glorieta: ['M24 44V30', 'M24 30a8 8 0 1 1 7-4', 'M31 26l9-14', 'M31 12h9v9'],
  llegada: ['M14 44V6', 'M14 8h22l-6 7 6 7H14'],
  parada: ['M24 42c-8-9-12-15-12-21a12 12 0 0 1 24 0c0 6-4 12-12 21z', 'M24 21h.01'],
};

/** Flecha de la maniobra (blanca sobre la tarjeta oscura de la navegación). */
@Component({
  selector: 'app-flecha-maniobra',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 48 48" aria-hidden="true">
      <g [attr.transform]="espejo() ? 'translate(48 0) scale(-1 1)' : null">
        @for (d of trazos(); track $index) {
          <path [attr.d]="d" />
        }
      </g>
    </svg>
  `,
  styles: `
    :host { display: inline-grid; place-items: center; width: var(--tam, 48px); height: var(--tam, 48px); color: currentColor; }
    svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 4.6; stroke-linecap: round; stroke-linejoin: round; }
  `,
})
export class FlechaManiobraComponent {
  readonly icono = input<IconoManiobra>('recto');

  readonly espejo = computed(() => this.icono().endsWith('derecha'));
  readonly trazos = computed(() => TRAZOS[this.icono().replace('derecha', 'izquierda')] ?? TRAZOS['recto']);
}
