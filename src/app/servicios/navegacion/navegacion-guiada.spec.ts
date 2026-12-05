import { metros } from '../../componentes/mapa-ciudad/animar-por-ruta';
import { Anunciador, metrosHablados } from './anunciador';
import { GuiaRuta } from './guia-ruta';
import { PasoOsrm, RutaOsrm, accionDe, calleCorta, distanciaManiobra, horaLlegada, iconoDe, leerRuta, tiempoRestante } from './maniobras';

// Ruta en "L" por Buenaventura: ~222 m al este por la Calle 5, giro a la izquierda y ~222 m al norte por la Carrera 25
const A: [number, number] = [-77.032, 3.88];
const B: [number, number] = [-77.03, 3.88]; // la esquina
const C: [number, number] = [-77.03, 3.882];

function paso(p: Partial<PasoOsrm> & Pick<PasoOsrm, 'maneuver' | 'geometry'>): PasoOsrm {
  return { distance: 0, duration: 0, ...p };
}

const RUTA: RutaOsrm = {
  distance: 444,
  duration: 80,
  legs: [
    {
      steps: [
        paso({ name: 'Calle 5', distance: 222, duration: 40, maneuver: { type: 'depart', location: A }, geometry: { coordinates: [A, B] } }),
        paso({
          name: 'Carrera 25',
          distance: 222,
          duration: 40,
          maneuver: { type: 'turn', modifier: 'left', location: B },
          geometry: { coordinates: [B, C] },
        }),
        paso({ name: 'Carrera 25', maneuver: { type: 'arrive', location: C }, geometry: { coordinates: [C, C] } }),
      ],
    },
  ],
};

function guia(): GuiaRuta {
  const { puntos, maniobras } = leerRuta(RUTA, metros);
  return new GuiaRuta(puntos, maniobras, RUTA.duration);
}

describe('Maniobras de OSRM en español', () => {
  it('abrevia las vías como en Colombia', () => {
    expect(calleCorta('Carrera 25')).toBe('Cra. 25');
    expect(calleCorta('Calle 23')).toBe('Cl. 23');
    expect(calleCorta('', 'Vía 40')).toBe('Vía 40');
    expect(calleCorta('')).toBeNull();
  });

  it('traduce giros, glorietas y llegada', () => {
    expect(accionDe('turn', 'left')).toBe('Gira a la izquierda');
    expect(accionDe('turn', 'slight right')).toBe('Gira levemente a la derecha');
    expect(accionDe('turn', 'uturn')).toBe('Da la vuelta en U');
    expect(accionDe('roundabout', 'right', 2)).toBe('En la glorieta, toma la 2.ª salida');
    expect(accionDe('continue', 'straight')).toBe('Continúa');
    expect(iconoDe('turn', 'sharp right')).toBe('fuerte-derecha');
    expect(iconoDe('rotary', null)).toBe('glorieta');
    expect(iconoDe('arrive', null)).toBe('llegada');
  });

  it('arma la polilínea y ubica cada maniobra en sus metros', () => {
    const { puntos, maniobras } = leerRuta(RUTA, metros);
    expect(puntos).toHaveLength(3); // la esquina no se repite
    expect(maniobras.map((m) => m.tipo)).toEqual(['depart', 'turn', 'arrive']);
    expect(maniobras[1].texto).toBe('Gira a la izquierda en Cra. 25');
    expect(maniobras[1].en).toBeCloseTo(222, -1);
    expect(maniobras[2].en).toBeCloseTo(444, -1);
  });

  it('con parada, la llegada intermedia es "Llegas a la parada" y no se repite la salida', () => {
    const conParada: RutaOsrm = {
      ...RUTA,
      legs: [
        { steps: [RUTA.legs[0].steps[0], paso({ maneuver: { type: 'arrive', location: B }, geometry: { coordinates: [B, B] } })] },
        { steps: [paso({ maneuver: { type: 'depart', location: B }, geometry: { coordinates: [B, B] } }), ...RUTA.legs[0].steps.slice(1)] },
      ],
    };
    const { maniobras } = leerRuta(conParada, metros);
    expect(maniobras.map((m) => m.accion)).toEqual(['Arranca', 'Llegas a la parada', 'Gira a la izquierda', 'Llegas al destino']);
    expect(maniobras[1].esParada).toBe(true);
    expect(maniobras[1].icono).toBe('parada');
  });

  it('redondea distancias y tiempos como un navegador', () => {
    expect(distanciaManiobra(8)).toBe('10 m');
    expect(distanciaManiobra(143)).toBe('140 m');
    expect(distanciaManiobra(640)).toBe('650 m');
    expect(distanciaManiobra(1240)).toBe('1,2 km');
    expect(tiempoRestante(36 * 60)).toBe('36 min');
    expect(tiempoRestante(65 * 60)).toBe('1 h 5 min');
    expect(tiempoRestante(0)).toBe('0 min');
    expect(tiempoRestante(40)).toBe('1 min');
    expect(horaLlegada(0, Date.UTC(2026, 11, 1, 2, 53))).toMatch(/^9:53 p\.? ?m\.?$/i); // 2:53 UTC = 9:53 p. m. en Bogotá
  });
});

