import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NavController } from '@ionic/angular';
import { environment } from '../../environments/environment';
import { EncomiendaService, celularValido, guiaLegible, nombrePaquete, numero } from './encomienda.service';

const API = environment.apiUrl;

/** Deja que corran las promesas pendientes antes de mirar las peticiones. */
const esperar = () => new Promise((r) => setTimeout(r, 0));

describe('EncomiendaService', () => {
  let envio: EncomiendaService;
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: NavController, useValue: { navigateRoot: vi.fn() } }],
    });
    envio = TestBed.inject(EncomiendaService);
    http = TestBed.inject(HttpTestingController);
    envio.origen.set({ nombre: 'Mi ubicación', detalle: 'Cra 3 #5-20', barrio: 'La Playita', lat: 3.88, lng: -77.03 });
    envio.destino.set({ nombre: 'Cl. 6 #12-30', detalle: null, barrio: 'Bellavista', lat: 3.87, lng: -77.04 });
  });

  afterEach(() => http.verify());

  it('valida el celular como el backend (10 dígitos que empiezan por 3, o fijo 60x)', () => {
    expect(celularValido('310 555 0142')).toBe(true);
    expect(celularValido('6022401234')).toBe(true);
    expect(celularValido('31055501')).toBe(false);
    expect(celularValido('2105550142')).toBe(false);
  });

  it('nombra el paquete como en el Figma', () => {
    expect(nombrePaquete('pequeno', true)).toBe('Pequeño · Frágil');
    expect(nombrePaquete('mediano', false)).toBe('Mediano');
  });

  it('el mediano va en taxi; sobre y pequeño en moto', () => {
    envio.tamano.set('sobre');
    expect(envio.vehiculo()).toBe('moto');
    envio.tamano.set('mediano');
    expect(envio.vehiculo()).toBe('taxi');
  });

  const opcion = (tipo: 'moto' | 'taxi', disponible: boolean, valor: number) => ({
    tipo_vehiculo: tipo,
    disponible,
    motivo: disponible ? null : 'Un paquete mediano no cabe en la moto',
    bultos: 1,
    peso_real_kg: 5,
    peso_volumetrico_kg: 0,
    peso_facturable_kg: 5,
    desglose: [{ concepto: 'Tarifa de la ruta', detalle: '5.1 km · 15 min', valor }],
    valor_estimado: valor,
  });

  it('cotiza con desglose (POST /encomiendas/cotizar) y, si la moto no puede, elige el taxi', async () => {
    envio.contenido.set('Ropa');
    envio.tamano.set('pequeno');
    envio.peso.set('');
    const p = envio.cotizar();
    await esperar();
    const req = http.expectOne(API + '/encomiendas/cotizar');
    expect(req.request.method).toBe('POST');
    // Sin peso escrito se usa el típico del tamaño (pequeño = 2 kg)
    expect(req.request.body.paquetes).toEqual([
      { tipo: 'pequeno', peso_kg: 2, largo_cm: null, ancho_cm: null, alto_cm: null, valor_declarado: null, fragil: false, descripcion: 'Ropa' },
    ]);
    req.flush({ distancia_km: 5.1, duracion_min: 15, kg_incluidos: 5, max_bultos: 10, opciones: [opcion('moto', false, 7000), opcion('taxi', true, 9000)] });
    await expect(p).resolves.toEqual({ precio: 9000, km: 5.1, min: 15 });
    expect(envio.vehiculo()).toBe('taxi');
    expect(envio.opcionElegida()?.desglose[0].concepto).toBe('Tarifa de la ruta');
  });

  it('arma varios paquetes: el agregado más el que se está escribiendo', () => {
    envio.tamano.set('sobre');
    envio.contenido.set('Contrato');
    envio.peso.set('0,3');
    envio.agregarActual();
    expect(envio.contenido()).toBe('');
    envio.tamano.set('mediano');
    envio.contenido.set('Vajilla');
    envio.peso.set('3');
    envio.largo.set('40');
    envio.ancho.set('40');
    envio.alto.set('40');
    envio.fragil.set(true);
    const todos = envio.todos();
    expect(todos).toHaveLength(2);
    expect(todos[0]).toMatchObject({ tipo: 'sobre', peso_kg: 0.3, largo_cm: null });
    expect(todos[1]).toMatchObject({ tipo: 'mediano', peso_kg: 3, largo_cm: 40, alto_cm: 40, fragil: true });
    envio.quitar(0);
    expect(envio.todos()).toHaveLength(1);
  });

  it('las medidas incompletas no se mandan (van las tres o ninguna)', () => {
    envio.contenido.set('Caja');
    envio.largo.set('30');
    envio.ancho.set('');
    expect(envio.bultoActual()).toMatchObject({ largo_cm: null, ancho_cm: null, alto_cm: null });
  });

  it('lee números con coma y detecta texto inválido', () => {
    expect(numero('2,5')).toBe(2.5);
    expect(numero('')).toBeNull();
    expect(numero('dos')).toBeNaN();
    expect(guiaLegible('MVF4K7Q2ZP9XT')).toBe('MVF-4K7Q2-ZP9XT');
  });

  it('pide la encomienda con quién recibe, los paquetes y quién paga', async () => {
    envio.nombreRecibe.set('Luisa Mosquera');
    envio.celularRecibe.set('310 555 0142');
    envio.contenido.set('Una caja de zapatos con ropa');
    envio.fragil.set(true);
    envio.pagaDestinatario.set(true);
    const p = envio.pedir();
    await esperar();
    const req = http.expectOne(API + '/servicios');
    expect(req.request.body).toMatchObject({
      tipo: 'encomienda',
      tipo_vehiculo: 'moto',
      metodo_pago: 'efectivo',
      nombre_destinatario: 'Luisa Mosquera',
      telefono_destinatario: '310 555 0142',
      descripcion: 'Una caja de zapatos con ropa',
      paquetes: [{ tipo: 'pequeno', peso_kg: 2, fragil: true, descripcion: 'Una caja de zapatos con ropa' }],
      paga_destinatario: true,
    });
    req.flush({ id: 7, tarifa: 7000, conductores_notificados: 2, expira_busqueda_en: '', codigo_entrega: '5831' });
    await expect(p).resolves.toMatchObject({ id: 7, codigo_entrega: '5831' });
    expect(envio.pedido()?.codigo_entrega).toBe('5831');
  });
});
