/*
 * Testes de Contábil e Escrita > Inventário > Correção inventário SPED (services/contabil/correcao_inventario.js e
 * controllers/contabil/correcao_inventario.js) e de Relatórios gerenciais > Posição do estoque inventariado
 * (services/contabil/posicao_inventario.js e controllers/contabil/posicao_inventario.js), sem banco:
 *   - listagem: só TIPO I, empresas liberadas, filtros da tela;
 *   - gravação (u_cadastroCorrecaoInventarioSped corrigido): lista completa dos problemas (422), inventário encerrado,
 *     produto item do inventário com a unidade padrão de entrada, data até a data final, número repetido em outra
 *     empresa (409), item = próximo do inventário (e renumerado ao trocar de inventário), unidade do lançamento mantida
 *     na alteração do mesmo produto, lançamento usado no bloco K (409), pela rotina única de estoque;
 *   - exclusão tudo ou nada (404 e 409);
 *   - controller: permissões 096 (403 com o caminho) e auditoria;
 *   - posição: filtros (422), inventário base e período, unidade, situação e zerados, permissão 096.05.
 * Rodar: npx jest test/contabil/correcao_inventario
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = {
	executados: [], liberadas: null,
	permissoes: new Set(['096.01', '096.02', '096.03', '096.04', '096.05']),
};

jest.mock('../../databases/sq_principal', () => {
	const m = { query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "\\'")}'` };
	m.transaction = jest.fn(async (fn) => fn({ id: 'tx', sequelize: m }));
	return m;
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => mockEstado.liberadas),
	condicao: jest.fn(async (req, coluna) => (mockEstado.liberadas ? ` AND ${coluna} IN (${mockEstado.liberadas.join(',')})` : '')),
	liberada: jest.fn(async (req, filial) => !mockEstado.liberadas || mockEstado.liberadas.includes(Number(filial))),
}));
jest.mock('../../utils/banco_empresa', () => {
	const cache = new Map();
	return {
		banco: (nome) => `demo_${nome}`, prefixo: () => 'demo', chave: () => 'demo',
		porEmpresa: (criar) => () => { if (!cache.has(criar)) cache.set(criar, criar()); return cache.get(criar); },
	};
});
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
jest.mock('../../services/estoque/integracoes', () => ({ avisar: jest.fn(async () => {}) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/contabil/correcao_inventario');
const controller = require('../../controllers/contabil/correcao_inventario');
const posicao = require('../../services/contabil/posicao_inventario');
const controllerPosicao = require('../../controllers/contabil/posicao_inventario');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

// Cada consulta devolve a primeira resposta cuja expressão casa com o SQL (na ordem cadastrada)
function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements, transaction: opcoes.transaction });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements || {}) : resposta;
		}
		return opcoes.type === 'INSERT' ? [0, 1] : [];
	});
}
const gravacoes = () => mockEstado.executados.filter((e) => /^(INSERT|UPDATE|DELETE)/.test(e.sql));

// Inventário como o SELECT_BASE de services/contabil/inventario.js devolve
const invBanco = (dados = {}) => ({
	id: 3, codigo_banco: 3, numero: 3, filial: 1, empresa: 'Empresa Demo', data_cadastro: '2026-05-02', data_inicial: '2025-11-01',
	data_final: '2026-04-30', situacao: 'E', tipo_custo: 'M', itens: 3, valor_total: 100, negativos: 0, ...dados,
});
// Lançamento como o SELECT_BASE da correção devolve
const lancBanco = (dados = {}) => ({
	codigo: 50, inventario: 3, item: 2, ent_sai: 'S', produto: 41, descricao: 'Tinta acrílica', referencia: '', produto_existe: 'S',
	quantidade: 2.5, unidade: 'GL', item_unid: 2, fator_val: 3.6, fator_qtde: 3.6, data_mvto: '2026-04-30', status: 'A',
	inventario_id: 3, filial: 1, empresa: 'Empresa Demo', situacao_inventario: 'E', data_inicial: '2025-11-01', data_final: '2026-04-30',
	qtde_inventario: 98, ...dados,
});

/** Regras comuns: inventários, lançamentos, itens do inventário, unidade de entrada, próximo item e o INSERT. */
const regrasBase = ({ inventarios = [invBanco()], lancamentos = [lancBanco()], itens = [41, 40], unidade = true, proximo = 7, compartilhado = [], extras = [] } = {}) => [
	...extras,
	[/FROM inventarios i LEFT JOIN empresas e ON e\.FILIAL = i\.FILIAL WHERE i\.ID = :id/, (t, r) => inventarios
		.filter((i) => i.id === r.id && (!mockEstado.liberadas || mockEstado.liberadas.includes(i.filial)))],
	[/WHERE m\.CODIGO = :codigo AND m\.TIPO = 'I'/, (t, r) => lancamentos
		.filter((l) => l.codigo === r.codigo && (!mockEstado.liberadas || mockEstado.liberadas.includes(l.filial)))],
	[/FROM itens_inventario it LEFT JOIN demo_publico\.cad_prod p ON p\.CODIGO = it\.PRODUTO WHERE it\.FILIAL = :filial AND it\.INVENTARIO = :numero AND it\.PRODUTO = :produto/,
		(t, r) => (itens.includes(r.produto) ? [{ produto: r.produto, descricao: `Produto ${r.produto}`, referencia: '', quantidade: 98 }] : [])],
	[/FROM demo_publico\.unid_prod u WHERE u\.PRODUTO = :produto AND u\.PADR_ENT = 'S'/,
		() => (unidade ? [{ item: 1, sigla: 'LT', fator_val: 1, fator_qtde: 1 }] : [])],
	[/FROM inventarios WHERE ID <> :id AND CODIGO = :numero/, compartilhado],
	[/SELECT SITUACAO situacao FROM inventarios WHERE ID = :id FOR UPDATE/, (t, r) => inventarios.filter((i) => i.id === r.id).map((i) => ({ situacao: i.situacao }))],
	[/SELECT COALESCE\(MAX\(ITEM\), 0\) \+ 1 proximo FROM demo_principal\.mvto_produtos WHERE TIPO = 'I' AND CHAVE_MVTO = :inventario FOR UPDATE/, [{ proximo }]],
	[/SELECT CHAVE_MVTO chave, ITEM item, STATUS status FROM demo_principal\.mvto_produtos WHERE CODIGO = :codigo/, (t, r) => lancamentos
		.filter((l) => l.codigo === r.codigo).map((l) => ({ chave: l.inventario, item: l.item, status: l.status }))],
	[/^INSERT INTO demo_principal\.mvto_produtos/, [4400, 1]],
	[/^DELETE FROM demo_principal\.mvto_produtos/, [{ affectedRows: 2 }]],
];

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const req = (dados = {}) => ({ userId: 1, query: {}, params: {}, body: {}, ...dados });
const corpoValido = (dados = {}) => ({ inventario_id: 3, produto: 41, quantidade: '2,5', ent_sai: 'S', data_mvto: '2026-04-30', ...dados });

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['096.01', '096.02', '096.03', '096.04', '096.05']);
});

