/*
 * Conciliação bancária > "Reprocessar extrato" (POST /conciliacao_bancaria/reprocessar, sugestao.reprocessar): procura de novo os pares
 * de todas as linhas pendentes da conta, de qualquer data, sem apagar nem importar linhas e sem mexer nas escolhas do
 * usuário. Sem banco (test/financeiro/banco_falso.js).
 * Rodar: npx jest test/financeiro/conciliacao_reprocessar.test.js
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), agora: () => ({ data: '2026-11-17', hora: '10:00:00' }),
		__falso: falso,
	};
});
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => [{ item: 'Movimentacao - Lançamentos', funcao: 'Consultar' }]) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), liberada: () => true, condicao: async () => '' }));
jest.mock('../../services/financeiro/conciliacao/acesso', () => ({
	contas: jest.fn(async () => [{ codigo: 4, nome: 'Sicredi', filial: 1 }]),
	conta: jest.fn(async (req, codigo) => (Number(codigo) === 4 ? { codigo: 4, nome: 'Sicredi', filial: 1, open_finance: 1 } : null)),
	ehSupervisor: () => false,
}));

const sugestao = require('../../services/financeiro/conciliacao/sugestao');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const controller = require('../../controllers/financeiro/conciliacao_bancaria');
const b = require('../../services/financeiro/baixa/banco');

const falso = b.__falso;
beforeEach(() => { falso.limpar(); jest.clearAllMocks(); helper.verificarPermissao.mockImplementation(async () => true); });

/*
 * Conta 4 com três linhas pendentes importadas em agosto e novembro (fora do período padrão da tela):
 *   1 - Pix de 819,00 cujo lançamento (50) já foi conciliado no desktop -> passa a Conciliadas;
 *   2 - Pix de 651,00 com título em aberto de mesmo valor e vencimento -> sugestão;
 *   3 - escolha manual do usuário -> não muda.
 */
