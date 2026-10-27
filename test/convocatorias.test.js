const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { isEnrollmentOpen, isGymCurrent, validatePeriodDates } = require('../src/lib/periods');
const { scheduledDates, attendanceSummary } = require('../src/services/constancia.service');
const { requireSession, requireRoles } = require('../src/lib/session');

function period(overrides = {}) {
  return {
    id_periodo: 1, estado: 'activo',
    fecha_inicio_inscripcion: '2026-12-01', fecha_fin_inscripcion: '2026-12-31',
    fecha_inicio_actividades: '2027-01-01', fecha_fin_periodo: '2027-04-30',
    ...overrides
  };
}

describe('convocatorias separadas del acceso al gym', () => {
  it('permite postular en diciembre para enero sin dar acceso anticipado', () => {
    const next = period();
    const now = new Date('2026-12-20T18:00:00Z');
    assert.equal(isEnrollmentOpen(next, now), true);
    assert.equal(isGymCurrent(next, now), false);
    assert.equal(isGymCurrent(next, new Date('2027-01-10T18:00:00Z')), true);
    assert.equal(isGymCurrent(next, new Date('2027-05-01T18:00:00Z')), false);
  });

  it('permite crear periodos secuenciales y rechaza solapes o un cuarto periodo anual', () => {
    const first = period();
    const second = period({ id_periodo: 2, fecha_inicio_actividades: '2027-05-01', fecha_fin_periodo: '2027-08-31' });
    assert.doesNotThrow(() => validatePeriodDates(second, [first]));
    assert.throws(() => validatePeriodDates(period({ id_periodo: 3, fecha_inicio_actividades: '2027-04-01', fecha_fin_periodo: '2027-07-31' }), [first]), /solapan/);
    const third = period({ id_periodo: 3, fecha_inicio_actividades: '2027-09-01', fecha_fin_periodo: '2027-12-31' });
    assert.throws(() => validatePeriodDates(period({ id_periodo: 4, fecha_inicio_actividades: '2027-12-31', fecha_fin_periodo: '2028-04-29' }), [first, second, third]), /tres convocatorias/);
  });

  it('cuenta como ausencia un día programado sin registro desde la aprobación', () => {
    const inscription = {
      estado: 'aprobado', fecha_decision: new Date('2024-04-29T18:00:00Z'),
      periodo: period({ fecha_inicio_actividades: '2024-01-01', fecha_fin_periodo: '2024-04-30' }),
      diasSeleccionados: [{ dia: { nombre: 'Lunes' } }, { dia: { nombre: 'Martes' } }],
      asistencias: [{ fecha: new Date('2024-04-29T18:00:00Z'), asistio: true }]
    };
    assert.deepEqual(scheduledDates(inscription), ['2024-04-29', '2024-04-30']);
    assert.deepEqual(attendanceSummary([inscription], new Date('2024-05-01T18:00:00Z')),
      { expected: 2, present: 1, percentage: 50 });
    assert.deepEqual(attendanceSummary([], new Date('2024-05-01T18:00:00Z')),
      { expected: 0, present: 0, percentage: null });
  });

  it('congela la constancia al desactivar una convocatoria antes de su fin', () => {
    const inscription = {
      estado: 'aprobado', fecha_decision: new Date('2026-01-05T18:00:00Z'),
      periodo: period({ estado: 'inactivo', fecha_inicio_actividades: '2026-01-01',
        fecha_fin_periodo: '2026-04-30', fecha_cierre: new Date('2026-01-13T18:00:00Z') }),
      diasSeleccionados: [{ dia: { nombre: 'Lunes' } }], asistencias: []
    };
    assert.deepEqual(attendanceSummary([inscription], new Date('2026-01-14T18:00:00Z')),
      { expected: 2, present: 0, percentage: 0 });
    assert.deepEqual(attendanceSummary([inscription], new Date('2026-03-01T18:00:00Z')),
      { expected: 2, present: 0, percentage: 0 });
  });
});

describe('permisos de gimnasio', () => {
  it('rechaza peticiones sin sesión y separa los roles alumno y administrador', async () => {
    process.env.SESSION_SECRET = 'test-secret-only-for-local-unit-tests-123456789';
    const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await requireSession({ headers: {} }, response, () => assert.fail('No debe continuar'));
    assert.equal(response.code, 401);
    const request = { sessionUser: { id_usuario: 11, id_rol: 1 } };
    requireRoles(3, 4)(request, response, () => assert.fail('Un alumno no debe acceder al admin'));
    assert.equal(response.code, 403);
  });
});
