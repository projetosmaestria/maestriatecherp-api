/*
 * Shopping > Locações e Histórico de boxes, sem banco: obrigatórios, conflito por empresa, término não informado, troca de
 * empresa, inativação com títulos, exclusão tudo ou nada, box "locado", histórico no box certo e permissões.
 * Rodar: npx jest test/imobiliaria/shp_locacao
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (fn) => fn({ id: 'tx' })) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (s) => `dp_${s}`, prefixo: () => 'dp', chave: () => 'dp', config: () => '0' }));
const mockPermissoes = new Set();
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(async (codigo) => mockPermissoes.has(codigo)),
	// 'h25' = código 25 codificado (COD_HASHED), como as buscas devolvem
	verificarDecodificarPk: (v) => (/^h\d+$/.test(String(v)) ? Number(String(v).slice(1)) : v),
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => null), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: jest.fn(async () => true) }));

const principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const controller = require('../../controllers/imobiliaria/shp_locacao');
const historico = require('../../services/imobiliaria/box_historico');
const boxLocado = require('../../services/imobiliaria/box_locado');
const { boxCerto } = require('../../controllers/imobiliaria/box_historico_filtros');

let regras;
let gravados;
let consultas;
const quando = (padrao, resposta) => regras.unshift([padrao, resposta]);
const LOCACAO = { codigo: 10, filial: 1, empresa_nome: 'Condomínio Demo', locatario: 7, locatario_nome: 'Loja Fictícia', locatario_ativo: 'S', ativo: 'S', agrupar_boleto: 'S', inicio: '2026-01-01', termino: null, vencida: 'N', boxes_nomes: 'A-01', data_cadastro: '2026-01-01' };
const BOX = { id: 1, box: 25, nome: 'A-01', excluido: 'N', ativo: 'S', proprietario: 3, proprietario_nome: 'Dono Fictício' };

beforeEach(() => {
	gravados = [];
	consultas = [];
	mockPermissoes.clear();
	['706.02', '706.03', '706.04', '706.05'].forEach((p) => mockPermissoes.add(p));
	jest.clearAllMocks();
	regras = [
		[/^SELECT L\.ID_LOCACAO codigo, L\.ID_FILIAL filial/, () => [{ ...LOCACAO }]],
		[/FROM shp_locacoes_box sb LEFT JOIN boxes b/, [BOX]],
		[/FROM empresas WHERE FILIAL/, [{ filial: 1, ativo: 'S' }]],
		[/cad_clie WHERE CODIGO/, [{ codigo: 7, nome: 'Loja Fictícia', ativo: 'S' }]],
		[/FROM boxes b WHERE b\.ID_BOX IN/, (r) => r.boxes.map((box) => ({ box, nome: `Box ${box}`, ativo: 'S' }))],
		[/FROM box_socios WHERE LIG_ID_BOX IN/, [{ box: 25, socio: 3 }]],
	];
	principal.query.mockImplementation(async (sql, opcoes = {}) => {
		const s = sql.replace(/\s+/g, ' ').trim();
		const repl = opcoes.replacements || {};
		if (/^(INSERT|UPDATE|DELETE)/.test(s)) { gravados.push({ sql: s, repl }); return [10, 1]; }
		consultas.push({ sql: s, repl });
		const regra = regras.find(([p]) => p.test(s));
		return regra ? (typeof regra[1] === 'function' ? regra[1](repl) : regra[1]) : [];
	});
});

async function chamar(acao, { id = '10', body = {}, query = {} } = {}) {
	const res = { statusCode: 200 };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	await controller[acao]({ userId: 5, params: { id }, body, query }, res);
	return res;
}
const corpo = (extra = {}) => ({ filial: 1, locatario: 7, inicio: '2026-01-01', termino: '', agrupar_boleto: 'S', observacao: '', boxes: [25], ...extra });
const grav = (padrao) => gravados.filter((g) => padrao.test(g.sql));

describe('cadastro', () => {
	test('lista todos os obrigatórios de uma vez e não grava', async () => {
		const r = await chamar('create');
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Informe a empresa.', 'Informe o locatário.', 'Informe o início da locação.', 'Informe ao menos um box.']);
		expect(gravados).toHaveLength(0);
	});

	test('nova: término em branco vira 0000-00-00, box fica locado, histórico no box e auditoria', async () => {
		const r = await chamar('create', { body: corpo({ boxes: [25, 26] }) });
		expect(r.statusCode).toBe(201);
		expect(grav(/^INSERT INTO shp_locacoes \(/)[0].repl).toMatchObject({ filial: 1, locatario: 7, inicio: '2026-01-01', termino: '0000-00-00', agrupar: 'S' });
		expect(grav(/^INSERT INTO shp_locacoes_box/).map((g) => [g.repl.box, g.repl.proprietario])).toEqual([[25, 3], [26, 0]]);
		expect(grav(/^UPDATE boxes SET STATUS_LOCACAO/).map((g) => [g.repl.box, g.repl.status])).toEqual([[25, 1], [26, 1]]);
		expect(grav(/^INSERT INTO box_historico/).map((g) => [g.repl.box, g.repl.historico, g.repl.usuario])).toEqual([[25, 'Nova Locação: 10', 5], [26, 'Nova Locação: 10', 5]]);
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tabela: 'shp_locacoes', registroId: 10, acao: 'I' }));
	});

	test('locatário e boxes codificados pelas buscas (COD_HASHED) são decodificados', async () => {
		const r = await chamar('create', { body: corpo({ locatario: 'h7', boxes: ['h25', 26] }) });
		expect(r.statusCode).toBe(201);
		expect(grav(/^INSERT INTO shp_locacoes \(/)[0].repl).toMatchObject({ locatario: 7 });
		expect(grav(/^INSERT INTO shp_locacoes_box/).map((g) => g.repl.box)).toEqual([25, 26]);
	});

	test('box em outra locação ativa da mesma empresa é barrado; a consulta é por empresa', async () => {
		quando(/AND L\.ID_FILIAL = :filial AND L\.ATIVO = 'S'/, [{ box: 25, nome: 'A-01', locacao: 4, locatario_nome: 'Outra Loja' }]);
		const r = await chamar('create', { body: corpo() });
		expect(r.corpo.erros).toEqual(['O box A-01 já está na locação 4 (Outra Loja), ativa nesta empresa.']);
	});

	test('locatário inativo não entra em locação nova, mas a existente continua gravável', async () => {
		quando(/cad_clie WHERE CODIGO/, [{ codigo: 7, nome: 'Loja Fictícia', ativo: 'N' }]);
		expect((await chamar('create', { body: corpo() })).corpo.erros[0]).toContain('está inativo');
		quando(/^SELECT L\.ID_LOCACAO codigo, L\.ID_FILIAL filial/, [{ ...LOCACAO, locatario_ativo: 'N' }]);
		const r = await chamar('update', { body: corpo({ observacao: 'x' }) });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.avisos).toEqual(['O locatário está inativo no cadastro de clientes.']);
	});

	test('término precisa passar do início', async () => {
		expect((await chamar('create', { body: corpo({ termino: '2026-01-01' }) })).corpo.erros).toEqual(['O término deve ser depois do início (ou fique em branco).']);
	});

	test('sem permissão: 403 com o caminho', async () => {
		mockPermissoes.clear();
		for (const acao of ['create', 'update', 'situacao', 'delete', 'relatorio']) {
			const r = await chamar(acao, { body: { ativo: 'N' } });
			expect(r.statusCode).toBe(403);
			expect(r.corpo.message).toContain('706 - Consulta Locação');
		}
		expect(gravados).toHaveLength(0);
	});
});

describe('alteração', () => {
	test('a empresa não muda depois de entrar em ordem', async () => {
		quando(/FROM shp_fatur_ordem WHERE ID_LOCACAO/, [{ ordem: 3 }]);
		quando(/FROM empresas WHERE FILIAL/, [{ filial: 2, ativo: 'S' }]);
		const r = await chamar('update', { body: corpo({ filial: 2 }) });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros[0]).toContain('já está em ordem de faturamento');
	});

	test('troca de box e de locatário: histórico no box certo, e o box que saiu fica livre', async () => {
		quando(/cad_clie WHERE CODIGO/, [{ codigo: 8, nome: 'Loja Nova', ativo: 'S' }]);
		await chamar('update', { body: corpo({ locatario: 8, boxes: [26] }) });
		const linhas = grav(/^INSERT INTO box_historico/).map((g) => [g.repl.box, g.repl.historico]);
		expect(linhas).toEqual([
			[26, 'Locação cód: 10, mudou locatário de: 7 para: 8'],
			[25, 'Removido Box: 25/A-01 da locação: 10'],
			[26, 'Adicionado Box: 26/Box 26 da locação: 10'],
		]);
		expect(grav(/^UPDATE boxes/).map((g) => [g.repl.box, g.repl.status])).toEqual([[26, 1], [25, 0]]);
	});
});

describe('situação', () => {
	const TITULO = { codigo: 90, documento: 'NF 1', valor: '100.00', vencimento: '2026-02-01' };

	test('inativar com título em aberto pede confirmação; os títulos só aparecem com 102.01', async () => {
		quando(/FROM shp_box_ct_receb V JOIN/, [TITULO]);
		let r = await chamar('situacao', { body: { ativo: 'N' } });
		expect(r.statusCode).toBe(409);
		expect(r.corpo).toMatchObject({ confirmar: true, quantidade: 1, titulos: [] });
		expect(gravados).toHaveLength(0);
		mockPermissoes.add('102.01');
		r = await chamar('situacao', { body: { ativo: 'N' } });
		expect(r.corpo.titulos).toHaveLength(1);
		const c = consultas.find((x) => /shp_box_ct_receb V JOIN/.test(x.sql));
		expect(c.sql).toContain('DISTINCT');
		expect(c.repl).toMatchObject({ locatario: 7, filial: 1, boxes: [25] });
		r = await chamar('situacao', { body: { ativo: 'N', confirmar: 'S' } });
		expect(r.statusCode).toBe(200);
		expect(grav(/^UPDATE shp_locacoes/)[0].repl.novo).toBe('N');
	});

	test('ativar confere box inativo e conflito', async () => {
		quando(/^SELECT L\.ID_LOCACAO codigo, L\.ID_FILIAL filial/, [{ ...LOCACAO, ativo: 'N' }]);
		quando(/FROM boxes b WHERE b\.ID_BOX IN/, [{ box: 25, nome: 'A-01', ativo: 'N' }]);
		quando(/AND L\.ID_FILIAL = :filial AND L\.ATIVO = 'S'/, [{ box: 25, nome: 'A-01', locacao: 4, locatario_nome: 'Outra Loja' }]);
		const r = await chamar('situacao', { body: { ativo: 'S' } });
		expect(r.corpo.erros).toHaveLength(2);
	});
});

describe('exclusão', () => {
	test('tudo ou nada: com uso responde 409 e não apaga', async () => {
		quando(/FROM shp_fatur_ordem WHERE ID_LOCACAO/, [{ ordem: 3 }]);
		quando(/COUNT\(\*\) qtd FROM shp_extras/, [{ qtd: 2 }]);
		const r = await chamar('delete', { id: '10' });
		expect(r.statusCode).toBe(409);
		expect(r.corpo.bloqueados[0].usos).toEqual(['está em 1 ordem(ns) de faturamento (3)', 'tem 2 extra(s) lançado(s) nos boxes']);
		expect(gravados).toHaveLength(0);
	});

	test('sem uso: apaga pelo número da locação e libera o box', async () => {
		const r = await chamar('delete', { id: '10' });
		expect(r.statusCode).toBe(200);
		expect(grav(/^DELETE FROM shp_locacoes WHERE ID_LOCACAO IN/)[0].repl.codigos).toEqual([10]);
		expect(grav(/^UPDATE boxes/)[0].repl).toEqual({ box: 25, status: 0 });
	});
});

describe('box locado', () => {
	test('só fica livre sem locação ativa no Shopping e na Imobiliária', async () => {
		quando(/FROM locacao_imoveis LI/, [{ codigo: 1 }]);
		await boxLocado.liberar([25]);
		expect(gravados).toHaveLength(0);
	});

	test('cliente sem as tabelas do Shopping: não dá erro', async () => {
		principal.query.mockRejectedValueOnce(Object.assign(new Error('x'), { original: { code: 'ER_NO_SUCH_TABLE' } }));
		expect(await boxLocado.locadoNoShopping(25)).toBe(false);
	});
});

describe('histórico de boxes', () => {
	test('usa o box do texto, marca o excluído e traz os locatários atuais por empresa', async () => {
		quando(/COUNT\(\*\) total FROM box_historico/, [{ total: 2 }]);
		quando(/^SELECT H\.ID codigo/, [{ codigo: 1, box: 25, box_nome: 'A-01', box_excluido: 'N', tipo: 'L' }, { codigo: 2, box: 99, box_nome: null, box_excluido: 'S', tipo: 'C' }]);
		quando(/sb\.ID_BOX box, sl\.ID_LOCACAO codigo/, [{ box: 25, codigo: 10, locatario_nome: 'Loja Fictícia', filial: 1, empresa_nome: 'Condomínio Demo' }]);
		const r = await historico.listar({ box: '25' }, { permitido: () => true, liberadas: [1] });
		expect(r.data.map((l) => [l.box_nome, l.locatarios.length])).toEqual([['A-01', 1], ['box excluído (99)', 0]]);
		const c = consultas.find((x) => /^SELECT COUNT/.test(x.sql));
		expect(c.sql).toContain('Adicionado Box: ');
		expect(c.sql).toContain('B.LIG_ID_FILIAL IN (1)');
		expect(boxCerto('h')).toContain('SUBSTRING(h.HISTORICO, 17)');
	});

	test('sem empresa liberada não mostra nada', async () => {
		await historico.listar({ somente_total: '1' }, { permitido: () => true, liberadas: [] });
		expect(consultas[0].sql).toContain('B.LIG_ID_FILIAL IN (-1)');
	});
});
