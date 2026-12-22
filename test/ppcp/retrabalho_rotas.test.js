/*
 * PPCP > Retrabalhos: permissão de cada rota (routes/ppcp/retrabalho.js). Sem banco: o JWT e os controllers são
 * simulados e a permissão passa pelo middleware real (middlewares/permissao_ppcp.js#exigir).
 *
 * A tabela PERMISSOES é o contrato: rota nova (ou permissão trocada) quebra o teste até entrar aqui. Para cada rota:
 * sem nenhuma permissão responde 403 com o código a liberar e o controller não roda (nada é gravado); com só a
 * permissão esperada o controller roda; com outra permissão do módulo (ex.: 1048.01 Consultar numa gravação), 403.
 *
 * Rodar: npx jest test/ppcp/retrabalho_rotas.test.js
 */
jest.mock('../../middlewares/verificarjwt', () => (req, res, next) => next());
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn() }));

const METODOS_RETRABALHO = ['listar', 'filtros', 'analise', 'busca', 'vinculados', 'pedidos', 'vinculo', 'importar', 'termoPdf', 'reenviarTermo', 'termoAssinado',
	'confirmarTermo', 'anexo', 'excluirAnexo', 'criar', 'excluir', 'ler', 'resumo', 'custos', 'anexos', 'incluirAnexos', 'termos', 'criarTermo',
	'engenharia', 'gerarOp', 'situacao', 'alterar'];
const METODOS_DESPESA = ['listarTodas', 'lerComprovante', 'aprovar', 'recusar', 'excluir', 'ler', 'alterar', 'listar', 'criar'];
const controllerFalso = (metodos) => Object.fromEntries(metodos.map((m) => [m, jest.fn((req, res) => res.status(200).json({ ok: true }))]));
jest.mock('../../controllers/ppcp/retrabalho', () => controllerFalso(METODOS_RETRABALHO));
jest.mock('../../controllers/ppcp/retrabalho_despesa', () => controllerFalso(METODOS_DESPESA));

const helper = require('../../utils/helper.util');
const router = require('../../routes/ppcp/retrabalho');
const c = require('../../controllers/ppcp/retrabalho');
const d = require('../../controllers/ppcp/retrabalho_despesa');

// "MÉTODO caminho": [permissões aceitas (basta uma), controller chamado]
const PERMISSOES = {
	'GET /': [['1048.01'], c.listar],
	'GET /filtros': [['1048.01'], c.filtros],
	'GET /analise': [['1048.05'], c.analise],
	'GET /busca': [[], c.busca], // usada pelas telas que vinculam: só o login
	'GET /pedidos': [['1048.02', '1048.03'], c.pedidos],
	'GET /vinculo': [['1048.02', '1048.03'], c.vinculo],
	'POST /importar': [['1048.07'], c.importar],
	'GET /termo/:termoId/pdf': [['1048.01'], c.termoPdf],
	'POST /termo/:termoId/reenviar': [['1048.09'], c.reenviarTermo],
	'POST /termo/:termoId/assinado': [['1048.09'], c.termoAssinado],
	'POST /termo/:termoId/confirmar': [['1048.09'], c.confirmarTermo],
	'GET /despesas': [['1048.01'], d.listarTodas],
	'POST /despesas/ler_comprovante': [['1048.10'], d.lerComprovante],
	'POST /despesas/aprovar': [['1048.11'], d.aprovar],
	'POST /despesas/recusar': [['1048.11'], d.recusar],
	'DELETE /despesas': [['1048.10'], d.excluir],
	'GET /despesa/:despesaId': [['1048.01'], d.ler],
	'PUT /despesa/:despesaId': [['1048.10'], d.alterar],
	'DELETE /despesa/:despesaId': [['1048.10'], d.excluir],
	'GET /anexo/:anexoId': [['1048.01'], c.anexo],
	'DELETE /anexo/:anexoId': [['1048.03'], c.excluirAnexo],
	'POST /': [['1048.02'], c.criar],
	'DELETE /': [['1048.04'], c.excluir],
	'GET /:id': [['1048.01'], c.ler],
	'GET /:id/resumo': [['1048.01'], c.resumo],
	'GET /:id/custos': [['1048.01'], c.custos],
	'GET /:id/vinculados': [['1048.01'], c.vinculados],
	'GET /:id/anexos': [['1048.01'], c.anexos],
	'POST /:id/anexos': [['1048.03', '1048.02'], c.incluirAnexos],
	'GET /:id/despesas': [['1048.01'], d.listar],
	'POST /:id/despesas': [['1048.10'], d.criar],
	'GET /:id/termos': [['1048.01'], c.termos],
	'POST /:id/termo': [['1048.09'], c.criarTermo],
	'GET /:id/engenharia': [['1048.06'], c.engenharia],
	'POST /:id/gerar_op': [['1048.06'], c.gerarOp],
	'PUT /:id/situacao': [['1048.08'], c.situacao],
	'PUT /:id': [['1048.03'], c.alterar],
};