/* ------------------------------------------------------------------ listagem */

describe('listagem', () => {
	test('só movimentos TIPO I, com os filtros da tela e as empresas liberadas', async () => {
		mockEstado.liberadas = [1, 2];
		responder([[/^SELECT COUNT\(\*\) total/, [{ total: 1 }]], [/^SELECT m\.CODIGO codigo/, [lancBanco()]]]);
		const r = await servico.listar(req(), { filial: '1', inventario: '3', ent_sai: 's', data_inicial: '2026-01-01', data_final: '2026-04-30', texto: 'tinta' }, { permitido: () => true });
		expect(r.total).toBe(1);
		expect(r.data[0]).toMatchObject({ codigo: 50, inventario: 3, ent_sai_nome: 'Saída', empresa_texto: '1 - Empresa Demo', status_nome: 'Aberto' });
		const [contagem] = mockEstado.executados;
		expect(contagem.sql).toContain("m.TIPO = 'I'");
		expect(contagem.sql).toContain('i.FILIAL = :filial');
		expect(contagem.sql).toContain('m.CHAVE_MVTO = :inventario');
		expect(contagem.sql).toContain('m.ENT_SAI = :ent_sai');
		expect(contagem.sql).toContain('AND i.FILIAL IN (1,2)');
		expect(contagem.replacements).toMatchObject({ filial: 1, inventario: 3, ent_sai: 'S', data_inicial: '2026-01-01', data_final: '2026-04-30' });
		// Inventário pelo número, o de menor ID quando o código se repete
		expect(contagem.sql).toContain('SELECT MIN(i2.ID) FROM inventarios i2 WHERE i2.CODIGO = m.CHAVE_MVTO');
	});

	test('lançamento sem inventário aparece como "Inventário não encontrado"', () => {
		const l = servico.formatar(lancBanco({ inventario_id: null, filial: null, empresa: null, situacao_inventario: null }));
		expect(l).toMatchObject({ inventario_encontrado: false, empresa_texto: 'Inventário não encontrado', situacao_inventario_nome: 'Não encontrado', filial: null });
	});

	test('busca numérica procura produto, inventário e lançamento', () => {
		expect(servico.condicaoTexto('41').sql).toBe('(m.PRODUTO = :busca_num OR m.CHAVE_MVTO = :busca_num OR m.CODIGO = :busca_num)');
		expect(servico.condicaoTexto('31/10/2025').repl).toEqual({ busca_data: '2025-10-31' });
	});
});

