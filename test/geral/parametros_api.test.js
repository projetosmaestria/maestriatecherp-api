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
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `dp_${n}`, prefixo: () => 'dp',
}));
jest.mock('../../utils/auditoria', () => ({
	registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}), usuarioDaAuditoria: jest.fn(async () => ({ nome: 'Ana', apelido: 'ANA' })),
}));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => false) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 1) }));
jest.mock('../../services/geral/confirmar_senha', () => {
	class ErroSenha extends Error { constructor(status, m) { super(m); this.status = status; } }
	return { ErroSenha, confirmar: jest.fn(async () => {}) };
});

const b = require('../../services/geral/parametros_api/banco');
const c = require('../../services/geral/parametros_api/catalogo');
const regras = require('../../services/geral/parametros_api/regras');
const servico = require('../../services/geral/parametros_api');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/geral/parametros_api');
const integracao = require('../../services/geral/token_integracao');
const segredo = require('../../services/geral/parametros_api/segredo');
const senhas = require('../../services/geral/confirmar_senha');
const notificacao = require('../../utils/notificacao');
const { temColuna } = require('../../services/ppcp/roteiro');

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
	res.type = jest.fn(() => res);
	res.send = jest.fn((texto) => { res.corpo = JSON.parse(texto); return res; });
	return res;
};

beforeEach(() => {
	jest.clearAllMocks();
	process.env.SECRET = 'segredo-de-teste';
	temColuna.mockResolvedValue(false);
	senhas.confirmar.mockResolvedValue(undefined);
	helper.verificarPermissao.mockResolvedValue(true);
	b.executar.mockResolvedValue(1);
	b.inserir.mockResolvedValue(9);
});

