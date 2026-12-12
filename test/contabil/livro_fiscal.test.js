/*
 * Testes do livro fiscal (services/contabil/livro_fiscal.js, controllers/contabil/livro_fiscal.js) e do termo de
 * abertura/encerramento (services/documentos/provedores/livro_fiscal.js), sem banco:
 *   - permissões 069.01 (entradas), 097.01 (saídas) e 067.01 (termo): 403 com o caminho;
 *   - filtros com a lista completa (422): período, CFOP do sentido errado, situação inválida, empresa não liberada;
 *   - linhas: produtos (valor contábil com acessórias, IPI e ST), serviços (ISS na coluna própria), CT-e e complemento
 *     pelo cabeçalho, nota sem itens, rateio do cabeçalho, suprimir 1.403/2.403, canceladas à parte, agrupamento,
 *     resumos por CFOP/CST/UF, notas divergentes, busca e paginação;
 *   - termo: valores obrigatórios, folhas por extenso no feminino e conversão do texto do desktop.
 * Rodar: npx jest test/contabil/livro_fiscal
 */
process.env.MULTI_EMPRESA = 'N';
const mockEstado = { executados: [], liberadas: null, permissoes: new Set(['069.01', '097.01', '067.01']) };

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
const servico = require('../../services/contabil/livro_fiscal');
const controller = require('../../controllers/contabil/livro_fiscal');
const termo = require('../../services/documentos/provedores/livro_fiscal');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();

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
const req = (query = {}, params = {}) => ({ userId: 1, query, params, body: {} });

const EMPRESA = [{ filial: 1, nome: 'Empresa Demo', razao_social: 'Empresa Demo Ltda', cnpj: '11.222.333/0001-81', inscricao: '123', cidade: 'Maringá', uf: 'PR' }];
const FILTROS = { filial: 1, inicio: '2026-11-01', fim: '2026-11-30' };
const nota = (d) => ({
	nota: 1, numero: 100, serie: 'NF', modelo: '55', data: '2026-11-05', emissao: '2026-11-05', cli_for: 'C', pessoa_codigo: 1,
	pessoa: 'Cliente Demo', uf: 'PR', natureza: 'Venda', tipo: 'V', cancelada: 'N', sit_nfe: 'N', sit_nfse: 'N', cfop: '5.102',
	total_nf: 0, base_icms: 0, icms: 0, base_st: 0, st: 0, ipi: 0, pis: 0, cofins: 0, fcp: 0, fcp_st: 0, iss: 0, ...d,
});
const produto = (d) => ({
	nota: 1, cfop: '5.102', cst: '000', aliquota: 19, mercadorias: 0, acessorias: 0, base_icms: 0, icms: 0, base_st: 0, st: 0,
	ipi: 0, pis: 0, cofins: 0, fcp: 0, fcp_st: 0, sem_tributos: 0, peso_sem_tributos: 0, ...d,
});
const servicoItem = (d) => ({ nota: 1, cfop: '5.933', aliquota: 5, total: 0, iss: 0, pis: 0, cofins: 0, sem_tributos: 0, peso_sem_tributos: 0, ...d });

const regras = ({ notas = [], produtos = [], servicos = [], ctes = [], empresa = EMPRESA } = {}) => [
	[/FROM empresas e WHERE e\.FILIAL = :filial/, empresa],
	[/JOIN mvto_produtos(_espelho)? MP/, produtos],
	[/JOIN mvto_servicos(_espelho)? MS/, servicos],
	[/JOIN mvto_cte MC/, ctes],
	[/LEFT JOIN demo_publico\.cad_clie C/, notas],
	[/FROM demo_publico\.regras_cfop/, [{ ent_sai: 'S', cfop: '102', descricao: 'Venda de mercadoria' }]],
	[/FROM empresas e WHERE e\.FILIAL > 0/, [{ filial: 1, nome: 'Empresa Demo' }]],
	[/FROM series WHERE FILIAL = :filial AND GERAR = 'S'/, [{ codigo: 1, nome: 'NF', modelo: '55' }]],
	[/FROM series WHERE FILIAL = :filial AND CODIGO IN/, (sql, r) => r.codigos.filter((c) => c === 1).map((c) => ({ codigo: c, nome: 'NF', modelo: '55' }))],
];

