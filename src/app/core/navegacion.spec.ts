import { appNavegacion, guardarAppNavegacion, navegarA, nombreAppNavegacion, paramsNavegacion, urlNavegacion } from './navegacion';

describe('Navegación con Google Maps o Waze', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it('arma el enlace de cada app con el punto de llegada', () => {
    expect(urlNavegacion('google', 3.8801, -77.0312)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=3.880100,-77.031200&travelmode=driving',
    );
    expect(urlNavegacion('waze', 3.8801, -77.0312)).toBe('https://waze.com/ul?ll=3.880100,-77.031200&navigate=yes');
  });

  it('recuerda la app elegida y abre con ella', () => {
    const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
    guardarAppNavegacion('waze');
    expect(appNavegacion()).toBe('waze');
    expect(localStorage.getItem('movify.app_navegacion')).toBe('waze');
    expect(navegarA(3.88, -77.03)).toBe(true);
    expect(abrir.mock.calls[0][0]).toContain('waze.com');
    guardarAppNavegacion('google');
  });

  it('sin coordenadas no abre nada', () => {
    const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
    expect(navegarA(null, -77)).toBe(false);
    expect(abrir).not.toHaveBeenCalled();
  });

  it('con MoviFY elegido, "Abrir en…" usa Google Maps salvo que se pida Waze', () => {
    const abrir = vi.spyOn(window, 'open').mockReturnValue(null);
    guardarAppNavegacion('movify');
    navegarA(3.88, -77.03);
    navegarA(3.88, -77.03, 'waze');
    expect(abrir.mock.calls[0][0]).toContain('google.com/maps');
    expect(abrir.mock.calls[1][0]).toContain('waze.com');
    expect(nombreAppNavegacion('movify')).toBe('MoviFY');
  });

  it('arma los datos de la navegación de MoviFY (con la parada si falta)', () => {
    expect(paramsNavegacion({ id: 7, lat: 3.88, lng: -77.03, nombre: 'Muelle', fase: 'destino', parada: { lat: 3.881, lng: -77.031 } })).toEqual({
      id: 7,
      lat: 3.88,
      lng: -77.03,
      fase: 'destino',
      nombre: 'Muelle',
      plat: 3.881,
      plng: -77.031,
    });
    expect(paramsNavegacion({ id: 7, lat: null, lng: -77, fase: 'recogida' })).toBeNull();
  });
});
