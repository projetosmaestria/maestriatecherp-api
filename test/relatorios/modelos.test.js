process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = process.env.DB_PREFIX || 'demo';

const { validar } = require('../../services/relatorios/definicao');
const fontes = require('../../services/relatorios/fontes');
const modelos = require('../../services/relatorios/modelos');
const { dados } = require('../../services/relatorios/grafico');

const hoje = '2026-12-24';

describe('modelos prontos', () => {
	const todos = modelos.todos();
	test('chaves e nomes não se repetem e cabem no cadastro', () => {
		expect(new Set(todos.map((m) => m.chave)).size).toBe(todos.length);
		expect(new Set(todos.map((m) => m.nome)).size).toBe(todos.length);
		for (const m of todos) { expect(m.nome.length).toBeLessThanOrEqual(80); expect(m.descricao.length).toBeLessThanOrEqual(250); }
	});
	test.each(todos.map((m) => [m.chave, m]))('%s é válido no catálogo do assunto', (_, m) => {
		const v = validar(m.definicao, fontes.obter(m.fonte), { hoje });
		expect(v.definicao.totais).toEqual(m.definicao.totais);
		expect(v.definicao.grafico).toEqual(m.definicao.grafico);
		expect(!!v.compilado).toBe(!!m.definicao.filtro);
	});
	test('com custo bloqueado, o modelo de lucro é recusado e diz o campo', () => {
		const m = todos.find((x) => x.chave === 'lucro_por_vendedor');
		expect(() => validar(m.definicao, fontes.obter(m.fonte), { hoje, permitido: (k, c) => c.permissao !== '009.11' })).toThrow(/Lucro bruto/);
	});
});

describe('gráfico do relatório', () => {
	const campos = { cidade: { rotulo: 'Cidade', tipo: 'texto' }, dia: { rotulo: 'Dia', tipo: 'data' }, valor: { rotulo: 'Valor', tipo: 'moeda' } };
	const gerar = (tipo, valores, { grupo = 'cidade', funcao = 'soma', chave = (i) => `c${i}`, intervalo = 'dia', direcao = 'asc' } = {}) => dados({ tipo, campo: 'valor', funcao }, {
		texto: (c) => `vazio ${c}`, grupos: [{ campo: grupo, ordem: 'nome', direcao, ...(grupo === 'dia' ? { intervalo } : {}) }], totais: [{ funcao: 'contagem' }, { campo: 'valor', funcao }], campos, rotulo: () => 'Valor', tipoValor: () => 'moeda',
		primeiroNivel: valores.map((v, i) => ({ chaves: [chave(i)], textos: [`G${i}`], totais: [1, v] })),
	});

	test('usa o total escolhido e mantém a ordem do relatório', () => {
		expect(gerar('barras', [5, 9, 2]).pontos).toEqual([{ texto: 'G0', valor: 5 }, { texto: 'G1', valor: 9 }, { texto: 'G2', valor: 2 }]);
	});
	test('grupos demais viram "Outros" sem mudar a soma', () => {
		const valores = Array.from({ length: 30 }, (_, i) => i + 1);
		const g = gerar('pizza', valores);
		expect(g.pontos).toHaveLength(6);
		expect(g.pontos[5]).toMatchObject({ texto: 'Outros (25)', outros: true });
		expect(g.pontos.reduce((s, p) => s + p.valor, 0)).toBe(465);
	});
	test('média não vira "Outros": mostra os maiores e avisa', () => {
		const g = gerar('barras', Array.from({ length: 25 }, (_, i) => i), { funcao: 'media' });
		expect(g.pontos).toHaveLength(20);
		expect(g.pontos.some((p) => p.outros)).toBe(false);
		expect(g.nota).toContain('20 maiores');
	});
	test('pizza deixa o negativo de fora e avisa', () => {
		const g = gerar('pizza', [10, -3]);
		expect(g.pontos).toHaveLength(1);
		expect(g.nota).toContain('negativo');
	});
	test('datas demais: as mais recentes, em ordem', () => {
		const g = gerar('linha', Array.from({ length: 100 }, (_, i) => i), { grupo: 'dia', chave: (i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10) });
		expect(g.pontos).toHaveLength(92);
		expect(g.pontos[0].texto).toBe('G8');
	});
	test.each([
		['dia', ['2026-12-30', '2027-01-02'], ['2026-12-31', '2027-01-01']],
		['mes', ['2026-11', '2027-02'], ['2026-12', '2027-01']],
		['trimestre', ['2026-3', '2027-1'], ['2026-4']],
		['ano', ['2024', '2026'], ['2025']],
	])('%s sem registro entra com zero', (intervalo, chaves, faltam) => {
		const g = gerar('colunas', [5, 7], { grupo: 'dia', intervalo, chave: (i) => chaves[i] });
		expect(g.pontos).toEqual([{ texto: 'G0', valor: 5 }, ...faltam.map((c) => ({ texto: `vazio ${c}`, valor: 0 })), { texto: 'G1', valor: 7 }]);
		const inverso = gerar('colunas', [7, 5], { grupo: 'dia', intervalo, direcao: 'desc', chave: (i) => chaves[1 - i] });
		expect(inverso.pontos.map((p) => p.valor)).toEqual([7, ...faltam.map(() => 0), 5]);
	});
	test('média não ganha zeros, e "Sem data" fica no fim', () => {
		const chaves = ['2026-01-01', '2026-01-04', null];
		const opcoes = { grupo: 'dia', chave: (i) => chaves[i] };
		expect(gerar('linha', [1, 2, 3], { ...opcoes, funcao: 'media' }).pontos).toHaveLength(3);
		expect(gerar('linha', [1, 2, 3], opcoes).pontos.map((p) => p.valor)).toEqual([1, 0, 0, 2, 3]);
	});
	const fonte = fontes.obter('contas_receber');
	const base = { periodo: { data: 'vencimento', tipo: 'mes_atual' }, colunas: ['cliente'], totais: [{ campo: 'valor', funcao: 'media' }] };
	test('recusa gráfico sem grupo, sem o total e pizza de média', () => {
		const g = { tipo: 'pizza', campo: 'valor', funcao: 'media' };
		expect(() => validar({ ...base, grafico: g }, fonte, { hoje })).toThrow(/ao menos um grupo/);
		expect(() => validar({ ...base, grupos: [{ campo: 'cliente' }], grafico: g }, fonte, { hoje })).toThrow(/partes de um todo/);
		expect(() => validar({ ...base, grupos: [{ campo: 'cliente' }], grafico: { ...g, tipo: 'barras', funcao: 'soma' } }, fonte, { hoje })).toThrow(/total do gráfico/);
	});
	test('relatório salvo antes do gráfico continua valendo', () => {
		expect(validar(base, fonte, { hoje }).definicao.grafico).toBeNull();
	});
});