beforeEach(() => {
	mockEstado.executados = [];
	mockEstado.liberadas = null;
	mockEstado.permissoes = new Set(['069.01', '097.01', '067.01']);
	principal.query.mockReset();
	responder(regras());
});

describe('permissões', () => {
	test.each([['E', '069.01'], ['S', '097.01']])('livro %s sem %s responde 403 com o caminho', async (livro, codigo) => {
		mockEstado.permissoes.delete(codigo);
		const res = resposta();
		await controller.livro(req(FILTROS, { livro }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe(codigo);
		expect(res.corpo.message).toContain('Livro Fiscal');
		expect(principal.query).not.toHaveBeenCalled();
	});

	test('termo sem 067.01 responde 403', async () => {
		mockEstado.permissoes.delete('067.01');
		const res = resposta();
		await controller.termo(req({ filial: 1, livro: 'E', tipo: 'A', numero: 1, folhas: 10 }), res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.permissao).toBe('067.01');
	});

	test('livro desconhecido responde 404', async () => {
		const res = resposta();
		await controller.livro(req(FILTROS, { livro: 'X' }), res);
		expect(res.statusCode).toBe(404);
	});
});

describe('filtros', () => {
	test('lista todos os problemas de uma vez (422)', async () => {
		const res = resposta();
		await controller.livro(req({ filial: 1, inicio: '2026-12-01', fim: '2026-11-01', cfop: '1102', situacoes: 'A,X', agrupar: 'mes' }, { livro: 'S' }), res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(expect.arrayContaining([
			'A data inicial não pode ser posterior à data final.',
			'No livro de saídas o CFOP começa por 5, 6, 7.',
			expect.stringContaining('Situação inválida: X'),
			expect.stringContaining('Agrupamento inválido'),
		]));
	});

	test('período maior que um ano e série de outra empresa', async () => {
		await expect(servico.consultar(req(), 'E', { ...FILTROS, inicio: '2025-01-01', series: '1,9' }))
			.rejects.toMatchObject({ erros: expect.arrayContaining(['O período pode ter no máximo um ano (366 dias).', 'A série 9 não é da empresa escolhida.']) });
	});

	test('empresa não liberada ao usuário', async () => {
		mockEstado.liberadas = [2];
		await expect(servico.consultar(req(), 'S', FILTROS)).rejects.toMatchObject({ erros: [expect.stringContaining('não está liberada')] });
	});

	test('situações padrão sem canceladas e com o sentido do livro', async () => {
		await servico.consultar(req(), 'E', FILTROS);
		const c = consulta(/LEFT JOIN demo_publico\.cad_clie C/);
		expect(c.sql).toContain("N.CANCELADA = 'N'");
		expect(c.replacements).toMatchObject({ ent_sai: 'E', inicio: '2026-11-01', fim_exclusivo: '2026-12-01', sit: ['P', 'T', 'A', 'N'] });
	});

	test('com canceladas marcadas, a consulta não as exclui', async () => {
		await servico.consultar(req(), 'S', { ...FILTROS, situacoes: 'A,N,C' });
		expect(consulta(/LEFT JOIN demo_publico\.cad_clie C/).sql).not.toContain("N.CANCELADA = 'N'");
	});
});

describe('linhas do livro', () => {
	test('produtos: valor contábil com acessórias, IPI, ST e FCP ST; outras = contábil − base', async () => {
		responder(regras({
			notas: [nota({ total_nf: 1300 })],
			produtos: [produto({ mercadorias: 1000, acessorias: 50, ipi: 100, st: 120, fcp_st: 30, base_icms: 1000, icms: 190 })],
		}));
		const d = await servico.consultar(req(), 'S', FILTROS);
		expect(d.data).toHaveLength(1);
		expect(d.data[0]).toMatchObject({ origem: 'produtos', valor_contabil: 1300, base_icms: 1000, icms: 190, outras: 300 });
		expect(d.notas_divergentes).toBe(0);
		expect(d.totais.valor_contabil).toBe(1300);
	});

	test('serviços: ISS na coluna própria, sem ICMS', async () => {
		responder(regras({ notas: [nota({ total_nf: 500, modelo: '99' })], servicos: [servicoItem({ total: 500, iss: 25 })] }));
		const d = await servico.consultar(req(), 'S', FILTROS);
		expect(d.data[0]).toMatchObject({ origem: 'servicos', cfop: '5.933', valor_contabil: 500, iss: 25, icms: 0, base_icms: 0 });
	});

	test('CT-e e complemento pelo cabeçalho; nota sem itens também aparece', async () => {
		responder(regras({
			notas: [
				nota({ nota: 1, modelo: '57', tipo: 'H', cfop: '1.353', total_nf: 960, base_icms: 960, icms: 115.2 }),
				nota({ nota: 2, tipo: 'L', total_nf: 0, icms: 38.6 }),
				nota({ nota: 3, total_nf: 200 }),
			],
			ctes: [{ nota: 1, cst: '000', aliquota: 12 }],
		}));
		const d = await servico.consultar(req(), 'E', FILTROS);
		const porNota = Object.fromEntries(d.data.map((l) => [l.nota, l]));
		expect(porNota[1]).toMatchObject({ origem: 'conhecimento', aliquota: 12, cst: '000', valor_contabil: 960, icms: 115.2 });
		expect(porNota[2]).toMatchObject({ origem: 'complemento', icms: 38.6 });
		expect(porNota[3]).toMatchObject({ origem: 'cabecalho', valor_contabil: 200 });
	});

	test('rateia o ICMS do cabeçalho nos itens sem impostos', async () => {
		responder(regras({
			notas: [nota({ total_nf: 1000, base_icms: 1000, icms: 190 })],
			produtos: [
				produto({ cfop: '5.102', mercadorias: 600, sem_tributos: 1, peso_sem_tributos: 600 }),
				produto({ cfop: '5.405', cst: '060', aliquota: 0, mercadorias: 400, sem_tributos: 1, peso_sem_tributos: 400 }),
			],
		}));
		const d = await servico.consultar(req(), 'S', FILTROS);
		expect(d.notas_rateadas).toBe(1);
		expect(d.data.map((l) => l.icms)).toEqual([114, 76]);
		expect(d.data.every((l) => l.rateio)).toBe(true);
	});

	test('suprimir zera base e ICMS só dos CFOP 1.403 e 2.403', async () => {
		responder(regras({
			notas: [nota({ cli_for: 'F', total_nf: 300 })],
			produtos: [
				produto({ cfop: '1.403', mercadorias: 100, base_icms: 100, icms: 18 }),
				produto({ cfop: '1.102', mercadorias: 200, base_icms: 200, icms: 36 }),
			],
		}));
		const d = await servico.consultar(req(), 'E', { ...FILTROS, suprimir: 'S' });
		const l = Object.fromEntries(d.data.map((x) => [x.cfop, x]));
		expect(l['1.403']).toMatchObject({ base_icms: 0, icms: 0, outras: 100 });
		expect(l['1.102']).toMatchObject({ base_icms: 200, icms: 36 });
	});

	test('canceladas ficam fora dos totais e dos resumos', async () => {
		responder(regras({
			notas: [nota({ nota: 1, total_nf: 100 }), nota({ nota: 2, numero: 101, total_nf: 50, cancelada: 'S' })],
			produtos: [produto({ nota: 1, mercadorias: 100 }), produto({ nota: 2, mercadorias: 50 })],
		}));
		const d = await servico.consultar(req(), 'S', { ...FILTROS, situacoes: 'A,N,C' });
		expect(d.total).toBe(2);
		expect(d.notas).toBe(1);
		expect(d.totais.valor_contabil).toBe(100);
		expect(d.canceladas).toMatchObject({ notas: 1, valor_contabil: 50 });
		expect(d.resumos.cfop).toEqual([expect.objectContaining({ cfop: '5.102', notas: 1, valor_contabil: 100, descricao: 'Venda de mercadoria' })]);
	});

	test('agrupamento por UF com subtotais, resumos e busca', async () => {
		responder(regras({
			notas: [nota({ nota: 1, uf: 'SP', total_nf: 100, pessoa: 'Alfa' }), nota({ nota: 2, numero: 200, uf: 'PR', total_nf: 40, pessoa: 'Beta' })],
			produtos: [produto({ nota: 1, mercadorias: 100 }), produto({ nota: 2, mercadorias: 40, cfop: '6.102', aliquota: 12 })],
		}));
		const d = await servico.consultar(req(), 'S', { ...FILTROS, agrupar: 'uf' });
		expect(d.data.map((l) => l.uf)).toEqual(['PR', 'SP']);
		expect(d.grupos.map((g) => [g.rotulo, g.valor_contabil])).toEqual([['PR', 40], ['SP', 100]]);
		expect(d.resumos.uf).toHaveLength(2);
		expect(d.resumos.cst).toHaveLength(2);
		const busca = await servico.consultar(req(), 'S', { ...FILTROS, texto: 'beta' });
		expect(busca.data.map((l) => l.nota)).toEqual([2]);
		const pagina = await servico.consultar(req(), 'S', { ...FILTROS, limit: 1, offset: 1 });
		expect(pagina.total).toBe(2);
		expect(pagina.data).toHaveLength(1);
	});

	test('avisa as notas cujos itens não somam o total', async () => {
		responder(regras({ notas: [nota({ total_nf: 130 })], produtos: [produto({ mercadorias: 100 })] }));
		const d = await servico.consultar(req(), 'S', FILTROS);
		expect(d.notas_divergentes).toBe(1);
		expect(d.divergentes[0]).toMatchObject({ total_nf: 130, soma_itens: 100 });
	});

	test('filtro de CFOP aceita 5102 e 5.102', async () => {
		responder(regras({
			notas: [nota({ total_nf: 150 })],
			produtos: [produto({ cfop: '5.102', mercadorias: 100 }), produto({ cfop: '5.405', mercadorias: 50 })],
		}));
		const d = await servico.consultar(req(), 'S', { ...FILTROS, cfop: '5102' });
		expect(d.data.map((l) => l.cfop)).toEqual(['5.102']);
	});
});

describe('opções e séries', () => {
	test('opções com o mês anterior e as situações padrão', async () => {
		const res = resposta();
		await controller.opcoes(req({ livro: 'S' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.empresas).toEqual([{ valor: 1, texto: '1 - Empresa Demo' }]);
		expect(res.corpo.situacoes.filter((s) => s.padrao).map((s) => s.valor)).toEqual(['A', 'N']);
		expect(res.corpo.inicio_inicial).toMatch(/^\d{4}-\d{2}-01$/);
	});

	test('séries da empresa que geram livro', async () => {
		const res = resposta();
		await controller.series(req({ filial: 1 }), res);
		expect(res.corpo.data).toEqual([{ valor: 1, texto: '001 - NF (modelo 55)' }]);
	});
});

describe('termo de abertura/encerramento', () => {
	test('valores obrigatórios (422 com a lista)', async () => {
		await expect(termo.lerValores(req(), { livro: 'X', tipo: 'Z', numero: '0', folhas: '', modelo: 'x'.repeat(21) }))
			.rejects.toMatchObject({
				erros: expect.arrayContaining([
					'Escolha a empresa.', 'Escolha o livro: entradas ou saídas.', 'Escolha se o termo é de abertura ou de encerramento.',
					'Informe o número do livro (de 1 a 999999).', 'Informe a quantidade de folhas (de 1 a 99999).',
					'O modelo do livro pode ter até 20 caracteres.',
				]),
			});
	});

	test('folhas por extenso no feminino', () => {
		expect(termo.extensoFeminino(500)).toBe('quinhentas');
		expect(termo.extensoFeminino(2)).toBe('duas');
		expect(termo.extensoFeminino(2502)).toBe('duas mil quinhentas e duas');
		expect(termo.extensoFeminino(1)).toBe('uma');
	});

	test('texto do desktop: marcadores trocados e HTML limpo', () => {
		const m = termo.converterDesktop('<html><body><p>Livro »B5 nº »B3 da »A0</p><script>alert(1)</script></body></html>', 'H');
		expect(m).toContain('{{termo.livro_minusculo}}');
		expect(m).toContain('{{termo.numero}}');
		expect(m).toContain('{{empresa.razao_social}}');
		expect(m).not.toContain('<script');
		expect(termo.converterDesktop('Linha »B3\nSegunda', 'M')).toBe('<p>Linha {{termo.numero}}</p><p>Segunda</p>');
		expect(termo.converterDesktop('   ', 'H')).toBe('');
	});
});

describe('origem: espelho fiscal (padrão) ou notas do faturamento', () => {
	test('padrão: lê as tabelas do espelho e confere as notas fora dele', async () => {
		responder([[/NOT EXISTS \(SELECT 1 FROM cad_nf_espelho E/, [{ n: 2 }]], [/SELECT COUNT\(\*\) n FROM cad_nf_espelho N/, [{ n: 10 }]], ...regras()]);
		const res = resposta();
		await controller.livro(req(FILTROS, { livro: 'S' }), res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.origem).toBe('espelho');
		expect(consulta(/LEFT JOIN demo_publico\.cad_clie C/).sql).toMatch(/FROM cad_nf_espelho N/);
		expect(consulta(/JOIN mvto_produtos_espelho MP/).sql).toMatch(/LEFT JOIN mvto_tributos_espelho B/);
		expect(res.corpo.espelho).toMatchObject({ pendentes: 2, no_espelho: 10 });
		expect(res.corpo.espelho.mensagem).toMatch(/2 notas do faturamento deste período ainda não estão no espelho/);
		// a conferência usa as notas do faturamento com os mesmos filtros
		expect(consulta(/NOT EXISTS \(SELECT 1 FROM cad_nf_espelho E/).sql).toMatch(/FROM cad_nf N .*T\.ENT_SAI = :ent_sai/);
	});

	test('período não sincronizado', async () => {
		responder([[/NOT EXISTS \(SELECT 1 FROM cad_nf_espelho E/, [{ n: 5 }]], [/SELECT COUNT\(\*\) n FROM cad_nf_espelho N/, [{ n: 0 }]], ...regras()]);
		const res = resposta();
		await controller.livro(req(FILTROS, { livro: 'S' }), res);
		expect(res.corpo.espelho.mensagem).toMatch(/^Período não sincronizado/);
	});

	test('origem=notas: lê o faturamento, sem conferência do espelho', async () => {
		const res = resposta();
		await controller.livro(req({ ...FILTROS, origem: 'notas' }, { livro: 'S' }), res);
		expect(res.corpo.origem).toBe('notas');
		expect(res.corpo.espelho).toBeNull();
		expect(consulta(/LEFT JOIN demo_publico\.cad_clie C/).sql).toMatch(/FROM cad_nf N /);
		expect(consulta(/cad_nf_espelho/)).toBeUndefined();
	});

	test('origem inválida: 422', async () => {
		const res = resposta();
		await controller.livro(req({ ...FILTROS, origem: 'x' }, { livro: 'S' }), res);
		expect(res.statusCode).toBe(422);
		expect(JSON.stringify(res.corpo)).toMatch(/Origem inválida/);
	});
});
