/*
 * Etapa 5: calcular (services/fiscal/tributacao/calcular.js), POST /fiscal/impostos (controllers/fiscal/impostos.js),
 * adaptador do formato antigo (pedido_antigo.js, /pedido/imposto) e visibilidade por empresa, com o banco e as filiais
 * simulados. Rodar: npx jest test/fiscal
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../services/fiscal/tributacao/banco', () => ({
	PUB: () => 'teste_publico', PRI: () => 'teste_principal', FIN: () => 'teste_financeiro',
	consultar: jest.fn(), primeira: jest.fn(),
}));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), permitidas: jest.fn(), condicao: jest.fn(), where: jest.fn() }));

const banco = require('../../services/fiscal/tributacao/banco');
const filiais = require('../../utils/filiais_usuario');
const tributacao = require('../../services/fiscal/tributacao');
const { calcular, validarEntrada, opcoesDevolucao, lerNumero } = require('../../services/fiscal/tributacao/calcular');
const antigo = require('../../services/fiscal/tributacao/pedido_antigo');
const controller = require('../../controllers/fiscal/impostos');
const regraIcms = require('../../services/fiscal/tributacao/regras/icms');
const regraIpi = require('../../services/fiscal/tributacao/regras/ipi');
const regraFcp = require('../../services/fiscal/tributacao/regras/fcp');
const regraCofins = require('../../services/fiscal/tributacao/regras/cofins');
const regraIssqn = require('../../services/fiscal/tributacao/regras/issqn');
const regraContrib = require('../../services/fiscal/tributacao/regras/contribuicao_previdenciaria');
const regraIbsCbs = require('../../services/fiscal/tributacao/regras/ibscbs');

const EMPRESA = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C', TIPO_DESC_TRIBUT: 'E', REGIME_TRIBUT_SERVICO: '' };
const CLIENTE = { CODIGO: 10, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'N', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3550308, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: 'C' };
const TRANSACOES = {
	18: { ID: 1, CODIGO: 18, NOME: 'VENDA', TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'N' },
	30: { ID: 3, CODIGO: 30, NOME: 'DEVOLUCAO', TIPO: 'D', ENT_SAI: 'E', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', SOMAR_FRETE_DEVOLUCAO: 'S' },
	70: { ID: 7, CODIGO: 70, NOME: 'PERMUTA', TIPO: 'P', ENT_SAI: 'E', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N', TRANS_PERMUTA: 18 },
};

const PIS_COFINS = { ...regraCofins.semRegra(), regraId: 4, cstPis: '01', cstCofins: '01', aliquotaPis: 1.65, aliquotaCofins: 7.6, indiceIncidenciaPis: 1, indiceIncidenciaCofins: 2 };
const regrasProduto = ({ icms = {}, ipi = null } = {}) => ({
	icms: { ...regraIcms.semRegra('0'), regraId: 1, tratamento: '00', cst: '000', aliquota: 18, incidencia: 100, aliquotaDifal: 4, ...icms },
	ipi: ipi ? { ...regraIpi.SEM_REGRA, regraId: 2, cst: '50', ...ipi } : { ...regraIpi.SEM_REGRA },
	fcp: { ...regraFcp.SEM_REGRA },
	cofins: PIS_COFINS,
	cfop: { regraId: 9, cfop: '5.102' },
	ibscbs: { ...regraIbsCbs.SEM_REGRA },
});
const regrasServico = () => ({
	cfop: { regraId: 30, cfop: '5.933' },
	issqn: { ...regraIssqn.semRegra(), regraId: 2, aliquota: 5 },
	cofins: { ...regraCofins.semRegra(), regraId: 11, cstPis: '01', cstCofins: '01', aliquotaPis: 0.65, aliquotaCofins: 3, aliquotaCsll: 1 },
	contribuicao: regraContrib.semRegra(),
	ibscbs: { ...regraIbsCbs.SEM_REGRA },
});
const PARAMETROS = { calculoDifal: 'REGRA', vendaEstadualPresencial: false };
const PARAMETROS_SERVICOS = { aliquotaIrrf: 1.5, aliquotaInss: 11, custeio: { cortesia: false, garantia: false, repasse: false } };
const simulacao = () => ({
	parametros: PARAMETROS,
	parametrosServicos: PARAMETROS_SERVICOS,
	regras: new Map([[100, regrasProduto()], [200, regrasProduto({ ipi: { aliquota: 10 } })]]),
	regrasServicos: new Map([[39, regrasServico()]]),
	percentuais: new Map([['10|3550308', 0]]),
});

beforeEach(() => {
	banco.consultar.mockReset();
	banco.primeira.mockReset();
	filiais.liberada.mockReset();
	filiais.liberada.mockImplementation(async () => true);
	banco.primeira.mockImplementation(async (sql, p) => {
		if (/\.empresas WHERE FILIAL/.test(sql)) return p.id === 1 ? EMPRESA : null;
		if (/cad_clie WHERE CODIGO/.test(sql)) return p.id === 10 ? CLIENTE : null;
		if (/\.transacoes WHERE FILIAL/.test(sql)) return TRANSACOES[p.codigo] || null;
		return null;
	});
	banco.consultar.mockImplementation(async (sql) => {
		if (/cad_prod/.test(sql)) {
			return [
				{ CODIGO: 100, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' },
				{ CODIGO: 200, GRUPO: 1, SUBGRUPO: 0, MARCA: 0, CLASS_FISCAL: 5, TIPO: 0, ORIGEM: '0', CEST: '', PPB: '' },
			];
		}
		if (/cad_serv/.test(sql)) return [{ CODIGO: 39, GRUPO: 7, CODIGO_LISTA_SERVICO: 174 }];
		return [];
	});
});

const erroDe = async (promessa) => {
	try { await promessa; } catch (e) { return e; }
	throw new Error('era esperado um erro');
};

describe('validação da entrada (422 com todos os problemas)', () => {
	test('lerNumero: número, texto com ponto ou vírgula; o resto é NaN', () => {
		expect([lerNumero(2), lerNumero('12.5'), lerNumero('1.234,56'), lerNumero(' 7 ')]).toEqual([2, 12.5, 1234.56, 7]);
		expect([lerNumero('abc'), lerNumero(''), lerNumero(null), lerNumero(true), lerNumero('1.234.567.89')].every(Number.isNaN)).toBe(true);
	});
	test('itens e cabeçalho: todos os problemas numa lista só', () => {
		const p = validarEntrada({
			produtos: [{ produto: 'x', quantidade: -1, valor_unitario: 'abc', sequencia: 1 }, { produto: 100, sequencia: 1, desconto: '-5' }],
			cabecalho: { frete: 'muito' }, consumidor_final: 'X', servico: { responsavel_retencao_iss: 'Z' }, data_emissao: '31/31/2026',
		});
		expect(p).toEqual([
			'Produto 1: informe o código do produto',
			'Produto 1: quantidade inválida (-1)',
			'Produto 1: valor unitário inválido (abc)',
			'Produto 2: informe a quantidade',
			'Produto 2: informe o valor unitário',
			'Produto 2: desconto inválido (-5)',
			'Produto 2: sequência 1 repetida',
			'Cabeçalho: frete inválido (muito)',
			'Consumidor final inválido (use S ou N)',
			'Data de emissão inválida (31/31/2026)',
			'Responsável pela retenção do ISS inválido (use P = prestador ou T = tomador)',
		]);
	});
	test('sem itens; corpo que não é objeto; permuta sem transação nem itens', () => {
		expect(validarEntrada({})).toEqual(['Informe ao menos um produto ou serviço']);
		expect(validarEntrada([])).toEqual(['Envie o corpo da requisição em JSON']);
		expect(validarEntrada({ produtos: [{ produto: 1, quantidade: 1, valor_unitario: 1 }], permuta: {} }))
			.toEqual(['Permuta: informe a transação de permuta', 'Permuta: informe os itens de troca']);
	});
	test('devolução com origem dispensa quantidade e unitário (vale o saldo do item de origem)', () => {
		expect(validarEntrada({ produtos: [{ produto: 100, origem: { nota: 5, item: 1 } }] })).toEqual([]);
	});
	test('calcular junta os problemas do cabeçalho (banco) e dos itens num 422', async () => {
		const e = await erroDe(calcular({ empresa_id: 1, cliente_id: 999, transacao: 55, presenca: 7, produtos: [{ produto: 100 }] }, simulacao()));
		expect(e).toBeInstanceOf(tributacao.ErroCalculo);
		expect(e.status).toBe(422);
		expect(e.detalhes).toEqual([
			'Cliente não encontrado',
			'Transação 55 não encontrada na empresa 1',
			'Indicador de presença inválido (use o código da NF-e: 0, 1, 2, 3, 4, 5 ou 9)',
			'Produto 1: informe a quantidade',
			'Produto 1: informe o valor unitário',
		]);
	});
	test('etapa 6: sem transação, cliente usa o parâmetro da empresa; sem parâmetro, venda sem código com aviso; fornecedor exige', async () => {
		const corpo = { empresa_id: 1, cliente_id: 10, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1 }] };
		const sem = await calcular(corpo, simulacao());
		expect(sem.cabecalho.transacao).toMatchObject({ codigo: 0, tipo: 'V' });
		expect(sem.avisos[0]).toMatch(/^Sem transação: cálculo como venda sem CFOP/);
		const padrao = banco.primeira.getMockImplementation();
		banco.primeira.mockImplementation(async (sql, p) => (/empresa_parametros/.test(sql) ? { transacao_venda: 18 } : padrao(sql, p)));
		const comParametro = await calcular(corpo, simulacao());
		expect(comParametro.cabecalho.transacao).toMatchObject({ codigo: 18, id: 1 });
		expect(comParametro.avisos.some((a) => /Sem transação/.test(a))).toBe(false);
		// Formato antigo: mesma regra do parâmetro; sem ele, venda sem código e sem o aviso novo
		const antigoComParametro = await antigo.calcular({ filial_id: 1, cliente_id: 10, produtos: [{ produto_id: 100, quantidade: 1, valor_unitario: 1 }] }, simulacao());
		expect(antigoComParametro.produtos[0].cfop).toBe('5.102');
		const forn = await erroDe(calcular({ empresa_id: 1, fornecedor_id: 5, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1 }] }, simulacao()));
		expect(forn.detalhes).toContain('Informe a transação');
		// Coluna do parâmetro ainda não criada (script não aplicado): vale vazio
		banco.primeira.mockImplementation(async (sql, p) => {
			if (/empresa_parametros/.test(sql)) throw new Error("Unknown column 'transacao_venda' in 'field list'");
			return padrao(sql, p);
		});
		expect((await calcular(corpo, simulacao())).cabecalho.transacao.codigo).toBe(0);
	});
	test('a de permuta não pode ser a principal', async () => {
		const perm = await erroDe(calcular({ empresa_id: 1, cliente_id: 10, transacao: 70, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1 }] }, simulacao()));
		expect(perm.detalhes).toEqual(['Use a transação de venda; a de permuta vai em permuta.transacao']);
	});
});

describe('visibilidade por empresa (filiais liberadas)', () => {
	test('empresa não liberada ao usuário: 404 antes de qualquer consulta da empresa', async () => {
		filiais.liberada.mockImplementation(async (req, f) => f === 2);
		const req = { userId: 5 };
		const e = await erroDe(calcular({ empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 10 }] }, { ...simulacao(), req }));
		expect(e.status).toBe(404);
		expect(e.message).toBe('Empresa não encontrada');
		expect(filiais.liberada).toHaveBeenCalledWith(req, 1);
		expect(banco.primeira).not.toHaveBeenCalled();
	});
	test('empresa liberada calcula; sem req (uso interno) não confere', async () => {
		const r = await calcular({ empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 10 }] }, { ...simulacao(), req: { userId: 5 } });
		expect(r.produtos.totais.totalNota).toBe(10);
		filiais.liberada.mockClear();
		await calcular({ empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 10 }] }, simulacao());
		expect(filiais.liberada).not.toHaveBeenCalled();
	});
	test('adaptador antigo também responde 404 para empresa não liberada', async () => {
		filiais.liberada.mockImplementation(async () => false);
		const e = await erroDe(antigo.calcular({ filial_id: 1, cliente_id: 10, produtos: [{ produto_id: 100, quantidade: 1, valor_unitario: 1 }] }, { ...simulacao(), req: {} }));
		expect(e.status).toBe(404);
	});
});

describe('montagem da resposta', () => {
	test('produtos + serviços: sequência ecoada, totais por parte, total da nota com retenções e avisos', async () => {
		const r = await calcular({
			empresa_id: 1, cliente_id: 10, transacao: 18, presenca: 1, frete: 0,
			cabecalho: { desconto: '10', frete: 20 },
			produtos: [
				{ sequencia: 'A', produto: 100, quantidade: 2, valor_unitario: '50' },
				{ sequencia: 'B', produto: 200, quantidade: 1, valor_unitario: 100 },
				{ sequencia: 'C', produto: 999, quantidade: 1, valor_unitario: 5 },
			],
			servicos: [{ servico: 39, quantidade: 1, valor_unitario: 1000 }],
			servico: { responsavel_retencao_iss: 'T' },
		}, simulacao());
		expect(r.cabecalho).toMatchObject({ empresaId: 1, transacao: { codigo: 18, tipo: 'V', entSai: 'S' }, presenca: 1, frete: 0, consumidorFinal: 'N' });
		expect(r.cabecalho.empresa).toBeUndefined();
		expect(r.produtos.itens.map((i) => [i.sequencia, i.item, i.produto])).toEqual([['A', 1, 100], ['B', 2, 200], ['C', 3, 999]]);
		// desconto 10 rateado (truncado) pelos produtos 100, 100 e 5: 4,87 + 4,87 + 0,26
		expect(r.produtos.itens.map((i) => i.desconto)).toEqual([4.87, 4.87, 0.26]);
		expect(r.produtos.itens[1].ipi).toMatchObject({ aliquota: 10, valor: 10 });
		expect(r.produtos.itens[0].regra).toMatchObject({ incidenciaPis: 1, incidenciaCofins: 2, aliquotaDifal: 4 });
		expect(r.servicos.itens[0]).toMatchObject({ sequencia: 1, servico: 39, iss: { valor: 50, retido: 50 } });
		// produtos: 205 − 10 + 20 + IPI 10 = 225; serviços 1.000 − ISS retido 50 = 950 → 1.175,00
		expect(r.total).toMatchObject({ produtos: 225, servicos: 1000, total: 1175 });
		expect(r.total.retencoes.iss).toBe(50);
		expect(r.permuta).toBeNull();
		expect(r.avisos).toEqual(['Produto 999 não encontrado: item 3 sem impostos']);
	});
	test('produtos[].tributos (impostos digitados): o item usa a alíquota digitada no lugar da regra; inválido dá 422', async () => {
		const r = await calcular({
			empresa_id: 1, cliente_id: 10, transacao: 18,
			produtos: [
				{ produto: 100, quantidade: 1, valor_unitario: 100 },
				{ produto: 100, quantidade: 1, valor_unitario: 100, tributos: { cst: '000', aliquota_icms: 12, cst_pis: '01', aliquota_pis: 1, cst_cofins: '01', aliquota_cofins: 3 } },
			],
		}, simulacao());
		expect(r.produtos.itens[0].icms).toMatchObject({ aliquota: 18, valor: 18 });
		expect(r.produtos.itens[1].icms).toMatchObject({ aliquota: 12, valor: 12 });
		expect(r.produtos.itens[1].pis).toMatchObject({ aliquota: 1 });
		await expect(calcular({ empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1, tributos: { cst: '1' } }] }, simulacao()))
			.rejects.toMatchObject({ status: 422, detalhes: [expect.stringMatching(/Produto 1: informe o CST do ICMS/)] });
	});
	test('só serviços: produtos null e total só dos serviços', async () => {
		const r = await calcular({ empresa_id: 1, cliente_id: 10, transacao: 18, servicos: [{ servico: 39, quantidade: 2, valor_unitario: 100 }] }, simulacao());
		expect(r.produtos).toBeNull();
		expect(r.total).toMatchObject({ produtos: 0, servicos: 200, total: 200 });
	});
	test('permuta: venda e entrada calculadas; entrada com a transação de permuta e o cliente como origem', async () => {
		const r = await calcular({
			empresa_id: 1, cliente_id: 10, transacao: 18,
			produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1000 }],
			permuta: { transacao: 70, itens: [{ sequencia: 7, produto: 200, quantidade: 1, valor_unitario: 300 }], total_entrada_como_desconto: 'N' },
		}, simulacao());
		expect(r.permuta).toMatchObject({ transacao: { codigo: 70, transacaoVenda: 18 }, desconto: { aplicado: false } });
		expect(r.permuta.entrada.cabecalho).toMatchObject({ transacao: { codigo: 70, entSai: 'E' }, invertida: true });
		expect(r.permuta.entrada.itens[0]).toMatchObject({ sequencia: 7, produto: 200 });
		expect(r.produtos.totais.produtos).toBe(1000);
		expect(r.permuta.totalVenda).toBe(1000);
	});
	test('decisão 1 da etapa 4: despesas da origem pela transação (SOMAR_FRETE_DEVOLUCAO); a entrada prevalece', () => {
		const ctxS = { transacao: { somarFreteDevolucao: true } };
		const ctxN = { transacao: { somarFreteDevolucao: false } };
		expect(opcoesDevolucao({ nota_origem: '32811' }, ctxS)).toEqual({ notaOrigem: 32811, ignorarNota: 0, despesasDaOrigem: true });
		expect(opcoesDevolucao({}, ctxN).despesasDaOrigem).toBe(false);
		expect(opcoesDevolucao({ despesas_da_origem: 'N' }, ctxS).despesasDaOrigem).toBe(false);
		expect(opcoesDevolucao({ despesasDaOrigem: true }, ctxN).despesasDaOrigem).toBe(true);
	});
	test('a transação lida do banco traz SOMAR_FRETE_DEVOLUCAO para o cabeçalho', async () => {
		const ctx = await require('../../services/fiscal/tributacao/contexto').carregarCabecalho({ empresa_id: 1, cliente_id: 10, transacao: 30 });
		expect(ctx.transacao).toMatchObject({ tipo: 'D', somarFreteDevolucao: true });
		expect(banco.primeira.mock.calls.some(([sql]) => /SOMAR_FRETE_DEVOLUCAO FROM/.test(sql))).toBe(true);
	});
});

// Formato do Delphi (uImpostosPedido.pas: TImpostosPedido.toJSONString l. 298 e TItemImpostosPedido.getJSONString
// l. 1200) — as chaves que web (impostos.js, sales_new.js, salvar.js, checklist.js) e app (impostos_venda.dart) leem
const CHAVES_TOTAIS_DELPHI = ['base_pis', 'valor_pis', 'base_cofins', 'valor_cofins', 'base_difal', 'valor_difal', 'base_icms', 'valor_icms',
	'base_icmsst', 'valor_icmsst', 'base_ipi', 'valor_ipi', 'base_fcp', 'valor_fcp', 'valor_recolhimento', 'produtos'];
const CHAVES_ITEM_DELPHI = ['item', 'produto_id', 'cfop', 'regra_pis_cofins', 'aliquota_pis', 'incidencia_pis', 'base_pis', 'valor_pis', 'cst_pis',
	'aliquota_cofins', 'incidencia_cofins', 'base_cofins', 'valor_cofins', 'cst_cofins', 'aliquota_difal', 'base_difal', 'valor_difal',
	'regra_icms', 'aliquota_icms', 'incidencia_icms', 'base_icms', 'valor_icms', 'cst_icms', 'diferimento_icms', 'aliquota_icms_subtracao',
	'incidencia_icms_subtracao', 'aliquota_icmsst', 'incidencia_icmsst', 'margem_icmsst', 'pauta_icmsst', 'base_icmsst', 'valor_icmsst',
	'regra_ipi', 'aliquota_ipi', 'base_ipi', 'valor_ipi', 'cst_ipi', 'subtrair_desconto_base_ipi', 'regra_fcp', 'aliquota_fcp', 'base_fcp',
	'valor_fcp', 'valor_recolhimento', 'valor_total_liquido'];

// Corpo real do pedido web (sales_modules/impostos.js GetImpostos): números em texto, frete/seguro/outras do pedido
// repetidos em cada item, desconto = desconto unitário × quantidade
const CORPO_WEB = {
	filial_id: '1', cliente_id: '10',
	produtos: [
		{ sequencia: '1', produto_id: '100', quantidade: '2', valor_unitario: '50.00', valor_frete: '30.00', desconto: 10, outras_despesas: '6.00', valor_total_liquido: '90.00', seguro: '0', lei_400_ipi: false, incidencia_lei_400_ipi: 0, fator_quantidade: 1 },
		{ sequencia: '2', produto_id: '200', quantidade: '1', valor_unitario: '200.00', valor_frete: '30.00', desconto: 0, outras_despesas: '6.00', valor_total_liquido: '200.00', seguro: '0', lei_400_ipi: false, incidencia_lei_400_ipi: 0, fator_quantidade: 1 },
	],
	valor_frete_total: '30.00', valor_seguro_total: '0',
};
// Corpo real do app (impostos_venda.dart corpoImpostos)
const CORPO_APP = {
	filial_id: 1, cliente_id: 10,
	produtos: [{ sequencia: 1, produto_id: 100, quantidade: 3, valor_unitario: 10, valor_frete: 0, desconto: 1.5, outras_despesas: 0, valor_total_liquido: 28.5, seguro: 0, lei_400_ipi: false, incidencia_lei_400_ipi: 0, fator_quantidade: 1 }],
	valor_frete_total: 0, valor_seguro_total: 0,
};

describe('adaptador do formato antigo (/pedido/imposto)', () => {
	test('converte o corpo da web: totais do pedido no cabeçalho (rateados), outras repetidas = total, números em texto', () => {
		const { entrada, avisos } = antigo.converterEntrada(CORPO_WEB);
		expect(avisos).toEqual([]);
		expect(entrada).toMatchObject({ empresa_id: 1, cliente_id: 10, cabecalho: { frete: 30, seguro: 0, outras: 6 } });
		expect(entrada.transacao).toBeUndefined();
		expect(entrada.produtos[0]).toEqual({ sequencia: '1', produto: 100, quantidade: '2', valor_unitario: '50.00', desconto: 10 });
	});
	test('despesa sem total: valores diferentes ficam no item; iguais viram o total do pedido', () => {
		expect(antigo.despesa([{ v: 5 }, { v: 7 }], 'v')).toEqual({ porItem: [5, 7] });
		expect(antigo.despesa([{ v: '6.00' }, { v: 6 }], 'v')).toEqual({ cabecalho: 6 });
		expect(antigo.despesa([{ v: 1 }], 'v', '12')).toEqual({ cabecalho: 12 });
	});
	test('presença (índice do desktop → indPres), frete (letra → modFrete) e transação do Delphi', () => {
		const avisos = [];
		expect([antigo.presencaAntiga(6, avisos), antigo.presencaAntiga(1, avisos), antigo.presencaAntiga(-1, avisos), antigo.presencaAntiga(9, avisos)]).toEqual([9, 1, undefined, 9]);
		expect([antigo.freteAntigo('S', avisos), antigo.freteAntigo('c', avisos), antigo.freteAntigo('', avisos)]).toEqual([9, 0, undefined]);
		expect(avisos).toEqual([]);
		antigo.presencaAntiga(8, avisos);
		antigo.freteAntigo('X', avisos);
		expect(avisos).toHaveLength(2);
		const { entrada } = antigo.converterEntrada({ ...CORPO_APP, codigo_transacao: 18, indicador_presenca: 6, frete: 'F' });
		expect(entrada).toMatchObject({ transacao: 18, presenca: 9, frete: 1 });
	});
	test('resposta da web: exatamente as chaves do Delphi (+ avisos, total_nota; item + sequencia e tipo_tributo_ipi)', async () => {
		const r = await antigo.calcular(CORPO_WEB, simulacao());
		expect(Object.keys(r).sort()).toEqual([...CHAVES_TOTAIS_DELPHI, 'avisos', 'total_nota'].sort());
		expect(r.produtos).toHaveLength(2);
		for (const it of r.produtos) expect(Object.keys(it).sort()).toEqual([...CHAVES_ITEM_DELPHI, 'sequencia', 'tipo_tributo_ipi'].sort());
		const [a, b] = r.produtos;
		// frete 30 rateado pelo líquido (90 e 200): 9,31 e 20,69; outras 6: 1,86 e 4,14
		expect([a.item, a.produto_id, a.sequencia, b.item]).toEqual([1, 100, '1', 2]);
		// IPI item 2: 10 % de 200 = 20. ICMS item 1 (desconto explícito sem "subtrair da base", outras fora da base): (100 + 9,31) × 18 % = 19,68
		expect(a).toMatchObject({ regra_icms: 1, aliquota_icms: 18, incidencia_icms: 100, base_icms: 109.31, valor_icms: 19.68, cst_icms: '000' });
		expect(a).toMatchObject({ regra_pis_cofins: 4, incidencia_pis: 1, incidencia_cofins: 2, cst_pis: '01', cst_cofins: '01', aliquota_difal: 4 });
		expect(b).toMatchObject({ regra_ipi: 2, aliquota_ipi: 10, valor_ipi: 20, cst_ipi: '50', tipo_tributo_ipi: 'A', subtrair_desconto_base_ipi: false });
		// valor_total_liquido como o Delphi: bruto − desconto + IPI + recolhimento + ST
		expect([a.valor_total_liquido, b.valor_total_liquido]).toEqual([90, 220]);
		expect(a.cfop).toBe('5.102');
		expect(r.valor_ipi).toBe(20);
		expect(r.base_icms).toBe(round2(a.base_icms + b.base_icms));
		// total da nota: 300 − 10 + 30 + 6 + IPI 20 (frete fora da base do IPI sem "frete por dentro")
		expect(r.total_nota).toBe(346);
		expect(r.avisos).toEqual([]);
	});
	test('resposta do app: o que impostosDoItem lê está preenchido; sem transação = venda código 0', async () => {
		const r = await antigo.calcular(CORPO_APP, simulacao());
		expect(r.produtos).toHaveLength(1);
		expect(r.produtos[0]).toMatchObject({ item: 1, produto_id: 100, base_icms: 30, valor_icms: 5.4, valor_total_liquido: 28.5 });
		const sqls = banco.primeira.mock.calls.map(([sql]) => sql);
		expect(sqls.some((s) => /\.transacoes WHERE/.test(s))).toBe(false);
	});
	test('produto não encontrado fica fora de produtos[] (o app marca "sem cálculo") e vai para os avisos', async () => {
		const r = await antigo.calcular({ ...CORPO_APP, produtos: [...CORPO_APP.produtos, { sequencia: 2, produto_id: 999, quantidade: 1, valor_unitario: 1 }] }, simulacao());
		expect(r.produtos.map((p) => p.produto_id)).toEqual([100]);
		expect(r.avisos).toEqual(['Produto 999 não encontrado: item 2 sem impostos']);
	});
	test('validação antiga: sem filial, cliente e produtos → 422 com os três problemas', async () => {
		const e = await erroDe(antigo.calcular({}, simulacao()));
		expect(e.status).toBe(422);
		expect(e.detalhes).toEqual(['Informe a empresa (filial_id)', 'Informe o cliente (cliente_id) ou o fornecedor (fornecedor_id)', 'Informe ao menos um produto']);
	});
	test('itemAntigo: alíquota do DIFAL do cálculo quando ele se aplica; incidência da ST da regra', () => {
		const base = {
			item: 1, sequencia: 1, produto: 5, liquido: 100, cfop: { cfop: '' }, pisCofins: { regraId: 0 }, pis: {}, cofins: {},
			difal: { aplica: true, aliquotaInterna: 20, base: 100, valor: 8 }, icms: { recolhimento: { valor: 0 } }, icmsSubtracao: {},
			icmsSt: { incidencia: 100, valor: 0 }, ipi: { valor: 0 }, fcp: {}, regra: { aliquotaDifal: 18, incidenciaSt: 0 },
		};
		expect(antigo.itemAntigo(base)).toMatchObject({ aliquota_difal: 20, base_difal: 100, valor_difal: 8, incidencia_icmsst: 0, cst_icms: '', tipo_tributo_ipi: 'A' });
	});
});

describe('controller POST /fiscal/impostos', () => {
	const resposta = () => {
		const res = { statusCode: 200 };
		res.status = jest.fn((s) => { res.statusCode = s; return res; });
		res.json = jest.fn((b) => { res.body = b; return res; });
		return res;
	};
	test('200 com o cálculo', async () => {
		const res = resposta();
		await controller.calcular({ body: { empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 10 }] } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.body.produtos.totais.totalNota).toBe(10);
	});
	test('422 { message, erros } e 404 para empresa não liberada', async () => {
		const res = resposta();
		await controller.calcular({ body: { empresa_id: 1 } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.body.message).toBe('Não foi possível calcular os impostos');
		expect(res.body.erros).toEqual(['Informe o cliente ou o fornecedor', 'Informe a transação', 'Informe ao menos um produto ou serviço']);
		filiais.liberada.mockImplementation(async () => false);
		const r404 = resposta();
		await controller.calcular({ body: { empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1 }] }, userId: 3 }, r404);
		expect(r404.statusCode).toBe(404);
	});
	test('503 em falha inesperada (banco)', async () => {
		banco.primeira.mockImplementation(async () => { throw new Error('Operation timeout'); });
		const res = resposta();
		const erro = jest.spyOn(console, 'error').mockImplementation(() => {});
		await controller.calcular({ body: { empresa_id: 1, cliente_id: 10, transacao: 18, produtos: [{ produto: 100, quantidade: 1, valor_unitario: 1 }] } }, res);
		erro.mockRestore();
		expect(res.statusCode).toBe(503);
	});
});

function round2(v) { return Math.round(v * 100) / 100; }
