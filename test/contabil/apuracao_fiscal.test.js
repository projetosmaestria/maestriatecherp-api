/*
 * Testes da Apuração do ICMS e da Apuração do NCM (services/contabil/apuracao_fiscal.js e
 * controllers/contabil/apuracao_fiscal.js), sem banco:
 *   - permissões 313.01 (ICMS) e 1050.01 (NCM) em todas as rotas (403 com o caminho);
 *   - filtros com a lista completa (422) e empresa não liberada;
 *   - ICMS: valores do cabeçalho nas notas de transação L/H, itens por CFOP, isentas, outras, serviços como "Outras",
 *     rateio do cabeçalho só quando há o que ratear, subtotais por grupo e saldo credor/devedor;
 *   - NCM: sinal das entradas em "Ambas", filtro de entrada/saída, busca e ordenação.
 * Rodar: npx jest test/contabil/apuracao_fiscal
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['313.01', '1050.01']) };

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockEstado.permissoes.has(codigo)),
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

const principal = require('../../databases/sq_principal');
const servico = require('../../services/contabil/apuracao_fiscal');
const controller = require('../../controllers/contabil/apuracao_fiscal');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const proximoMes = (() => {
	const [a, m] = hoje.split('-').map(Number);
	return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
})();

function responder(regras) {
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const texto = espaco(sql);
		mockEstado.executados.push({ sql: texto, replacements: opcoes.replacements });
		for (const [expressao, resposta] of regras) {
			if (expressao.test(texto)) return typeof resposta === 'function' ? resposta(texto, opcoes.replacements || {}) : resposta;
		}
		return [];
	});
}
const consulta = (expressao) => mockEstado.executados.find((e) => expressao.test(e.sql));

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const req = (query = {}) => ({ userId: 1, query, params: {}, body: {} });

const EMPRESA = [{ filial: 1, nome: 'Empresa Demo', razao_social: 'Empresa Demo Ltda', cnpj: '11.222.333/0001-81', inscricao: '123', regime: 'N' }];
const nota = (dados) => ({ nota: 1, cfop: '', total_nf: 0, base: 0, icms: 0, servicos: 0, desc_servicos: 0, tipo: 'V', cfop_servico: null, ...dados });
const item = (dados) => ({ nota: 1, cfop: '5.102', total: 0, base: 0, icms: 0, sem_tributos: 0, total_sem_tributos: 0, isento: 0, ...dados });

const regrasIcms = ({ notas = [], itens = [], empresa = EMPRESA } = {}) => [
	[/FROM empresas e WHERE e\.FILIAL = :filial/, empresa],
	[/LEFT JOIN mvto_servicos(_espelho)? MS/, notas],
	[/GROUP BY MP\.CHAVE_MVTO, TRIM\(MP\.CFOP\)/, itens],
	[/FROM demo_publico\.regras_cfop/, [
		{ ent_sai: 'E', cfop: '102', descricao: 'Compra para comercialização' },
		{ ent_sai: 'E', cfop: '102', descricao: 'Demo: outra regra do mesmo CFOP' },
		{ ent_sai: 'S', cfop: '102', descricao: 'Venda de mercadoria' },
		{ ent_sai: 'E', cfop: '353', descricao: 'Aquisição de serviço de transporte' },
	]],
	[/FROM empresas e WHERE e\.FILIAL > 0/, [{ filial: 1, nome: 'Empresa Demo' }]],
];

beforeEach(() => {
	jest.clearAllMocks();
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['313.01', '1050.01']);
});

describe('permissões', () => {
	test.each([
		['icms', '313.01', /313 - Apuração de ICMS &gt; Marcar Acessar \(313\.01\)/],
		['icmsNotas', '313.01', /313\.01/],
		['icmsOpcoes', '313.01', /313\.01/],
		['ncm', '1050.01', /1050 - Apuração por NCM &gt; Marcar Acessar \(1050\.01\)/],
		['ncmNotas', '1050.01', /1050\.01/],
		['ncmOpcoes', '1050.01', /1050\.01/],
	])('%s sem %s responde 403 com o caminho', async (rota, codigo, caminho) => {
		mockEstado.permissoes = new Set();
		responder(regrasIcms());
		const res = resposta();
		await controller[rota](req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe(codigo);
		expect(res.corpo.message).toMatch(caminho);
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('a permissão de uma apuração não libera a outra', async () => {
		mockEstado.permissoes = new Set(['313.01']);
		responder(regrasIcms());
		const res = resposta();
		await controller.ncm(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31' }), res);
		expect(res.statusCode).toBe(403);
	});
});

describe('filtros', () => {
	test('ICMS: lista todos os problemas numa resposta só (422)', async () => {
		responder(regrasIcms());
		const res = resposta();
		await controller.icms(req({ competencia: proximoMes, livro: 'abc' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual([
			'Escolha a empresa.',
			'A competência não pode ser posterior ao mês atual.',
			'O número do livro deve ser um número de 0 a 999999.',
		]);
	});

	test('NCM: datas obrigatórias e na ordem (422)', async () => {
		responder(regrasIcms());
		const res = resposta();
		await controller.ncm(req({ filial: 1, inicio: '2026-02-10', fim: '2026-02-01' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['A data inicial não pode ser posterior à data final.']);
	});

	test('empresa não liberada ao usuário é recusada', async () => {
		mockEstado.liberadas = [2];
		responder(regrasIcms());
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros[0]).toMatch(/não está liberada para você/);
	});

	test('opções só com as empresas liberadas e a competência do mês anterior', async () => {
		mockEstado.liberadas = [1];
		responder(regrasIcms());
		const res = resposta();
		await controller.icmsOpcoes(req(), res);
		expect(res.statusCode).toBe(200);
		expect(consulta(/FROM empresas e WHERE e\.FILIAL > 0/).sql).toMatch(/AND e\.FILIAL IN \(1\)/);
		expect(res.corpo.empresas).toEqual([{ valor: 1, texto: '1 - Empresa Demo' }]);
		expect(res.corpo.competencia_inicial < hoje.slice(0, 7)).toBe(true);
	});
});

describe('Apuração do ICMS', () => {
	test('regras do desktop: cabeçalho nas notas L/H, itens por CFOP, isentas, outras, serviços e saldo devedor', async () => {
		responder(regrasIcms({
			notas: [
				nota({ nota: 1, cfop: '1.102', total_nf: 1000, base: 1000, icms: 190, tipo: 'C' }),
				nota({ nota: 2, cfop: '1.353', total_nf: 500, base: 400, icms: 48, tipo: 'H' }),
				nota({ nota: 3, cfop: '5.102', total_nf: 2300, base: 1800, icms: 342, tipo: 'V', servicos: 150, desc_servicos: 10, cfop_servico: '5.933' }),
			],
			itens: [
				item({ nota: 1, cfop: '1.102', total: 1000, base: 1000, icms: 190 }),
				item({ nota: 3, cfop: '5.102', total: 2000, base: 1800, icms: 342, isento: 100 }),
			],
		}));
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.statusCode).toBe(200);
		const c = res.corpo;
		// Itens das notas de transação L/H não são lidos
		expect(consulta(/GROUP BY MP\.CHAVE_MVTO/).sql).toMatch(/T\.TIPO NOT IN \('L', 'H'\)/);
		expect(consulta(/LEFT JOIN mvto_servicos(_espelho)? MS/).sql).toMatch(/N\.CANCELADA = 'N' AND S\.GERAR = 'S'/);
		expect(c.entradas.map((l) => [l.cfop, l.descricao, l.valor, l.base, l.imposto, l.outras])).toEqual([
			['1.102', 'Compra para comercialização', 1000, 1000, 190, 0],
			['1.353', 'Aquisição de serviço de transporte', 500, 400, 48, 100],
		]);
		expect(c.saidas.map((l) => [l.cfop, l.valor, l.base, l.imposto, l.isento, l.outras])).toEqual([
			['5.102', 2000, 1800, 342, 100, 100],
			['5.933', 140, 0, 0, 0, 140],
		]);
		expect(c.subtotais[1]).toMatchObject({ descricao: 'Entradas do estado', imposto: 238 });
		expect(c).toMatchObject({ creditos: 238, debitos: 342, saldo: -104, saldo_texto: 'Saldo devedor (a recolher)', notas: 3, notas_rateadas: 0 });
		expect(c.competencia_texto).toBe('01/2026');
		expect(c.periodo).toEqual({ inicio: '2026-01-01', fim: '2026-01-31' });
	});

	test('rateio do cabeçalho nos itens sem impostos, pelo valor de cada item', async () => {
		responder(regrasIcms({
			notas: [nota({ nota: 7, total_nf: 1000, base: 1000, icms: 190 })],
			itens: [
				item({ nota: 7, cfop: '5.102', total: 600, sem_tributos: 1, total_sem_tributos: 600 }),
				item({ nota: 7, cfop: '5.405', total: 400, sem_tributos: 1, total_sem_tributos: 400 }),
			],
		}));
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.corpo.saidas.map((l) => [l.cfop, l.base, l.imposto])).toEqual([['5.102', 600, 114], ['5.405', 400, 76]]);
		expect(res.corpo.notas_rateadas).toBe(1);
	});

	test('item sem impostos e cabeçalho sem ICMS: nada a ratear e nenhum aviso', async () => {
		responder(regrasIcms({
			notas: [nota({ nota: 8, total_nf: 300 })],
			itens: [item({ nota: 8, total: 300, sem_tributos: 2, total_sem_tributos: 300 })],
		}));
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.corpo.saidas[0]).toMatchObject({ valor: 300, base: 0, outras: 300 });
		expect(res.corpo).toMatchObject({ notas_rateadas: 0, saldo: 0, saldo_texto: 'Saldo credor' });
	});

	test('CFOP vazio vai para o bloco dos não identificados', async () => {
		responder(regrasIcms({ notas: [nota({ nota: 9 })], itens: [item({ nota: 9, cfop: '', total: 50 })] }));
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.corpo.outros).toHaveLength(1);
		expect(res.corpo.outros[0]).toMatchObject({ cfop: '', grupo: 0, valor: 50 });
	});

	test('isentas só no regime normal', async () => {
		responder(regrasIcms({ empresa: [{ ...EMPRESA[0], regime: 'S' }] }));
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), resposta());
		expect(consulta(/GROUP BY MP\.CHAVE_MVTO/).replacements.normal).toBe(0);
	});
});

describe('Apuração do NCM', () => {
	const linhas = [
		{ ncm: '3917.23.00', cfop: '5.102', descricao: 'Tubos de PVC', qtde: 10, total: 250, descontos: 10, totliq: 240, notas: 2, produtos: 1 },
		{ ncm: '2523.29.10', cfop: '1.102', descricao: 'Cimentos', qtde: -20, total: -600, descontos: 0, totliq: -600, notas: 1, produtos: 1 },
		{ ncm: '2523.29.10', cfop: '5.102', descricao: 'Cimentos', qtde: 30, total: 1350, descontos: 0, totliq: 1350, notas: 3, produtos: 1 },
	];
	const regrasNcm = () => [
		[/FROM empresas e WHERE e\.FILIAL = :filial/, EMPRESA],
		[/GROUP BY COALESCE\(NULLIF\(TRIM\(CF\.NCM\)/, linhas],
	];

	test('"Ambas": entradas subtraem, só itens TIPO F com produto, totais e ordem por NCM', async () => {
		responder(regrasNcm());
		const res = resposta();
		await controller.ncm(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31' }), res);
		expect(res.statusCode).toBe(200);
		const sql = consulta(/GROUP BY COALESCE/).sql;
		expect(sql).toMatch(/IF\(T\.ENT_SAI = 'S', 1, -1\) \* MP\.QUANTIDADE/);
		expect(sql).toMatch(/MP\.TIPO = 'F'/);
		expect(sql).toMatch(/AND MP\.PRODUTO > 0/);
		expect(res.corpo).toMatchObject({ tipo: 'A', total: 3, ncms: 2, periodo_texto: '01/01/2026 até 31/01/2026' });
		expect(res.corpo.totais).toEqual({ qtde: 20, total: 1000, descontos: 10, totliq: 990 });
		expect(res.corpo.data.map((l) => `${l.ncm} ${l.cfop}`)).toEqual(['2523.29.10 1.102', '2523.29.10 5.102', '3917.23.00 5.102']);
	});

	test('só entradas: filtro pela transação e sem sinal', async () => {
		responder(regrasNcm());
		await controller.ncm(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31', tipo: 'e' }), resposta());
		const c = consulta(/GROUP BY COALESCE/);
		expect(c.sql).toMatch(/AND T\.ENT_SAI = :ent_sai/);
		expect(c.sql).not.toMatch(/IF\(T\.ENT_SAI/);
		expect(c.replacements.ent_sai).toBe('E');
	});

	test('busca por dígitos do NCM ou pela descrição e ordem pelo total', async () => {
		responder(regrasNcm());
		let res = resposta();
		await controller.ncm(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31', texto: '3917' }), res);
		expect(res.corpo.data.map((l) => l.ncm)).toEqual(['3917.23.00']);
		res = resposta();
		await controller.ncm(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31', texto: 'cimento', ordem: JSON.stringify([{ campo: 'total', ordem: 'desc' }]) }), res);
		expect(res.corpo.data.map((l) => l.totliq)).toEqual([1350, -600]);
	});

	test('notas: NCM obrigatório (422)', async () => {
		responder(regrasNcm());
		const res = resposta();
		await controller.ncmNotas(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.message).toBe('Informe o NCM.');
	});
});

describe('Apuração do ICMS no espelho fiscal', () => {
	const contagens = (fora, dentro) => [
		[/NOT EXISTS \(SELECT 1 FROM cad_nf_espelho E/, [{ n: fora }]],
		[/SELECT COUNT\(\*\) n FROM cad_nf_espelho N/, [{ n: dentro }]],
	];

	test('lê notas, itens, tributos e serviços só das tabelas do espelho', async () => {
		responder([...contagens(0, 1), ...regrasIcms({
			notas: [nota({ nota: 3, cfop: '5.102', total_nf: 100, base: 100, icms: 18 })],
			itens: [item({ nota: 3, total: 100, base: 100, icms: 18 })],
		})]);
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.statusCode).toBe(200);
		expect(consulta(/LEFT JOIN mvto_servicos/).sql).toMatch(/FROM cad_nf_espelho N .*LEFT JOIN mvto_servicos_espelho MS/);
		expect(consulta(/GROUP BY MP\.CHAVE_MVTO/).sql).toMatch(/FROM cad_nf_espelho N .*JOIN mvto_produtos_espelho MP .*LEFT JOIN mvto_tributos_espelho TB/);
		expect(res.corpo).toMatchObject({ origem: 'Espelho fiscal', espelho: { pendentes: 0, no_espelho: 1, mensagem: '' } });
	});

	test('notas do faturamento fora do espelho geram o aviso', async () => {
		responder([...contagens(2, 5), ...regrasIcms()]);
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.corpo.espelho).toMatchObject({ pendentes: 2, no_espelho: 5 });
		expect(res.corpo.espelho.mensagem).toMatch(/^2 notas do faturamento desta competência ainda não estão no espelho fiscal/);
		// A conferência usa as mesmas regras da apuração sobre o faturamento
		expect(consulta(/NOT EXISTS/).sql).toMatch(/FROM cad_nf N .*S\.GERAR = 'S'/);
	});

	test('espelho vazio na competência: período não sincronizado', async () => {
		responder([...contagens(1, 0), ...regrasIcms()]);
		const res = resposta();
		await controller.icms(req({ filial: 1, competencia: '2026-01' }), res);
		expect(res.corpo.espelho.mensagem).toMatch(/^Período não sincronizado/);
	});

	test('a janela de notas do CFOP lê os dados das notas do espelho', async () => {
		responder([...regrasIcms({
			notas: [nota({ nota: 3, cfop: '5.102', total_nf: 100 })],
			itens: [item({ nota: 3, total: 100 })],
		}), [/WHERE N\.CODIGO IN \(:codigos\)/, [{ nota: 3, numero: 10, serie: 1 }]]]);
		const res = resposta();
		await controller.icmsNotas(req({ filial: 1, competencia: '2026-01', cfop: '5.102' }), res);
		expect(res.statusCode).toBe(200);
		expect(consulta(/WHERE N\.CODIGO IN/).sql).toMatch(/FROM cad_nf_espelho N/);
		expect(res.corpo.total).toBe(1);
	});

	test('a Apuração do NCM continua lendo o faturamento', async () => {
		responder([[/FROM empresas e WHERE e\.FILIAL = :filial/, EMPRESA]]);
		const res = resposta();
		await controller.ncm(req({ filial: 1, inicio: '2026-01-01', fim: '2026-01-31' }), res);
		expect(consulta(/GROUP BY .*TRIM\(MP\.CFOP\)/).sql).toMatch(/FROM cad_nf N .*JOIN mvto_produtos MP /);
	});
});
