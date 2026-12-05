import { RutaMedida, metros, recorridoEn } from './animar-por-ruta';
import { PerfilVelocidad, diferenciaRumbo, factorGiro } from './perfil-velocidad';

// Mismas rutas que PerfilVelocidadTest.java: "L" con giro de 90° y una recta
const L = new RutaMedida([
  { lat: 3.88, lng: -77.034 },
  { lat: 3.88, lng: -77.03 },
  { lat: 3.884, lng: -77.03 },
]);
const RECTA = new RutaMedida([
  { lat: 3.88, lng: -77.034 },
  { lat: 3.88, lng: -77.026 },
]);

describe('Perfil de velocidad del viaje simulado (igual al del backend)', () => {
  it('arranca suave, va a crucero y frena al llegar', () => {
    const p = new PerfilVelocidad(RECTA);
    expect(p.factorEn(0)).toBeCloseTo(0.2, 9);
    expect(p.factorEn(20)).toBeGreaterThan(0.5);
    expect(p.factorEn(20)).toBeLessThan(0.7);
    expect(p.factorEn(400)).toBe(1);
    expect(p.factorEn(RECTA.largo)).toBeCloseTo(0.15, 9);
  });

  it('frena en el giro y solo allí', () => {
    const p = new PerfilVelocidad(L);
    const esquina = L.acumuladoEn(1);
    expect(Math.abs(p.factorEn(esquina) - 0.4)).toBeLessThan(0.04);
    expect(p.factorEn(esquina - 100)).toBe(1);
    expect(p.factorEn(esquina + 100)).toBe(1);
  });

  it('metros virtuales y reales son inversos', () => {
    const p = new PerfilVelocidad(L);
    expect(p.largoVirtual).toBeGreaterThan(L.largo);
    for (let s = 0; s <= L.largo; s += 7.3) expect(p.aReal(p.aVirtual(s))).toBeCloseTo(s, 6);
    expect(p.aReal(p.largoVirtual + 50)).toBe(L.largo);
    expect(p.aReal(-5)).toBe(0);
  });

  it('el vehículo avanza siempre y llega al último punto (no por tiempo: por distancia)', () => {
    const p = new PerfilVelocidad(L);
    let anterior = -1;
    let t = 0;
    let s = 0;
    do {
      s = p.aReal(recorridoEn('corriendo', 0, 0, 32, p.largoVirtual, t));
      expect(s).toBeGreaterThanOrEqual(anterior);
      anterior = s;
      t += 250;
    } while (s < L.largo && t < 600_000);
    expect(metros(L.en(s).punto, L.puntos[2])).toBeLessThan(0.01);
    const constante = L.largo / (32 / 3.6);
    expect(t / 1000).toBeGreaterThan(constante * 1.05);
    expect(t / 1000).toBeLessThan(constante * 1.6);
  });

  it('giros', () => {
    expect(diferenciaRumbo(350, 10)).toBeCloseTo(20, 9);
    expect(diferenciaRumbo(90, 270)).toBeCloseTo(180, 9);
    expect([factorGiro(10), factorGiro(45), factorGiro(90), factorGiro(170)]).toEqual([1, 0.6, 0.4, 0.3]);
  });
});
