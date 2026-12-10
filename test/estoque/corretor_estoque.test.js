/*
 * Corretor de estoque (Compras > Estoque > Corretor de estoque), sem banco:
 *   - conferência da prévia (muda quando muda a diferença, ignora as linhas sem diferença) e o dia anterior ao
 *     encerramento do balanço;
 *   - controller: permissões 379 (403 com o caminho), tipo e setor obrigatórios (422), setor de empresa não liberada
 *     (403), tipo Balanço só para supervisor, produto fora do grupo escolhido (422), estoque que mudou desde a prévia
 *     (409 da rotina) e a auditoria da correção gravada; correção de empresa não liberada não aparece (404);
 *   - segundo plano acima de corretor.LIMITE_NA_HORA produtos: 202 com o corretor aberto, aviso no sino ao terminar
 *     (concluído com auditoria, ou erro sem auditoria).
 * Rodar: npx jest test/estoque/corretor_estoque
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), transaction: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, ehSupervisor: (v) => v === 'S',
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/notificacao', () => ({ criar: jest.fn(async () => 9), concluir: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => ''), permitidas: jest.fn(async () => null) }));
jest.mock('../../services/estoque/corretor', () => {
	const real = jest.requireActual('../../services/estoque/corretor');
	return { ...real, apurar: jest.fn(), preparar: jest.fn(), abrir: jest.fn(), processar: jest.fn(), balancoAberto: jest.fn(async () => null), ultimoBalanco: jest.fn(async () => null) };
});

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const filiais = require('../../utils/filiais_usuario');
const corretor = require('../../services/estoque/corretor');
const { ErroEstoque } = require('../../services/estoque/erro');
const controller = require('../../controllers/compra/corretor_estoque');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}

// Banco simulado: setores 1 (empresa 1, liberado), 2 (empresa 2, não liberado) e 3 (inativo); produtos 10 (grupo 1) e 20 (grupo 2)
const SETORES = [
	{ codigo: 1, nome: 'Loja', filial: 1, ativo: 'S' },
	{ codigo: 2, nome: 'Filial 2', filial: 2, ativo: 'S' },
	{ codigo: 3, nome: 'Antigo', filial: 1, ativo: 'N' },
];
let liberados = [1, 2];
function bancoSimulado() {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ');
		const r = opcoes.replacements || {};
		if (/FROM `teste_principal`\.setores s WHERE s\.ATIVO = 'S'/.test(s)) return SETORES.filter((x) => x.ativo === 'S' && liberados.includes(x.filial));
		if (/FROM `teste_principal`\.setores WHERE CODIGO = :setor/.test(s)) return SETORES.filter((x) => x.codigo === r.setor);
		if (/INDICE FROM `teste_principal`\.parametros/.test(s)) return [{ INDICE: 0 }];
		if (/FROM `teste_publico`\.cad_prod WHERE CODIGO IN/.test(s)) {
			return [{ codigo: 10, grupo: 1, subgrupo: 0, marca: 0, descricao: 'Cimento' }, { codigo: 20, grupo: 2, subgrupo: 0, marca: 0, descricao: 'Tinta' }].filter((p) => r.lista.includes(p.codigo));
		}
		throw new Error(`consulta inesperada: ${s.slice(0, 140)}`);
	});
}

const linha = (extra = {}) => ({
	produto: 10, descricao: 'Cimento', referencia: '', ativo: 'S', controla_lote: 'N', unidade: { sigla: 'SC', fator: 1 },
	entradas: 5, saidas: 2, saldo_mvto: 3, estoque: 8, estoque_balanco: null, movimento_apos: null, estoque_correto: null,
	novo_saldo: 8, diferenca: 5, ent_sai: 'E', muda_saldo: false, gera_movimento: true, com_diferenca: true, ...extra,
});

beforeEach(() => {
	jest.clearAllMocks();
	liberados = [1, 2];
	helper.verificarPermissao.mockImplementation(async () => true);
	filiais.condicao.mockImplementation(async () => '');
	bancoSimulado();
});

describe('serviço: conferência da prévia e data do balanço', () => {
	test('a conferência muda com a diferença e ignora as linhas sem diferença', () => {
		const a = corretor.conferencia([linha(), linha({ produto: 11, com_diferenca: false, diferenca: 0 })]);
		expect(a).toBe(corretor.conferencia([linha()]));
		expect(a).not.toBe(corretor.conferencia([linha({ diferenca: 6 })]));
		expect(a).not.toBe(corretor.conferencia([linha({ ent_sai: 'S' })]));
	});
	test('movimento do balanço no dia anterior ao encerramento', () => {
		expect(corretor.diaAnterior('2026-03-01')).toBe('2026-02-28');
		expect(corretor.diaAnterior('2026-01-01')).toBe('2025-12-31');
	});
});

describe('parâmetros no catálogo', () => {
	test('assunto do corretor com os parâmetros do sistema e da empresa que o desktop lê', () => {
		const { ASSUNTOS } = jest.requireActual('../../utils/parametros_catalogo');
		const a = ASSUNTOS.corretor_estoque;
		expect(a.rotulo).toBe('Estoque: corretor de estoque');
		expect(Object.keys(a.sistema).sort()).toEqual(['COD_PROD_OUTROS', 'INDICE']);
		expect(Object.keys(a.empresa).sort()).toEqual(['DECIMAL_PROD_QTDE', 'DECIMAL_PROD_UNIT']);
		expect(a.empresa.DECIMAL_PROD_QTDE.ajuda).toMatch(/No corretor de estoque/);
		expect(a.sistema.INDICE.ajuda).toMatch(/desktop grava o custo do cadastro, sem o índice/);
	});
});

describe('controller: permissões e validações', () => {
	test('sem 379.01 a prévia responde 403 com o caminho da permissão', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '379.01');
		const res = resposta();
		await controller.previa({ body: { tipo: 'E', setor: 1 }, userId: 2 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/379 - Corretor de estoque &gt; 379\.01 - Acessar/);
		expect(corretor.apurar).not.toHaveBeenCalled();
	});

	test('sem 379.02 a correção responde 403 e nada é gravado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '379.02');
		const res = resposta();
		await controller.criar({ body: { tipo: 'E', setor: 1, conferencia: 'x' }, userId: 2 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/379\.02 - Efetuar correção/);
		expect(corretor.preparar).not.toHaveBeenCalled();
	});

	test('tipo e setor obrigatórios: 422 com os dois problemas', async () => {
		const res = resposta();
		await controller.previa({ body: {} }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.problemas).toEqual(['Escolha o tipo de correção.', 'Escolha o setor a corrigir.']);
	});

	test('setor inativo: 422', async () => {
		const res = resposta();
		await controller.previa({ body: { tipo: 'E', setor: 3 } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/inativo/);
	});

	test('setor de empresa não liberada: 403 e nada é apurado', async () => {
		liberados = [1];
		const res = resposta();
		await controller.previa({ body: { tipo: 'E', setor: 2 } }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/Liberação de filial/);
		expect(corretor.apurar).not.toHaveBeenCalled();
	});

	test('tipo Balanço só para supervisor', async () => {
		const res = resposta();
		await controller.previa({ body: { tipo: 'B', setor: 1 }, supervisor: 'N' }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toMatch(/supervisor/);
	});

	test('tipo Balanço sem balanço encerrado no setor: 422', async () => {
		const res = resposta();
		await controller.previa({ body: { tipo: 'B', setor: 1 }, supervisor: 'S' }, res);
		expect(res.statusCode).toBe(422);
		expect(corretor.ultimoBalanco).toHaveBeenCalledWith(1);
	});

	test('produto fora do grupo escolhido: 422 com o produto', async () => {
		const res = resposta();
		await controller.previa({ body: { tipo: 'E', setor: 1, grupo: 1, produtos: [10, 20] } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toMatch(/20 - Tinta não é do grupo escolhido/);
		expect(res.corpo.campos).toEqual(['produtos']);
	});
});

describe('controller: prévia e correção', () => {
	test('prévia devolve só as linhas com diferença e a conferência de todas', async () => {
		const linhas = [linha(), linha({ produto: 11, com_diferenca: false, diferenca: 0 })];
		corretor.apurar.mockResolvedValue({ linhas, resumo: { produtos: 2, com_diferenca: 1 }, filtros: { grupo: 0, subgrupo: 0, marca: 0, produtos: [] } });
		const res = resposta();
		await controller.previa({ body: { tipo: 'E', setor: 1 } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.data.map((l) => l.produto)).toEqual([10]);
		expect(res.corpo.data[0].unidade).toBe('SC');
		expect(res.corpo.conferencia).toBe(corretor.conferencia(linhas));
		expect(res.corpo.setor).toEqual({ codigo: 1, nome: 'Loja', filial: 1 });
	});

	test('estoque que mudou desde a prévia: 409 da rotina e sem auditoria', async () => {
		corretor.preparar.mockRejectedValue(new ErroEstoque(409, 'O estoque do setor mudou desde a verificação das diferenças. Verifique de novo antes de corrigir.'));
		const res = resposta();
		await controller.criar({ body: { tipo: 'E', setor: 1, conferencia: 'antiga' } }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/mudou/);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});

	test('correção gravada: 201, conferência repassada e auditoria registrada', async () => {
		corretor.preparar.mockResolvedValue({ segundoPlano: false, comDif: [linha()] });
		corretor.abrir.mockResolvedValue({ concluido: false, codigo: 77 });
		corretor.processar.mockResolvedValue({ linhas: [linha({ muda_saldo: true, gera_movimento: false, controla_lote: 'S' })], movimentos: 0 });
		const req = { body: { tipo: 'M', setor: 1, produtos: [10], observacao: ' Inventário ', conferencia: 'abc' }, userId: 1 };
		const res = resposta();
		await controller.criar(req, res);
		expect(res.statusCode).toBe(201);
		expect(notificacao.criar).not.toHaveBeenCalled();
		expect(corretor.preparar).toHaveBeenCalledWith(expect.objectContaining({ tipo: 'M', observacao: 'Inventário', conferencia: 'abc', produtos: [10] }));
		expect(res.corpo).toMatchObject({ codigo: 77, tipo: 'M' });
		expect(res.corpo.message).toMatch(/1 saldo\(s\) do setor ajustado/);
		expect(res.corpo.avisos[0]).toMatch(/lote/);
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({
			tabela: 'corretor_estoque', registroId: 77, acao: 'I',
			depois: expect.objectContaining({ tipo: 'Considerar a movimentação', setor: '1 - Loja', produtos: '10', saldos: 1 }),
		}));
	});

	test('sem diferenças: 201 com o corretor Z, sem processar', async () => {
		corretor.preparar.mockResolvedValue({ segundoPlano: false, comDif: [] });
		corretor.abrir.mockResolvedValue({ concluido: true, codigo: 80, tipo: 'Z', linhas: [] });
		const res = resposta();
		await controller.criar({ body: { tipo: 'E', setor: 1 }, userId: 1 }, res);
		expect(res.statusCode).toBe(201);
		expect(res.corpo.message).toMatch(/Não há diferenças: o corretor 80/);
		expect(corretor.processar).not.toHaveBeenCalled();
	});

	test('acima do limite na hora: 202 com o corretor aberto e o sino avisa ao terminar', async () => {
		const comDif = Array.from({ length: corretor.LIMITE_NA_HORA + 1 }, (_, i) => linha({ produto: i + 1 }));
		corretor.preparar.mockResolvedValue({ segundoPlano: true, comDif });
		corretor.abrir.mockResolvedValue({ concluido: false, codigo: 78 });
		corretor.processar.mockResolvedValue({ linhas: comDif, movimentos: comDif.length });
		const req = { body: { tipo: 'E', setor: 1, conferencia: 'abc' }, userId: 4 };
		const res = resposta();
		await controller.criar(req, res);
		expect(res.statusCode).toBe(202);
		expect(res.corpo).toMatchObject({ codigo: 78, segundo_plano: true, notificacao: 9 });
		expect(res.corpo.message).toMatch(/5\.001 produtos com diferença: a correção nº 78 foi para segundo plano/);
		expect(notificacao.criar).toHaveBeenCalledWith(4, expect.objectContaining({ situacao: 'P', link: 'purchase/stock_corrector/view/78', registroId: 78 }));
		await new Promise((r) => setImmediate(r));
		await new Promise((r) => setImmediate(r));
		expect(corretor.processar).toHaveBeenCalledWith(expect.objectContaining({ segundoPlano: true }), 78);
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ registroId: 78, depois: expect.objectContaining({ produtos_corrigidos: 5001 }) }));
		expect(notificacao.concluir).toHaveBeenCalledWith(9, expect.objectContaining({ situacao: 'C', mensagem: expect.stringMatching(/Correção concluída: corretor 78, 5\.001 produto/) }));
	});

	test('segundo plano com erro: notificação de erro e sem auditoria', async () => {
		const comDif = Array.from({ length: corretor.LIMITE_NA_HORA + 1 }, (_, i) => linha({ produto: i + 1 }));
		corretor.preparar.mockResolvedValue({ segundoPlano: true, comDif });
		corretor.abrir.mockResolvedValue({ concluido: false, codigo: 79 });
		corretor.processar.mockRejectedValue(new ErroEstoque(409, 'O estoque do setor mudou desde a verificação das diferenças.'));
		const res = resposta();
		await controller.criar({ body: { tipo: 'E', setor: 1 }, userId: 4 }, res);
		expect(res.statusCode).toBe(202);
		await new Promise((r) => setImmediate(r));
		await new Promise((r) => setImmediate(r));
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(notificacao.concluir).toHaveBeenCalledWith(9, expect.objectContaining({ situacao: 'E', mensagem: expect.stringMatching(/mudou.*Nada foi gravado/) }));
	});

	test('limites: até 5.000 na hora e até 50.000 por correção', () => {
		expect(corretor.LIMITE_NA_HORA).toBe(5000);
		expect(corretor.LIMITE).toBe(50000);
	});

	test('correção de setor de empresa não liberada não aparece: 404', async () => {
		filiais.condicao.mockImplementation(async () => ' AND s.FILIAL IN (1)');
		principal.query.mockImplementation(async (sql) => {
			if (/WHERE c\.CODIGO = :codigo AND s\.FILIAL IN \(1\)/.test(sql.replace(/\s+/g, ' '))) return [];
			throw new Error('consulta inesperada');
		});
		const res = resposta();
		await controller.detalhe({ params: { codigo: '5' } }, res);
		expect(res.statusCode).toBe(404);
	});
});
