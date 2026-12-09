/*
 * Testes dos Parâmetros da API (services/geral/parametros_api e controllers/geral/parametros_api.js), sem banco:
 * token como o desktop, situações de pedido, pedido da tela, colunas, listagem mascarada, gravação com listas e
 * faturamento, conferências (token repetido, códigos inexistentes, transação/série), exclusão com as filhas,
 * proteção do parâmetro 1, permissões 470 e logs sem o token.
 * Rodar: npx jest test/geral/parametros_api
 */
jest.mock('../../services/geral/parametros_api/banco', () => ({
	consultar: jest.fn(), executar: jest.fn(async () => 1), inserir: jest.fn(async () => 9),
	emTransacao: jest.fn(async (rotina) => rotina({ id: 't' })),
	PRI: () => 'dp_principal', PUB: () => 'dp_publico', banco: (n) => (n === 'publico' ? 'dp_publico' : 'dp_principal'),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));

const b = require('../../services/geral/parametros_api/banco');
const c = require('../../services/geral/parametros_api/catalogo');
const regras = require('../../services/geral/parametros_api/regras');
const servico = require('../../services/geral/parametros_api');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/geral/parametros_api');

const TOKEN = `${'A'.repeat(25)}.${'b1'.repeat(12)}c`;

/** Respostas do banco por trecho do SQL (a primeira regra que casar). */
function banco(regrasSql) {
	b.consultar.mockImplementation(async (sql, rep) => {
		for (const [trecho, resposta] of regrasSql) if (sql.includes(trecho)) return typeof resposta === 'function' ? resposta(rep, sql) : resposta;
		return [];
	});
}

const resposta = () => {
	const res = { statusCode: 200 };
	res.status = jest.fn((s) => { res.statusCode = s; return res; });
	res.json = jest.fn((corpo) => { res.corpo = corpo; return res; });
	return res;
};

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockResolvedValue(true);
	b.executar.mockResolvedValue(1);
	b.inserir.mockResolvedValue(9);
});

describe('catálogo', () => {
	test('34 recursos, 136 colunas de permissão e as 7 listas', () => {
		expect(c.PREFIXOS).toHaveLength(34);
		expect(new Set(c.PREFIXOS).size).toBe(34);
		expect(c.COLUNAS_PERMISSAO).toHaveLength(136);
		expect(c.COLUNAS_PERMISSAO).toContain('RASTREIO_NOTA_FISCAL_DELETE');
		expect(Object.keys(c.LISTAS)).toEqual(['empresas', 'marcas', 'fornecedores', 'setores', 'centros_custo', 'setores_fila', 'tabelas_preco']);
		expect(c.TABELAS_FILHAS).toEqual(expect.arrayContaining(['parametro_api_sax_pedido_compra', 'parametro_api_sax_setor']));
	});
});

