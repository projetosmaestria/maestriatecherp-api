/*
 * Editora: contratos (017/019), direitos autorais (475 e 476), relatórios gerenciais (017.08 e 017.64) e parâmetros
 * gerais (460.01). Permissões de cada rota e as contas e regras dos serviços, sem banco (dados fictícios).
 * Rodar: npx jest test/editora/contratos_direitos
 */
const mockBanco = { respostas: [], chamadas: [] };
const mockConsultar = async (sql, r) => {
	mockBanco.chamadas.push({ sql, r });
	const achada = mockBanco.respostas.find(([padrao]) => padrao.test(sql));
	return achada ? (typeof achada[1] === 'function' ? achada[1](r) : achada[1]) : [];
};
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, m, detalhes) { super(m); this.status = status; this.detalhes = detalhes; } }
	return {
		ErroBaixa, FIN: () => 'fin', consultar: jest.fn(mockConsultar), executar: jest.fn(async (sql, r) => { mockBanco.chamadas.push({ sql, r }); return [0, 1]; }), inserir: jest.fn(async (sql, r) => { mockBanco.chamadas.push({ sql, r }); return 77; }),
		emTransacao: jest.fn((t, rotina) => rotina({})), agora: () => ({ data: '2026-12-22', hora: '10:00:00' }), r2: (v) => Math.round((Number(v) || 0) * 100) / 100, ascii: (t) => t,
		competencia: (d) => `${d.slice(5, 7)}/${d.slice(0, 4)}`, dataValida: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : ''), moeda: String,
	};
});
jest.mock('../../databases/sq_financeiro', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', chave: () => 'x' }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`), permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1) }));
jest.mock('../../services/estoque/movimento', () => ({}));
jest.mock('../../services/vendas/faturar_pedido', () => { class ErroFaturar extends Error {} return { ErroFaturar, previa: jest.fn(), faturar: jest.fn(async () => ({ nota: 900, numero: 12, serie: { nome: 'NF' } })) }; });
jest.mock('../../controllers/vendas/pedido_venda', () => {
	const p = (codigo) => ({ codigo, nome: codigo, caminho: 'Permissões de Acesso' });
	return { interno: {
		PERMISSAO: { consultar_contratos: p('017.01'), consultar_contratos_finalizados: p('019.01'), outros_orcamentos: p('017.13'), outros_pedidos: p('019.09'), aprovar: p('017.11') },
		paraLatin1: (t) => t, agora: () => ({ data: '2026-12-22', hora: '10:00:00' }), gravarObservacao: jest.fn(async () => {}),
	} };
});

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const faturarPedido = require('../../services/vendas/faturar_pedido');
const contratos = require('../../controllers/editora/contratos');
const apuracao = require('../../controllers/editora/apuracao_direitos');
const comissao = require('../../controllers/editora/comissao_direitos');
const relatorios = require('../../controllers/editora/relatorios');
const parametros = require('../../controllers/editora/parametros');
const regras = require('../../services/editora/direitos_autorais/regras');
const calculo = require('../../services/editora/direitos_autorais/comissao_calculo');
const faturamento = require('../../services/editora/contratos/faturamento');
const relContratos = require('../../services/editora/relatorios/contratos');
const exportacao = require('../../services/editora/relatorios/exportacao');

const quando = (padrao, resposta) => mockBanco.respostas.unshift([padrao, resposta]);
async function chamar(acao, extra = {}) {
	const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
	await acao({ userId: 9, supervisor: 'N', query: {}, body: {}, ...extra, params: { id: '92', ids: '3', lote: '2', empresa: '1', periodico: '1', sequencia: '1', ...extra.params } }, res);
	return res;
}
/** Só estas permissões. */
const permitir = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
const CONTRATO = { codigo: 92, empresa: 1, situacao: 'FP', da_editora: 1, cliente_nome: 'Cliente Teste' };
const comContrato = (mudancas = {}) => quando(/AS separacao, a\.OBSERVACOES/, [{ ...CONTRATO, ...mudancas }]);
const item = (sequencia, produto, faturada = 0) => ({ sequencia, produto, nome: `Edição ${produto}`, periodico: 1, quantidade: 1, unitario: 20, faturada, quantidade_edicoes: 3, tipo: 'A' });

beforeEach(() => {
	Object.assign(mockBanco, { respostas: [[/information_schema\.COLUMNS WHERE TABLE_SCHEMA = :schema AND TABLE_NAME = 'pro_orca'/, [{ nome: 'ORCAMENTO' }, { nome: 'UNITARIO' }, { nome: 'PRODUTO' }]], [/information_schema/i, [{ n: 1, qtd: 1 }]], [/COUNT\(\*\) AS total/, [{ total: 0 }]]], chamadas: [] });
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
	jest.spyOn(console, 'error').mockImplementation((...a) => process.env.VER && process.stderr.write(a.map((x) => x.stack || x).join(' ') + '\n'));
});
afterEach(() => console.error.mockRestore());

describe('permissões', () => {
	test.each([
		['GET /contratos', contratos.index, '017.01'], ['GET /contratos/filtros', contratos.filtros, '017.01'], ['GET /contratos/:id', contratos.read, '017.01'], ['POST autorizar', contratos.autorizar, '017.11'],
		['GET faturar', contratos.previaFaturar, '019.16'], ['POST faturar', contratos.faturar, '019.16'],
		['GET /apuracao_direitos', apuracao.index, '475.01'], ['GET apuracao filtros', apuracao.filtros, '475.01'], ['GET apuracao previa', apuracao.previa, '475.02'], ['GET apuracao :id', apuracao.read, '475.01'],
		['POST apuracao', apuracao.create, '475.02'], ['POST refazer', apuracao.refazer, '475.03'], ['DELETE apuracao', apuracao.delete, '475.04'], ['GET duplicadas', apuracao.duplicadas, '475.01'],
		['DELETE duplicadas', apuracao.removerDuplicadas, '475.04'], ['GET apuracao relatorio', apuracao.relatorio, '475.05'],
		['GET /comissao_direitos', comissao.index, '476.01'], ['GET comissao filtros', comissao.filtros, '476.01'], ['GET comissao previa', comissao.previa, '476.02'], ['GET comissao :id', comissao.read, '476.01'],
		['POST comissao', comissao.create, '476.02'], ['DELETE comissao', comissao.delete, '476.04'], ['GET lote', comissao.lote, '476.01'], ['POST finalizar', comissao.finalizar, '476.06'], ['POST estornar', comissao.estornar, '476.04'],
		['DELETE lote', comissao.excluirLote, '476.04'], ['GET comissao relatorio', comissao.relatorio, '476.05'],
		['GET /relatorio_contratos', relatorios.contratos, '017.08'], ['GET relatorio opcoes', relatorios.contratosOpcoes, '017.08'], ['GET /exportar_contratos', relatorios.exportar, '017.64'], ['GET exportar opcoes', relatorios.exportarOpcoes, '017.64'],
		['GET /parametros', parametros.opcoes, '460.01'], ['GET parametros :empresa', parametros.read, '460.01'], ['PUT parametros', parametros.update, '460.01'],
	])('%s responde 403 com o código e o caminho, sem tocar no banco', async (rota, acao, codigo) => {
		permitir();
		const res = await chamar(acao);
		expect(res.statusCode).toBe(403);
		expect(res.body.permissao).toBe(codigo);
		expect(res.body.message).toMatch(new RegExp(`Permissões de Acesso.*${codigo.replace('.', '\\.')}`));
		expect(mockBanco.chamadas).toHaveLength(0);
	});

	test('ação de contrato sem poder consultar contratos também é recusada', async () => {
		permitir('019.16', '017.11');
		for (const acao of [contratos.faturar, contratos.autorizar]) expect((await chamar(acao)).statusCode).toBe(403);
	});

	test('a lista separa as fases: em aberto de todos, finalizados só os do usuário', async () => {
		permitir('017.01', '017.13', '019.01');
		await chamar(contratos.index);
		const { sql } = mockBanco.chamadas.find((c) => /COUNT\(\*\)/.test(c.sql) && /cad_orca a/.test(c.sql));
		expect(sql).toMatch(/\(NOT \(a\.SITUACAO IN \(.*?'1900-01-01'\)\)\) OR \(\(a\.SITUACAO IN/);
		expect(sql.match(/a\.VENDEDOR = 9/g)).toHaveLength(1);
		expect(sql).toMatch(/a\.FILIAL IN \(1\)/);
	});

	test('empresa não liberada não é apurada nem comissionada', async () => {
		for (const acao of [apuracao.previa, comissao.previa]) expect((await chamar(acao, { query: { empresa: '2', inicio: '2026-01-01', fim: '2026-01-31' } })).statusCode).toBe(403);
		for (const acao of [apuracao.create, comissao.create]) expect((await chamar(acao, { body: { empresa: 2 } })).statusCode).toBe(403);
	});

	test('relatórios: sem 019.26 vão só os contratos do usuário', async () => {
		permitir('017.08');
		await chamar(relatorios.contratos, { query: { modelo: 'ANALITICO' } });
		expect(mockBanco.chamadas.some((c) => /a\.VENDEDOR = :proprio/.test(c.sql) && c.r.proprio === 9)).toBe(true);
	});
});

describe('base e comissão de direitos autorais', () => {
	const linha = { valor_produto: 300, valor_desconto: 30, valor_icms: 54, comissao_vendedor: 60, parcelas: 3, produtos_nota: 2, autor_id: 5 };
	test('sem nada a considerar, a base é o produto dividido pelas parcelas', () => expect(regras.basePorParcela(linha).base).toBe(100));
	test('desconto, ICMS e comissão do vendedor saem proporcionais à parcela', () => {
		expect(regras.basePorParcela({ ...linha, considera_comissao: 'S', considera_descontos: 'S', considera_impostos: 'S' })).toEqual({ base: 62, comissao_vendedor: 10, desconto: 10, icms: 18 });
	});
	test('base zerada ou negativa e item sem autor não são gravados', () => {
		expect(regras.linhasApuradas([{ ...linha, valor_produto: 10, considera_descontos: 'S' }, { ...linha, autor_id: 0 }, linha])).toHaveLength(1);
	});
	test('comissão: vendas menos despesas, vezes o percentual, menos as retenções', () => {
		expect(regras.calcularComissao({ vendas: 1200, despesas: 200, percentual: 10 })).toEqual({ saldo: 1000, comissao: 100, irrf: 1.5, pis: 0.65, cofins: 3, csll: 1, pagar: 93.85 });
		expect(regras.calcularComissao({ vendas: 100, despesas: 200, percentual: 10 })).toMatchObject({ saldo: -100, comissao: 0, pagar: 0 });
	});
	test('percentuais diferentes do mesmo autor e produto formam comissões separadas', () => {
		const i = (perc_comis, valor_base) => ({ produto_id: 1, autor_id: 2, perc_comis, valor_base });
		expect(regras.agrupar([i(10, 50), i(8, 20), i(10, 30)]).map((g) => [g.percentual, g.vendas])).toEqual([[10, 80], [8, 20]]);
	});
	test('documento do título cabe em 20 caracteres', () => {
		expect(regras.documento({ produto_id: 183, autor_id: 32, lote: 2, inicio: '2026-10-23' })).toBe('DA183/032/002/102026');
		expect(regras.documento({ produto_id: 18345, autor_id: 3201, lote: 200, inicio: '2026-10-23' }).length).toBeLessThanOrEqual(20);
	});
	test('item repetido ou já comissionado não é pago duas vezes', () => {
		const { validos, repetidos } = calculo.separarRepetidos([{ id: 1, chave: 'a' }, { id: 2, chave: 'a' }, { id: 3, chave: 'b', ja_comissionado: 1 }]);
		expect([validos.map((x) => x.id), repetidos.map((x) => x.id)]).toEqual([[1], [2, 3]]);
	});
	test('despesa do projeto é descontada uma vez, mesmo com dois percentuais', async () => {
		const i = (id, perc_comis, valor_base) => ({ id, projeto_id: 7, atividade_id: 0, produto_id: 1, autor_id: 2, perc_comis, valor_base, chave: String(id) });
		quando(/direitosautorais_apurados a/, [i(1, 10, 100), i(2, 5, 300)]);
		quando(/FROM fin\.ct_pagar p/, [{ codigo: 9, valor: 150 }]);
		const { comissoes } = await calculo.calcular(calculo.validarFiltros({ empresa: 1, fim: '2026-12-31' }));
		expect(comissoes.map((x) => [x.despesas, x.comissao])).toEqual([[100, 0], [50, 12.5]]);
	});
	test('lote gravado com total diferente do conferido é recusado', async () => {
		quando(/direitosautorais_apurados a/, [{ id: 1, projeto_id: 0, atividade_id: 0, produto_id: 1, autor_id: 2, perc_comis: 10, valor_base: 100, chave: '1' }]);
		quando(/SELECT 1 AS n FROM/, [{ n: 1 }]);
		const corpo = { empresa: 1, fim: '2026-12-31', vencimento: '2027-01-10', plano: 1, tipo_pagamento: 1, centro_custo: 1 };
		const res = await chamar(comissao.create, { body: { ...corpo, total: 50 } });
		expect(res.statusCode).toBe(409);
		expect(mockBanco.chamadas.some((c) => /INSERT INTO/.test(c.sql))).toBe(false);
		expect(auditoria.registrar).not.toHaveBeenCalled();
	});
});

describe('apuração', () => {
	test('com comissão gerada não é excluída, e nada sai', async () => {
		quando(/FROM principal\.direitosautorais_ordem o/, [{ codigo: 3, descricao: 'Novembro', itens: 5, pendentes: 2 }]);
		const res = await chamar(apuracao.delete);
		expect(res.statusCode).toBe(409);
		expect(res.body.message).toMatch(/3 - Novembro/);
		expect(mockBanco.chamadas.some((c) => /DELETE/.test(c.sql))).toBe(false);
	});
	test('período é obrigatório e em ordem', async () => {
		expect((await chamar(apuracao.previa, { query: { empresa: '1' } })).body.erros).toHaveLength(2);
		expect((await chamar(apuracao.previa, { query: { empresa: '1', inicio: '2026-02-01', fim: '2026-01-01' } })).body.message).toMatch(/maior que a final/);
	});
});

describe('autorizar e faturar', () => {
	test('autorizar exige contrato em aberto e com parcelas', async () => {
		comContrato({ situacao: 'AI' });
		expect((await chamar(contratos.autorizar)).statusCode).toBe(409);
		comContrato({ situacao: 'EA' });
		quando(/COUNT\(\*\) AS n FROM principal\.par_orca/, [{ n: 0 }]);
		expect((await chamar(contratos.autorizar)).statusCode).toBe(422);
		quando(/COUNT\(\*\) AS n FROM principal\.par_orca/, [{ n: 3 }]);
		expect((await chamar(contratos.autorizar)).statusCode).toBe(200);
		expect(mockBanco.chamadas.some((c) => /SET SITUACAO = 'AI'/.test(c.sql))).toBe(true);
	});
	test('contrato sem assinatura segue pela ordem de faturamento', async () => {
		comContrato({ da_editora: 0 });
		expect((await chamar(contratos.faturar)).body.message).toMatch(/Ordem de faturamento/);
	});
	test('envio, reenvio e troca de edições não existem na API', () => {
		expect(Object.keys(contratos).sort()).toEqual(['autorizar', 'faturar', 'filtros', 'index', 'previaFaturar', 'read']);
	});
});

describe('relatórios', () => {
	test('filtros viram parâmetros, nunca texto no SQL', () => {
		const f = relContratos.montarFiltro({ cliente: '7', situacoes: "AI,X' OR 1=1", status: '3,a', cadastro_inicio: '2026-01-01' }, { restricao: ' AND a.FILIAL IN (1)' });
		expect(f.repl).toMatchObject({ cliente: 7, situacoes: ['AI'], status: [3], cadastro_de: '2026-01-01' });
		expect(f.where).not.toMatch(/OR 1=1/);
	});
	test('exportação com periódico não traz as notas de serviço', () => {
		expect(exportacao.montar({ periodico: 1 }, {}).sql).not.toMatch(/NOTA DE SERVICO/);
		expect(exportacao.montar({}, {}).sql).toMatch(/NOTA DE SERVICO/);
	});
});
