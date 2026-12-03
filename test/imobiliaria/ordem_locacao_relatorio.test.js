/*
 * Testes do relatório "Movimento das locações" da ordem de aluguel (services/imobiliaria/ordem_locacao_relatorio.js e
 * as rotas do controller), sem banco: valores de cada tipo de lançamento, totais, taxa escondida sem a opção, grupos
 * pela ordem de impressão, título gerado de cada linha (o próprio, não o da linha anterior), filtros e permissões.
 * Rodar: npx jest test/imobiliaria/ordem_locacao_relatorio
 */
const mockEstado = { regras: [] };

jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set(['455.01', '455.05', '102.01']);
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => ''), liberada: jest.fn(async () => true) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../services/imobiliaria/ordem_locacao', () => ({
	...jest.requireActual('../../services/imobiliaria/ordem_locacao'),
	lerOuFalhar: jest.fn(async (codigo) => ({ codigo, numero: Number(codigo), filial: 1, situacao: 'F', situacao_nome: 'Faturada', descricao: 'Aluguéis 12/2026', total_valor: 3000 })),
}));

const principal = require('../../databases/sq_principal');
const relatorio = require('../../services/imobiliaria/ordem_locacao_relatorio');
const controller = require('../../controllers/imobiliaria/ordem_locacao');

const espaco = (s) => s.replace(/\s+/g, ' ').trim();
const consultas = [];
const quando = (padrao, resposta) => mockEstado.regras.unshift([padrao, resposta]);
beforeEach(() => {
	mockEstado.regras = [];
	consultas.length = 0;
	mockPermissoes.clear();
	['455.01', '455.05', '102.01'].forEach((p) => mockPermissoes.add(p));
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = espaco(sql);
		consultas.push({ sql: s, repl: opcoes.replacements || {} });
		const regra = mockEstado.regras.find(([p]) => p.test(s));
		return regra ? (typeof regra[1] === 'function' ? regra[1](opcoes.replacements || {}) : regra[1]) : [];
	});
});
function resposta() {
	const r = { statusCode: 200, corpo: null };
	r.status = jest.fn((x) => { r.statusCode = x; return r; });
	r.json = jest.fn((c) => { r.corpo = c; return r; });
	return r;
}

const base = { proprietario: 7, locatario: 9, imovel: 30, locacao: 100, titulo: 0, vigencia_inicial: '2025-01-01', vigencia_final: '2027-12-31', tipo_imovel: 'B',
	imoveis_agrupados: 'Loja 01', parcela: 1, valor_aluguel: 0, valor_desconto: 0, base_ir: 0, deb_cre: 'C', observacao: 'obs', decimo: 'N', vencimento: '2026-12-10',
	repassar: 'S', imovel_nome: 'Loja 01', servico: 1, servico_nome: 'ALUGUEL', locatario_fantasia: 'Loja Fictícia', locatario_nome: 'Loja Fictícia Ltda',
	proprietario_fantasia: 'Prop', proprietario_nome: 'Proprietário Exemplo' };
const lanc = (extra) => ({ ...base, ...extra });
const LINHAS = [
	lanc({ id: 1, tipo: 'P', valor: 900, valor_aluguel: 1000, valor_desconto: 100 }),
	lanc({ id: 2, tipo: 'EX', valor: 50, deb_cre: 'C', servico: 5, servico_nome: 'TAXA DE LIXO' }),
	lanc({ id: 3, tipo: 'EX', valor: 20, deb_cre: 'D', servico: 6, servico_nome: 'REEMBOLSO' }),
	lanc({ id: 4, tipo: 'IR', valor: 30 }),
	lanc({ id: 5, tipo: 'X', valor: 80 }),
	lanc({ id: 6, tipo: 'FT', valor: 400, base_ir: 350, servico: 3, servico_nome: 'FATUR LOJA' }),
	lanc({ id: 7, tipo: 'P', valor: 500, valor_aluguel: 500, locacao: 101, locatario: 10, locatario_nome: 'Outro Locatário', imoveis_agrupados: 'Loja 02', imovel: 31, titulo: 555 }),
];