const rotas = router.stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route.methods).map((m) => ({
	chave: `${m.toUpperCase()} ${l.route.path}`, metodo: m.toUpperCase(), camadas: l.route.stack.map((s) => s.handle),
})));
const GRAVACOES = rotas.filter((r) => r.metodo !== 'GET');

function respostaFalsa() {
	const res = { statusCode: 200, corpo: null };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((j) => { res.corpo = j; return res; });
	return res;
}

/** Passa a requisição pelas camadas da rota (JWT, permissão, controller), como o Express. */
async function chamar(rota, liberadas) {
	helper.verificarPermissao.mockImplementation(async (codigo) => liberadas.includes(codigo));
	const req = { userId: 7, params: {}, query: {}, body: {} };
	const res = respostaFalsa();
	for (const camada of rota.camadas) {
		let seguiu = false;
		await camada(req, res, () => { seguiu = true; });
		if (!seguiu) break;
	}
	return res;
}

beforeEach(() => jest.clearAllMocks());

// Rota só com login (lista vazia de permissões): a busca usada pelas telas de compras e do contas a pagar
const COM_PERMISSAO = Object.keys(PERMISSOES).filter((k) => PERMISSOES[k][0].length);

describe('Retrabalhos: permissão de cada rota', () => {
	test('GET /busca não exige permissão da tela de Retrabalhos', async () => {
		const res = await chamar(rotas.find((r) => r.chave === 'GET /busca'), []);
		expect(res.statusCode).toBe(200);
		expect(c.busca).toHaveBeenCalledTimes(1);
	});

	test('toda rota está na tabela de permissões (e a tabela não tem rota que não existe)', () => {
		expect(rotas.map((r) => r.chave).sort()).toEqual(Object.keys(PERMISSOES).sort());
		expect(GRAVACOES.length).toBeGreaterThanOrEqual(18);
	});

	test.each(COM_PERMISSAO)('%s: sem permissão responde 403 com o código a liberar e não chega ao controller', async (chave) => {
		const rota = rotas.find((r) => r.chave === chave);
		const [codigos, controller] = PERMISSOES[chave];
		const res = await chamar(rota, []);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ success: false });
		expect(res.corpo.message).toContain(`(${codigos[0]})`);
		expect(res.corpo.message).toContain('1048 - Retrabalhos');
		expect(controller).not.toHaveBeenCalled();
	});

	test.each(COM_PERMISSAO)('%s: com a permissão da rota chega ao controller', async (chave) => {
		const rota = rotas.find((r) => r.chave === chave);
		const [codigos, controller] = PERMISSOES[chave];
		for (const codigo of codigos) {
			controller.mockClear();
			const res = await chamar(rota, [codigo]);
			expect(res.statusCode).toBe(200);
			expect(controller).toHaveBeenCalledTimes(1);
		}
	});

	test.each(GRAVACOES.map((r) => r.chave))('%s: só consultar (1048.01) ou outra permissão do módulo não grava', async (chave) => {
		const rota = rotas.find((r) => r.chave === chave);
		const [codigos, controller] = PERMISSOES[chave];
		const outras = ['1048.01', '1048.02', '1048.03', '1048.04', '1048.05', '1048.06', '1048.07', '1048.08', '1048.09', '1048.10', '1048.11']
			.filter((x) => !codigos.includes(x));
		const res = await chamar(rota, outras);
		expect(res.statusCode).toBe(403);
		expect(controller).not.toHaveBeenCalled();
	});

	test('erro ao conferir a permissão: 500 sem chegar ao controller', async () => {
		const rota = rotas.find((r) => r.chave === 'POST /despesas/aprovar');
		helper.verificarPermissao.mockRejectedValue(new Error('sem conexão'));
		const res = respostaFalsa();
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		for (const camada of rota.camadas) {
			let seguiu = false;
			await camada({ userId: 7, params: {}, query: {}, body: {} }, res, () => { seguiu = true; });
			if (!seguiu) break;
		}
		erro.mockRestore();
		expect(res.statusCode).toBe(500);
		expect(d.aprovar).not.toHaveBeenCalled();
	});
});