function cenario({ pendentes = 3 } = {}) {
	falso.quando(/COUNT\(\*\) AS qtd, DATE_FORMAT\(MIN\(DATA\)/, [{ qtd: pendentes, inicio: pendentes ? '2026-08-02' : null, fim: pendentes ? '2026-11-10' : null }]);
	falso.quando(/FROM fin\.ct_mvto WHERE CODIGO/, [{ codigo: 4, banco: '748', filial: 1 }]);
	falso.quando(/SUGESTAO_MANUAL AS manual/, [
		{ codigo: 1, tipo: 'C', data: '2026-08-02', valor: 819, descricao: 'PIX - RECEBIDO 02/08', documento: '', cnpj_cpf: null, manual: 'N' },
		{ codigo: 2, tipo: 'C', data: '2026-11-10', valor: 651, descricao: 'PIX - RECEBIDO 10/11', documento: '', cnpj_cpf: null, manual: 'N' },
		{ codigo: 3, tipo: 'D', data: '2026-11-10', valor: 99, descricao: 'PAG BOLETO', documento: '', cnpj_cpf: null, manual: 'S', sug_tipo: 'T', sug_id: 80, sug_pr: 'P' },
	]);
	falso.quando(/SELECT MV_CONTA_ID AS mv/, []);
	falso.quando(/mv_conta WHERE CONTA = :conta AND CONCILIADO = 'S'/, [{ id: 50, tipo: 'C', data: '2026-08-03', valor: '819.00' }]);
	falso.quando(/mv_conta WHERE CONTA = :conta AND IFNULL\(CONCILIADO/, []);
	falso.quando(/FROM fin\.ct_receb/, [{ tipo: 'R', codigo: 70, documento: 'NF 123', valor: 651, vencimento: '2026-11-10', pessoa: 'Cliente A', pessoa_doc: '' }]);
	falso.quando(/FROM fin\.ct_pagar/, []);
	falso.quando(/SUM\(SUGESTAO_NIVEL = 'S'\)/, [{ sugeridas: 1, revisar: 0, sem_sugestao: 0 }]);
}

describe('sugestao.reprocessar', () => {
	test('reprocessa da primeira à última linha pendente: limpa as sugestões automáticas, reconhece a já conciliada e refaz a sugestão', async () => {
		cenario();
		const r = await sugestao.reprocessar('T', { conta: 4, filiais: [1] });
		expect(r).toEqual({ pendentes: 3, inicio: '2026-08-02', fim: '2026-11-10', ja_conciliadas: 1, sugeridas: 1, revisar: 0, sem_sugestao: 0 });

		// Limpeza: todas as pendentes da conta (sem filtro de data), nunca a escolha do usuário nem as conciliadas/ignoradas
		const [limpeza] = falso.gravados(/SET SUGESTAO_TIPO = NULL, SUGESTAO_ID = NULL/);
		expect(limpeza.sql).toMatch(/SUGESTAO_MANUAL <> 'S'/);
		expect(limpeza.sql).toMatch(/IFNULL\(CONCILIADO, 'N'\) <> 'S' AND IFNULL\(IGNORADA, 'N'\) <> 'S'/);
		expect(limpeza.sql).not.toMatch(/DATA BETWEEN/);
		expect(limpeza.repl).toEqual({ conta: 4 });

		// Linha 1: ligada ao lançamento já conciliado (ação J); linha 2: título 70 sugerido
		const [j] = falso.gravados(/CONCILIACAO_ACAO = 'J'/);
		expect(j.repl).toMatchObject({ linha: 1, mv: '50' });
		const sugeridas = falso.gravados(/SET SUGESTAO_TIPO = :tipo/);
		expect(sugeridas.map((g) => [g.repl.codigo, g.repl.tipo, g.repl.id, g.repl.nivel])).toEqual([[2, 'T', 70, 'S']]);

		// A escolha manual (linha 3) não é regravada; nenhuma linha é apagada ou importada de novo
		expect(falso.estado.gravacoes.some((g) => g.repl.codigo === 3 || g.repl.linha === 3)).toBe(false);
		expect(falso.gravados(/DELETE|INSERT/)).toHaveLength(0);
	});

	test('o período da busca é o das linhas pendentes, não o da tela, e inclui linhas com SITUACAO_BANCO = P', async () => {
		cenario();
		await sugestao.reprocessar('T', { conta: 4, filiais: [1] });
		const leitura = falso.consultar.mock.calls.find(([sql]) => /SUGESTAO_MANUAL AS manual/.test(sql));
		expect(leitura[1]).toMatchObject({ conta: 4, inicio: '2026-08-02', fim: '2026-11-10' });
		expect(leitura[0]).not.toMatch(/SITUACAO_BANCO/);
		const receber = falso.consultar.mock.calls.find(([sql]) => /FROM fin\.ct_receb/.test(sql));
		expect(receber[0]).toMatch(/r\.FILIAL IN \(1\)/);
	});

	test('sem linha pendente: não grava nada', async () => {
		cenario({ pendentes: 0 });
		const r = await sugestao.reprocessar('T', { conta: 4, filiais: [1] });
		expect(r).toMatchObject({ pendentes: 0, ja_conciliadas: 0, sugeridas: 0 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});

describe('POST /conciliacao_bancaria/reprocessar', () => {
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		return res;
	};
	const pedir = async (body) => { const res = resposta(); await controller.reprocessar({ userId: 3, query: {}, params: {}, body }, res); return res; };

	test('sem a permissão 120.01: 403 e nada é gravado', async () => {
		cenario();
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '120.01');
		const r = await pedir({ conta: 4 });
		expect(r.statusCode).toBe(403);
		expect(r.corpo.permissao).toBe('120.01');
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('sem conta: 422', async () => {
		const r = await pedir({});
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Escolha a conta/);
	});

	test('conta não liberada ao usuário (contas do colaborador / filial): 403 e nada é gravado', async () => {
		cenario();
		const r = await pedir({ conta: 99 });
		expect(r.statusCode).toBe(403);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});

	test('reprocessa com as empresas liberadas ao usuário e devolve o resumo', async () => {
		cenario();
		const r = await pedir({ conta: 4 });
		expect(r.statusCode).toBe(200);
		expect(filiais.permitidas).toHaveBeenCalled();
		expect(r.corpo).toMatchObject({ success: true, conta: { codigo: 4, nome: 'Sicredi' }, pendentes: 3, ja_conciliadas: 1, sugeridas: 1 });
		expect(r.corpo.message).toBe('3 linhas pendentes de 02/08/2026 a 10/11/2026 na conta Sicredi: 1 já estava conciliada (passou para Conciliadas), 1 com sugestão, 0 para revisar e 0 sem par.');
	});
});