describe('valores e totais', () => {
	test('cada tipo de lançamento, como o script do relatório', () => {
		expect(relatorio.valores({ tipo: 'P', valor: 900, valor_aluguel: 1000, valor_desconto: 100 })).toMatchObject({ bruto: 1000, desconto: 100, liquido: 900, locacao: 900 });
		expect(relatorio.valores({ tipo: 'FT', valor: 400, base_ir: 350, deb_cre: 'C' })).toMatchObject({ liquido: 350, outros: 400 });
		expect(relatorio.valores({ tipo: 'EX', valor: 20, deb_cre: 'D' })).toMatchObject({ outros: -20 });
		expect(relatorio.valores({ tipo: 'IR', valor: 30 })).toMatchObject({ ir: 30, outros: 0 });
		expect(relatorio.valores({ tipo: 'X', valor: 80 })).toMatchObject({ taxa: 80, outros: 0 });
	});

	test('sem "exibir taxa" a linha da taxa some, mas soma no total; título de cada linha é o dela', async () => {
		quando(/FROM mvto_locacoes M JOIN locacoes A/, LINHAS);
		quando(/FROM locacao_ct_receb a/, [
			{ proprietario: 7, locacao: 100, imovel: 30, decimo: 'N', codigo: 501, documento: 'L-01/001' },
			{ proprietario: 7, locacao: 100, imovel: 30, decimo: 'N', codigo: 501, documento: 'L-01/001' },
		]);
		quando(/FROM dp_financeiro.ct_receb WHERE CODIGO IN/, [{ codigo: 555, documento: 'L-02/001' }]);
		const r = await relatorio.movimento(50, { ordem: 'imovel' }, { verTitulos: true });
		expect(r.totais).toEqual({ bruto: 1500, desconto: 100, locacao: 1400, outros: 430, ir: 30, taxa: 80 });
		expect(r.grupos.map((g) => g.titulo)).toEqual(['Loja 01', 'Loja 02']);
		const linhas = r.grupos[0].proprietarios[0].locacoes[0].linhas;
		expect(linhas.map((l) => l.id)).toEqual([1, 2, 3, 4, 6]);
		expect(linhas.find((l) => l.id === 1).titulos).toEqual([{ codigo: 501, documento: 'L-01/001' }]);
		expect(linhas.find((l) => l.id === 4).titulos).toEqual([]); // I.R. não gera título
		expect(r.grupos[1].proprietarios[0].locacoes[0].linhas[0].titulos).toEqual([{ codigo: 555, documento: 'L-02/001' }]);
		expect(r.qtd_locacoes).toBe(2);
		expect(r.qtd_titulos).toBe(2);
		expect(linhas.find((l) => l.id === 1).observacao).toBe(''); // sem "histórico de observação"
	});

	test('faturamento de loja (F) mostra o título, como a V.41 do desktop; extra E e outros não', async () => {
		quando(/FROM mvto_locacoes M JOIN locacoes A/, [
			lanc({ id: 1, tipo: 'F', valor: 300, servico: 3, servico_nome: 'FATUR LOJA' }),
			lanc({ id: 2, tipo: 'E', valor: 40, servico: 5, servico_nome: 'EXTRA' }),
			lanc({ id: 3, tipo: 'O', valor: 10, servico: 8, servico_nome: 'OUTRO' }),
		]);
		quando(/FROM locacao_ct_receb a/, [{ proprietario: 7, locacao: 100, imovel: 30, decimo: 'N', codigo: 601, documento: 'L-01/002' }]);
		const r = await relatorio.movimento(50, { ordem: 'imovel' }, { verTitulos: true });
		const linhas = r.grupos[0].proprietarios[0].locacoes[0].linhas;
		expect(linhas.find((l) => l.id === 1).titulos).toEqual([{ codigo: 601, documento: 'L-01/002' }]);
		expect(linhas.find((l) => l.id === 2).titulos).toEqual([]);
		expect(linhas.find((l) => l.id === 3).titulos).toEqual([]);
		expect(r.qtd_titulos).toBe(1);
	});

	test('com "exibir taxa" e "observação": a linha da taxa aparece e a observação vem', async () => {
		quando(/FROM mvto_locacoes M JOIN locacoes A/, LINHAS);
		const r = await relatorio.movimento(50, { ordem: 'imovel', taxa: 'S', observacao: 'S' }, { verTitulos: false });
		const linhas = r.grupos[0].proprietarios[0].locacoes[0].linhas;
		expect(linhas.map((l) => l.id)).toContain(5);
		expect(linhas[0].observacao).toBe('obs');
		expect(linhas[0].titulos).toEqual([]);
		expect(r.qtd_titulos).toBeNull();
		expect(r.filtros_texto).toContain('títulos gerados ocultos');
		expect(consultas.some((c) => /locacao_ct_receb a/.test(c.sql))).toBe(false);
	});
});