describe('Guía de la ruta con el GPS', () => {
  it('al empezar, la próxima maniobra es el giro a ~220 m (y luego la llegada)', () => {
    const e = guia().ubicar({ lat: 3.88, lng: -77.032 });
    expect(e.proxima?.tipo).toBe('turn');
    expect(e.luego?.tipo).toBe('arrive');
    expect(e.metrosAProxima).toBeCloseTo(222, -1);
    expect(e.restanteS).toBeCloseTo(80, 0);
    expect(e.llego).toBe(false);
  });

  it('a mitad de la primera calle faltan ~111 m al giro y la mitad del tiempo de ese tramo', () => {
    const e = guia().ubicar({ lat: 3.88002, lng: -77.031 }); // 2 m al lado de la línea
    expect(e.fuera).toBeLessThan(5);
    expect(e.metrosAProxima).toBeCloseTo(111, -1);
    expect(e.restanteS).toBeCloseTo(60, 0);
  });

  it('después de la esquina la próxima es la llegada; cerca del final ya llegó', () => {
    const g = guia();
    g.ubicar({ lat: 3.88, lng: -77.031 });
    expect(g.ubicar({ lat: 3.881, lng: -77.03 }).proxima?.tipo).toBe('arrive');
    expect(g.ubicar({ lat: 3.88195, lng: -77.03 }).llego).toBe(true);
  });

  it('si se aleja de la línea lo marca fuera de la ruta y no avanza', () => {
    const g = guia();
    g.ubicar({ lat: 3.88, lng: -77.031 });
    const e = g.ubicar({ lat: 3.8795, lng: -77.031 }); // ~55 m al sur
    expect(e.fuera).toBeGreaterThan(45);
    expect(e.metrosAProxima).toBeCloseTo(111, -1);
  });

  it('lo que falta de la ruta empieza donde va', () => {
    const g = guia();
    const e = g.ubicar({ lat: 3.88, lng: -77.031 });
    const r = g.restante(e.recorrido);
    expect(r[0].lng).toBeCloseTo(-77.031, 4);
    expect(r[r.length - 1]).toEqual({ lat: 3.882, lng: -77.03 });
  });
});

describe('Voz de la navegación', () => {
  it('avisa lejos, cerca y en la maniobra, una sola vez cada uno', () => {
    const g = guia();
    const voz = new Anunciador();
    const frases = [
      [3.88, -77.032], // 222 m
      [3.88, -77.0319], // 211 m (ya avisó)
      [3.88, -77.03068], // ~76 m → cerca
      [3.88, -77.0306], // sigue cerca (ya dicho)
      [3.88, -77.03015], // ~17 m → ahora
    ].map(([lat, lng]) => voz.frase(g.ubicar({ lat, lng }), 5));
    expect(frases[0]).toBe('En 200 metros, gira a la izquierda en Cra. 25');
    expect(frases[1]).toBeNull();
    expect(frases[2]).toBe('En 80 metros, gira a la izquierda en Cra. 25');
    expect(frases[3]).toBeNull();
    expect(frases[4]).toBe('Gira a la izquierda en Cra. 25');
  });

  it('al llegar lo dice una vez', () => {
    const g = guia();
    const voz = new Anunciador();
    g.ubicar({ lat: 3.881, lng: -77.03 });
    expect(voz.frase(g.ubicar({ lat: 3.88195, lng: -77.03 }), 0)).toBe('Llegaste a tu destino');
    expect(voz.frase(g.ubicar({ lat: 3.88196, lng: -77.03 }), 0)).toBeNull();
  });

  it('dice los metros redondeados', () => {
    expect(metrosHablados(87)).toBe('90 metros');
    expect(metrosHablados(640)).toBe('650 metros');
    expect(metrosHablados(1000)).toBe('1 kilómetro');
    expect(metrosHablados(1540)).toBe('1,5 kilómetros');
  });
});
