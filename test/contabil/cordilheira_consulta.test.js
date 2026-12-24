process.env.MULTI_EMPRESA = 'N'; // os catálogos montam o nome dos bancos

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${String(v).replace(/'/g, "''")}'` }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`), permitidas: jest.fn(async () => [1]) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (nome) => `demo_${nome}`, prefixo: () => 'demo' }));
jest.mock('../../controllers/contabil/competencia_filtros', () => ({ ...jest.requireActual('../../controllers/contabil/competencia_filtros'), empresas: jest.fn(async () => [{ valor: 1, texto: '1 - Matriz' }]) }));

const principal = require('../../databases/sq_principal');
const consulta = require('../../services/contabil/cordilheira/consulta');
const filtros = require('../../controllers/contabil/cordilheira_filtros');

const req = { userId: 7 };
const LOTE = { lote: 77, empresa: 1, empresa_nome: 'Matriz', data_inicial: '2026-12-10', data_final: '2026-12-10', situacao: 'E', qtd_lancamentos: '2', total: '201.10', alterados_depois: '1', da_web: 'S', arquivo: 'LOTD00077.TXT' };
let consultas;
/** `respostas`: [regra, linhas], na ordem em que valem. */
function banco(...respostas) {
	consultas = [];
	principal.query.mockImplementation(async (sql, { replacements } = {}) => {
		const t = sql.replace(/\s+/g, ' ').trim();
		consultas.push({ sql: t, replacements });
		const achada = respostas.find(([regra]) => regra.test(t));
		return achada ? achada[1] : [];
	});
}
const falhar = (p) => p.then(() => { throw new Error('era para falhar'); }, (e) => e);
beforeEach(() => banco([/^SELECT COUNT/, [{ total: '3', valor: '10.05' }]], [/^SELECT x.ID_LOTE/, [LOTE]]));

describe('listagem', () => {
	test('só empresas liberadas, com os totais do filtro', async () => {
		const r = await consulta.listar(req, {});
		expect(r).toMatchObject({ total: 3, totais: { valor: 10.05 } });
		expect(r.data[0]).toMatchObject({ codigo: 77, empresa_texto: '1 - Matriz', situacao_nome: 'Encerrado', qtd_lancamentos: 2, total: 201.1, alterados_depois: 1, tem_arquivo: true });
		consultas.forEach((c) => expect(c.sql).toContain('x.LIG_ID_FILIAL IN (1)'));
		expect(consultas[1].sql).toMatch(/ORDER BY x.ID_LOTE DESC LIMIT 100 OFFSET 0$/);
	});
	test('filtros da tela vão como valores, nunca no texto do SQL', async () => {
		await consulta.listar(req, { filial: '1', situacao: 'A', data_inicial: '2026-12-01', data_final: '2026-12-31', texto: "50% d'água" });
		expect(consultas[0].replacements).toEqual({ filial: 1, situacao: 'A', de: '2026-12-01', ate: '2026-12-31', busca: "%50\\% d'água%", numero: -1 });
		expect(consultas[0].sql).not.toContain('água');
	});
	test('situação desconhecida e data inválida são ignoradas; número procura pelo lote', async () => {
		await consulta.listar(req, { situacao: "A' OR 1=1", data_inicial: '2026-02-30', texto: '77' });
		expect(consultas[0].replacements).toEqual({ busca: '%77%', numero: 77 });
	});
	test('ordem pela coluna escolhida; coluna fora do catálogo usa a padrão', async () => {
		await consulta.listar(req, { ordem: '[{"campo":"periodo","ordem":"asc"}]', limit: '-1' });
		expect(consultas[1].sql).toMatch(/ORDER BY x.DATA_INICIAL ASC, x.ID_LOTE DESC$/);
		for (const ordem of ['[{"campo":"SENHA","ordem":"asc"}]', '[{"campo":"constructor"}]', '{quebrado']) {
			banco([/^SELECT COUNT/, [{ total: 0 }]]);
			await consulta.listar(req, { ordem });
			expect(consultas[1].sql).toMatch(/ORDER BY x.ID_LOTE DESC LIMIT/);
		}
	});
	test('filtro avançado: contagem antes de aplicar e erro claro', async () => {
		const avancado = JSON.stringify(filtros.ATALHOS[1].definicao);
		expect(await consulta.listar(req, { avancado, somente_total: '1' })).toEqual({ total: 3 });
		expect(consultas).toHaveLength(1);
		expect(consultas[0].sql).toContain('contabil_lote_exportacao_envio');
		expect(await falhar(consulta.listar(req, { avancado: '{"op":"E","itens":[{"campo":"senha","operador":"igual","valor":"1"}]}' }))).toMatchObject({ tipo: 'invalido' });
	});
	test('os filtros prontos valem para o catálogo', async () => {
		for (const a of filtros.ATALHOS) await consulta.listar(req, { avancado: JSON.stringify(a.definicao), somente_total: '1' });
	});
});