describe('regras', () => {
	test('token novo com 51 caracteres no formato do desktop, sempre diferente', () => {
		const t = regras.novoToken();
		expect(t).toHaveLength(51);
		expect(regras.TOKEN_VALIDO.test(t)).toBe(true);
		expect(regras.novoToken()).not.toBe(t);
	});

	test('token mascarado', () => {
		expect(regras.mascararToken(TOKEN)).toBe('AAAAAA…1b1c');
		expect(regras.mascararToken('')).toBe('');
	});

	test('situações: leitura e gravação como o desktop', () => {
		expect(regras.lerSituacoes('"EA","AI"')).toEqual(['EA', 'AI']);
		expect(regras.lerSituacoes('"XX", "ca"')).toEqual(['CA']);
		expect(regras.formatarSituacoes(['AI', 'EA', 'AI'])).toBe('"EA","AI"');
		expect(regras.formatarSituacoes(c.SITUACOES.map((s) => s.codigo))).toHaveLength(39);
		expect(regras.formatarSituacoes([])).toBe('');
	});

	test('pedido mínimo de um novo: gera token, descrição em maiúsculas e padrões do desktop', () => {
		const { dados, problemas } = regras.normalizar({ descricao: ' loja virtual ' }, { novo: true });
		expect(problemas).toEqual([]);
		expect(dados.descricao).toBe('LOJA VIRTUAL');
		expect(dados.token).toHaveLength(51);
		expect(dados).toMatchObject({ ativo: 'S', fila_ativa: 'N', pedido_fila: 'TODOS', produto_fila: 'DESTACADO', atualizar_cliente: 'S', identificacao: 'CODIGO' });
		expect(dados.permitir).toEqual({ empresas: 'S', sem_empresas: 'S', marcas: 'S', fornecedores: 'S', setores: 'S', centros_custo: 'S' });
		expect(dados.senha).toBeUndefined();
	});

	test('problemas: descrição, token inválido, códigos inválidos e faturamento incompleto/repetido', () => {
		const { problemas } = regras.normalizar({
			token: 'curto', listas: { marcas: [1, 'x'] },
			faturamento: [{ empresa: 1, transacao: 2, serie: 3, plano: 4, setor: 5, faturar_venda: true }, { empresa: 1, transacao: 2 }],
		}, { novo: false });
		expect(problemas).toEqual(expect.arrayContaining([
			'Informe a descrição.', expect.stringMatching(/51 caracteres/), 'Marcas: há códigos inválidos na lista.',
			expect.stringMatching(/linha 1: informe transação de venda, série de venda, plano financeiro de venda, setor de venda/),
			expect.stringMatching(/linha 2: informe série de compra, plano financeiro de compra, setor de compra/),
			expect.stringMatching(/empresa 1 aparece mais de uma vez/),
		]));
	});

	test('senha: vazia mantém, preenchida troca, limpar apaga; listas sem repetir', () => {
		const base = { descricao: 'X', token: TOKEN };
		expect(regras.normalizar({ ...base, senha: '  ' }, { novo: false }).dados.senha).toBeUndefined();
		expect(regras.normalizar({ ...base, senha: 'nova' }, { novo: false }).dados.senha).toBe('nova');
		expect(regras.normalizar({ ...base, senha: 'x', limpar_senha: 'S' }, { novo: false }).dados.senha).toBeNull();
		expect(regras.normalizar({ ...base, listas: { empresas: [2, '2', { codigo: 3 }] } }, { novo: false }).dados.listas.empresas).toEqual([2, 3]);
	});

	test('colunas: 136 permissões S/N, situações entre aspas e senha só quando muda', () => {
		const { dados } = regras.normalizar({ descricao: 'X', token: TOKEN, permissoes: { PRODUTO: { GET: true, PUT: 'S' } }, situacoes_venda: ['AI', 'EA'] }, { novo: false });
		const col = regras.paraColunas(dados);
		expect(col.PRODUTO_GET).toBe('S');
		expect(col.PRODUTO_PUT).toBe('S');
		expect(col.PRODUTO_POST).toBe('N');
		expect(c.COLUNAS_PERMISSAO.every((k) => col[k] === 'S' || col[k] === 'N')).toBe(true);
		expect(col.SITUACOES_PEDIDO_VENDA).toBe('"EA","AI"');
		expect(col).not.toHaveProperty('PASSWORD');
	});

	test('linha do banco para a tela, sem a senha', () => {
		const d = regras.deColunas({ ID: 2, DESCRICAO: 'APP', TOKEN, PASSWORD: 'segredo', PRODUTO_FILA: 'TODOS', CLIENTE_GET: 'S', SITUACOES_PEDIDO_COMPRA: '"AI"' });
		expect(d).toMatchObject({ id: 2, tem_senha: true, produto_fila: 'TODOS', situacoes_compra: ['AI'] });
		expect(d.permissoes.CLIENTE.GET).toBe(true);
		expect(JSON.stringify(d)).not.toContain('segredo');
	});

	test('log e resumo não levam o token', () => {
		expect(regras.textoLog(2, 'APP')).toBe('PARAMETRO MaestriaTech API 2/APP');
		const { dados } = regras.normalizar({ descricao: 'X', token: TOKEN, permissoes: { CLIENTE: { GET: 1, POST: 1 } } }, { novo: false });
		const r = regras.resumo(dados);
		expect(JSON.stringify(r)).not.toContain(TOKEN);
		expect(r.permissoes).toBe('2 liberadas');
	});
});

