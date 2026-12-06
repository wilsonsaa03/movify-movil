import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AvisoAccesoComponent, textoAcceso } from './aviso-acceso.component';
import { EstadoSimulacion, SimulacionViajeService } from '../../servicios/simulacion-viaje.service';

describe('Aviso de punto sin acceso por la calle (pasajero)', () => {
  it('no avisa si el punto está a 20 m o menos de la calle (la ruta llega exacto)', () => {
    expect(textoAcceso('destino', 'transporte', 0)).toBeNull();
    expect(textoAcceso('destino', 'transporte', 20)).toBeNull();
    expect(textoAcceso('destino', 'transporte', null)).toBeNull();
  });

  it('cuenta a cuántos metros quedó el punto y que se llega al acceso más cercano', () => {
    expect(textoAcceso('recogida', 'transporte', 26.3)).toBe(
      'Tu punto de recogida está a 26 m de la calle. El conductor te esperará en el acceso más cercano: acércate a la vía.',
    );
    expect(textoAcceso('destino', 'transporte', 80)).toBe('Tu destino está a 80 m de la calle. El viaje termina en el acceso más cercano.');
    expect(textoAcceso('destino', 'domicilio', 45)).toContain('El domiciliario te entregará en el acceso más cercano');
    expect(textoAcceso('recogida', 'encomienda', 45)).toContain('recogerá el paquete en el acceso más cercano');
    expect(textoAcceso('destino', 'encomienda', 45)).toContain('se entrega en el acceso más cercano');
  });

  it('en el domicilio la recogida es la tienda: al cliente no se le avisa', () => {
    expect(textoAcceso('recogida', 'domicilio', 90)).toBeNull();
  });

  it('se muestra con lo que manda el backend en la etapa en curso', () => {
    const estado = signal<Partial<EstadoSimulacion> | null>({ fase: 'destino', distancia_al_punto_m: 35 });
    TestBed.configureTestingModule({ imports: [AvisoAccesoComponent] });
    const f = TestBed.createComponent(AvisoAccesoComponent);
    f.componentRef.setInput('sim', { estado } as unknown as SimulacionViajeService);
    f.componentRef.setInput('tipo', 'transporte');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Tu destino está a 35 m de la calle');
    estado.set({ fase: 'destino', distancia_al_punto_m: 0 });
    f.detectChanges();
    expect(f.nativeElement.querySelector('.aviso')).toBeNull();
  });
});
