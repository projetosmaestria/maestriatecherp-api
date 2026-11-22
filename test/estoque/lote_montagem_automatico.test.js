/*
 * Lotes de montagem automáticos (cad_lote.AUTOMATICO, gerados por rotina pelo serviço de montagem), na tela, sem banco:
 *   - a listagem oculta os automáticos por padrão; automaticos = S mostra só eles e T todos; base sem a coluna, sem filtro;
 *   - a tela não altera, finaliza, reabre nem exclui lote automático (409 com a origem, nada gravado) e a prévia não
 *     oferece essas ações.
 * Rodar: npx jest test/estoque/lote_montagem_automatico
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../services/estoque/movimento', () => ({
	movimentarVarios: jest.fn(async () => []), concluirLotesMontagem: jest.fn(), apagarLotesMontagem: jest.fn(), responderErro: jest.fn(() => false),
}));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null), liberada: jest.fn(async () => true) }));
jest.mock('../../services/estoque/montagem', () => ({
	...jest.requireActual('../../services/estoque/montagem'),
	temColunaAutomatico: jest.fn(async () => true),
	marcaAutomatico: jest.fn(async () => 'S'),
}));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const montagem = require('../../services/estoque/montagem');
const controller = require('../../controllers/compra/lote_montagem');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

function banco({ situacao = 'A' } = {}) {
	const st = { exec: [], consultas: [] };
	principal.query.mockImplementation(async (sql, o = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		st.consultas.push(s);
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) { st.exec.push(s); return [{}]; }
		if (/SELECT COUNT\(\*\) total/.test(s)) return [{ total: 0 }];
		if (/FROM `teste_principal`\.cad_lote l LEFT JOIN/.test(s) && /l\.CODIGO = :codigo/.test(s)) {
			return [{ codigo: o.replacements.codigo, origem: 10, setor_nome: 'Cozinha', filial: 1, situacao, data_abertura: '2026-11-22', hora_abertura: '12:00', itens: 1, qtde_total: 1, qtde_produzida: 0, fatur_entrada: 0, fatur_saida: 0 }];
		}
		if (/FROM `teste_principal`\.cad_lote l LEFT JOIN/.test(s)) return [];
		return [];
	});
	principal.transaction.mockImplementation(async (fn) => fn({ id: 'tx' }));
	return st;
}

const req = (extra = {}) => ({ userId: 7, params: {}, query: {}, body: {}, ...extra });

beforeEach(() => {
	jest.clearAllMocks();
	montagem.temColunaAutomatico.mockImplementation(async () => true);
	montagem.marcaAutomatico.mockImplementation(async () => 'S');
});

describe('listagem', () => {
	const whereDa = (st) => st.consultas.find((s) => /SELECT COUNT\(\*\) total/.test(s));

	test('padrão oculta os automáticos; S só eles; T todos', async () => {
		let st = banco();
		await controller.index(req(), resposta());
		expect(whereDa(st)).toMatch(/IFNULL\(l\.AUTOMATICO, ''\) = ''/);
		st = banco();
		await controller.index(req({ query: { automaticos: 'S' } }), resposta());
		expect(whereDa(st)).toMatch(/IFNULL\(l\.AUTOMATICO, ''\) <> ''/);
		st = banco();
		await controller.index(req({ query: { automaticos: 'T' } }), resposta());
		expect(whereDa(st)).not.toMatch(/AUTOMATICO/);
		expect(st.consultas.find((s) => /ORDER BY/.test(s))).toMatch(/l\.AUTOMATICO automatico/);
	});

	test('base sem a coluna: sem o filtro e sem a coluna no SELECT', async () => {
		montagem.temColunaAutomatico.mockResolvedValue(false);
		const st = banco();
		await controller.index(req(), resposta());
		expect(st.consultas.join(' ')).not.toMatch(/AUTOMATICO/);
	});
});

describe('lote automático na tela', () => {
	test('prévia: sem alterar, finalizar, reabrir nem excluir; com a origem', async () => {
		banco();
		const res = resposta();
		await controller.detalhe(req({ params: { id: 5 } }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toMatchObject({ automatico: 'S', automatico_sn: 'S', pode: { alterar: false, finalizar: false, reabrir: false, excluir: false } });
		expect(res.corpo.automatico_origem).toMatch(/rotina/);
	});

	test.each([
		['alterar', { setor: 10, produtos: [{ produto: 1, quantidade: 1 }] }, 'A'],
		['efetivar', {}, 'A'],
		['reabrir', {}, 'F'],
	])('%s: 409 com a origem e nada gravado', async (acao, body, situacao) => {
		const st = banco({ situacao });
		const res = resposta();
		await controller[acao](req({ params: { id: 5 }, body }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/gerado automaticamente \(rotina automática do sistema\)/);
		expect(st.exec).toHaveLength(0);
		expect(principal.transaction).not.toHaveBeenCalled();
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('excluir: 409 com o bloqueio (tudo ou nada)', async () => {
		const st = banco();
		const res = resposta();
		await controller.excluir(req({ params: { id: '5' } }), res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/gerado automaticamente/);
		expect(st.exec).toHaveLength(0);
	});

	test('lote da tela (sem a marca) continua com as ações', async () => {
		montagem.marcaAutomatico.mockResolvedValue('');
		banco();
		const res = resposta();
		await controller.detalhe(req({ params: { id: 5 } }), res);
		expect(res.corpo).toMatchObject({ automatico: null, automatico_sn: 'N', pode: { alterar: true, finalizar: true } });
	});
});