describe('catálogo', () => {
	test('34 recursos, 136 colunas de permissão (só para a API do desktop e a conversão) e as 7 listas, 2 editáveis', () => {
		expect(c.PREFIXOS).toHaveLength(34);
		expect(new Set(c.PREFIXOS).size).toBe(34);
		expect(c.COLUNAS_PERMISSAO).toHaveLength(136);
		expect(c.COLUNAS_PERMISSAO).toContain('RASTREIO_NOTA_FISCAL_DELETE');
		expect(Object.keys(c.LISTAS)).toEqual(['empresas', 'marcas', 'fornecedores', 'setores', 'centros_custo', 'setores_fila', 'tabelas_preco']);
		expect(c.TABELAS_FILHAS).toEqual(expect.arrayContaining(['parametro_api_sax_pedido_compra', 'parametro_api_sax_setor']));
		expect(c.LISTAS_EDITAVEIS).toEqual(['setores_fila', 'tabelas_preco']);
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

	test('pedido mínimo de um novo: gera token, descrição como digitada e padrões do desktop', () => {
		const { dados, problemas } = regras.normalizar({ descricao: ' Loja virtual ' }, { novo: true });
		expect(problemas).toEqual([]);
		expect(dados.descricao).toBe('Loja virtual');
		expect(dados.tipo).toBe('APLICACAO');
		expect(dados.token).toHaveLength(51);
		expect(dados).toMatchObject({ ativo: 'S', fila_ativa: 'N', pedido_fila: 'TODOS', produto_fila: 'DESTACADO', atualizar_cliente: 'S', identificacao: 'CODIGO' });
		expect(dados.senha).toBeUndefined();
		expect(dados).not.toHaveProperty('permissoes');
		expect(dados).not.toHaveProperty('permitir');
	});

	test('integração: exige o usuário, não recebe token digitado e valida segurança', () => {
		const { dados, problemas } = regras.normalizar({
			descricao: 'Loja', tipo: 'INTEGRACAO', token: TOKEN, validade: '31/12/2026', limite_minuto: '0', ips_permitidos: '10.0.0.1, 10.0.0.0/33, 2804::1',
		}, { novo: true });
		expect(dados.token).toBeUndefined();
		expect(problemas).toEqual(expect.arrayContaining([
			'Escolha o usuário de integração do token (ou crie um).', 'Validade: informe uma data válida.',
			expect.stringMatching(/Limite por minuto: informe um número inteiro de 1 a 10000/), expect.stringMatching(/não reconhecido\(s\) 10\.0\.0\.0\/33/),
		]));
		const ok = regras.normalizar({ descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7, validade: '2026-12-31', limite_minuto: 60, ips_permitidos: '10.0.0.1;10.0.0.1 200.1.2.0/24', direto_ate: '2027-01-31' }, { novo: true });
		expect(ok.problemas).toEqual([]);
		expect(ok.dados).toMatchObject({ colaborador_id: 7, validade: '2026-12-31', limite_minuto: 60, ips_permitidos: '10.0.0.1, 200.1.2.0/24', direto_ate: '2027-01-31' });
		// Ao alterar, o tipo é o gravado (não muda pela tela)
		expect(regras.normalizar({ descricao: 'X', tipo: 'APLICACAO', colaborador_id: 7 }, { novo: false, tipoAtual: 'INTEGRACAO' }).dados.tipo).toBe('INTEGRACAO');
	});

	test('problemas: descrição, token inválido, códigos inválidos e faturamento incompleto/repetido', () => {
		const { problemas } = regras.normalizar({
			token: 'curto', listas: { setores_fila: [1, 'x'] },
			faturamento: [{ empresa: 1, transacao: 2, serie: 3, plano: 4, setor: 5, faturar_venda: true }, { empresa: 1, transacao: 2 }],
		}, { novo: true });
		expect(problemas).toEqual(expect.arrayContaining([
			'Informe a descrição.', expect.stringMatching(/51 caracteres/), 'Setores de estoque da fila: há códigos inválidos na lista.',
			expect.stringMatching(/linha 1: informe transação de venda, série de venda, plano financeiro de venda, setor de venda/),
			expect.stringMatching(/linha 2: informe série de compra, plano financeiro de compra, setor de compra/),
			expect.stringMatching(/empresa 1 aparece mais de uma vez/),
		]));
	});

	test('senha: vazia mantém, preenchida troca, limpar apaga; listas da fila sem repetir', () => {
		const base = { descricao: 'X' };
		expect(regras.normalizar({ ...base, senha: '  ' }, { novo: false }).dados.senha).toBeUndefined();
		expect(regras.normalizar({ ...base, senha: 'nova' }, { novo: false }).dados.senha).toBe('nova');
		expect(regras.normalizar({ ...base, senha: 'x', limpar_senha: 'S' }, { novo: false }).dados.senha).toBeNull();
		const listas = regras.normalizar({ ...base, listas: { tabelas_preco: [2, '2', { codigo: 3 }], marcas: [5] } }, { novo: false }).dados.listas;
		expect(listas).toEqual({ setores_fila: [], tabelas_preco: [2, 3] });
	});

	test('colunas: sem as 136 permissões nem o token, situações entre aspas e senha só quando muda', () => {
		const { dados } = regras.normalizar({ descricao: 'X', permissoes: { PRODUTO: { GET: true } }, situacoes_venda: ['AI', 'EA'] }, { novo: false, tipoAtual: 'APLICACAO' });
		const col = regras.paraColunas(dados);
		expect(c.COLUNAS_PERMISSAO.some((k) => k in col)).toBe(false);
		expect(col).not.toHaveProperty('TOKEN');
		expect(col).not.toHaveProperty('PERMITIR_TODAS_EMPRESAS');
		expect(col.SITUACOES_PEDIDO_VENDA).toBe('"EA","AI"');
		expect(col).not.toHaveProperty('PASSWORD');
		expect(col).toMatchObject({ COLABORADOR_ID: null, VALIDADE: null, LIMITE_MINUTO: null, IPS_PERMITIDOS: null });
	});

	test('linha do banco para a tela, sem a senha nem o token completo', () => {
		const d = regras.deColunas({ ID: 2, DESCRICAO: 'APP', TOKEN, PASSWORD: 'segredo', PRODUTO_FILA: 'TODOS', SITUACOES_PEDIDO_COMPRA: '"AI"', TIPO: 'APLICACAO' });
		expect(d).toMatchObject({ id: 2, tipo: 'APLICACAO', possui_senha: true, produto_fila: 'TODOS', situacoes_compra: ['AI'], mascarado: 'AAAAAA…1b1c', pode_mostrar: true });
		expect(JSON.stringify(d)).not.toContain('segredo');
		expect(JSON.stringify(d)).not.toContain(TOKEN);
		const i = regras.deColunas({ ID: 3, TOKEN: null, TOKEN_PREFIXO: 'Ab12Cd34', TIPO: 'INTEGRACAO', COLABORADOR_ID: 7, VALIDADE: new Date(2026, 11, 31) });
		expect(i).toMatchObject({ mascarado: 'Ab12Cd34…', pode_mostrar: false, colaborador_id: 7, validade: '2026-12-31' });
	});

	test('nomes dos campos não são apagados pelo filtro de credenciais (só o token)', () => {
		const { ehCredencial } = require('../../utils/credenciais');
		const d = regras.deColunas({ ID: 3, TIPO: 'INTEGRACAO' });
		expect(Object.keys(d).filter(ehCredencial)).toEqual([]);
	});

	test('log e resumo não levam o token', () => {
		expect(regras.textoLog(2, 'APP')).toBe('PARAMETRO MaestriaTech API 2/APP');
		const { dados } = regras.normalizar({ descricao: 'X', tipo: 'INTEGRACAO', colaborador_id: 7, validade: '2026-12-31' }, { novo: true });
		const r = regras.resumo(dados);
		expect(JSON.stringify(r)).not.toContain(TOKEN);
		expect(r).toMatchObject({ tipo: 'Integração', colaborador: 7, validade: '31/12/2026' });
	});
});

describe('consulta', () => {
	test('listagem filtra por texto/ativo/tipo e mascara o token', async () => {
		banco([['COUNT(*)', [{ total: 1 }]], ['FROM dp_principal.parametro_api_sax p', [{ ID: 1, DESCRICAO: 'E-COMMERCE', TOKEN, ATIVO: 'S', FILA_ATIVA: 'S', TIPO: 'APLICACAO' }]]]);
		const r = await servico.listar({ texto: 'loja', ativo: 'S', tipo: 'APLICACAO', limit: 500 });
		expect(r.total).toBe(1);
		expect(r.data[0]).toMatchObject({ id: 1, descricao: 'E-COMMERCE', tipo: 'APLICACAO', mascarado: 'AAAAAA…1b1c', ativo: 'S', fila_ativa: 'S', fila_integracao: true });
		expect(JSON.stringify(r)).not.toContain(TOKEN);
		const [sql, rep] = b.consultar.mock.calls[1];
		expect(sql).toMatch(/LIMIT 100 OFFSET 0/);
		expect(sql).toMatch(/TOKEN_HASH = SHA2\(:exato, 256\)/);
		expect(rep).toEqual({ exato: 'loja', parte: '%loja%', ativo: 'S', tipo: 'APLICACAO' });
	});

	test('listagem: filtro avançado, coluna escolhida e só o total', async () => {
		// A coluna escolhida também tem COUNT(*): a consulta dos dados (com ORDER BY) vem primeiro
		banco([['ORDER BY', [{ ID: 5, TIPO: 'INTEGRACAO', TOKEN_PREFIXO: 'Ab12Cd34', col_faturamento: 2 }]], ['COUNT(*)', [{ total: 3 }]]]);
		const avancado = JSON.stringify({ op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['INTEGRACAO'] }] });
		expect(await servico.listar({ avancado, somente_total: '1' })).toEqual({ total: 3 });
		const r = await servico.listar({ avancado, colunas: 'codigo,faturamento', ordem: JSON.stringify([{ campo: 'faturamento', ordem: 'desc' }]) });
		expect(r.data[0]).toMatchObject({ mascarado: 'Ab12Cd34…', col_faturamento: 2 });
		const sql = b.consultar.mock.calls[b.consultar.mock.calls.length - 1][0];
		expect(sql).toMatch(/`col_faturamento`/);
		expect(sql).toMatch(/ORDER BY `col_faturamento` DESC, p\.ID/);
		await expect(servico.listar({ avancado: '{"op":"E","itens":[{"campo":"senha","operador":"igual","valor":"x"}]}' })).rejects.toThrow();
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
		['TOKEN_HASH = :h OR TOKEN = :token', []],
		['FROM dp_principal.empresas', (rep) => rep.codigos.map((codigo) => ({ codigo, nome: `EMPRESA ${codigo}` }))],
		['FROM dp_publico.tab_precos', (rep) => rep.codigos.filter((x) => x !== 99).map((codigo) => ({ codigo, nome: 'TABELA' }))],
		['FROM dp_principal.transacoes T', [
			{ CODIGO: 10, NOME: 'COMPRA', ENT_SAI: 'E', TIPO: 'C', SERIE1: 5 },
			{ CODIGO: 20, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', SERIE1: 7 },
		]],
		['FROM dp_principal.series WHERE', [{ codigo: 5, nome: 'S5' }, { codigo: 7, nome: 'S7' }]],
		['FROM dp_principal.plano_financeiro WHERE CODIGO IN', [{ codigo: 40, tipo: 'O', ativo: 'S' }, { codigo: 41, tipo: 'T', ativo: 'S' }]],
		['FROM dp_principal.setores WHERE CODIGO IN', [{ codigo: 2 }]],
	]);
	const pedido = (mais = {}) => ({
		descricao: 'Loja', token: TOKEN, listas: { tabelas_preco: [3] },
		faturamento: [{ empresa: 1, transacao: 10, serie: 5, plano: 40, setor: 2, faturar_venda: true, transacao_venda: 20, serie_venda: 7, plano_venda: 40, setor_venda: 2 }],
		...mais,
	});

	test('novo: insere o principal com o hash, regrava as listas da fila e o faturamento, numa transação', async () => {
		cadastros();
		const r = await servico.salvar(0, pedido());
		expect(b.emTransacao).toHaveBeenCalled();
		expect(r).toMatchObject({ id: 9, novo: true, logs: [['1', 'PARAMETRO MaestriaTech API 9/Loja']] });
		expect(r.token).toBeUndefined();
		const [sqlIns, cols] = b.inserir.mock.calls[0];
		expect(sqlIns).toMatch(/INSERT INTO dp_principal.parametro_api_sax \(/);
		expect(cols).toMatchObject({ TOKEN, TIPO: 'APLICACAO', DESCRICAO: 'Loja', TOKEN_HASH: integracao.hash(TOKEN), TOKEN_PREFIXO: TOKEN.slice(0, 8) });
		expect(cols).not.toHaveProperty('PERMITIR_TODAS_EMPRESAS');
		const sqls = b.executar.mock.calls.map(([s]) => s);
		expect(sqls.filter((s) => s.startsWith('DELETE'))).toHaveLength(3);
		expect(sqls.some((s) => s.includes('parametro_api_sax_empresas'))).toBe(false);
		expect(sqls).toEqual(expect.arrayContaining([
			expect.stringMatching(/INSERT INTO dp_principal.parametro_api_sax_tabela_preco \(PARAMETRO_API_SAX_ID, TABELA_PRECO_ID\) VALUES \(:id, :c0\)/),
			expect.stringMatching(/INSERT INTO dp_principal.parametro_api_sax_pedido_compra/),
		]));
		const [, repFat] = b.executar.mock.calls.find(([s]) => s.includes('parametro_api_sax_pedido_compra ('));
		expect(repFat).toMatchObject({ id: 9, empresa: 1, transacao: 10, serie: 5, faturar: 'S', transacao_venda: 20, serie_venda: 7 });
		expect(JSON.stringify(r.depois)).not.toContain(TOKEN);
	});

	test('novo de integração: confere o usuário, gera o token e, sem a coluna TOKEN_CIFRADO, grava só o hash', async () => {
		cadastros([['FROM dp_publico.cad_vend WHERE CODIGO', [{ CODIGO: 7, INTEGRACAO: 'S' }]]]);
		const r = await servico.salvar(0, { descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7 });
		expect(regras.TOKEN_VALIDO.test(r.token)).toBe(true);
		const [, cols] = b.inserir.mock.calls[0];
		expect(cols).toMatchObject({ TIPO: 'INTEGRACAO', TOKEN: null, TOKEN_HASH: integracao.hash(r.token), COLABORADOR_ID: 7 });
	});

	test('novo de integração com colaborador comum: 422', async () => {
		cadastros([['FROM dp_publico.cad_vend WHERE CODIGO', [{ CODIGO: 7, INTEGRACAO: 'N' }]]]);
		const erro = await servico.salvar(0, { descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7 }).catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.message).toMatch(/não é um usuário de integração/);
	});

	test('alterar: trava, atualiza sem mexer na senha nem no token e registra o antes', async () => {
		cadastros([['FROM dp_principal.parametro_api_sax WHERE ID = :id FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TOKEN, PASSWORD: 'x', TIPO: 'APLICACAO' }]]]);
		const r = await servico.salvar(2, pedido({ faturamento: [] }));
		const [sqlUp, rep] = b.executar.mock.calls.find(([s]) => s.startsWith('UPDATE'));
		expect(sqlUp).toMatch(/WHERE ID = :ID_ATUAL/);
		expect(sqlUp).not.toMatch(/PASSWORD/);
		expect(sqlUp).not.toMatch(/ TOKEN = |TOKEN_HASH/);
		expect(rep.ID_ATUAL).toBe(2);
		expect(r).toMatchObject({ id: 2, novo: false, senha_alterada: false, logs: [['2', 'PARAMETRO MaestriaTech API 2/Loja']] });
		expect(r.antes.descricao).toBe('APP');
	});

	test('alterar um inexistente: 404', async () => {
		cadastros();
		await expect(servico.salvar(5, pedido())).rejects.toMatchObject({ status: 404 });
	});

	test('token usado por outro parâmetro: 409 e nada gravado', async () => {
		cadastros([['TOKEN_HASH = :h OR TOKEN = :token', [{ ID: 1 }]]]);
		await expect(servico.salvar(0, pedido())).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/parâmetro 1/) });
		expect(b.inserir).not.toHaveBeenCalled();
	});

	test('códigos inexistentes, série fora da transação e plano totalizador: 422 com a lista', async () => {
		cadastros();
		const p = pedido({ listas: { tabelas_preco: [3, 99] }, faturamento: [{ empresa: 1, transacao: 10, serie: 7, plano: 41, setor: 8 }] });
		const erro = await servico.salvar(0, p).catch((e) => e);
		expect(erro.status).toBe(422);
		expect(erro.detalhes.erros).toEqual([
			'Tabelas de preço da fila: não encontrado(s) 99.',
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

	test('excluir apaga as filhas que existem na base (inclusive a antiga de setores) e o principal', async () => {
		banco([['FOR UPDATE', [{ ID: 4, DESCRICAO: 'APP', TOKEN }]], ['information_schema.TABLES', c.TABELAS_FILHAS.filter((t) => t !== 'parametro_api_sax_centro_custo').map((nome) => ({ nome }))]]);
		const r = await servico.excluir(4);
		const sqls = b.executar.mock.calls.map(([s]) => s);
		expect(sqls).toHaveLength(c.TABELAS_FILHAS.length);
		expect(sqls).toContain('DELETE FROM dp_principal.parametro_api_sax_setor WHERE PARAMETRO_API_SAX_ID = :id');
		expect(sqls.some((s) => s.includes('centro_custo'))).toBe(false);
		expect(sqls[sqls.length - 1]).toBe('DELETE FROM dp_principal.parametro_api_sax WHERE ID = :id');
		expect(r.logs).toEqual([['3', 'PARAMETRO MaestriaTech API 4/APP']]);
	});

	test('novo token de integração: o anterior vale 7 dias e o novo fica só com o hash', async () => {
		banco([['FOR UPDATE', [{ ID: 5, DESCRICAO: 'Loja', TIPO: 'INTEGRACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{ TOKEN_ANTERIOR_ATE: '2026-12-17 10:00:00' }]]]);
		const r = await servico.gerarNovoToken(5);
		expect(regras.TOKEN_VALIDO.test(r.token)).toBe(true);
		const [sql, rep] = b.executar.mock.calls[0];
		expect(sql).toMatch(/INTERVAL 7 DAY/);
		expect(rep).toMatchObject({ TOKEN: null, TOKEN_HASH: integracao.hash(r.token), anterior: 'velho', id: 5 });
		expect(r.anterior_ate).toBe('2026-12-17 10:00:00');
	});

	test('novo token de aplicação: troca o texto na hora, sem prazo do anterior', async () => {
		banco([['FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TIPO: 'APLICACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{ TOKEN_ANTERIOR_ATE: null }]]]);
		const r = await servico.gerarNovoToken(2);
		const [, rep] = b.executar.mock.calls[0];
		expect(rep).toMatchObject({ TOKEN: r.token, anterior: null });
	});

	test('ver token: o guardado em texto sai; o cifrado, 409', async () => {
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ID: 2, DESCRICAO: 'APP', TOKEN }]]]);
		expect((await servico.lerToken(2)).token).toBe(TOKEN);
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ID: 3, DESCRICAO: 'Loja', TOKEN: null }]]]);
		await expect(servico.lerToken(3)).rejects.toMatchObject({ status: 409 });
	});

	test('com a coluna TOKEN_CIFRADO: o token de integração é guardado cifrado e volta em lerToken', async () => {
		temColuna.mockResolvedValue(true);
		banco([['FOR UPDATE', [{ ID: 5, DESCRICAO: 'Loja', TIPO: 'INTEGRACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{}]]]);
		const r = await servico.gerarNovoToken(5);
		const [sql, rep] = b.executar.mock.calls[0];
		expect(sql).toMatch(/TOKEN_CIFRADO = :TOKEN_CIFRADO/);
		expect(rep.TOKEN).toBeNull();
		expect(rep.TOKEN_CIFRADO).not.toContain(r.token);
		expect(rep.TOKEN_CIFRADO.length).toBeLessThanOrEqual(255);
		expect(r.ver_depois).toBe(true);

		const linha = { ID: 5, DESCRICAO: 'Loja', TOKEN: null, TOKEN_CIFRADO: rep.TOKEN_CIFRADO, TOKEN_HASH: rep.TOKEN_HASH };
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO, TOKEN_CIFRADO', [linha]]]);
		expect((await servico.lerToken(5)).token).toBe(r.token);
		// Token trocado depois (hash diferente) ou SECRET trocado: não mostra
		banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ...linha, TOKEN_HASH: 'outro' }]]]);
		await expect(servico.lerToken(5)).rejects.toMatchObject({ status: 409 });
		process.env.SECRET = 'outro-segredo';
		expect(segredo.decifrar(rep.TOKEN_CIFRADO, rep.TOKEN_HASH)).toBeNull();
	});

	test('com a coluna: token de aplicação continua em texto e sem cifra; incluir integração grava cifrado', async () => {
		temColuna.mockResolvedValue(true);
		banco([['FOR UPDATE', [{ ID: 2, DESCRICAO: 'APP', TIPO: 'APLICACAO', TOKEN_HASH: 'velho' }]], ['SELECT TOKEN_ANTERIOR_ATE', [{}]]]);
		await servico.gerarNovoToken(2);
		expect(b.executar.mock.calls[0][1].TOKEN_CIFRADO).toBeNull();
		cadastros([['FROM dp_publico.cad_vend WHERE CODIGO', [{ CODIGO: 7, INTEGRACAO: 'S' }]]]);
		const r = await servico.salvar(0, { descricao: 'Loja', tipo: 'INTEGRACAO', colaborador_id: 7 });
		const [sql, cols] = b.inserir.mock.calls[0];
		expect(sql).toMatch(/TOKEN_CIFRADO/);
		expect(segredo.decifrar(cols.TOKEN_CIFRADO, cols.TOKEN_HASH)).toBe(r.token);
	});

	test('converter: cria o usuário com as permissões que quem converte pode dar e as filiais do token', async () => {
		const linha = { ID: 4, DESCRICAO: 'Loja', TIPO: 'APLICACAO', PERMITIR_TODAS_EMPRESAS: 'N', CLIENTE_GET: 'S', CLIENTE_POST: 'S', FORNECEDOR_GET: 'S' };
		banco([['FOR UPDATE', [linha]], ['FROM dp_principal.parametro_api_sax_empresas', [{ f: 1 }, { f: 3 }]]]);
		b.inserir.mockResolvedValue(50);
		const r = await servico.converter(4, { nome: 'Integração loja' }, {
			podeConceder: async (codigo) => codigo !== '001.02', filiaisDeQuemConverte: [1], supervisor: false,
		});
		expect(r).toMatchObject({ colaborador: 50, criado: true, concedidas: ['001.01', '002.01'], nao_concedidas: ['001.02'], filiais: [1], supervisor: false });
		const [sqlColab, repColab] = b.inserir.mock.calls[0];
		expect(sqlColab).toMatch(/INSERT INTO dp_publico.cad_vend/);
		expect(sqlColab).toMatch(/'S', 'N', 'N', 'N', 'S'/);
		expect(repColab.nome).toBe('Integração loja');
		const sqls = b.executar.mock.calls.map(([s, rep]) => [s, rep]);
		expect(sqls.find(([s]) => s.includes('INSERT IGNORE INTO dp_principal.permissoes'))[1].codigos).toEqual(['001.01', '002.01']);
		expect(sqls.find(([s]) => s.includes('usuario_filial'))[1]).toMatchObject({ colaborador: 50, f0: 1 });
		expect(sqls.find(([s]) => s.includes("SET TIPO = 'INTEGRACAO'"))[1]).toMatchObject({ colaborador: 50, id: 4 });
	});

	test('converter: token com tudo marcado vira supervisor só se quem converte é supervisor; o 1 não converte', async () => {
		const tudo = Object.fromEntries(c.COLUNAS_PERMISSAO.map((k) => [k, 'S']));
		banco([['FOR UPDATE', [{ ID: 4, DESCRICAO: 'Loja', TIPO: 'APLICACAO', ...tudo }]], ['FROM dp_principal.empresas', [{ f: 1 }]]]);
		const r = await servico.converter(4, {}, { podeConceder: async () => true, filiaisDeQuemConverte: null, supervisor: true });
		expect(r.supervisor).toBe(true);
		expect(b.executar.mock.calls.some(([s]) => s.includes("SET SUPERVISOR = 'S'"))).toBe(true);
		banco([['FOR UPDATE', [{ ID: 1, TIPO: 'APLICACAO' }]]]);
		await expect(servico.converter(1, {}, { podeConceder: async () => true, supervisor: true })).rejects.toMatchObject({ status: 409 });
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

	test('token: gera sem gravar (resposta fora do filtro de credenciais)', async () => {
		const res = resposta();
		await controller.token({ userId: 1 }, res);
		expect(res.corpo.token).toHaveLength(51);
		expect(res.type).toHaveBeenCalledWith('json');
		expect(b.inserir).not.toHaveBeenCalled();
	});

	const comToken = () => banco([['SELECT ID, DESCRICAO, TOKEN, TIPO', [{ ID: 2, DESCRICAO: 'Loja', TOKEN }]], ["SUPERVISOR = 'S'", [{ CODIGO: 1 }, { CODIGO: 8 }]]]);
	const nadaFeito = () => {
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(notificacao.criar).not.toHaveBeenCalled();
	};

	test.each([
		['quem não é supervisor, mesmo com a 470.05', { supervisor: 'N' }],
		['supervisor acessando como outro colaborador', { supervisor: 'S', acessadoPor: { codigo: 3 } }],
		['token de integração de um usuário supervisor', { supervisor: 'S', integracao: { id: 5 } }],
	])('ver token: 403 para %s', async (_, quem) => {
		comToken();
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, body: { senha: 'x' }, ...quem }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.token).toBeUndefined();
		expect(senhas.confirmar).not.toHaveBeenCalled();
		nadaFeito();
	});

	test('ver token: senha errada 422, sem token, histórico nem aviso', async () => {
		comToken();
		senhas.confirmar.mockRejectedValue(new senhas.ErroSenha(422, 'Senha incorreta.'));
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, supervisor: 'S', body: { senha: 'x' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo).toEqual({ message: 'Senha incorreta.', campo: 'senha' });
		nadaFeito();
	});

	test('ver token: supervisor com a senha recebe o token; fica no histórico e avisa todos os supervisores', async () => {
		comToken();
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, supervisor: 'S', body: { senha: 'certa' } }, res);
		expect(senhas.confirmar).toHaveBeenCalledWith(expect.anything(), 'certa');
		expect(res.corpo).toEqual({ token: TOKEN });
		const reg = auditoria.registrar.mock.calls[0][1];
		expect(reg).toMatchObject({ tabela: 'parametro_api_sax', registroId: 2, acao: 'A', depois: { token: 'visualizado por Ana' } });
		expect(notificacao.criar.mock.calls.map(([u]) => u)).toEqual([1, 8]);
		expect(JSON.stringify([auditoria.registrar.mock.calls[0][1], notificacao.criar.mock.calls])).not.toContain(TOKEN);
	});

	test('ver token: acesso restrito identificado pelo e-mail; falha no sino não impede', async () => {
		comToken();
		notificacao.criar.mockRejectedValueOnce(new Error('sem tabela'));
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		const res = resposta();
		await controller.verToken({ params: { id: '2' }, userId: 1, supervisor: 'S', restrito: true, restritoUsuario: 'suporte@exemplo.com', body: { senha: 'x' } }, res);
		erro.mockRestore();
		expect(res.corpo.token).toBe(TOKEN);
		expect(auditoria.registrar.mock.calls[0][1].depois.token).toBe('visualizado por Acesso restrito (suporte@exemplo.com)');
	});

	test('o formulário recebe se pode ver o token (campos que passam pelo filtro de credenciais)', async () => {
		const { semCredenciais } = require('../../utils/credenciais');
		banco([['SELECT * FROM dp_principal.parametro_api_sax', [{ ID: 2, DESCRICAO: 'APP', TOKEN }]]]);
		for (const [quem, pode] of [[{ supervisor: 'S' }, true], [{ supervisor: 'N' }, false]]) {
			const res = resposta();
			await controller.ver({ params: { id: '2' }, userId: 1, ...quem }, res);
			expect(semCredenciais(res.corpo)).toMatchObject({ pode_mostrar: true, pode_ver: pode });
			expect(JSON.stringify(res.corpo)).not.toContain(TOKEN);
		}
		const res = resposta();
		await controller.opcoes({ userId: 1 }, res);
		expect(semCredenciais(res.corpo)).toHaveProperty('ver_depois', false);
	});

	test('gerar token exige 470.05', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '470.05');
		const res2 = resposta();
		await controller.novoToken({ params: { id: '2' }, userId: 1 }, res2);
		expect(res2.statusCode).toBe(403);
	});

	test('incluir: 201, auditoria sem a senha em claro e log do desktop', async () => {
		banco([['TOKEN_HASH = :h OR TOKEN = :token', []]]);
		const res = resposta();
		await controller.novo({ body: { descricao: 'Loja', token: TOKEN, senha: 'segredo' }, userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo).toEqual({ message: 'Parâmetro da API cadastrado com sucesso!', id: 9 });
		const reg = auditoria.registrar.mock.calls[0][1];
		expect(reg).toMatchObject({ tabela: 'parametro_api_sax', registroId: 9, acao: 'I' });
		expect(reg.depois.senha).toBe('alterada');
		expect(JSON.stringify(reg)).not.toContain('segredo');
		expect(JSON.stringify(reg)).not.toContain(TOKEN);
		expect(auditoria.logDesktop).toHaveBeenCalledWith(expect.anything(), '1', 'PARAMETRO MaestriaTech API 9/Loja');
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