describe('lote', () => {
	test('empresa não liberada ou inexistente: não encontrado, também nos lançamentos e nas contas', async () => {
		banco();
		for (const acao of ['ler', 'lancamentos', 'contas']) {
			expect(await falhar(consulta[acao](req, 9))).toMatchObject({ tipo: 'nao_encontrado' });
			expect(consultas.at(-1).sql).toContain('x.LIG_ID_FILIAL IN (1)');
		}
	});
	test('lançamentos com as contas e os códigos do Cordilheira', async () => {
		banco([/^SELECT x.ID_LOTE/, [LOTE]], [/^SELECT COUNT/, [{ total: 1, valor: '100.50' }]],
			[/^SELECT m.ID_MVTO/, [{ id: 5, lote_contabil: 50, data: '2026-12-10', debito: 10, credito: 11, d_contabil: '1.10', d_nome: 'Aluguéis', d_codigo: '1520', c_contabil: '1.11', c_nome: 'Banco', c_codigo: null, historico: 'Aluguel', valor: '100.50' }]]);
		const r = await consulta.lancamentos(req, 77, { texto: 'alu', limit: '10', offset: '20' });
		expect(r).toMatchObject({ total: 1, totais: { valor: 100.5 }, lote: { lote: 77 } });
		expect(r.data[0]).toMatchObject({ id: 5, valor: 100.5, conta_debito: { codigo: 10, cordilheira: '1520' }, conta_credito: { codigo: 11, cordilheira: '' } });
		expect(consultas.at(-1)).toMatchObject({ replacements: { lote: 77, busca: '%alu%', numero: -1 }, sql: expect.stringMatching(/LIMIT 10 OFFSET 20$/) });
	});
	test('resumo por conta: débito e crédito em centavos exatos', async () => {
		banco([/^SELECT x.ID_LOTE/, [LOTE]], [/^SELECT t.conta/, [{ conta: 10, p_contabil: '1.10', p_nome: 'Aluguéis', p_codigo: '1520', debito: '201.10', credito: '0.00' }]]);
		expect((await consulta.contas(req, 77)).data).toEqual([{ codigo: 10, cod_contabil: '1.10', nome: 'Aluguéis', cordilheira: '1520', debito: 201.1, credito: 0 }]);
	});
	test('base sem o script: mensagem para atualizar o banco', async () => {
		const log = jest.spyOn(console, 'error').mockImplementation(() => {});
		principal.query.mockRejectedValue(Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } }));
		expect(await falhar(consulta.listar(req, {}))).toMatchObject({ tipo: 'invalido', message: expect.stringContaining('atualizar o banco') });
		log.mockRestore();
	});
});

test('catálogos: listas com opções, coluna fixa e rótulos', async () => {
	const c = await filtros.catalogo(req);
	expect(c.campos.find((x) => x.campo === 'filial').opcoes).toHaveLength(1);
	expect(c.campos.find((x) => x.campo === 'situacao').opcoes).toEqual([{ valor: 'A', texto: 'Aberto' }, { valor: 'E', texto: 'Encerrado' }]);
	const colunas = Object.values(filtros.colunas());
	expect(colunas.filter((x) => x.fixa)).toHaveLength(1);
	colunas.forEach((x) => { expect(x.rotulo).toBeTruthy(); expect(x.dado).toBeTruthy(); });
	expect(await consulta.opcoes(req)).toEqual({ empresas: [{ valor: 1, texto: '1 - Matriz' }] });
});