describe('consulta', () => {
	test('listagem filtra por texto/ativo e mascara o token', async () => {
		banco([['COUNT(*)', [{ total: 1 }]], ['FROM dp_principal.parametro_api_sax', [{ ID: 1, DESCRICAO: 'E-COMMERCE', TOKEN, ATIVO: 'S', FILA_ATIVA: 'S' }]]]);
		const r = await servico.listar({ texto: 'loja', ativo: 'S', limit: 500 });
		expect(r).toEqual({ total: 1, data: [{ id: 1, descricao: 'E-COMMERCE', token: 'AAAAAA…1b1c', usuario: '', ativo: 'S', fila_ativa: 'S', fila_integracao: true }] });
		const [sql, rep] = b.consultar.mock.calls[1];
		expect(sql).toMatch(/LIMIT 100 OFFSET 0/);
		expect(rep).toEqual({ exato: 'loja', parte: '%loja%', ativo: 'S' });
	});

	test('opções do faturamento: compra/venda com as séries da transação', async () => {
		banco([
			['FROM dp_principal.transacoes T', [
				{ CODIGO: 10, NOME: 'COMPRA', ENT_SAI: 'E', TIPO: 'C', PLANO: 40, PLANO_NOME: 'COMPRAS', SETOR: 2, SERIE1: 5, SERIE2: 6 },
				{ CODIGO: 20, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', PLANO: null, SETOR: 3, SERIE1: 7 },
			]],
			['FROM dp_principal.series', [{ codigo: 5, nome: 'NF-E' }, { codigo: 7, nome: 'NFC-E' }]],
			['FROM dp_principal.setores', [{ codigo: 2, nome: 'LOJA' }]],
		]);
		const r = await servico.opcoesFaturamento(1);
		expect(r.compra).toEqual([{ codigo: 10, nome: 'COMPRA', plano: 40, plano_nome: 'COMPRAS', setor: 2, series: [{ codigo: 5, nome: 'NF-E' }] }]);
		expect(r.venda[0].plano).toBe(0);
		expect(r.venda[0].series).toEqual([{ codigo: 7, nome: 'NFC-E' }]);
		expect(r.setores).toHaveLength(1);
	});
});

describe('gravação', () => {
	const cadastros = (extra = []) => banco([
		...extra,
		['TOKEN = :token', []],
		['FROM dp_principal.empresas', (rep) => rep.codigos.map((codigo) => ({ codigo, nome: `EMPRESA ${codigo}` }))],
		['FROM dp_publico.cad_pmar', (rep) => rep.codigos.filter((x) => x !== 99).map((codigo) => ({ codigo, nome: 'MARCA' }))],
		['FROM dp_principal.transacoes T', [
			{ CODIGO: 10, NOME: 'COMPRA', ENT_SAI: 'E', TIPO: 'C', SERIE1: 5 },
			{ CODIGO: 20, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', SERIE1: 7 },
		]],
		['FROM dp_principal.series WHERE', [{ codigo: 5, nome: 'S5' }, { codigo: 7, nome: 'S7' }]],
		['FROM dp_principal.plano_financeiro WHERE CODIGO IN', [{ codigo: 40, tipo: 'O', ativo: 'S' }, { codigo: 41, tipo: 'T', ativo: 'S' }]],
		['FROM dp_principal.setores WHERE CODIGO IN', [{ codigo: 2 }]],
	]);
	const pedido = (mais = {}) => ({
		descricao: 'Loja', token: TOKEN, permitir: { empresas: false }, listas: { empresas: [1], marcas: [3] },
		faturamento: [{ empresa: 1, transacao: 10, serie: 5, plano: 40, setor: 2, faturar_venda: true, transacao_venda: 20, serie_venda: 7, plano_venda: 40, setor_venda: 2 }],
		...mais,
	});

	test('novo: insere o principal, apaga e grava as filhas e o faturamento, numa transação', async () => {
		cadastros();
		const r = await servico.salvar(0, pedido());
		expect(b.emTransacao).toHaveBeenCalled();
		expect(r).toMatchObject({ id: 9, novo: true, logs: [['1', 'PARAMETRO MaestriaTech API 9/LOJA']] });
		const [sqlIns, cols] = b.inserir.mock.calls[0];
		expect(sqlIns).toMatch(/INSERT INTO dp_principal.parametro_api_sax \(/);
		expect(cols).toMatchObject({ TOKEN, DESCRICAO: 'LOJA', PERMITIR_TODAS_EMPRESAS: 'N' });
		const sqls = b.executar.mock.calls.map(([s]) => s);
		expect(sqls.filter((s) => s.startsWith('DELETE'))).toHaveLength(8);
		expect(sqls).toEqual(expect.arrayContaining([
			expect.stringMatching(/INSERT INTO dp_principal.parametro_api_sax_empresas \(PARAMETRO_API_SAX_ID, EMPRESA_ID\) VALUES \(:id, :c0\)/),
			expect.stringMatching(/INSERT INTO dp_principal.parametro_api_sax_pedido_compra/),
		]));
		const [, repFat] = b.executar.mock.calls.find(([s]) => s.includes('parametro_api_sax_pedido_compra ('));
		expect(repFat).toMatchObject({ id: 9, empresa: 1, transacao: 10, serie: 5, faturar: 'S', transacao_venda: 20, serie_venda: 7 });
		expect(JSON.stringify(r.depois)).not.toContain(TOKEN);
	});

	test('alterar: trava, atualiza sem mexer na senha e registra o antes', async () => {
		cadastros([['FROM dp_principal.parametro_api_sax WHERE ID = :id FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TOKEN, PASSWORD: 'x' }]]]);
		const r = await servico.salvar(2, pedido({ faturamento: [] }));
		const [sqlUp, rep] = b.executar.mock.calls.find(([s]) => s.startsWith('UPDATE'));
		expect(sqlUp).toMatch(/WHERE ID = :ID_ATUAL/);
		expect(sqlUp).not.toMatch(/PASSWORD/);
		expect(rep.ID_ATUAL).toBe(2);
		expect(r).toMatchObject({ id: 2, novo: false, senha_alterada: false, logs: [['2', 'PARAMETRO MaestriaTech API 2/LOJA']] });
		expect(r.antes.descricao).toBe('APP');
	});

	test('alterar um inexistente: 404', async () => {
		cadastros();
		await expect(servico.salvar(5, pedido())).rejects.toMatchObject({ status: 404 });
	});

	test('token usado por outro parâmetro: 409 e nada gravado', async () => {
		cadastros([['TOKEN = :token', [{ ID: 1 }]]]);
		await expect(servico.salvar(0, pedido())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/parâmetro 1/) });
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('códigos inexistentes, série fora da transação e plano totalizador: 422 com a lista', async () => {
		cadastros();
		const p = pedido({ listas: { marcas: [3, 99] }, faturamento: [{ empresa: 1, transacao: 10, serie: 7, plano: 41, setor: 8 }] });
		const erro = await servico.salvar(0, p).catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.detalhes.erros).toEqual([
			'Marcas: não encontrado(s) 99.',
			'Faturamento de pedido de compra, linha 1: a série 7 não pertence à transação de compra 10.',
			'Faturamento de pedido de compra, linha 1: o plano financeiro de compra 41 é totalizador; escolha um operacional.',
			'Faturamento de pedido de compra, linha 1: setor de compra 8 não encontrado.',
		]);
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('transação de venda usada como compra é recusada', async () => {
		cadastros();
		const erro = await servico.salvar(0, pedido({ faturamento: [{ empresa: 1, transacao: 20, serie: 7, plano: 40, setor: 2 }] })).catch((e) => e);
		expect(erro.message).toMatch(/transação de compra 20 não é uma transação de compra ativa da empresa 1/);
	});

	test('excluir apaga as filhas (inclusive a antiga de setores) e o principal', async () => {
		banco([['FOR UPDATE', [{ ID: 4, DESCRICAO: 'APP', TOKEN }]]]);
		const r = await servico.excluir(4);
		const sqls = b.executar.mock.calls.map(([s]) => s);
		expect(sqls).toHaveLength(c.TABELAS_FILHAS.length + 1);
		expect(sqls).toContain('DELETE FROM dp_principal.parametro_api_sax_setor WHERE PARAMETRO_API_SAX_ID = :id');
		expect(sqls[sqls.length - 1]).toBe('DELETE FROM dp_principal.parametro_api_sax WHERE ID = :id');
		expect(r.logs).toEqual([['3', 'PARAMETRO MaestriaTech API 4/APP']]);
	});

	test('o parâmetro 1 (fila de integração) não é excluído', async () => {
		banco([['FOR UPDATE', [{ ID: 1, DESCRICAO: 'E-COMMERCE', TOKEN }]]]);
		await expect(servico.excluir(1)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/fila de integração/) });
		expect(b.executar).not.toHaveBeenCalled();
	});
});

describe('controller', () => {
	test('sem a permissão: 403 com o caminho e a função', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const res = resposta();
		await controller.excluir({ params: { id: '4' }, userId: 1 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '470.04', message: expect.stringMatching(/470 - API SAX &gt; Marcar Excluir \(470\.04\)/) });
	});

	test('token: gera sem gravar', async () => {
		const res = resposta();
		await controller.token({ userId: 1 }, res);
		expect(res.corpo.token).toHaveLength(51);
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('incluir: 201, auditoria sem a senha em claro e log do desktop', async () => {
		banco([['TOKEN = :token', []]]);
		const res = resposta();
		await controller.novo({ body: { descricao: 'Loja', token: TOKEN, senha: 'segredo' }, userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toEqual({ message: 'Parâmetro da API cadastrado com sucesso!', id: 9 });
		const reg = auditoria.registrar.mock.calls[0][1];
		expect(reg).toMatchObject({ tabela: 'parametro_api_sax', registroId: 9, acao: 'I' });
		expect(reg.depois.senha).toBe('alterada');
		expect(JSON.stringify(reg)).not.toContain('segredo');
		expect(JSON.stringify(reg)).not.toContain(TOKEN);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'PARAMETRO MaestriaTech API 9/LOJA');
	});

	test('erros de validação viram 422 com a lista; id inválido, 404', async () => {
		const res = resposta();
		await controller.novo({ body: {}, userId: 1 }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Informe a descrição.');
		const res2 = resposta();
		await controller.ver({ params: { id: 'abc' }, userId: 1 }, res2);
		expect(res2.statusCode).toBe(404);
	});

	test('erro inesperado do banco: 500 sem detalhes', async () => {
		b.consultar.mockRejectedValue(new Error('conexão caiu'));
		const res = resposta();
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		await controller.index({ query: {}, userId: 1 }, res);
		log.mockRestore();
		expect(res.statusCode).toBe(500);
		expect(res.corpo).toEqual({ message: 'Erro ao carregar os parâmetros da API.' });
	});
});