/* ------------------------------------------------------------------ gravação */

describe('inclusão', () => {
	test('lista todos os problemas de uma vez (422)', async () => {
		responder(regrasBase());
		await expect(servico.gravar(req(), { inventario_id: 3, produto: 999, quantidade: 0, ent_sai: 'X', data_mvto: '2026-05-10' }))
			.rejects.toMatchObject({
				tipo: 'invalido',
				detalhes: { erros: [
					'O produto 999 não é item do inventário 3.',
					'A quantidade para correção deve ser maior que zero.',
					'Informe se a correção é de entrada ou de saída.',
					'A data da correção não pode ser posterior à data final do inventário (30/04/2026).',
				] },
			});
		expect(gravacoes()).toHaveLength(0);
	});

	test('inventário aberto ou de empresa não liberada é recusado', async () => {
		responder(regrasBase({ inventarios: [invBanco({ situacao: 'A' })] }));
		await expect(servico.gravar(req(), corpoValido())).rejects.toThrow('não está encerrado');
		mockEstado.liberadas = [2];
		responder(regrasBase());
		await expect(servico.gravar(req(), corpoValido())).rejects.toThrow('Inventário não encontrado');
		expect(gravacoes()).toHaveLength(0);
	});

	test('produto sem unidade padrão de entrada é recusado', async () => {
		responder(regrasBase({ unidade: false }));
		await expect(servico.gravar(req(), corpoValido())).rejects.toThrow('não tem unidade padrão de entrada');
	});

	test('número do inventário repetido em outra empresa (409)', async () => {
		responder(regrasBase({ compartilhado: [{ id: 9, filial: 2 }] }));
		await expect(servico.gravar(req(), corpoValido())).rejects.toMatchObject({ tipo: 'em_uso' });
		expect(gravacoes()).toHaveLength(0);
	});

	test('grava pela rotina de estoque: próximo item, STATUS A, unidade padrão de entrada, na transação', async () => {
		responder(regrasBase({ lancamentos: [lancBanco({ codigo: 4400, item: 7 })], proximo: 7 }));
		const { antes, depois } = await servico.gravar(req(), corpoValido());
		expect(antes).toBeNull();
		expect(depois.codigo).toBe(4400);
		const [insert] = gravacoes();
		expect(insert.sql).toContain("VALUES (:inventario, :item, 'I', 'A', :ENT_SAI");
		expect(insert.replacements).toMatchObject({ inventario: 3, item: 7, ENT_SAI: 'S', PRODUTO: 41, QUANTIDADE: 2.5, DATA_MVTO: '2026-04-30', UNIDADE: 'LT', ITEM_UNID: 1, FATOR_VAL: 1, FATOR_QTDE: 1 });
		expect(insert.transaction).toMatchObject({ id: 'tx' });
		// Inventário travado antes de gravar
		expect(mockEstado.executados.some((e) => /FROM inventarios WHERE ID = :id FOR UPDATE/.test(e.sql))).toBe(true);
	});
});