describe('ordem de impressão e filtros', () => {
	test('por proprietário: um grupo e a ordem pela razão social', async () => {
		quando(/FROM mvto_locacoes M JOIN locacoes A/, LINHAS);
		const r = await relatorio.movimento(50, { ordem: 'proprietario' }, {});
		expect(r.grupos).toHaveLength(1);
		expect(r.grupos[0].titulo).toBe('Proprietário: Proprietário Exemplo / cód. 7');
		expect(r.grupos[0].proprietarios[0].locacoes.map((l) => l.detalhe)).toEqual(['Loja 01 / Loja Fictícia', 'Loja 02 / Loja Fictícia']);
		expect(consultas.find((c) => /FROM mvto_locacoes M JOIN locacoes A/.test(c.sql)).sql).toContain('ORDER BY F.RAZAO_SOCIAL');
	});

	test('filtros da janela entram na consulta', async () => {
		await relatorio.movimento(50, { decimo: 'S', irrf: 'S', locatario: '9', proprietario: '7', imovel: '30', ordem: 'x' }, {});
		const c = consultas.find((x) => /FROM mvto_locacoes M JOIN locacoes A/.test(x.sql));
		expect(c.sql).toContain("M.DECIMO = 'S'");
		expect(c.sql).toContain("Y.TIPO_LANCAMENTO = 'IR'");
		expect(c.sql).toContain('A.LIG_ID_LOCATARIO = :locatario');
		expect(c.sql).toContain('M.LIG_ID_PROPRIETARIO = :proprietario');
		expect(c.sql).toContain('Z.LIG_ID_IMOVEL = :imovel');
		expect(c.sql).toContain('ORDER BY M.IMOVEIS_AGRUPADOS'); // ordem inválida volta para imóvel
		expect(c.repl).toMatchObject({ o: 50, filial: 1, locatario: 9, proprietario: 7, imovel: 30 });
	});

	test('13º sai em bloco separado da mesma locação', async () => {
		quando(/FROM mvto_locacoes M JOIN locacoes A/, [lanc({ id: 1, tipo: 'P', valor: 100, valor_aluguel: 100 }), lanc({ id: 2, tipo: 'P', valor: 100, valor_aluguel: 100, decimo: 'S' })]);
		const r = await relatorio.movimento(50, {}, {});
		const locacoes = r.grupos[0].proprietarios[0].locacoes;
		expect(locacoes).toHaveLength(2);
		expect(locacoes[1].linhas[0].servico_nome).toBe('1-ALUGUEL DOBRADO');
	});
});

describe('controller', () => {
	test('sem a permissão 455.05: 403 com o caminho', async () => {
		mockPermissoes.delete('455.05');
		const res = resposta();
		await controller.relatorioMovimento({ userId: 5, params: { id: '50' }, query: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('Relatórios (455.05)');
	});

	test('sem 102.01 os títulos não são buscados', async () => {
		mockPermissoes.delete('102.01');
		quando(/FROM mvto_locacoes M JOIN locacoes A/, LINHAS);
		const res = resposta();
		await controller.relatorioMovimento({ userId: 5, params: { id: '50' }, query: { ordem: 'locatario' } }, res);
		expect(res.statusCode).toBe(200);
		expect(res.corpo.ver_titulos).toBe(false);
		expect(res.corpo.grupos.map((g) => g.titulo)).toEqual(['Locatário: Loja Fictícia Ltda / cód. 9', 'Locatário: Outro Locatário / cód. 10']);
	});

	test('opções: locatários, proprietários e imóveis da ordem', async () => {
		quando(/SELECT DISTINCT A.LIG_ID_LOCATARIO/, [{ codigo: 9, nome: 'Loja Fictícia Ltda', fantasia: 'Loja' }, { codigo: 0, nome: '' }]);
		quando(/SELECT DISTINCT M.LIG_ID_PROPRIETARIO/, [{ codigo: 7, nome: 'Proprietário Exemplo', fantasia: 'Prop' }]);
		quando(/SELECT DISTINCT M.LIG_ID_IMOVEL/, [{ codigo: 30, tipo: 'B', nome: 'Loja 01' }]);
		const res = resposta();
		await controller.relatorioOpcoes({ userId: 5, params: { id: '50' }, query: {} }, res);
		expect(res.corpo.locatarios).toEqual([{ codigo: 9, nome: 'Loja Fictícia Ltda', fantasia: 'Loja' }]);
		expect(res.corpo.imoveis[0]).toMatchObject({ codigo: 30, nome: 'Loja 01', sub_box: false });
		expect(res.corpo.ordens_impressao.map((o) => o.valor)).toEqual(['imovel', 'locatario', 'fantasia', 'proprietario']);
	});
});
