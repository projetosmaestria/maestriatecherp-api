/*
 * Teste dourado do cálculo de impostos (services/fiscal/tributacao) contra o ambiente demo — dados FICTÍCIOS (decisão
 * de 10/11/2026: a base de testes não tem ICMS tributado, ST, DIFAL, FCP, CTM, desoneração, monofásico nem Simples).
 *
 *   npm run test:dourado                    recria os dados do teste no demo (demo/dados/fiscal_dourado.js) e roda
 *   DOURADO_SEM_RECRIAR=1 npm run test:dourado   usa os dados como estão
 *
 * Cada cenário de test/integracao/fiscal_dourado_cenarios.js tem o resultado esperado feito à mão (docs/fiscal/
 * 09_teste_dourado.md). O cálculo é chamado direto (calcular(), só leitura) e, num cenário, também pelo
 * POST /fiscal/impostos da API carregada em processo, que precisa devolver o mesmo resultado.
 */
const jwt = require('jsonwebtoken');
const request = require('supertest');
const u = require('../../demo/dados/util');
const dados = require('../../demo/dados/fiscal_dourado');
const tributacao = require('../../services/fiscal/tributacao');
const { CENARIOS, comparar } = require('./fiscal_dourado_cenarios');

const placar = { iguais: [], diferentes: [] };

beforeAll(async () => {
	if (u.PREFIXO !== 'demo') throw new Error('O teste dourado só grava e lê nos bancos demo_*.');
	if (process.env.DOURADO_SEM_RECRIAR !== '1') await dados.gerar();
});

afterAll(async () => {
	await u.fechar();
	// eslint-disable-next-line no-console
	console.log(`Teste dourado: ${placar.iguais.length} cenários iguais ao esperado, ${placar.diferentes.length} diferentes${placar.diferentes.length ? ` (${placar.diferentes.join(', ')})` : ''}`);
});

describe('teste dourado do cálculo de impostos (demo, dados fictícios)', () => {
	test.each(CENARIOS.map((c) => [`${c.id} — ${c.nome}`, c]))('%s', async (_nome, c) => {
		const r = await tributacao.calcular(c.entrada, c.opcoes || {});
		const dif = comparar(c, r);
		(dif.length ? placar.diferentes : placar.iguais).push(c.id);
		expect(dif).toEqual([]);
	});

	test('POST /fiscal/impostos devolve o mesmo que calcular() (S06, DIFAL com base dupla)', async () => {
		const c = CENARIOS.find((x) => x.id === 'S06');
		const { tokenAplicacao } = require('../../demo/token');
		const app = require('../../app');
		const resp = await request(app).post('/fiscal/impostos')
			.set('token-api-sax', await tokenAplicacao())
			.set('x-access-token', jwt.sign({ codigo: 1 }, process.env.SECRET))
			.send(c.entrada);
		expect(resp.status).toBe(200);
		expect(comparar(c, resp.body)).toEqual([]);
		const direto = await tributacao.calcular(c.entrada);
		expect(resp.body.produtos.totais).toEqual(JSON.parse(JSON.stringify(direto.produtos.totais)));
	});
});