describe('alteração', () => {
	test('mesmo produto e inventário: mantém o item e a unidade do lançamento', async () => {
		responder(regrasBase());
		await servico.gravar(req(), corpoValido({ quantidade: 4, ent_sai: 'E' }), '50');
		const [update] = gravacoes();
		expect(update.sql).toMatch(/^UPDATE demo_principal\.mvto_produtos SET CHAVE_MVTO = :inventario, ITEM = :item/);
		expect(update.replacements).toMatchObject({ codigo: 50, inventario: 3, item: 2, ENT_SAI: 'E', QUANTIDADE: 4, UNIDADE: 'GL', ITEM_UNID: 2, FATOR_QTDE: 3.6 });
	});

	test('troca de inventário renumera o item; troca de produto usa a unidade de entrada do novo', async () => {
		responder(regrasBase({ inventarios: [invBanco(), invBanco({ id: 1, codigo_banco: 1, numero: 1, data_final: '2025-10-31' })], proximo: 12 }));
		await servico.gravar(req(), corpoValido({ inventario_id: 1, produto: 40, data_mvto: '2025-10-30' }), '50');
		const [update] = gravacoes();
		expect(update.replacements).toMatchObject({ inventario: 1, item: 12, PRODUTO: 40, UNIDADE: 'LT', ITEM_UNID: 1 });
	});

	test('lançamento usado no bloco K não é alterado (409)', async () => {
		responder(regrasBase({ lancamentos: [lancBanco({ status: 'K' })] }));
		await expect(servico.gravar(req(), corpoValido(), '50')).rejects.toMatchObject({ tipo: 'bloqueado' });
		expect(gravacoes()).toHaveLength(0);
	});

	test('lançamento inexistente (404)', async () => {
		responder(regrasBase({ lancamentos: [] }));
		await expect(servico.gravar(req(), corpoValido(), '77')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
	});
});

/* ------------------------------------------------------------------ exclusão */

describe('exclusão tudo ou nada', () => {
	test('algum inexistente: 404 e nada é excluído', async () => {
		responder(regrasBase());
		await expect(servico.excluir(req(), '50,51')).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(gravacoes()).toHaveLength(0);
	});

	test('algum usado no bloco K: 409 com a lista e nada é excluído', async () => {
		responder(regrasBase({ lancamentos: [lancBanco(), lancBanco({ codigo: 51, status: 'K' })] }));
		await expect(servico.excluir(req(), '50,51')).rejects.toMatchObject({ tipo: 'em_uso', detalhes: { bloqueados: [expect.objectContaining({ codigo: 51 })] } });
		expect(gravacoes()).toHaveLength(0);
	});

	test('exclui pela rotina de estoque, só linhas TIPO I', async () => {
		responder(regrasBase({ lancamentos: [lancBanco(), lancBanco({ codigo: 51 })] }));
		const excluidos = await servico.excluir(req(), '50,51');
		expect(excluidos.map((r) => r.codigo)).toEqual([50, 51]);
		const [del] = gravacoes();
		expect(del.sql).toBe("DELETE FROM demo_principal.mvto_produtos WHERE TIPO = 'I' AND CODIGO IN (:codigos)");
		expect(del.replacements).toEqual({ codigos: [50, 51] });
	});
});

/* ------------------------------------------------------------------ controller */

describe('controller', () => {
	test.each([
		['create', '096.02', 'incluir'],
		['update', '096.03', 'alterar'],
		['delete', '096.04', 'excluir'],
	])('%s sem %s responde 403 com o caminho', async (metodo, codigo, acao) => {
		mockEstado.permissoes.delete(codigo);
		responder(regrasBase());
		const res = resposta();
		await controller[metodo](req({ params: { id: '50', ids: '50' }, body: corpoValido() }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain(`para ${acao} correções do inventário SPED`);
		expect(res.corpo.message).toContain(`096 - Inventários &gt; Marcar`);
		expect(gravacoes()).toHaveLength(0);
	});

	test('inclusão responde 201 e registra o log', async () => {
		responder(regrasBase({ lancamentos: [lancBanco({ codigo: 4400 })] }));
		const res = resposta();
		await controller.create(req({ body: corpoValido() }), res);
		expect(res.statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'correcao_inventario_sped', registroId: 4400, acao: 'I',
			depois: expect.objectContaining({ inventario: '3 (empresa 1)', ent_sai: 'Saída' }),
		}));
	});

	test('exclusão registra um log E por lançamento', async () => {
		responder(regrasBase({ lancamentos: [lancBanco(), lancBanco({ codigo: 51 })] }));
		const res = resposta();
		await controller.delete(req({ params: { ids: '50,51' } }), res);
		expect(res.corpo.message).toBe('2 lançamentos excluídos.');
		expect(auditoria.registrar).toHaveBeenCalledTimes(2);
	});

	test('validação responde 422 com a lista', async () => {
		responder(regrasBase());
		const res = resposta();
		await controller.create(req({ body: corpoValido({ quantidade: -1 }) }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['A quantidade para correção deve ser maior que zero.']);
	});
});

/* ------------------------------------------------------------------ posição do estoque inventariado */

const regrasPosicao = ({ base = { id: 3, codigo: 3, data_final: '2026-04-30' }, extras = [] } = {}) => [
	...extras,
	[/FROM empresas e WHERE e\.FILIAL = :filial/, (t, r) => (r.filial === 1 ? [{ filial: 1, nome: 'Empresa Demo', razao_social: 'Demo Ltda', casas: 3 }] : [])],
	[/FROM inventarios WHERE FILIAL = :filial AND SITUACAO = 'E'/, base ? [base] : []],
	[/FROM demo_publico\.regras_cfop WHERE CONSID_INVENT = 'S'/, [{ cfop: '102', ent_sai: 'E' }, { cfop: '102', ent_sai: 'S' }]],
	[/^SELECT COUNT\(\*\) total, COALESCE\(SUM\(x\.saldo < 0\), 0\) negativos/, [{ total: 2, negativos: 1 }]],
	[/^SELECT x\.\*/, [
		{ produto: 1, num_fabricante: '789', num_original: 'REF-1', descricao: 'Cimento', tipo: 1, unidade: 'SC', fator_qtde: 1, qtde_inventario: 21, movimento: -153, saldo: -132 },
	]],
];

describe('posição do estoque inventariado', () => {
	test('filtros inválidos: lista completa (422)', async () => {
		responder(regrasPosicao());
		await expect(posicao.consultarPosicao(req(), { filial: '0', data: '2099-01-01', tipos: '' }))
			.rejects.toMatchObject({ tipo: 'invalido', detalhes: { erros: [
				'Escolha a empresa.', 'A data não pode ser posterior à data de hoje.', 'Marque ao menos um tipo de produto (ou escolha o produto).',
			] } });
	});

	test('empresa não liberada é recusada', async () => {
		mockEstado.liberadas = [2];
		responder(regrasPosicao());
		await expect(posicao.consultarPosicao(req(), { filial: '1', data: '2026-11-30', tipos: '1' })).rejects.toThrow('não está liberada');
	});

	test('inventário base encerrado: período a partir da data final + 1, unidade de entrada, sem zerados', async () => {
		responder(regrasPosicao());
		const r = await posicao.consultarPosicao(req(), { filial: '1', data: '2026-11-30', tipos: '1,7,8' });
		expect(r).toMatchObject({ total: 2, negativos: 1, casas: 3, inventario: { codigo: 3 }, periodo: { inicio: '2026-05-01', fim: '2026-11-30' }, unidade_nome: 'Padrão de entrada' });
		expect(r.data[0]).toMatchObject({ produto: 1, saldo: -132, tipo_nome: 'Matéria-prima' });
		const linhas = mockEstado.executados.find((e) => /^SELECT x\.\*/.test(e.sql));
		expect(linhas.sql).toContain("UP.PADR_ENT = 'S'");
		expect(linhas.sql).toContain('it.INVENTARIO = :anterior');
		expect(linhas.sql).toContain("M.TIPO = 'F'");
		expect(linhas.sql).toContain('P.TIPO IN (:tipos)');
		expect(linhas.sql).toContain('WHERE x.saldo <> 0');
		expect(linhas.sql).toContain('ORDER BY x.descricao ASC');
		expect(linhas.replacements).toMatchObject({ filial: 1, anterior: 3, inicio: '2026-05-01', fim: '2026-11-30', casas: 3, tipos: [1, 7, 8] });
		// Só o inventário encerrado serve de base
		expect(mockEstado.executados.find((e) => /FROM inventarios WHERE FILIAL = :filial/.test(e.sql)).sql).toContain("SITUACAO = 'E'");
	});

	test('sem inventário: todos os movimentos até a data; negativos, todas as unidades, zerados e só o produto', async () => {
		responder(regrasPosicao({ base: null }));
		const r = await posicao.consultarPosicao(req(), { filial: '1', data: '2026-11-30', produto: '41', unidade: 'todas', situacao: 'negativo', zerados: 'S' });
		expect(r.inventario).toBeNull();
		expect(r.periodo.inicio).toBeNull();
		const linhas = mockEstado.executados.find((e) => /^SELECT x\.\*/.test(e.sql));
		expect(linhas.replacements).toMatchObject({ anterior: 0, inicio: posicao.INICIO_SEM_INVENTARIO, produto: 41 });
		expect(linhas.sql).toContain('LEFT JOIN demo_publico.unid_prod UP ON UP.PRODUTO = P.CODIGO LEFT JOIN');
		expect(linhas.sql).toContain('P.CODIGO = :produto');
		expect(linhas.sql).toContain('WHERE x.saldo < 0');
		expect(linhas.sql).not.toContain('x.saldo <> 0');
	});

	test('positivo inclui o zero; padrão de saída', async () => {
		responder(regrasPosicao());
		await posicao.consultarPosicao(req(), { filial: '1', data: '2026-11-30', tipos: '1', unidade: 'saida', situacao: 'positivo' });
		const linhas = mockEstado.executados.find((e) => /^SELECT x\.\*/.test(e.sql));
		expect(linhas.sql).toContain("UP.PADR_SAI = 'S'");
		expect(linhas.sql).toContain('WHERE x.saldo >= 0 AND x.saldo <> 0');
	});

	test('controller exige 096.05', async () => {
		mockEstado.permissoes.delete('096.05');
		responder(regrasPosicao());
		const res = resposta();
		await controllerPosicao.index(req({ query: { filial: '1', data: '2026-11-30', tipos: '1' } }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Marcar Relatórios (096.05)');
	});
});
