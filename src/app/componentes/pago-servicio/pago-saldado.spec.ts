import { EstadoPagoServicio, EstadoPago, MetodoPago, Pago } from '../../servicios/pagos.service';
import { pagoSaldado } from './pago-servicio.component';

function estado(metodo: MetodoPago, pago: EstadoPago | null, puedePagar = true): EstadoPagoServicio {
  return {
    servicio_id: 1,
    metodo_pago: metodo,
    monto: 8500,
    modo: 'simulado',
    de_prueba: true,
    terminos_url: null,
    puede_pagar: puedePagar,
    pago: pago ? ({ estado: pago } as Pago) : null,
  };
}

describe('pagoSaldado: el cliente no sigue hasta pagar el servicio', () => {
  it('en efectivo no hay nada que pagar por la app', () => {
    expect(pagoSaldado(estado('efectivo', null, false))).toBe(true);
  });

  it('con Nequi, tarjeta o PSE sin pagar todavía, no sigue', () => {
    expect(pagoSaldado(estado('nequi', null))).toBe(false);
    expect(pagoSaldado(estado('tarjeta', null))).toBe(false);
    expect(pagoSaldado(estado('pse', null))).toBe(false);
  });

  it('esperando la aprobación del banco, no sigue', () => {
    expect(pagoSaldado(estado('nequi', 'pendiente'))).toBe(false);
  });

  it('si el pago fue rechazado, tiene que intentar de nuevo o elegir efectivo', () => {
    expect(pagoSaldado(estado('daviplata', 'rechazado'))).toBe(false);
    expect(pagoSaldado(estado('tarjeta', 'error'))).toBe(false);
  });

  it('pagado o "mejor pago en efectivo" lo dejan seguir', () => {
    expect(pagoSaldado(estado('nequi', 'aprobado', false))).toBe(true);
    expect(pagoSaldado(estado('nequi', 'cancelado'))).toBe(true);
  });

  it('si no le toca pagar (paga quien recibe), sigue', () => {
    expect(pagoSaldado(estado('nequi', null, false))).toBe(true);
  });
});
