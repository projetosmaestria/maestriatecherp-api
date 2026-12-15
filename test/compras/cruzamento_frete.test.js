/*
 * Testes do Relatório cruzamento de frete (services/compras/cruzamento_frete.js e controllers/compras/cruzamento_frete.js),
 * sem banco: regras do desktop no WHERE (algum frete, sem canceladas no período, nota avulsa mesmo cancelada, impressão
 * das selecionadas), frete do CT-e numa subconsulta, totais, permissão 486.04, empresa não liberada, validação dos
 * filtros e a nota avulsa. Dados fictícios. Rodar: npx jest test/compras/cruzamento_frete
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: jest.fn((v) => v) }));

const db = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const servico = require('../../services/compras/cruzamento_frete');
const controller = require('../../controllers/compras/cruzamento_frete');

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
};
const PERIODO = { data_inicial: '2026-11-01', data_final: '2026-11-30' };
const notaBanco = (extra = {}) => ({
	codigo: 9001, filial: 1, numero_nf: 1501, serie: 1, serie_nome: 'NF', data_emissao: '2026-11-10', pedido: 300, pedido_externo: 'MKT-123',
	vendedor: 7, vendedor_nome: 'Ana Exemplo', vendedor_apelido: 'ANA', cli_for: 'C', cli_for_codigo: 501, cli_for_nome: 'Maria Exemplo',
	cidade: 'Cidade Exemplo', uf: 'PR', transportadora: 77, transportadora_nome: 'Transportes Modelo Ltda',
	frete_nota: '84.50', frete_pedido: '80', frete_api: '79.9', frete_cte: '120', cancelada: 0, ...extra,
});
// Responde as consultas pela ordem: totais primeiro (Promise.all chama totalizar antes de listar)
const banco = (...respostas) => { respostas.forEach((r) => db.query.mockResolvedValueOnce(r)); };
const sqlDa = (n) => db.query.mock.calls[n][0];
const replDa = (n) => db.query.mock.calls[n][1].replacements;

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	helper.verificarDecodificarPk.mockImplementation((v) => v);
	filiais.condicao.mockResolvedValue('');
	filiais.liberada.mockResolvedValue(true);
});

describe('WHERE do relatório (regras do desktop)', () => {
	test('período: algum frete, sem canceladas/rejeitadas, emissão no período e os filtros escolhidos', () => {
		const { where, repl } = servico.montarFiltro({ ...PERIODO, empresa: 2, transportadora: 77, vendedor: 7, condicaoVisivel: ' AND nf.FILIAL IN (1,2)' });
		expect(where).toContain('(nf.VALOR_FRETE > 0 OR o.VALOR_FRETE > 0 OR o.VALOR_FRETE_API > 0)');
		expect(where).toContain("NOT IN ('C', 'R')");
		expect(where).toContain("COALESCE(nf.CANCELADA, 'N') <> 'S'");
		expect(where).toMatch(/nf\.FILIAL = :empresa.*nf\.TRANSPORTADORA = :transportadora.*nf\.VEND1 = :vendedor/);
		expect(where.endsWith(' AND nf.FILIAL IN (1,2)')).toBe(true);
		expect(repl).toEqual({ di: '2026-11-01', df: '2026-11-30', empresa: 2, transportadora: 77, vendedor: 7 });
	});

	test('nota avulsa entra além do filtro (OR), sem a regra de cancelada', () => {
		const { where, repl } = servico.montarFiltro({ ...PERIODO, incluir: [10, 11] });
		expect(where).toMatch(/\(\(.*CANCELADA.*\) OR nf\.CODIGO IN \(:incluir\)\)/);
		expect(repl.incluir).toEqual([10, 11]);
	});

	test('impressão das selecionadas: só os códigos, sem o período (como o fr3), mas ainda com frete e empresa liberada', () => {
		const { where, repl } = servico.montarFiltro({ ...PERIODO, notas: [5, 6], condicaoVisivel: ' AND nf.FILIAL IN (1)' });
		expect(where).toContain('nf.CODIGO IN (:notas)');
		expect(where).not.toContain(':di');
		expect(where).toContain('VALOR_FRETE_API > 0');
		expect(where).toContain('nf.FILIAL IN (1)');
		expect(repl).toEqual({ notas: [5, 6] });
	});
});

describe('consulta', () => {
	test('frete do CT-e numa subconsulta (transação tipo H, o mais recente) e ordem da emissão mais recente', async () => {
		banco([notaBanco()]);
		const [l] = await servico.listar({ ...PERIODO }, { offset: 50, limit: 50 });
		const sql = sqlDa(0);
		expect(sql).toMatch(/fatur_refer fr[\s\S]*tc\.TIPO = 'H'[\s\S]*ORDER BY fr\.REFERENCIADOR DESC LIMIT 1/);
		expect(sql).toMatch(/ORDER BY nf\.DATA_EMISSAO DESC, nf\.CODIGO DESC LIMIT 50 OFFSET 50$/);
		expect(l).toMatchObject({ codigo: 9001, frete_nota: 84.5, frete_api: 79.9, frete_cte: 120, frete_pedido: 80, cancelada: false, uf: 'PR' });
	});

	test('sem limite (exportação): sem LIMIT', async () => {
		banco([]);
		await servico.listar({ ...PERIODO });
		expect(sqlDa(0)).not.toMatch(/LIMIT \d+ OFFSET/);
	});

	test('totais do filtro inteiro arredondados em centavos', async () => {
		banco([{ notas: 3, frete_nota: '10.005', frete_api: null, frete_cte: '7.1' }]);
		expect(await servico.totalizar({ ...PERIODO })).toEqual({ notas: 3, frete_nota: 10.01, frete_api: 0, frete_cte: 7.1 });
	});
});

describe('GET /cruzamento_frete', () => {
	test('sem a 486.04: 403 com o caminho da liberação e sem consultar', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: PERIODO, userId: 3 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('486 - Arquivo OCORREN');
		expect(res.corpo.permissao).toBe('486.04');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('sem período ou com a data inicial depois da final: 422', async () => {
		const sem = resposta();
		await controller.index({ query: {} }, sem);
		expect(sem.statusCode).toBe(422);
		const invertido = resposta();
		await controller.index({ query: { data_inicial: '2026-12-01', data_final: '2026-11-01' } }, invertido);
		expect(invertido.statusCode).toBe(422);
		expect(invertido.corpo.message).toContain('data inicial');
		expect(db.query).not.toHaveBeenCalled();
	});

	test('empresa não liberada: 403', async () => {
		filiais.liberada.mockResolvedValue(false);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, empresa: '2' } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Liberação de filial');
	});

	test('lista de notas acima do limite: 422', async () => {
		const res = resposta();
		const muitas = Array.from({ length: controller.LIMITE_LISTA + 1 }, (_, i) => i + 1).join(',');
		await controller.index({ query: { notas: muitas } }, res);
		expect(res.statusCode).toBe(422);
	});

	test('página, total e totais; empresas liberadas no WHERE e códigos decodificados', async () => {
		filiais.condicao.mockResolvedValue(' AND nf.FILIAL IN (1)');
		helper.verificarDecodificarPk.mockImplementation((v) => (v === 'abc' ? 77 : v));
		banco([{ notas: 1, frete_nota: 84.5, frete_api: 79.9, frete_cte: 120 }], [notaBanco()]);
		const res = resposta();
		await controller.index({ query: { ...PERIODO, transportadora: 'abc', incluir: '12,12,x', limit: '20' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.totais.frete_cte).toBe(120);
		expect(res.corpo.data).toHaveLength(1);
		expect(replDa(0)).toMatchObject({ transportadora: 77, incluir: [12] });
		expect(sqlDa(1)).toContain('nf.FILIAL IN (1)');
		expect(sqlDa(1)).toMatch(/LIMIT 20 OFFSET 0$/);
	});

	test('erro do banco: 500 com mensagem amigável', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => {});
		db.query.mockRejectedValue(new Error('falhou'));
		const res = resposta();
		await controller.index({ query: PERIODO }, res);
		expect(res.statusCode).toBe(500);
		expect(res.corpo.message).toContain('cruzamento de frete');
		console.error.mockRestore();
	});
});

describe('GET /cruzamento_frete/nota/:codigo', () => {
	test('nota cancelada entra com o aviso (como o desktop)', async () => {
		banco([notaBanco({ cancelada: 1 })]);
		const res = resposta();
		await controller.nota({ params: { codigo: '9001' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data.cancelada).toBe(true);
		expect(res.corpo.aviso).toContain('cancelada');
		expect(replDa(0)).toEqual({ codigo: 9001 });
	});

	test('não encontrada, sem frete ou de empresa não liberada: 404; sem código: 422', async () => {
		banco([]);
		const res = resposta();
		await controller.nota({ params: { codigo: '9001' } }, res);
		expect(res.statusCode).toBe(404);
		const sem = resposta();
		await controller.nota({ params: { codigo: 'x' } }, sem);
		expect(sem.statusCode).toBe(422);
	});

	test('sem a 486.04: 403', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.nota({ params: { codigo: '9001' } }, res);
		expect(res.statusCode).toBe(403);
	});
});

describe('GET /cruzamento_frete/opcoes', () => {
	test('empresas ativas liberadas', async () => {
		filiais.condicao.mockResolvedValue(' AND e.FILIAL IN (1)');
		banco([{ filial: 1, nome: ' LOJA EXEMPLO ' }]);
		const res = resposta();
		await controller.opcoes({}, res);
		expect(res.corpo.empresas).toEqual([{ codigo: 1, nome: 'LOJA EXEMPLO' }]);
		expect(sqlDa(0)).toContain('e.FILIAL IN (1)');
	});
});
