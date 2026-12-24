/*
 * Nota de saída manual (etapa 2 do faturamento de saída), sem banco: regras puras, conferência (422 com a lista, 403
 * com a permissão que falta, 404 de empresa/nota não liberada), gravação (número pela série, 409 repetido, auditoria,
 * devolução com a origem DEVOLVIDA, fornecedor com contas a pagar e rateio, exportação com dados_exportacao e drawback,
 * crédito do fornecedor pela transação) e a prévia.
 * Rodar: npx jest test/vendas/nota_saida
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mock = {
	tr: null, serie: null, empresa: null, par: null, dest: null, forma: null, produtos: null, notas: null,
	negadas: new Set(), filialLiberada: true, filiaisNegadas: new Set(), sql: [], origens: null, cfops: null,
};
const base = () => {
	mock.tr = { CODIGO: 5, NOME: 'VENDA', ENT_SAI: 'S', TIPO: 'V', ATIVA: 'S', CLI_FOR: 'C', PRODUTOS: 'S', SERVICOS: 'S', MOV_ESTOQUE: 'SSSSSSSSSS', GERA_FINANCEIRO: 'S', GERA_CREDITO: 'NAO_GERAR', INTEGRACAO: 'S', CENTRO_CUSTO: 10, SETOR: 1, TOTAL_NF: 'T', TRANSMITE_SEFAZ_AUTOMATICAMENTE: 'S' };
	mock.serie = { CODIGO: 2, NOME: 'NF', FILIAL: 1, MODELO: '55', NUM_AUTO: '0', ULT_NF: 100 };
	mock.empresa = { FILIAL: 1, COBRANCA_FRETE: 1 };
	mock.par = {};
	mock.dest = { C: { tipo: 'C', codigo: 1200, nome: 'CLIENTE TESTE', ativo: true, estado: 'PR', vendedor: 3, forma: 0, tipoRecebimento: 4, tabela: 0 }, F: { tipo: 'F', codigo: 77, nome: 'FORNECEDOR TESTE', ativo: true, estado: 'SP' } };
	mock.forma = { CODIGO: 3, DESCRICAO: '30/60', NUM_PARCELAS: 2, INTERVALO: 30, DIAS_ENTRADA: 30, ATIVO: 'S' };
	mock.produtos = new Map([[50, { CODIGO: 50, DESCRICAO: 'PARAFUSO', TIPO: 0, ATIVO: 'S', CUSTO_MEDIO: 2, CONTR_LOTE_SERIE: 'N' }]]);
	mock.notas = new Map();
	mock.negadas = new Set();
	mock.filialLiberada = true;
	mock.filiaisNegadas = new Set();
	mock.sql = [];
	mock.origens = null;
	mock.cfops = null;
};
base();

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), transaction: jest.fn(async (fn) => fn({ id: 'tx' })), define: jest.fn(() => ({})) }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, m, d) { super(m); this.status = status; this.detalhes = d; } }
	return {
		PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro', ErroBaixa,
		consultar: jest.fn(async (sql) => {
			mock.sql.push(sql);
			if (/FROM teste_principal\.cad_nf WHERE CODIGO = :chave/.test(sql)) return [{ VALOR_FRETE: 0, VALOR_SEGURO: 0, VALOR_OUTRAS_DESPESAS: 0 }];
			if (/SELECT ITEM, CFOP FROM/.test(sql)) return mock.cfops || [{ ITEM: 1, CFOP: '7.101' }];
			return [];
		}),
		executar: jest.fn(async (sql) => { mock.sql.push(sql); return 1; }),
		inserir: jest.fn(async () => 1),
	};
});
jest.mock('../../services/vendas/nota_saida/dados', () => ({
	transacao: jest.fn(async () => mock.tr), serie: jest.fn(async () => mock.serie), empresa: jest.fn(async () => mock.empresa),
	parametros: jest.fn(async () => mock.par), destinatario: jest.fn(async (t, c) => (mock.dest[t] && (t === 'F' || mock.dest[t].codigo === c) ? { ...mock.dest[t], codigo: c } : null)),
	forma: jest.fn(async (c) => (c ? mock.forma : null)), produtos: jest.fn(async () => mock.produtos), servicos: jest.fn(async () => new Map()),
	notas: jest.fn(async () => mock.notas), moeda: jest.fn(async () => ({ ID: 2 })), plano: jest.fn(async () => ({ CODIGO: 10, NOME: 'VENDAS', ATIVO: 'S' })),
}));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (codigo) => !mock.negadas.has(codigo)), verificarDecodificarPk: (v) => v, ehSupervisor: () => false }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async (req, f) => mock.filialLiberada && !mock.filiaisNegadas.has(Number(f))), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/fiscal/tributacao/transacao_venda', () => ({ liberadasAoVendedor: jest.fn(async () => null) }));
jest.mock('../../services/estoque/unidades', () => ({
	casasQuantidade: () => 7, conferirQuantidade: () => null,
	doProdutos: jest.fn(async (db, ids) => new Map(ids.map((p) => [p, [{ id: 11, item: 1, sigla: 'UN', fator_qtde: 1, fator_val: 1, fracionavel: 'S' }]]))),
}));
jest.mock('../../services/estoque/lotes', () => ({ conferirDistribuicao: jest.fn(() => []) }));
jest.mock('../../services/estoque/balanco', () => ({ conferirItens: jest.fn(async () => []) }));
jest.mock('../../services/precos', () => ({ bloqueio: { transacaoConfere: () => false, conferir: jest.fn(async () => []) } }));
jest.mock('../../services/precos/venda', () => ({ carregar: jest.fn(async () => ({ produto: () => ({ sem_preco: false, minimo_unitario: 0, preco_tabela: 0 }) })) }));
jest.mock('../../services/fiscal/tributacao/devolucao', () => ({ carregarOrigens: jest.fn(async (ctx, itens) => mock.origens || itens.map(() => ({ origem: null }))) }));
jest.mock('../../services/vendas/composicao_despesa', () => ({ paraNota: jest.fn(async () => ({ erros: [], dados: null })), gravarNaNota: jest.fn() }));
jest.mock('../../services/financeiro/nota_nucleo', () => {
	class ErroNumeracao extends Error { constructor(m, status = 422) { super(m); this.status = status; } }
	return {
		ErroNumeracao, hojeLocal: () => ({ data: '2026-12-05', hora: '10:00:00', competencia: '12/2026' }),
		regraNumero: jest.requireActual('../../services/financeiro/nota_nucleo').regraNumero,
		numeroDaSerie: jest.fn(async () => ({ numero: 101 })), gravarItem: jest.fn(async () => ({ avisos: [] })),
	};
});
jest.mock('../../services/fiscal/tributacao/nota', () => {
	const real = jest.requireActual('../../services/fiscal/tributacao/nota');
	return { ...real, gravarTributos: jest.fn(async () => ({ total: 100, avisos: [] })) };
});
jest.mock('../../services/fiscal/tributacao', () => {
	class ErroCalculo extends Error { constructor(m, status = 422, detalhes = []) { super(m); this.status = status; this.detalhes = detalhes; } }
	return { ErroCalculo, calcular: jest.fn(async () => ({ total: { total: 100 }, produtos: { itens: [{ cfop: { cfop: '5102' }, icms: { valor: 12 } }], totais: { icms: 12 } }, avisos: [] })) };
});
jest.mock('../../models/financeiro/faturamentos', () => ({ create: jest.fn(async () => ({ codigo: 555 })) }));
jest.mock('../../models/compra/produto', () => ({ findAll: jest.fn(async () => [{ codigo: 50, tipo: 0 }]) }));
jest.mock('../../models/geral/transacoes', () => ({ findOne: jest.fn(async () => ({ codigo: 5, ent_sai: 'S', mov_estoque: 'SSSSSSSSSS' })) }));
jest.mock('../../services/financeiro/agrupamento', () => ({ comTrava: jest.fn(async (t, fn) => fn()) }));
jest.mock('../../services/financeiro/rateio', () => ({ salvar: jest.fn(async () => ({ log: { tabela: 'ct_rateio' } })) }));
jest.mock('../../services/financeiro/teto_gastos', () => {
	class ErroTetoGastos extends Error { constructor(b) { super(b.join(' ')); this.bloqueios = b; this.status = 403; } }
	return { ErroTetoGastos, exigir: jest.fn(async () => {}) };
});
jest.mock('../../services/financeiro/baixa/credito', () => ({ lancar: jest.fn(async () => 1) }));
jest.mock('../../services/financeiro/baixa/credito_fornecedor', () => ({ lancar: jest.fn(async () => 1) }));
jest.mock('../../services/financeiro/faturamento_entrada', () => ({ gravarParcelas: jest.fn(async ({ dados }) => dados.parcelas.map((p, i) => ({ codigo: 800 + i, fornecedor: dados.codigoCliFor, parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, documento: 'NF-' }))) }));
jest.mock('../../services/vendas/nota_saida_nucleo', () => {
	class ErroCredito extends Error { constructor(c, pode, perm) { super('Venda bloqueada para este cliente.'); this.status = 409; this.erros = c.motivos; this.extra = { codigo: 'credito', motivos: c.motivos, pode_liberar: pode, permissao: pode ? null : perm }; } }
	return {
		ErroCredito, regras: jest.requireActual('../../services/vendas/nota_saida_nucleo/regras'),
		colunas: { atualizar: jest.fn(async () => 1), inserir: jest.fn(async () => 1) },
		gravarTitulosReceber: jest.fn(async (t, p) => p.parcelas.map((x, i) => ({ codigo: 700 + i, cliente: p.cliente, parcela: x.parcela, valor: x.valor, vencimento: x.vencimento }))),
		gravarVendedores: jest.fn(async () => []), conferirCredito: jest.fn(async () => null), avisosCredito: () => [],
		datasDeCompra: jest.fn(async () => {}), gerarComissoes: jest.fn(async () => ({ avisos: [], resultado: { notas: [] } })), registrarLogsComissoes: jest.fn(async () => {}),
	};
});

const regras = require('../../services/vendas/nota_saida/regras');
const notaSaida = require('../../services/vendas/nota_saida');
const nucleo = require('../../services/financeiro/nota_nucleo');
const nucleoSaida = require('../../services/vendas/nota_saida_nucleo');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const entrada = require('../../services/financeiro/faturamento_entrada');
const rateio = require('../../services/financeiro/rateio');
const tetoGastos = require('../../services/financeiro/teto_gastos');
const creditoFornecedor = require('../../services/financeiro/baixa/credito_fornecedor');
const tributacaoNota = require('../../services/fiscal/tributacao/nota');

const req = { userId: 3 };
const corpo = (extra = {}) => ({
	filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'C', codigo: 1200 }, forma_pagamento: 3,
	produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10 }], ...extra,
});
const erroDe = async (c) => {
	try { await notaSaida.gravar(c, { req }); } catch (e) { return e; }
	return null;
};

beforeEach(() => {
	base();
	jest.clearAllMocks();
});

describe('regras puras', () => {
	test('parcelas pela forma: dias da entrada e intervalo, centavos na última', () => {
		const p = regras.parcelasDaForma({ total: 100, forma: { NUM_PARCELAS: 3, INTERVALO: 30, DIAS_ENTRADA: 10 }, base: '2026-12-05', cobrancaFrete: 1 });
		expect(p.map((x) => x.vencimento)).toEqual(['2026-12-15', '2027-01-14', '2027-02-13']);
		expect(p.map((x) => x.valor)).toEqual([33.33, 33.33, 33.34]);
	});
	test('desconto geral rateado pelo bruto', () => {
		expect(regras.ratearDesconto(10, [30, 70])).toEqual([3, 7]);
		expect(regras.ratearDesconto(0, [30, 70])).toEqual([0, 0]);
	});
	test('transação que exige pedido e tipo fora do escopo', () => {
		expect(regras.conferirTransacao({ CODIGO: 1, NOME: 'X', ENT_SAI: 'S', TIPO: 'V', INTEGRACAO: 'O' })[0]).toMatch(/exige pedido/);
		expect(regras.conferirTransacao({ CODIGO: 1, NOME: 'X', ENT_SAI: 'S', TIPO: 'T' })[0]).toMatch(/transferência/);
	});
	test('transporte: transportadora obrigatória e volumes sem quantidade', () => {
		const n = regras.normalizar({ transporte: { frete: 'C', volumes: { especie: 'CAIXA' } } });
		const e = regras.conferirTransporte(n, { transportadorObrigatorio: true });
		expect(e.join(' ')).toMatch(/transportadora/);
		expect(e.join(' ')).toMatch(/quantidade de volumes/);
		expect(regras.normalizar({ transporte: { frete: 9 } }).frete).toBe('S');
	});
	test('drawback só nos CFOPs 7.127 e 7.211', () => {
		expect(regras.conferirDrawback([{ numero: 1, drawback: 'AC1', cfop: '7.127' }])).toEqual([]);
		expect(regras.conferirDrawback([{ numero: 1, drawback: 'AC1', cfop: '7.101' }])[0]).toMatch(/7\.127/);
	});
	test('vendedor inicial pelo parâmetro', () => {
		expect(regras.vendedorInicial({ parametro: 'L', vendedorCliente: 9, usuario: 3 })).toBe(3);
		expect(regras.vendedorInicial({ parametro: 'V', vendedorCliente: 9, usuario: 3 })).toBe(0);
		expect(regras.vendedorInicial({ parametro: 'C', vendedorCliente: 9, usuario: 3 })).toBe(9);
		expect(regras.vendedorInicial({ parametro: 'C', vendedorCliente: 0, usuario: 3 })).toBe(3);
	});
});

describe('gravação', () => {
	test('venda para cliente: número pela série, títulos da forma, comissões na transação e auditoria', async () => {
		const r = await notaSaida.gravar(corpo(), { req });
		expect(r).toMatchObject({ nota: 555, numero: 101, total: 100, transmitir_automatico: true, serie: { nome: 'NF', modelo: '55' } });
		expect(nucleo.numeroDaSerie).toHaveBeenCalledWith(expect.objectContaining({ serie: 2, cliFor: 'C', codigoCliFor: 1200 }), expect.anything());
		expect(nucleoSaida.gravarTitulosReceber.mock.calls[0][1].parcelas.map((p) => p.valor)).toEqual([50, 50]);
		expect(r.titulos).toHaveLength(2);
		expect(nucleoSaida.gerarComissoes).toHaveBeenCalledWith(expect.objectContaining({ notas: [555], transaction: expect.anything() }));
		expect(nucleoSaida.colunas.atualizar.mock.calls[0][3]).toMatchObject({ ERRO_GRAV: 'N', VALOR_FRETE: 0 });
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ tabela: 'cad_nf', registroId: 555, acao: 'I' }));
		expect(nucleo.gravarItem.mock.calls[0][0]).toMatchObject({ setor: 1, item: expect.objectContaining({ produtoId: 50, quantidade: 10 }) });
	});

	test('422 com todos os problemas de uma vez', async () => {
		mock.tr.ATIVA = 'N';
		mock.dest.C.estado = 'EX';
		const e = await erroDe(corpo({ produtos: [{ produto: 50, quantidade: 0, valor_unitario: 10 }, { produto: 99, quantidade: 1, valor_unitario: 1 }] }));
		expect(e.status).toBe(422);
		const t = e.erros.join(' | ');
		expect(t).toMatch(/inativa/);
		expect(t).toMatch(/maior que zero/);
		expect(t).toMatch(/99 não existe/);
		expect(t).toMatch(/local de embarque/);
		expect(Faturamento().create).not.toHaveBeenCalled();
	});

	test('transação que exige pedido: 422', async () => {
		mock.tr.INTEGRACAO = 'O';
		const e = await erroDe(corpo());
		expect(e.status).toBe(422);
		expect(e.erros.join(' ')).toMatch(/fature pelos pedidos de venda.*marque os pedidos do cliente na grid e use Faturar/);
	});

	test('403 com a permissão que falta (tributos digitados sem 033.19)', async () => {
		mock.negadas.add('033.19');
		const e = await erroDe(corpo({ produtos: [{ produto: 50, quantidade: 1, valor_unitario: 10, tributos: { cst: '000', aliquota_icms: 18 } }] }));
		expect(e.status).toBe(403);
		expect(e.extra.permissao.codigo).toBe('033.19');
	});

	test('403 ao trocar a data de emissão sem 031.07 e ao trocar o vendedor sem 031.03', async () => {
		mock.negadas = new Set(['031.07', '031.03']);
		let e = await erroDe(corpo({ data_emissao: '2026-12-01' }));
		expect(e.extra.permissao.codigo).toBe('031.07');
		e = await erroDe(corpo({ vendedores: [8] }));
		expect(e.extra.permissao.codigo).toBe('031.03');
	});

	test('409 número repetido na série', async () => {
		nucleo.numeroDaSerie.mockRejectedValueOnce(new nucleo.ErroNumeracao('Já existe um faturamento na série NF com o número 101.', 409));
		const e = await erroDe(corpo({ numero_nf: 101 }));
		expect(e.status).toBe(409);
		expect(e.message).toMatch(/Já existe/);
	});

	test('409 do bloqueio de venda; 031.08 libera', async () => {
		nucleoSaida.conferirCredito.mockRejectedValueOnce(new nucleoSaida.ErroCredito({ motivos: ['Títulos vencidos.'] }, false, { codigo: '031.08' }));
		const e = await erroDe(corpo());
		expect(e.status).toBe(409);
		expect(e.extra).toMatchObject({ codigo: 'credito', pode_liberar: false });
		nucleoSaida.conferirCredito.mockResolvedValueOnce({ bloqueado: true, liberado: true, motivos: [] });
		await notaSaida.gravar(corpo({ liberar_credito: true }), { req });
		expect(nucleoSaida.conferirCredito).toHaveBeenLastCalledWith(expect.objectContaining({ liberar: true, permissao: expect.objectContaining({ codigo: '031.08' }) }));
		expect(auditoria.registrar.mock.calls[0][1].descricao).toMatch(/liberado \(031\.08\)/);
	});

	test('404 de empresa não liberada e de nota referenciada de empresa não liberada', async () => {
		mock.filialLiberada = false;
		let e = await erroDe(corpo());
		expect(e.status).toBe(404);
		mock.filialLiberada = true;
		mock.filiaisNegadas.add(2);
		mock.notas = new Map([[900, { CODIGO: 900, FILIAL: 2, NUMERO_NF: 10, SERIE_NOME: 'NF', CANCELADA: 'N' }]]);
		e = await erroDe(corpo({ referenciadas: [900] }));
		expect(e.status).toBe(404);
	});

	test('devolução: origem obrigatória, saldo devolvível e origem marcada DEVOLVIDA', async () => {
		Object.assign(mock.tr, { TIPO: 'D', CLI_FOR: 'F', GERA_FINANCEIRO: 'N', GERA_CREDITO: 'CREDITO', NOME: 'DEVOLUCAO DE COMPRA' });
		const dev = { filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'F', codigo: 77 }, produtos: [{ produto: 50, quantidade: 4, valor_unitario: 10 }] };
		let e = await erroDe(dev);
		expect(e.erros.join(' ')).toMatch(/nota de origem/);

		mock.notas = new Map([[900, { CODIGO: 900, FILIAL: 1, NUMERO_NF: 10, SERIE_NOME: 'NF', CANCELADA: 'N', CLI_FOR: 'F', CODIGO_CLI_FOR: 77, ENT_SAI: 'E' }]]);
		mock.origens = [{ origem: { movimentoId: 1, item: 1, quantidade: 3, quantidadeBase: 3, fatorQtde: 1, devolvidaBase: 0 } }];
		e = await erroDe({ ...dev, nota_devolvida: 900 });
		expect(e.erros.join(' ')).toMatch(/saldo que ainda pode ser devolvido/);

		mock.origens = [{ origem: { movimentoId: 1, item: 1, quantidade: 10, quantidadeBase: 10, fatorQtde: 1, devolvidaBase: 2 } }];
		const r = await notaSaida.gravar({ ...dev, nota_devolvida: 900 }, { req });
		expect(r.nota).toBe(555);
		expect(mock.sql.some((s) => /UPDATE teste_principal\.cad_nf SET DEVOLVIDA = 'S'/.test(s))).toBe(true);
		expect(mock.sql.some((s) => /INSERT INTO teste_principal\.fatur_refer/.test(s))).toBe(true);
		expect(nucleoSaida.colunas.atualizar.mock.calls[0][3]).toMatchObject({ NF_DEVOLVIDA: 900 });
		expect(creditoFornecedor.lancar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ fornecedor: 77, tipo: 'C', valor: 100, historico: expect.stringMatching(/^Crédito referente ao Faturamento NF-000000101; Fornecedor: 77/) }));
		expect(nucleoSaida.gerarComissoes).not.toHaveBeenCalled();
	});

	test('fornecedor: contas a pagar como a entrada, com rateio (115.21) e teto de gastos', async () => {
		Object.assign(mock.tr, { TIPO: 'O', CLI_FOR: 'F' });
		const rateioLinhas = [{ plano: 10, valor: 60 }, { plano: 11, valor: 40 }];
		const r = await notaSaida.gravar({
			filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'F', codigo: 77 }, produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10 }],
			parcelas: [{ valor: 100, vencimento: '2027-01-05', rateio: rateioLinhas }],
		}, { req });
		expect(tetoGastos.exigir).toHaveBeenCalled();
		expect(entrada.gravarParcelas).toHaveBeenCalledWith(expect.objectContaining({ dados: expect.objectContaining({ codigoCliFor: 77, centroCusto: 10 }) }));
		expect(rateio.salvar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tipo: 'P', codigo: 800, linhas: rateioLinhas }));
		expect(r.titulos[0]).toMatchObject({ codigo: 800, fornecedor: 77 });
		expect(nucleoSaida.gravarTitulosReceber).not.toHaveBeenCalled();

		mock.negadas.add('115.21');
		const e = await erroDe({ filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'F', codigo: 77 }, produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10 }], parcelas: [{ valor: 100, vencimento: '2027-01-05', rateio: rateioLinhas }] });
		expect(e.extra.permissao.codigo).toBe('115.21');
	});

	test('soma das parcelas diferente do total: 422; vencimento da forma trocado sem 031.19: 403', async () => {
		let e = await erroDe(corpo({ parcelas: [{ valor: 50, vencimento: '2027-01-04' }, { valor: 40, vencimento: '2027-02-03' }] }));
		expect(e.status).toBe(422);
		expect(e.message).toMatch(/soma das parcelas/);
		mock.negadas.add('031.19');
		mock.negadas.add('031.12');
		e = await erroDe(corpo({ parcelas: [{ valor: 50, vencimento: '2027-01-10' }, { valor: 50, vencimento: '2027-02-03' }] }));
		expect(e.status).toBe(403);
		expect(e.extra.permissao.codigo).toBe('031.19');
	});

	test('crédito presumido: colunas no INSERT do item; código fora do leiaute é recusado', async () => {
		const produto = { produto: 50, quantidade: 10, valor_unitario: 10 };
		const colunas = () => nucleo.gravarItem.mock.calls[nucleo.gravarItem.mock.calls.length - 1][0].item.colunasSeExistirem;
		await notaSaida.gravar(corpo({ produtos: [{ ...produto, credito_presumido: { codigo: 'SC850048', percentual: 2, valor: 2 } }] }), { req });
		expect(colunas()).toEqual(expect.objectContaining({ CODIGO_CREDITO_PRESUMIDO: 'SC850048', PERCENTUAL_CREDITO_PRESUMIDO: 2, VALOR_CREDITO_PRESUMIDO: 2 }));
		await notaSaida.gravar(corpo({ produtos: [produto] }), { req });
		expect(colunas()).not.toHaveProperty('CODIGO_CREDITO_PRESUMIDO');
		const e = await erroDe(corpo({ produtos: [{ ...produto, credito_presumido: { codigo: 'SC85', percentual: 2, valor: 2 } }] }));
		expect(e.status).toBe(422);
		expect(e.erros).toEqual([expect.stringMatching(/8 ou 10 letras e números/)]);
	});

	test('exportação: dados_exportacao gravado e drawback fora do CFOP 7.127/7.211 recusado', async () => {
		mock.dest.C.estado = 'EX';
		const exp = corpo({ exportacao: { local_embarque: 'Porto de Paranaguá', uf_embarque: 'PR' } });
		const r = await notaSaida.gravar(exp, { req });
		expect(r.nota).toBe(555);
		expect(b.executar).toHaveBeenCalledWith(expect.stringMatching(/INSERT INTO teste_principal\.dados_exportacao/), expect.objectContaining({ nota: 555, uf: 'PR' }), expect.anything());

		mock.cfops = [{ ITEM: 1, CFOP: '7.101' }];
		const e = await erroDe({ ...exp, produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10, drawback: 'AC123' }] });
		expect(e.status).toBe(422);
		expect(e.erros[0]).toMatch(/drawback/);
		mock.cfops = [{ ITEM: 1, CFOP: '7.127' }];
		await notaSaida.gravar({ ...exp, produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10, drawback: 'AC123' }] }, { req });
		// Colunas do item vão no INSERT da rotina única de estoque (gravarItem), nunca num UPDATE em mvto_produtos
		const ultimo = nucleo.gravarItem.mock.calls[nucleo.gravarItem.mock.calls.length - 1][0];
		expect(ultimo.item.colunasSeExistirem).toEqual(expect.objectContaining({ CODIGO_DRAWBACK: 'AC123' }));
		expect(nucleoSaida.colunas.atualizar).not.toHaveBeenCalledWith(expect.anything(), expect.anything(), 'mvto_produtos', expect.anything(), expect.anything());
	});

	test('complementar: referenciada obrigatória, impostos digitados sem 033.19 e sem estoque', async () => {
		Object.assign(mock.tr, { TIPO: 'L', GERA_FINANCEIRO: 'N' });
		mock.negadas.add('033.19');
		let e = await erroDe(corpo({ produtos: [{ produto: 50, quantidade: 0, valor_unitario: 0, cfop: '5.949', tributos: { cst: '0900', aliquota_icms: 18 } }] }));
		expect(e.erros.join(' ')).toMatch(/nota referenciada/);
		mock.notas = new Map([[900, { CODIGO: 900, FILIAL: 1, NUMERO_NF: 10, SERIE_NOME: 'NF', CANCELADA: 'N' }]]);
		await notaSaida.gravar(corpo({ referenciadas: [900], produtos: [{ produto: 50, quantidade: 0, valor_unitario: 0, cfop: '5.949', tributos: { cst: '0900', aliquota_icms: 18 } }] }), { req });
		const chamada = nucleo.gravarItem.mock.calls[0][0];
		expect(chamada.transacao.mov_estoque).toBe('NNNNNNNNNN');
		expect(chamada.item.tributosDigitados).toBeTruthy();
		expect(tributacaoNota.gravarTributos).toHaveBeenCalledWith(555, expect.anything());
	});
});

describe('prévia', () => {
	test('mostra número, totais e parcelas sem gravar; lista o que falta', async () => {
		mock.negadas.add('031.07');
		const r = await notaSaida.previa(corpo({ data_emissao: '2026-12-01' }), { req });
		expect(r.numero).toMatchObject({ numero: 101 });
		expect(r.totais.total).toBe(100);
		expect(r.itens[0].cfop).toBe('5.102');
		expect(r.parcelas.map((p) => p.valor)).toEqual([50, 50]);
		expect(r.permissoes_faltando[0].codigo).toBe('031.07');
		expect(r.pode_gravar).toBe(false);
		expect(require('../../models/financeiro/faturamentos').create).not.toHaveBeenCalled();
	});
});

describe('produtos por grupo e histórico das parcelas', () => {
	const item = (grupos) => corpo({ produtos: [{ produto: 50, quantidade: 1, valor_unitario: 100, tributos: { grupos } }] });
	test('grupo digitado exige 033.19, não exige CFOP e vai para o cálculo e para a gravação', async () => {
		mock.empresa.REGIME_TRIBUT = 'N';
		const c = item({ ipi: { cst: '50', aliquota: 10 } });
		mock.negadas.add('033.19');
		expect((await notaSaida.previa(c, { req })).permissoes_faltando.map((p) => p.codigo)).toContain('033.19');
		mock.negadas.clear();
		const r = await notaSaida.previa(c, { req });
		expect(r.erros).toEqual([]);
		expect(require('../../services/fiscal/tributacao').calcular.mock.calls.pop()[0].produtos[0].tributos).toEqual({ grupos: { ipi: { cst: '50', aliquota: 10 } } });
		await notaSaida.gravar(c, { req });
		expect(tributacaoNota.gravarTributos.mock.calls.pop()[1].tributosProdutos.get(1)).toEqual({ grupos: { ipi: { cst: '50', aliquota: 10 } } });
	});
	test('grupo inválido e CST do regime normal no Simples entram na lista de problemas', async () => {
		mock.empresa.REGIME_TRIBUT = 'S';
		expect((await notaSaida.previa(item({ icms: { cst: '00' } }), { req })).erros.join()).toMatch(/regime normal/);
		expect((await notaSaida.previa(item({ origem: '9' }), { req })).erros.join()).toMatch(/origem da mercadoria inválida/);
	});
	test('histórico vai para o título de cada parcela da forma, sem exigir a 031.19', async () => {
		mock.negadas.add('031.19');
		await notaSaida.gravar(corpo({ observacoes: 'Obs da nota', historico_parcelas: { todas: 'Geral', 2: 'Segunda' } }), { req });
		const p = nucleoSaida.gravarTitulosReceber.mock.calls.pop()[1];
		expect(p.parcelas.map((x) => x.historico)).toEqual(['Geral', 'Segunda']);
		expect(p.historico).toBe('Obs da nota');
	});
});

describe('tributos digitados (item que não segue a regra fiscal)', () => {
	const item = (tributos, extra = {}) => corpo({ produtos: [{ produto: 50, quantidade: 1, valor_unitario: 10, tributos, ...extra }] });
	const errosDe = async (c) => (await notaSaida.previa(c, { req })).erros.join(' | ');

	test('Simples com CST do regime normal (090) e sem CFOP: recusa os dois', async () => {
		mock.empresa.REGIME_TRIBUT = 'S';
		const e = await errosDe(item({ cst: '090' }));
		expect(e).toMatch(/informe o CFOP/);
		expect(e).toMatch(/CST 090 é do regime normal.*CSOSN de 3 dígitos/);
		expect((await notaSaida.previa(item({ cst: '090' }), { req })).pode_gravar).toBe(false);
	});
	test('Simples com CSOSN (origem + 3 dígitos) e CFOP: sem erro de tributos', async () => {
		mock.empresa.REGIME_TRIBUT = 'S';
		const e = await errosDe(item({ cst: '0102' }, { cfop: '5.102' }));
		expect(e).not.toMatch(/CFOP|regime normal/);
	});
	test('empresa sem regime informado vale como Simples (como o cálculo de impostos)', async () => {
		delete mock.empresa.REGIME_TRIBUT;
		expect(await errosDe(item({ cst: '000' }, { cfop: '5.102' }))).toMatch(/CST 000 é do regime normal/);
	});
	test('regime normal aceita CST de 2 dígitos com a origem', async () => {
		mock.empresa.REGIME_TRIBUT = 'N';
		expect(await errosDe(item({ cst: '000', aliquota_icms: 18 }, { cfop: '5.102' }))).not.toMatch(/CFOP|regime normal/);
	});
	test('item pela regra fiscal (sem tributos) não é conferido por esta regra', async () => {
		mock.empresa.REGIME_TRIBUT = 'S';
		expect(await errosDe(corpo())).not.toMatch(/regime normal|informe o CFOP/);
	});
	test('conferirTributosDigitados (pura)', () => {
		const { conferirTributosDigitados } = require('../../services/vendas/nota_saida/conferencia');
		expect(conferirTributosDigitados({ rotulo: 'Item 1', cst: '0900', cfop: '5102', regime: 'SE' })).toEqual([]);
		expect(conferirTributosDigitados({ rotulo: 'Item 1', cst: '090', cfop: '', regime: 'S' })).toHaveLength(2);
		expect(conferirTributosDigitados({ rotulo: 'Item 1', cst: '090', cfop: '5.102', regime: 'N' })).toEqual([]);
	});
});

function Faturamento() { return require('../../models/financeiro/faturamentos'); }

describe('parcelas a receber sem tipo de recebimento', () => {
	const regrasSaida = require('../../services/vendas/nota_saida/regras');
	test('lista as parcelas sem tipo só quando gera contas a receber', () => {
		const parcelas = [{ parcela: 1, valor: 10, tipo: 3 }, { parcela: 2, valor: 10, tipo: 0 }];
		const r = regrasSaida.parcelasSemTipo(parcelas, true);
		expect(r).toHaveLength(1);
		expect(r[0]).toMatch(/Parcela 2 sem tipo de recebimento/);
		expect(regrasSaida.parcelasSemTipo(parcelas, false)).toEqual([]);
	});
});

describe('perfil do MaestriaTech PDV (Venda rápida)', () => {
	const pdvRegras = require('../../services/vendas/pdv/regras');
	const perfil = (extra = {}) => ({
		modelos: { 65: 'NFC-e', '01': 'não fiscal' }, rotuloModelos: 'de NFC-e (65) ou não fiscal', permissoes: pdvRegras.PERMISSOES_NOTA,
		liberadas: new Set(), entidade: 'Venda rápida (MaestriaTech PDV)', colunasCabecalho: { COD_CAIXA: 44, SIT_SEPAR: 'I' },
		colunasItem: (p) => ({ QTDE_SEPARADA: p.quantidade }),
		parcelas: async ({ total }) => [{ parcela: 1, valor: total, vencimento: '2026-12-05', tipo: 9, especie: 'dinheiro' }],
		...extra,
	});
	const corpoPdv = () => ({ filial: 1, transacao: 5, serie: 2, destinatario: { tipo: 'C', codigo: 1200 }, produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10 }] });

	test('aceita a série de NFC-e, grava caixa e separação, parcelas do pagamento e chama aoGravar na transação', async () => {
		mock.serie.MODELO = '65';
		const aoGravar = jest.fn(async (t, d) => ({ visto: d.nota }));
		const r = await notaSaida.gravar(corpoPdv(), { req, perfil: perfil(), aoGravar });
		expect(r).toMatchObject({ nota: 555, serie: { modelo: '65', tipo: 'NFC-e' }, extra: { visto: 555 } });
		expect(nucleoSaida.colunas.atualizar.mock.calls[0][3]).toMatchObject({ COD_CAIXA: 44, SIT_SEPAR: 'I' });
		expect(nucleo.gravarItem.mock.calls[0][0].item.colunasSeExistirem).toMatchObject({ QTDE_SEPARADA: 10 });
		expect(nucleoSaida.gravarTitulosReceber.mock.calls[0][1].parcelas).toEqual([{ parcela: 1, valor: 100, vencimento: '2026-12-05', tipo_recebimento: 9 }]);
		expect(aoGravar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ nota: 555, numero: 101, total: 100 }));
		expect(auditoria.registrar).toHaveBeenCalledWith(req, expect.objectContaining({ entidade: 'Venda rápida (MaestriaTech PDV)' }));
	});

	test('sem forma de pagamento não pede a 020.05: as parcelas vêm do pagamento', async () => {
		mock.serie.MODELO = '65';
		mock.negadas = new Set(['020.05', '031.11']);
		await expect(notaSaida.gravar(corpoPdv(), { req, perfil: perfil() })).resolves.toMatchObject({ nota: 555 });
	});

	test('a série de NF-e não serve para o PDV', async () => {
		const e = await (async () => { try { await notaSaida.gravar(corpoPdv(), { req, perfil: perfil() }); } catch (x) { return x; } return null; })();
		expect(e.status).toBe(422);
		expect(e.erros.join(' ')).toMatch(/NFC-e \(65\) ou não fiscal/);
	});

	test('vendedor trocado pede a 020.13 (não a 031.03) e a liberada pela senha do supervisor passa', async () => {
		mock.serie.MODELO = '65';
		mock.negadas = new Set(['020.13']);
		let e = null;
		try { await notaSaida.gravar({ ...corpoPdv(), vendedores: [8] }, { req, perfil: perfil() }); } catch (x) { e = x; }
		expect(e.status).toBe(403);
		expect(e.extra.permissao.codigo).toBe('020.13');
		// Liberada: a permissão passa e sobra só a conferência do cadastro (o vendedor 8 não existe no teste)
		e = null;
		try { await notaSaida.gravar({ ...corpoPdv(), vendedores: [8] }, { req, perfil: perfil({ liberadas: new Set(['020.13']) }) }); } catch (x) { e = x; }
		expect(e.status).toBe(422);
		expect(e.erros.join(' ')).toMatch(/vendedor 8 não existe/);
	});

	test('erro no aoGravar desfaz a nota (sobe o erro)', async () => {
		mock.serie.MODELO = '65';
		const aoGravar = jest.fn(async () => { throw new Error('falhou a baixa'); });
		await expect(notaSaida.gravar(corpoPdv(), { req, perfil: perfil(), aoGravar })).rejects.toThrow('falhou a baixa');
	});
});

describe('serviços: tributos digitados, CFOP, custo e dados da NFS-e', () => {
	const resultadoServicos = (iss = {}, cab = {}) => ({
		servicos: {
			itens: [{ considerado: true, iss: { valor: 5, retido: 0, itemListaServico: 0, ...iss } }],
			totais: { issCabecalho: { itemListaServico: 0, tributacaoMunicipioId: 0, situacaoIssLondrina: 'TP', ...cab } },
		},
	});
	const servico = (extra = {}) => ({ servico: 9, quantidade: 1, valor_unitario: 100, ...extra });
	const comServico = (extra = {}, corpoExtra = {}) => corpo({ produtos: [], servicos: [servico(extra)], ...corpoExtra });
	const doMovimento = () => nucleoSaida.colunas.inserir.mock.calls.find((c) => c[2] === 'mvto_servicos')[3];
	const cabecalhos = () => nucleoSaida.colunas.atualizar.mock.calls.filter((c) => c[2] === 'cad_nf').map((c) => c[3]);
	beforeEach(() => {
		mock.tr.TIPO_ITEM = undefined;
		const dados = require('../../services/vendas/nota_saida/dados');
		jest.spyOn(dados, 'servicos').mockResolvedValue(new Map([[9, { CODIGO: 9, DESCRICAO: 'INSTALACAO', CUSTO_MEDIO: 30, CODIGO_LISTA_SERVICO: 71, STATUS: 'A' }]]));
	});
	afterEach(() => jest.restoreAllMocks());

	test('grava CFOP e custo da linha e passa os tributos digitados por ITEM ao cálculo', async () => {
		const tributos = { iss: { aliquota: 5, reter: 'S' } };
		tributacaoNota.gravarTributos.mockResolvedValueOnce({ total: 100, avisos: [], resultado: resultadoServicos({ retido: 5, itemListaServico: 71 }, { itemListaServico: 71, tributacaoMunicipioId: 8 }) });
		await notaSaida.gravar(comServico({ cfop: '5933', custo_unitario: 12.5, tributos }, { subtrair_iss_retido: 'S' }), { req });
		expect(doMovimento()).toMatchObject({ CFOP: '5.933', CUSTO_MEDIO: 12.5, ULT_CUSTO: 12.5 });
		expect(tributacaoNota.gravarTributos.mock.calls[0][1].tributosServicos.get(1)).toEqual(tributos);
		expect(cabecalhos()[0]).toMatchObject({ SUBTR_ISSQN: 'S' });
		expect(cabecalhos()).toContainEqual(expect.objectContaining({ ITEM_SERVICO: 71, TRIBUTACAO_MUNICIPIO_ID: 8, RESP_RETENCAO_ISS: 'T' }));
	});

	test('sem regra de ISS: item da lista do cadastro do serviço, prestador responsável e ISS retido fora do total só se pedido', async () => {
		tributacaoNota.gravarTributos.mockResolvedValueOnce({ total: 100, avisos: [], resultado: resultadoServicos() });
		await notaSaida.gravar(comServico(), { req });
		expect(doMovimento()).toMatchObject({ CFOP: undefined, CUSTO_MEDIO: 30, ULT_CUSTO: undefined });
		expect(cabecalhos()[0]).toMatchObject({ SUBTR_ISSQN: 'N' });
		expect(cabecalhos()).toContainEqual(expect.objectContaining({ ITEM_SERVICO: 71, RESP_RETENCAO_ISS: 'P' }));
	});

	test('série de NFS-e sem a tributação do município: avisa', async () => {
		mock.serie.MODELO = '99';
		tributacaoNota.gravarTributos.mockResolvedValueOnce({ total: 100, avisos: [], resultado: resultadoServicos() });
		const r = await notaSaida.gravar(comServico(), { req });
		expect(r.avisos.join(' ')).toMatch(/tributação do município/);
	});

	test('403 sem 033.19 (tributos) e sem 031.15 (custo); TRANSF_IMPOSTOS dispensa a dos tributos', async () => {
		mock.negadas = new Set(['033.19', '031.15']);
		expect((await erroDe(comServico({ tributos: { iss: { aliquota: 5 } } }))).extra.permissao.codigo).toBe('033.19');
		expect((await erroDe(comServico({ custo_unitario: 1 }))).extra.permissao.codigo).toBe('031.15');
		mock.tr.TRANSF_IMPOSTOS = 'S';
		expect(await erroDe(comServico({ tributos: { iss: { aliquota: 5 } } }))).toBeNull();
	});

	test('422: CFOP de entrada, alíquota com 3 casas e transação que não calcula tributos', async () => {
		let e = await erroDe(comServico({ cfop: '1933', tributos: { iss: { aliquota: 2.555 } } }));
		expect(e.erros.join(' | ')).toMatch(/CFOP inválido/);
		expect(e.erros.join(' | ')).toMatch(/2 casas/);
		mock.tr.TRIBUT = 'N';
		e = await erroDe(comServico({ tributos: { iss: { aliquota: 5 } } }));
		expect(e.erros.join(' ')).toMatch(/não calcula tributos/);
	});

	test('prévia: manda os tributos e a caixa do ISS retido ao cálculo, como a gravação', () => {
		const { entradaDoCalculo } = require('../../services/vendas/nota_saida/previa');
		const tributos = { pis_cofins: { cst_pis: '01', aliquota_pis: 0.65 } };
		const c = { n: { filial: 1, cliFor: 'C', codigoCliFor: 1, presenca: null, subtrairIss: false }, tr: { CODIGO: 5 }, produtos: [], servicos: [{ servico: 9, quantidade: 1, unitario: 100, desconto: 0, tributos, tributosDigitados: {} }] };
		const { entrada } = entradaDoCalculo(c);
		expect(entrada.servicos[0].tributos).toEqual(tributos);
		expect(entrada.servico.subtrair.iss).toBe('N');
		c.n.subtrairIss = true;
		expect(entradaDoCalculo(c).entrada.servico.subtrair.iss).toBe('S');
	});
});

describe('IBS/CBS e rastreabilidade digitados (24/12/2026)', () => {
	const t = (aliquota) => ({ aliquota, reducao: 0, diferimento: 0, devolucao: 'N' });
	const ibscbs = { cst: '000', classificacao: '000001', ibs_estadual: t(0.1), ibs_municipal: t(0), cbs: t(0.9) };
	const rastreabilidade = { lote: 'L1', fabricacao: '2026-01-10', validade: '2027-01-10' };
	const produto = (extra) => corpo({ produtos: [{ produto: 50, quantidade: 10, valor_unitario: 10, ...extra }] });

	test('IBS/CBS do produto vai ao cálculo e ao log; exige 033.19', async () => {
		await notaSaida.gravar(produto({ ibscbs }), { req });
		expect(tributacaoNota.gravarTributos.mock.calls[0][1].ibscbsProdutos.get(1)).toEqual(ibscbs);
		expect(auditoria.registrar.mock.calls.map((c) => c[1]).find((a) => a.tabela === 'cad_nf').depois.ibscbs_produtos).toMatch(/^Item 1: IBS\/CBS CST 000, classificação 000001, IBS estadual 0,1%, IBS municipal 0%, CBS 0,9%$/);
		mock.negadas.add('033.19');
		expect(await erroDe(produto({ ibscbs }))).toMatchObject({ status: 403 });
		mock.tr.TRANSF_IMPOSTOS = 'S';
		expect(await erroDe(produto({ ibscbs }))).toBeNull();
	});
	test('IBS/CBS inválido ou em transação sem tributos: 422', async () => {
		expect((await erroDe(produto({ ibscbs: { ...ibscbs, classificacao: '1' } }))).erros).toEqual([expect.stringMatching(/classificação tributária/)]);
		mock.tr.TRIBUT = 'N';
		expect((await erroDe(produto({ ibscbs }))).erros).toEqual([expect.stringMatching(/não calcula tributos; retire o IBS\/CBS/)]);
	});
	test('IBS/CBS do serviço entra no log', () => {
		const { digitados } = require('../../services/fiscal/tributacao/digitados').servicoDigitado({ ibscbs }, 'Serviço 1');
		expect(regras.descreverTributosServicos([{ numero: 1, tributosDigitados: digitados }])).toMatch(/^Serviço 1: IBS\/CBS CST 000/);
	});
	test('rastreabilidade: só com o parâmetro ligado, com a quantidade do item', async () => {
		expect((await erroDe(produto({ rastreabilidade }))).erros).toEqual([expect.stringMatching(/Informar rastreabilidade nas vendas/)]);
		mock.par.INFORMAR_RASTREABILIDADE_VENDAS = 'S';
		nucleo.gravarItem.mockClear();
		await notaSaida.gravar(produto({ rastreabilidade }), { req });
		expect(nucleo.gravarItem.mock.calls[0][0].item.rastro).toEqual({ numeroLote: 'L1', quantidade: 10, fabricacao: '2026-01-10', validade: '2027-01-10' });
		expect((await erroDe(produto({ rastreabilidade: { lote: 'L1' } }))).erros).toHaveLength(2);
	});
	test('prévia: devolve o cálculo completo do IBS/CBS para a janela', () => {
		const { ibsCbsDaTela } = require('../../services/vendas/nota_saida/previa');
		const calculo = { cst: '000', classificacaoTributaria: '000001', base: 10, cbs: { aliquota: 1, reducao: 10, aliquotaEfetiva: 0.9, valor: 0.09 } };
		expect(ibsCbsDaTela(calculo)).toMatchObject({ cst: '000', cbs: { aliquota: 0.9, valor: 0.09 }, calculo });
		expect(ibsCbsDaTela({ cst: '' })).toBeNull();
	});
});

describe('dados do veículo no item (24/12/2026)', () => {
	const dados_veiculo = require('../financeiro/dados_veiculo_exemplo');
	const produto = (extra) => corpo({ produtos: [{ produto: 50, quantidade: 1, valor_unitario: 10, ...extra }] });

	test('vai ao item gravado e ao log', async () => {
		nucleo.gravarItem.mockClear();
		await notaSaida.gravar(produto({ dados_veiculo }), { req });
		expect(nucleo.gravarItem.mock.calls[0][0].item.veiculo).toMatchObject({ chassi: '9BWZZZ377VT004251', tipo_veiculo: '10' });
		expect(auditoria.registrar.mock.calls.map((c) => c[1]).filter((a) => a.tabela === 'cad_nf').pop().depois.veiculos).toMatch(/^Item 1: chassi 9BWZZZ377VT004251/);
	});
	test('sem veículo nada muda; incompleto ou com chassi repetido: 422', async () => {
		nucleo.gravarItem.mockClear();
		await notaSaida.gravar(produto({}), { req });
		expect(nucleo.gravarItem.mock.calls[0][0].item.veiculo).toBeNull();
		expect((await erroDe(produto({ dados_veiculo: { ...dados_veiculo, chassi: '123' } }))).erros).toEqual([expect.stringMatching(/chassi deve ter 17/)]);
		const p = produto({ dados_veiculo }).produtos[0];
		expect((await erroDe(corpo({ produtos: [p, p] }))).erros).toEqual([expect.stringMatching(/já está em outro item/)]);
	});
});
