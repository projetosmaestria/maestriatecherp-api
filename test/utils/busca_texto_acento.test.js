/*
 * Busca por texto das listagens (utils/helper.util.js tratarBuscaTextoOuCodigo): texto terminado em letra acentuada
 * ("Norte do Paraná", "Maringá") é busca por texto; só pontuação/símbolo no fim (ex.: "12,", "12*") vira código exato.
 * Rodar: npx jest test/utils/busca_texto_acento
 */
jest.mock('../../utils/banco_empresa', () => ({ config: () => '', banco: (n) => n, prefixo: () => 'x', chave: () => 'x', multiEmpresa: () => false }));
const { Op } = require('sequelize');
const helper = require('../../utils/helper.util');

const temCodigoExato = (where) => where.some((w) => w[Op.and] && w[Op.and].id_projeto !== undefined);
const termos = (where) => where.filter((w) => w[Op.or]).map((w) => w[Op.or].descricao[Op.like]);

test('texto terminado em letra acentuada continua busca por texto', () => {
	const where = helper.tratarBuscaTextoOuCodigo('Norte do Paraná', ['descricao'], [], 'id_projeto');
	expect(temCodigoExato(where)).toBe(false);
	expect(termos(where)).toEqual(['%Norte%', '%do%', '%Paraná%']);
	expect(temCodigoExato(helper.tratarBuscaTextoOuCodigo('Maringá', ['descricao'], [], 'id_projeto'))).toBe(false);
	expect(temCodigoExato(helper.tratarBuscaTextoOuCodigo('São João', ['descricao'], [], 'id_projeto'))).toBe(false);
});

test('pontuação no fim continua sendo código exato', () => {
	for (const t of ['12,', '12*', '12.', '12#']) {
		const where = helper.tratarBuscaTextoOuCodigo(t, ['descricao'], [], 'id_projeto');
		expect(temCodigoExato(where)).toBe(true);
	}
});
