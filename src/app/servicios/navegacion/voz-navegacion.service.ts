import { Injectable, signal } from '@angular/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';

const CLAVE = 'movify.navegacion.voz';
/** Español de Colombia si el celular lo tiene; si no, el español que haya. */
const IDIOMAS = ['es-CO', 'es-US', 'es-MX', 'es-ES', 'es'];

/**
 * Indicaciones habladas de la navegación (TextToSpeech nativo de Android; en el navegador usa la voz del
 * navegador). Se puede silenciar y la preferencia queda en el celular.
 */
@Injectable({ providedIn: 'root' })
export class VozNavegacionService {
  readonly activa = signal(this.leer());
  private idioma: Promise<string> | null = null;

  alternar(): void {
    this.activa.update((v) => !v);
    try {
      localStorage.setItem(CLAVE, this.activa() ? '1' : '0');
    } catch {
      /* sin almacenamiento */
    }
    if (!this.activa()) this.callar();
  }

  /** Dice el texto (corta lo que estuviera diciendo: la indicación nueva es la que importa). */
  async decir(texto: string): Promise<void> {
    if (!this.activa() || !texto) return;
    try {
      const lang = await (this.idioma ??= this.elegirIdioma());
      await TextToSpeech.speak({ text: texto, lang, rate: 1.0, volume: 1.0, category: 'playback' });
    } catch {
      // Sin motor de voz en este celular: la navegación sigue en pantalla
    }
  }

  callar(): void {
    TextToSpeech.stop().catch(() => undefined);
  }

  private async elegirIdioma(): Promise<string> {
    for (const lang of IDIOMAS) {
      try {
        if ((await TextToSpeech.isLanguageSupported({ lang })).supported) return lang;
      } catch {
        break;
      }
    }
    return 'es-CO';
  }

  private leer(): boolean {
    try {
      return localStorage.getItem(CLAVE) !== '0';
    } catch {
      return true;
    }
  }
}
