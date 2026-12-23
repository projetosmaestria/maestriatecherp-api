/*
 * Serviço único da ordem de produção (services/ppcp/ordem_producao.js), sem banco: validação de tudo o que o desktop
 * confere ao gravar (CadProducao.pas) e as regras do SAX Web (roteiro do produto ou do grupo, ao menos 1 operação e 1
 * componente, pedido da mesma empresa, responsável com 400.12, código da produção pelo parâmetro, travas da alteração),
 * cálculo das datas (início + tempo + setup, sem 1899), escala dos componentes sem truncar e a gravação (ordem das
 * tabelas, código automático, sem tocar no estoque).
 * Rodar: npx jest test/ppcp/ordem_producao
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'teste';
jest.mock('../../databases/sq_producao', () => ({ query: jest.fn(), transaction: jest.fn() }));
jest.mock('../../utils/filiais_usuario', () => ({ liberada: jest.fn(async () => true), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/parametros_cliente', () => ({ colunasExistentes: jest.fn(async () => []), empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, verificarPermissao: jest.fn(async () => false) }));

const fs = require('fs');
const path = require('path');
const db = require('../../databases/sq_producao');
const servico = require('../../services/ppcp/ordem_producao');

const { validar, normalizarEntrada, calcularDatas, normalizarTempo, normalizarCodigoProducao, escalarEstrutura } = servico;

// ---------- dados de exemplo (o que carregar() leria do banco) ----------
const ETAPAS = new Map([
	[45, { etapa: 45, roteiro: 13, sequencia: 1, descricao: 'Corte', tempo: '00:20:00', setup: '00:10:00', recurso: 1, celula: 1, ferramenta: 0, ferramenta_tipo: 'F' }],
	[46, { etapa: 46, roteiro: 13, sequencia: 2, descricao: 'Solda', tempo: '00:40:00', setup: '00:10:00', recurso: 4, celula: 2, ferramenta: 0, ferramenta_tipo: 'F' }],
	[60, { etapa: 60, roteiro: 14, sequencia: 1, descricao: 'Pintura terceirizada', tempo: '00:30:00', setup: '00:00:00', recurso: 9, celula: 6, ferramenta: 0, ferramenta_tipo: 'F' }],
]);
const ROTEIRO = { codigo: 13, numero: 1, origem: 'grupo', setor: 1, grupo: { nome: 'Esquadrias metálicas' } };
const comp = (codigo, extra = {}) => [codigo, { codigo, descricao: `Componente ${codigo}`, ativo: 'S', custo: 10, serie: 'N', ...extra }];

function dados(extra = {}) {
	return {
		atual: null,
		parametros: { repetir: 'S', setorAcabado: 2, codProdProducao: 0, contrLoteSerie: 'L', indice: 0 },
		produto: { codigo: 180, descricao: 'Porta de abrir', ativo: 'S', unidade: 'UN', fracionavel: 'N', serie: 'N' },
		empresa: { filial: 1, decimais: 2 }, empresaLiberada: true, filialPadrao: 1, decimais: 2,
		roteiro: ROTEIRO, erroRoteiro: '', roteiros: [ROTEIRO], etapas: ETAPAS,
		etapasRoteiro: [ETAPAS.get(45), ETAPAS.get(46)],
		estrutura: [{ subproduto: 140, quantidade: 2 }, { subproduto: 142, quantidade: 0.4 }],
		componentes: new Map([comp(140), comp(142), comp(150)]),
		setores: new Set([1, 2, 3]), recursos: new Set([1, 4, 9, 20]), celulas: new Set([1, 2, 6]), ferramentas: new Set(), conjuntos: new Set(),
		pedidos: new Map(), usuario: 7, pode400_12: false, responsavel: null, codigoEmUso: false, referencia: null,
		...extra,
	};
}
const entrada = (e = {}) => normalizarEntrada({ produto: 180, quantidade: 2, inicio: '2026-11-06T08:00', ...e });
const pedido = (extra = {}) => ({ codigo: 75, tipo: '1', situacao: 'AI', filial: 1, liberada: true, temProduto: true, temNaEstrutura: false,
	itens: new Map([[1, { sequencia: 1, produto: 180, quantidade: 3, ambiente: 5, contato: 9, naEstrutura: false }]]), ...extra });

describe('funções auxiliares', () => {
	test('tempo: horas:minutos(:segundos) ou minutos; inválido = null', () => {
		expect(normalizarTempo('1:30')).toBe('01:30:00');
		expect(normalizarTempo('45')).toBe('00:45:00');
		expect(normalizarTempo('')).toBe('00:00:00');
		expect(normalizarTempo('1:75')).toBeNull();
		expect(normalizarTempo('839:00')).toBeNull();
	});

	test('código da produção: só números até 7 dígitos, com zeros à esquerda; vazio/zeros = automático', () => {
		expect(normalizarCodigoProducao('77')).toBe('0000077');
		expect(normalizarCodigoProducao('0000000')).toBe('');
		expect(normalizarCodigoProducao('')).toBe('');
		expect(normalizarCodigoProducao('A12')).toBeNull();
		expect(normalizarCodigoProducao('12345678')).toBeNull();
	});

	test('componentes escalados pela quantidade sem truncar (o desktop multiplicava pela parte inteira)', () => {
		expect(escalarEstrutura([{ subproduto: 140, quantidade: 2 }, { subproduto: 142, quantidade: 0.4 }], 2.5))
			.toEqual([{ produto: 140, quantidade: 5 }, { produto: 142, quantidade: 1 }]);
	});

	test('datas: cada etapa começa no fim da anterior e dura tempo + setup; previsão = fim da última (nunca 1899)', () => {
		const r = calcularDatas('2026-11-06T08:00', [{ tempo: '00:20:00', setup: '00:10:00' }, { tempo: '00:40:00', setup: '00:10:00' }]);
		expect(r.etapas).toEqual([{ inicio: '2026-11-06 08:00:00', fim: '2026-11-06 08:30:00' }, { inicio: '2026-11-06 08:30:00', fim: '2026-11-06 09:20:00' }]);
		expect(r.previsao).toBe('2026-11-06 09:20:00');
		expect(calcularDatas('2026-11-06 08:00', []).previsao).toBe('2026-11-06 08:00:00');
	});

	test('datas informadas (gerador ou operação já apontada) são mantidas e a seguinte parte do fim delas', () => {
		const r = calcularDatas('2026-11-06 08:00', [{ tempo: '00:20:00', data_inicio: '2026-11-06 10:00', data_fim: '2026-11-06 11:00' }, { tempo: '00:30:00' }]);
		expect(r.etapas[1]).toEqual({ inicio: '2026-11-06 11:00:00', fim: '2026-11-06 11:30:00' });
	});
});

describe('validar: criação', () => {
	test('padrões do desktop: etapas do roteiro, estrutura × quantidade com o setor do roteiro, setor acabado do parâmetro, responsável = usuário', () => {
		const r = validar(entrada(), dados());
		expect(r.problemas).toEqual([]);
		expect(r.plano).toMatchObject({ produto: 180, quantidade: 2, filial: 1, setorAcabado: 2, responsavel: 7, codProducao: '', urgente: 'N', previsao: '2026-11-06 09:20:00' });
		expect(r.plano.operacoes.map((o) => [o.etapa, o.roteiro, o.recurso, o.celula])).toEqual([[45, 13, 1, 1], [46, 13, 4, 2]]);
		expect(r.plano.componentes.map((c) => [c.produto, c.quantidade, c.setor, c.custo])).toEqual([[140, 4, 1, 10], [142, 0.8, 1, 10]]);
	});

	test('produto sem roteiro próprio nem do grupo: não grava (e não acusa o setor de cada componente)', () => {
		const r = validar(entrada(), dados({ roteiro: null, etapasRoteiro: [] }));
		expect(r.problemas).toHaveLength(1);
		expect(r.problemas[0]).toMatch(/não tem roteiro de produção \(nem o grupo dele\)/);
	});

	test('roteiro escolhido que não vale para o produto: a mensagem do serviço de roteiro', () => {
		const r = validar(entrada({ roteiro_id: 99 }), dados({ roteiro: null, erroRoteiro: 'O roteiro escolhido (código 99) não é do produto nem do grupo do produto; escolha outro roteiro.' }));
		expect(r.problemas[0]).toMatch(/código 99/);
	});

	test('exige ao menos 1 operação e 1 componente; lista todos os problemas juntos', () => {
		const r = validar(entrada({ operacoes: [], componentes: [], quantidade: 0 }), dados());
		expect(r.problemas).toEqual(expect.arrayContaining([
			'Informe a quantidade a produzir (maior que zero).',
			'Informe ao menos uma operação (etapa do roteiro).',
			expect.stringMatching(/^Informe ao menos um componente/),
		]));
	});

	test('quantidade fracionada só com unidade fracionável e dentro das casas da empresa (na tela)', () => {
		expect(validar(entrada({ quantidade: 2.5 }), dados()).problemas[0]).toMatch(/não é fracionável/);
		const frac = dados({ produto: { ...dados().produto, fracionavel: 'S' } });
		expect(validar(entrada({ quantidade: 2.5 }), frac).problemas).toEqual([]);
		expect(validar(entrada({ quantidade: 2.555 }), frac).problemas[0]).toMatch(/até 2 casa/);
		// Gerador: a quantidade vem da árvore (estrutura × pedido) e não é recusada pelas casas
		expect(validar(entrada({ quantidade: 2.555 }), dados(), { origem: 'gerador' }).problemas).toEqual([]);
	});

	test('componentes: o próprio produto, repetido, quantidade zero e setor inexistente', () => {
		const r = validar(entrada({ componentes: [{ produto: 140, quantidade: 1, setor: 1 }, { produto: 140, quantidade: 1, setor: 1 }, { produto: 142, quantidade: 0, setor: 9 }, { produto: 180, quantidade: 1, setor: 1 }] }),
			dados({ componentes: new Map([comp(140), comp(142), comp(180)]) }));
		expect(r.problemas).toEqual(expect.arrayContaining([
			expect.stringMatching(/140 .*mais de uma vez/), expect.stringMatching(/142 .*quantidade/), expect.stringMatching(/142 .*setor 9/), expect.stringMatching(/180 .*próprio produto/),
		]));
	});

	test('custo do componente: custo médio atual (só leitura), mesmo que a tela envie outro', () => {
		const r = validar(entrada({ componentes: [{ produto: 150, quantidade: 1, setor: 2, custo: 999 }] }), dados());
		expect(r.plano.componentes[0].custo).toBe(10);
	});

	test('operações: etapa de outro roteiro aplicável, vínculos escolhidos conferidos, recurso sem valor fica 0 (nunca 1)', () => {
		const sem = new Map([...ETAPAS, [70, { etapa: 70, roteiro: 13, descricao: 'Sem recurso', tempo: '00:10:00', setup: '00:00:00', recurso: 0, celula: 0 }]]);
		const r = validar(entrada({ operacoes: [{ etapa: 60 }, { etapa: 70 }, { etapa: 45, recurso: 77, celula: 99 }, { etapa: 999 }, { etapa: 60 }] }), dados({ etapas: sem }));
		expect(r.plano.operacoes.find((o) => o.etapa === 70)).toMatchObject({ recurso: 0, celula: 0 });
		expect(r.problemas).toEqual(expect.arrayContaining([
			expect.stringMatching(/recurso 77/), expect.stringMatching(/célula de trabalho 99/), expect.stringMatching(/Operação 4: escolha uma etapa/), expect.stringMatching(/mesma etapa aparece mais de uma vez/),
		]));
	});

	test('tempo editado inválido', () => {
		expect(validar(entrada({ operacoes: [{ etapa: 45, tempo: '1:99' }] }), dados()).problemas[0]).toMatch(/tempo previsto inválido/);
	});

	test('pedidos: situação, outra empresa, item de outro produto, soma acima da quantidade', () => {
		const d = dados({
			pedidos: new Map([
				[75, pedido()],
				[76, pedido({ codigo: 76, filial: 2 })],
				[77, pedido({ codigo: 77, situacao: 'EA' })],
				[78, pedido({ codigo: 78, itens: new Map([[1, { sequencia: 1, produto: 999, quantidade: 1 }]]) })],
			]),
		});
		const r = validar(entrada({ pedidos: [{ pedido: 75, item: 1, quantidade: 3 }, { pedido: 76, item: 1, quantidade: 1 }, { pedido: 77, item: 1, quantidade: 1 }, { pedido: 78, item: 1, quantidade: 1 }] }), d);
		expect(r.problemas).toEqual(expect.arrayContaining([
			expect.stringMatching(/Pedido 76.*empresa 2 e a ordem é da empresa 1/),
			expect.stringMatching(/Pedido 77.*em andamento.*não permite produção/),
			expect.stringMatching(/Pedido 78.*não é do produto da ordem/),
			expect.stringMatching(/quantidade dos pedidos \(6\) é maior que a quantidade a produzir \(2\)/),
		]));
	});

	test('pedido aceito leva ambiente e contato do item (como o desktop); ordem de serviço só em andamento', () => {
		const r = validar(entrada({ pedidos: [{ pedido: 75, item: 1, quantidade: 2 }] }), dados({ pedidos: new Map([[75, pedido()]]) }));
		expect(r.problemas).toEqual([]);
		expect(r.plano.pedidos).toEqual([{ pedido: 75, item: 1, quantidade: 2, ambiente: 5, contato: 9 }]);
		expect(servico.situacaoAceita('3', 'EA')).toBe(true);
		expect(servico.situacaoAceita('3', 'AI')).toBe(false);
		expect(servico.situacaoAceita('1', 'FP')).toBe(true);
	});

	test('gerador: OP de conjunto intermediário da estrutura do item do pedido é aceita', () => {
		const d = dados({ pedidos: new Map([[75, pedido({ itens: new Map([[1, { sequencia: 1, produto: 999, quantidade: 1, naEstrutura: true }]]) })]]) });
		const e = entrada({ pedidos: [{ pedido: 75, item: 1, quantidade: 2 }] });
		expect(validar(e, d).problemas[0]).toMatch(/não é do produto da ordem/);
		expect(validar(e, d, { origem: 'gerador' }).problemas).toEqual([]);
	});

	test('responsável: outro só com 400.12', () => {
		expect(validar(entrada({ responsavel: 3 }), dados({ responsavel: { c: 3 } })).semPermissaoResponsavel).toBe(true);
		const r = validar(entrada({ responsavel: 3 }), dados({ responsavel: { c: 3 }, pode400_12: true }));
		expect(r.semPermissaoResponsavel).toBe(false);
		expect(r.plano.responsavel).toBe(3);
		expect(validar(entrada({ responsavel: 3 }), dados({ pode400_12: true })).problemas[0]).toMatch(/Responsável 3 não encontrado/);
	});

	test('código da produção: digitado repetido só é recusado com o parâmetro em Não', () => {
		expect(validar(entrada({ cod_producao: '1125' }), dados({ codigoEmUso: true })).problemas).toEqual([]);
		const r = validar(entrada({ cod_producao: '1125' }), dados({ codigoEmUso: true, parametros: { ...dados().parametros, repetir: 'N' } }));
		expect(r.problemas[0]).toMatch(/Já existe uma ordem de produção com o código 0001125/);
		expect(validar(entrada({ cod_producao: 'X1' }), dados()).problemas[0]).toMatch(/só números/);
	});

	test('série: produto e componente por série com controle diferente de lote -> no máximo 1', () => {
		const d = dados({ produto: { ...dados().produto, serie: 'S' }, componentes: new Map([comp(140, { serie: 'S' }), comp(142)]), parametros: { ...dados().parametros, contrLoteSerie: 'S' } });
		expect(validar(entrada(), d).problemas[0]).toMatch(/no máximo 1 unidade/);
		expect(validar(entrada({ quantidade: 1 }), d).problemas).toEqual([]);
		expect(validar(entrada(), { ...d, parametros: { ...d.parametros, contrLoteSerie: 'L' } }).problemas).toEqual([]);
	});

	test('empresa não liberada, início inválido, previsão antes do início e lote longo', () => {
		const r = validar(entrada({ inicio: 'x', lote: 'x'.repeat(21) }), dados({ empresaLiberada: false }));
		expect(r.problemas).toEqual(expect.arrayContaining([expect.stringMatching(/não está liberada/), expect.stringMatching(/data e a hora de início/), 'Lote: no máximo 20 caracteres.']));
		expect(validar(entrada({ previsao: '2026-11-05 08:00' }), dados()).problemas[0]).toMatch(/antes do início/);
	});

	test('características: sem envio, as do produto; enviadas, as conferidas', () => {
		const doProduto = [{ caracteristica: 1, descricao: 'Comprimento', unidade: 'MM', tipo: 'NUMERO', valor: 6000 }];
		const cad = { caracteristicasProduto: doProduto, caracteristicas: new Map([[1, { descricao: 'Comprimento', unidade: 'MM', tipo: 'NUMERO' }]]) };
		expect(validar(entrada(), dados(cad)).plano.caracteristicas).toEqual(doProduto);
		expect(validar(entrada({ caracteristicas: [] }), dados(cad)).plano.caracteristicas).toEqual([]);
		expect(validar(entrada({ caracteristicas: [{ caracteristica: 1, valor: '2,5' }] }), dados(cad)).plano.caracteristicas[0].valor).toBe(2.5);
		expect(validar(entrada({ caracteristicas: [{ caracteristica: 8, valor: 1 }] }), dados(cad)).problemas.join()).toMatch(/código 8 não encontrado/);
	});

	test('referência gravada só com "Buscar o produto na produção por" = Referência (4)', () => {
		expect(validar(entrada(), dados()).plano.referencia).toBeUndefined();
		expect(validar(entrada(), dados({ referencia: 33, parametros: { ...dados().parametros, codProdProducao: 4 } })).plano.referencia).toBe(33);
	});
});

describe('validar: alteração', () => {
	const opAtual = (id, etapa, extra = {}) => ({ id, etapa, roteiro: 13, descricao: ETAPAS.get(etapa).descricao, tempo: ETAPAS.get(etapa).tempo, setup: ETAPAS.get(etapa).setup,
		recurso: ETAPAS.get(etapa).recurso, celula: ETAPAS.get(etapa).celula, ferramenta: 0, cod_barras: `x${id}`, apontada: false, data_inicio: null, data_fim: null, ...extra });
	const atual = (extra = {}) => {
		const ops = extra.ops || [opAtual(1, 45), opAtual(2, 46)];
		const comps = [{ produto: 140, quantidade: 4, setor: 1, custo: 8 }, { produto: 142, quantidade: 0.8, setor: 1, custo: 8 }];
		return { produto: 180, quantidade: 2, situacao: 'A', filial: 1, codProducao: '0001125', inicio: '2026-11-06 08:00:00', previsao: '2026-11-06 09:20:00',
			setorAcabado: 2, responsavel: 7, lote: '', observacoes: '', urgente: 'N', travas: [], componentes: new Map(comps.map((c) => [c.produto, c])), componentesLista: comps,
			operacoes: new Map(ops.map((o) => [o.id, o])), operacoesLista: ops, pedidosLista: [], ...extra };
	};
	const alt = (e, d) => validar(normalizarEntrada(e), d, { edicao: true });

	test('sem mudanças de produto: mantém código, componentes (custo gravado) e operações no lugar', () => {
		const r = alt({ lote: 'L1' }, dados({ atual: atual() }));
		expect(r.problemas).toEqual([]);
		expect(r.conflitos).toEqual([]);
		expect(r.plano).toMatchObject({ codProducao: '0001125', lote: 'L1', quantidade: 2 });
		expect(r.plano.operacoes.map((o) => o.id)).toEqual([1, 2]);
		expect(r.plano.componentes.map((c) => c.custo)).toEqual([8, 8]);
		expect(r.plano.caracteristicas).toBeUndefined(); // sem envio, as gravadas ficam
	});

	test('o produto não muda', () => {
		expect(alt({ produto: 146 }, dados({ atual: atual() })).problemas[0]).toMatch(/produto da ordem não muda/);
	});

	test('OP encerrada: 409', () => {
		expect(alt({ lote: 'x' }, dados({ atual: atual({ situacao: 'E' }) })).conflitos[0]).toMatch(/encerrada/);
	});

	test('com apontamento: quantidade e componentes travados; operação apontada não sai, não muda e não troca de posição', () => {
		const d = dados({ atual: atual({ travas: ['tem apontamento de produção'], ops: [opAtual(1, 45, { apontada: true }), opAtual(2, 46)] }) });
		expect(alt({ quantidade: 3 }, d).conflitos).toEqual(expect.arrayContaining([expect.stringMatching(/quantidade não pode mudar/), expect.stringMatching(/componentes não podem mudar/)]));
		expect(alt({ operacoes: [{ id: 2, etapa: 46 }] }, d).conflitos[0]).toMatch(/não pode ser removida/);
		expect(alt({ operacoes: [{ id: 2, etapa: 46 }, { id: 1, etapa: 45 }] }, d).conflitos[0]).toMatch(/não pode mudar de posição/);
		expect(alt({ operacoes: [{ id: 1, etapa: 45, tempo: '01:00:00' }, { id: 2, etapa: 46 }] }, d).conflitos[0]).toMatch(/não pode ser alterada/);
		// A operação ainda não apontada pode mudar, e uma nova pode entrar no fim
		const ok = alt({ operacoes: [{ id: 1, etapa: 45 }, { id: 2, etapa: 46, tempo: '00:50:00' }, { etapa: 60 }] }, d);
		expect(ok.conflitos).toEqual([]);
		expect(ok.plano.operacoes.map((o) => [o.id, o.etapa, o.tempo])).toEqual([[1, 45, '00:20:00'], [2, 46, '00:50:00'], [0, 60, '00:30:00']]);
	});

	test('operação de outra OP é recusada', () => {
		expect(alt({ operacoes: [{ id: 555, etapa: 45 }] }, dados({ atual: atual() })).problemas[0]).toMatch(/não pertence a esta ordem/);
	});

	test('responsável: manter o atual não exige 400.12', () => {
		const r = alt({ responsavel: 7 }, dados({ atual: atual(), usuario: 1 }));
		expect(r.semPermissaoResponsavel).toBe(false);
	});
});

describe('gravação', () => {
	let chamadas;
	beforeEach(() => {
		chamadas = [];
		db.query.mockReset();
		db.query.mockImplementation(async (sql, opcoes = {}) => {
			chamadas.push(sql.replace(/\s+/g, ' ').trim());
			if (/SHOW COLUMNS/.test(sql)) return [{ Field: 'FERRAMENTA_TIPO' }];
			if (/^\s*SELECT/i.test(sql)) return [];
			if (/^\s*INSERT INTO producoes/.test(sql)) return [500, 1];
			if (/^\s*INSERT INTO operacao_producao/.test(sql)) return [900 + chamadas.length, 1];
			return [0, 1];
		});
	});

	test('criar: producoes, código automático, empenho 1..n, operação + apontamento com o código de barras do desktop, pedidos', async () => {
		const d = dados({ pedidos: new Map([[75, pedido()]]) });
		const { plano } = validar(entrada({ pedidos: [{ pedido: 75, item: 1, quantidade: 2 }] }), d);
		plano.dados = d;
		const r = await servico.criar(plano, { transaction: {} });
		expect(r).toEqual({ codigo: 500, codProducao: '0000500' });
		const ordem = chamadas.filter((s) => /^(INSERT|UPDATE|DELETE)/.test(s)).map((s) => s.split(' ').slice(0, 3).join(' '));
		expect(ordem).toEqual([
			'INSERT INTO producoes', 'UPDATE producoes SET', 'INSERT INTO ajuste_empenho', 'INSERT INTO ajuste_empenho',
			'INSERT INTO operacao_producao', 'INSERT INTO apontamento', 'INSERT INTO operacao_producao', 'INSERT INTO apontamento',
			'DELETE FROM ped_prod', 'INSERT INTO ped_prod',
		]);
		const insercoesOp = db.query.mock.calls.filter(([sql]) => /INSERT INTO operacao_producao/.test(sql)).map(([, o]) => o.replacements);
		expect(insercoesOp.map((x) => [x.codBarras, x.posicao, x.etapa, x.roteiro])).toEqual([['5000000000045', 1, 45, 13], ['5000000000046', 2, 46, 13]]);
	});

	test('criar exige a transação de quem chama', async () => {
		const { plano } = validar(entrada(), dados());
		await expect(servico.criar(plano, {})).rejects.toThrow(/transação/);
	});

	test('o serviço, o formulário e o gerador nunca gravam estoque (prod_setor / mvto_produtos) nem custo', () => {
		const arquivos = ['services/ppcp/ordem_producao.js', 'controllers/ppcp/ordens_producao_cadastro.js', 'controllers/auxiliares/ordem_producao.js']
			.map((a) => fs.readFileSync(path.join(__dirname, '..', '..', a), 'utf8'));
		for (const fonte of arquivos) {
			expect(fonte).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM)[^`;]*\b(prod_setor|mvto_produtos)\b/i);
			expect(fonte).not.toMatch(/require\([^)]*estoque\/movimento/);
			expect(fonte).not.toMatch(/UPDATE[^`;]*cad_prod[^`;]*CUSTO_MEDIO/i);
		}
	});
});
