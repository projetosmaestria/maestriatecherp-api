/*
 * Regras de comissão, comissão marketplace, Cofins/PIS/CSLL, CFOP e ISS por empresa (filial), sem banco: o que o usuário
 * com empresas limitadas vê, o que continua na regra ao gravar e o que é recusado (services/geral/regras_filiais.js).
 * Rodar: npx jest test/geral/regras_listas_filiais
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn(), escape: (v) => `'${v}'`, transaction: jest.fn(async (f) => f({ id: 'tx' })) }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async (req) => req.filiais), condicao: jest.fn(async () => '') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '0', porEmpresa: (criar) => { let c; return () => c || (c = criar()); } }));
jest.mock('../../services/financeiro/baixa/banco', () => {
	class ErroBaixa extends Error { constructor(status, mensagem, detalhes) { super(mensagem); this.status = status; this.detalhes = detalhes; } }
	return { ErroBaixa, PUB: () => 'publico', PRI: () => 'principal', FIN: () => 'financeiro', moeda: String, r2: (v) => Math.round((Number(v) || 0) * 100) / 100, consultar: jest.fn(), executar: jest.fn(), inserir: jest.fn(), emTransacao: (t, fn) => fn('tr') };
});

const b = require('../../services/financeiro/baixa/banco');
const publico = require('../../databases/sq_publico');
const rf = require('../../services/geral/regras_filiais');
const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

// Cadastros: transação 5 e série 50 da empresa 1; 6 e 60 da 2; 7 e 70 da 3
const FILIAL = { 5: 1, 6: 2, 7: 3, 50: 1, 60: 2, 70: 3 };
const nomeados = (cods, filial) => cods.map((codigo) => ({ codigo, aux: filial ? FILIAL[codigo] : 0, filial: filial ? FILIAL[codigo] : 0, grupo: 0, nome: `NOME ${codigo}`, detalhe: '' }));
const sqls = () => b.consultar.mock.calls.map((c) => c[0]);
const executados = (re) => b.executar.mock.calls.filter((c) => re.test(c[0])).map((c) => c[1]);
const gravou = () => b.executar.mock.calls.length + b.inserir.mock.calls.length;
beforeEach(() => {
	jest.clearAllMocks();
	b.executar.mockResolvedValue();
	b.inserir.mockResolvedValue(99);
});

describe('regras_filiais: listas', () => {
	const lista = { especifica: "r.X = 'E'", de: 'FROM i WHERE i.R = r.C', filial: 'i.F' };
	test('condição: sem restrição, com empresas e sem nenhuma', () => {
		expect(rf.condicaoLista(null, lista)).toBe('');
		expect(rf.condicaoLista([1, 3], lista)).toBe("(NOT (r.X = 'E') OR NOT EXISTS (SELECT 1 FROM i WHERE i.R = r.C) OR EXISTS (SELECT 1 FROM i WHERE i.R = r.C AND IFNULL(i.F, 0) IN (0,1,3)))");
		expect(rf.condicaoLista([], lista)).toContain('IN (0)))');
	});
	test('a lista deixa a regra visível: sem itens, item sem empresa (0) ou de empresa liberada', () => {
		const f = (x) => x.f;
		expect(rf.listaVisivel([], [], f)).toBe(true);
		expect(rf.listaVisivel([{ f: 0 }], [], f)).toBe(true);
		expect(rf.listaVisivel([{ f: 2 }, { f: 1 }], [1], f)).toBe(true);
		expect(rf.listaVisivel([{ f: 2 }], [1], f)).toBe(false);
		expect(rf.listaVisivel([{ f: 2 }], null, f)).toBe(true);
	});
	test('aplicarLista: singular, item mantido e supervisor', () => {
		const op = { filiais: [1], filialDe: (x) => x.f, rotulo: 'Séries', nome: ['série de empresa não liberada', 'séries de empresas não liberadas'], erro };
		expect(() => rf.aplicarLista({ especifica: false, itens: [] }, { ...op, ocultas: [{ f: 2 }] })).toThrow('1 série de empresa não liberada');
		expect(rf.aplicarLista({ especifica: true, itens: [{ codigo: 8, f: 2 }] }, { ...op, ocultas: [], mantidos: [8] })).toHaveLength(1);
		expect(rf.aplicarLista({ especifica: true, itens: [{ codigo: 8, f: 2 }] }, { ...op, filiais: null, ocultas: [] })).toHaveLength(1);
	});
});

describe('Comissão', () => {
	const consulta = require('../../services/vendas/regra_comissao/consulta');
	const gravacao = require('../../services/vendas/regra_comissao/gravacao');
	const regras = require('../../services/vendas/regra_comissao/regras');
	const E = (...itens) => ({ tipo: 'E', itens });
	const T = (...cods) => E(...cods.map((codigo) => ({ codigo, aux: FILIAL[codigo] })));
	const corpo = (aplicacao = {}) => ({ descricao: 'REGRA', comissao: 3, aplicacao: { produtos: { tipo: 'G' }, ...aplicacao } });
	let banco;
	let outras;
	let temColuna;
	const guardar = (codigo, aplicacao) => {
		const n = regras.normalizar(corpo(aplicacao));
		banco[codigo] = { colunas: { ...n.colunas, CODIGO: codigo, DESCRICAO: `REGRA ${codigo}` }, itens: n.itens };
	};
	beforeEach(() => {
		banco = {};
		outras = [];
		b.consultar.mockImplementation(async (sql, r = {}) => {
			if (/SHOW COLUMNS/.test(sql)) return temColuna === false ? [] : [{}];
			if (/COUNT\(\*\) AS (total|n)/.test(sql)) return [{ total: 0, n: 0 }];
			if (/SELECT \* FROM principal\.regras_comis /.test(sql)) return banco[r.codigo] ? [banco[r.codigo].colunas] : [];
			if (/COD_ITEM AS codigo, AUX AS aux/.test(sql)) return (banco[r.codigo] || banco[99] || { itens: [] }).itens;
			if (/SELECT CODIGO AS codigo, DESCRICAO/.test(sql)) return outras;
			if (r.cods) return nomeados(r.cods, /x\.FILIAL AS aux/.test(sql));
			return [];
		});
	});
	const itensGravados = (tipo) => executados(/INSERT INTO principal\.itens_regra_comis/).filter((x) => x.tipo === tipo).map((x) => `${x.codigo}/${x.aux}`);

	test('listagem e contagem com as três listas; supervisor sem condição; buscas só do que é liberado', async () => {
		await consulta.listar({}, { filiais: [1] });
		const lidas = sqls().filter((s) => /FROM principal\.regras_comis r/.test(s));
		expect(lidas).toHaveLength(2);
		for (const s of lidas) for (const c of ["TIPO = 'T'", "TIPO = 'EMPRESA'", "TIPO = 'I'", 'IFNULL(i.AUX, 0) IN (0,1)', 'IFNULL(i.COD_ITEM, 0) IN (0,1)']) expect(s).toContain(c);
		b.consultar.mockClear();
		await consulta.listar({});
		expect(sqls().join()).not.toContain('EXISTS');
		for (const d of ['transacoes', 'empresas', 'series']) {
			b.consultar.mockClear();
			await consulta.buscar(d, '', {}, [1]);
			for (const s of sqls()) expect(s).toContain('x.FILIAL IN (1)');
		}
		b.consultar.mockClear();
		await consulta.buscar('vendedores', '', {}, [1]);
		expect(sqls().join()).not.toContain('FILIAL');
	});
	test('banco sem a coluna da aplicação por empresa: a condição não a usa', () => {
		expect(consulta.condicaoFiliais([1], { empresas: false })).not.toContain('APLICACAO_EMPRESAS');
		expect(consulta.condicaoFiliais([1])).toContain('APLICACAO_EMPRESAS');
	});
	test.each([['transacoes', T(6), T(5, 6)], ['empresas', E(2), E(1, 2)], ['series', T(60), T(50, 60)]])('ler: %s só de outra empresa não aparece; com uma liberada, a outra vira quantidade', async (d, fora, mista) => {
		guardar(1, { [d]: fora });
		guardar(2, { [d]: mista });
		expect(await consulta.ler(1, null, { filiais: [1] })).toBeNull();
		const r = await consulta.ler(2, null, { filiais: [1] });
		expect(r.aplicacao[d].ocultas).toBe(1);
		expect(r.aplicacao[d].itens).toHaveLength(1);
		expect((await consulta.ler(2)).aplicacao[d]).toMatchObject({ ocultas: 0, itens: [{}, {}] });
	});
	test('visível só quando as três listas deixam; sem empresa liberada, só as gerais', async () => {
		guardar(1, { transacoes: T(5), series: T(60) });
		guardar(2, {});
		expect(await consulta.ler(1, null, { filiais: [1] })).toBeNull();
		expect(await consulta.ler(1, null, { filiais: [] })).toBeNull();
		expect(await consulta.ler(2, null, { filiais: [] })).not.toBeNull();
	});
	test('gravar: as ocultas continuam na regra e o log leva todas', async () => {
		guardar(1, { transacoes: T(5, 6), empresas: E(1, 3), series: T(50, 60) });
		banco[99] = banco[1];
		await gravacao.gravar(1, corpo({ transacoes: T(5), empresas: E(1), series: E({ codigo: 50 }) }), { filiais: [1] });
		expect(itensGravados('T')).toEqual(['5/1', '6/2']);
		expect(itensGravados('EMPRESA')).toEqual(['1/0', '3/0']);
		expect(itensGravados('I')).toEqual(['50/1', '60/2']);
	});
	test('gravar: recusa incluir não liberada (também a série sem a empresa informada) e tirar a lista com ocultas', async () => {
		guardar(1, { transacoes: T(5, 6) });
		const recusa = (cod, ap, texto) => expect(gravacao.gravar(cod, corpo(ap), { filiais: [1] })).rejects.toMatchObject({ status: 422, message: expect.stringContaining(texto) });
		await recusa(0, { transacoes: T(6) }, 'Transações: 6 de empresa não liberada');
		await recusa(0, { empresas: E(1, 2) }, 'Empresas: 2 de empresa não liberada');
		await recusa(0, { series: E({ codigo: 60 }) }, 'Séries: 60 de empresa não liberada');
		await recusa(1, {}, '1 transação de empresa não liberada');
		expect(gravou()).toBe(0);
	});
	test('gravar: 404 na que não vê; supervisor grava qualquer uma', async () => {
		guardar(1, { transacoes: T(6) });
		await expect(gravacao.gravar(1, corpo(), { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		await gravacao.gravar(1, corpo({ transacoes: T(7) }));
		expect(itensGravados('T')).toEqual(['7/3']);
	});
	test('conflito com regra que não vê: avisa sem código nem nome; com a que vê, identifica', async () => {
		guardar(1, { transacoes: T(5, 6) });
		guardar(8, { transacoes: T(6) });
		outras = [{ codigo: 8, descricao: 'REGRA 8' }];
		const e = await gravacao.gravar(1, corpo({ transacoes: T(5) }), { filiais: [1] }).catch((x) => x);
		expect(e).toMatchObject({ status: 409, detalhes: undefined, message: expect.stringContaining('empresa não liberada') });
		expect(e.message).not.toMatch(/8/);
		await expect(gravacao.gravar(1, corpo({ transacoes: T(5, 6) }))).rejects.toMatchObject({ status: 409, detalhes: { conflito: 8 } });
	});
	test('excluir: 404 na que não vê, 422 com itens não liberados, supervisor exclui', async () => {
		guardar(1, { transacoes: T(6) });
		guardar(2, { empresas: E(1, 2) });
		guardar(3, { transacoes: T(5) });
		await expect(gravacao.excluir([3, 1], { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		await expect(gravacao.excluir([3, 2], { filiais: [1] })).rejects.toMatchObject({ status: 422, detalhes: { bloqueados: ['2 - REGRA 2'] } });
		expect(gravou()).toBe(0);
		expect(await gravacao.excluir([3], { filiais: [1] })).toHaveLength(1);
		expect(await gravacao.excluir([1, 2])).toHaveLength(2);
	});
});

describe('Comissão marketplace', () => {
	const consulta = require('../../services/vendas/regra_comissao_marketplace/consulta');
	const gravacao = require('../../services/vendas/regra_comissao_marketplace/gravacao');
	const tabelas = require('../../services/vendas/regra_comissao_marketplace/tabelas');
	const BASE = { descricao: 'SHOPEE', tipo_regra: 'PRODUTO', ativo: true, perc_comissao: 20, data_inicio: '2026-01-01', data_fim: '2026-12-31' };
	const corpo = (...itens) => ({ ...BASE, aplicacao: { empresas: itens.length ? { tipo: 'E', itens } : { tipo: 'G' } } });
	const banco = { 1: [2], 2: [1, 2], 3: [1], 4: [], 99: [1] };
	beforeEach(() => {
		b.consultar.mockImplementation(async (sql, r = {}) => {
			if (/information_schema/.test(sql)) return [...tabelas.LISTAS.map((l) => ({ t: l.tabela, c: l.campo })), ...['APLIC_EMPRESA', 'DESCRICAO'].map((c) => ({ t: 'regra_comis_marketplace', c }))];
			if (/^SELECT COUNT\(\*\) AS n/.test(sql)) return [{ n: 0 }];
			if (/AS itens, 0 AS pedidos/.test(sql)) return [{ itens: 0, pedidos: 0 }];
			if (/a\.ID = :id/.test(sql)) return banco[r.id] ? [{ id: r.id, descricao: `REGRA ${r.id}`, APLIC_EMPRESA: banco[r.id].length ? 'E' : 'G', APLIC_PRODUTO: 'G' }] : [];
			if (/marketplace_empresa f /.test(sql)) return nomeados(banco[r.id]);
			if (r.cods) return nomeados(r.cods);
			return [];
		});
	});
	test('listar, buscar e ler pela empresa', async () => {
		await consulta.listar({}, { filiais: [1] });
		for (const s of sqls().filter((x) => /FROM principal\.regra_comis_marketplace a/.test(x))) expect(s).toContain('IFNULL(fe.EMPRESA_ID, 0) IN (0,1)');
		b.consultar.mockClear();
		await consulta.buscar('empresas', '', {}, []);
		expect(sqls()[0]).toContain('1 = 0');
		expect(await consulta.ler(1, null, { filiais: [1] })).toBeNull();
		expect((await consulta.ler(2, null, { filiais: [1] })).aplicacao.empresas).toMatchObject({ ocultas: 1, itens: [{ codigo: 1 }] });
		expect(await consulta.ler(4, null, { filiais: [] })).not.toBeNull();
	});
	test('gravar: mantém as ocultas, recusa não liberada e trocar para geral; 404 na que não vê', async () => {
		await gravacao.gravar(2, corpo(1), { filiais: [1] });
		expect(executados(/INSERT INTO principal\.regra_comis_marketplace_empresa/).map((x) => x.EMPRESA_ID)).toEqual([1, 2]);
		b.executar.mockClear();
		await expect(gravacao.gravar(3, corpo(1, 2), { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		await expect(gravacao.gravar(2, corpo(), { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		await expect(gravacao.gravar(1, corpo(1), { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		expect(gravou()).toBe(0);
	});
	test('excluir: 404, 422 e a só de empresa liberada sai', async () => {
		await expect(gravacao.excluir(1, { filiais: [1] })).rejects.toMatchObject({ status: 404 });
		await expect(gravacao.excluir(2, { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		expect(gravou()).toBe(0);
		expect((await gravacao.excluir(3, { filiais: [1] })).id).toBe(3);
	});
});

describe('Cofins, PIS e CSLL', () => {
	const consulta = require('../../services/geral/regra_cofins/consulta');
	const gravacao = require('../../services/geral/regra_cofins/gravacao');
	const regras = require('../../services/geral/regra_cofins/regras');
	const corpo = (...t) => ({ descricao: 'VENDA', tipo_trans: 'V', pis: { cst: '01', aliquota: '1,65' }, cofins: { cst: '01', aliquota: '7,6' }, transacoes: t.length ? { tipo: 'E', itens: t.map((codigo) => ({ codigo, filial: FILIAL[codigo] })) } : { tipo: 'G' } });
	let banco;
	const guardar = (codigo, ...t) => { const n = regras.normalizar(corpo(...t)); banco[codigo] = { colunas: { ...n.colunas, CODIGO: codigo }, itens: n.itens }; };
	beforeEach(() => {
		banco = {};
		b.consultar.mockImplementation(async (sql, r = {}) => {
			if (/information_schema/.test(sql)) return ['CODIGO', 'DESCRICAO', 'APLIC_TRANS'].map((coluna) => ({ tabela: 'regras_cofins', coluna }));
			if (/COUNT\(\*\) AS (total|n)/.test(sql)) return [{ total: 0, n: 0 }];
			if (/SELECT \* FROM publico\.regras_cofins/.test(sql)) return banco[r.codigo] ? [banco[r.codigo].colunas] : [];
			if (/PROD_SERV AS tipo, COD_ITEM/.test(sql)) return banco[r.codigo].itens;
			if (r.cods) return nomeados(r.cods, true);
			return [];
		});
	});
	test('a regra sempre aparece; transações de outra empresa só pela quantidade; busca filtrada', async () => {
		guardar(1, 6, 7);
		const r = await consulta.ler(1, null, { filiais: [1] });
		expect(r.transacoes).toEqual({ tipo: 'E', itens: [], ocultas: 2 });
		expect(r.textos.transacoes).toBe('2 transações');
		await consulta.buscar('T', {}, [1]);
		expect(sqls().pop()).toContain('x.FILIAL IN (1)');
	});
	test('gravar: ocultas ficam, não liberada recusada, trocar para todas recusado sem falar em empresa da regra', async () => {
		guardar(1, 5, 6);
		await gravacao.gravar(1, corpo(5), { filiais: [1] });
		expect(executados(/INSERT INTO publico\.itens_regra_cofins /).map((x) => x.codigo)).toEqual([5, 6]);
		b.executar.mockClear();
		await expect(gravacao.gravar(1, corpo(5, 7), { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		const e = await gravacao.gravar(1, corpo(), { filiais: [1] }).catch((x) => x);
		expect(e.status).toBe(422);
		expect(e.message).toContain('mantenha as transações específicas');
		expect(gravou()).toBe(0);
	});
	test('montar (o que a simulação compara): já com as transações ocultas de volta', async () => {
		guardar(1, 5, 6);
		const { nova, ocultas } = await gravacao.montar(1, corpo(5), { filiais: [1] });
		expect(nova.itens.filter((i) => i.tipo === 'T').map((i) => i.codigo)).toEqual([5, 6]);
		expect(ocultas).toHaveLength(1);
		await expect(gravacao.montar(9, corpo(5), { filiais: [1] })).rejects.toMatchObject({ status: 404 });
	});
	test('excluir: 422 com transações de outra empresa; supervisor exclui', async () => {
		guardar(1, 5, 6);
		await expect(gravacao.excluir([1], { filiais: [1] })).rejects.toMatchObject({ status: 422 });
		expect(gravou()).toBe(0);
		expect(await gravacao.excluir([1])).toHaveLength(1);
	});
});

describe('CFOP', () => {
	const consulta = require('../../services/geral/regra_cfop/consulta');
	const gravacao = require('../../services/geral/regra_cfop/gravacao');
	const regras = require('../../services/geral/regra_cfop/regras');
	const corpo = { cfop: '102', descricao: 'VENDA', ent_sai: 'S' };
	let transacoes;
	beforeEach(() => {
		transacoes = [5, 6, 7].map((codigo) => ({ codigo, filial: FILIAL[codigo], nome: `NOME ${codigo}`, ent_sai: codigo === 7 ? 'E' : 'S', CFOP01: 1 }));
		b.consultar.mockImplementation(async (sql) => {
			if (/SELECT \* FROM publico\.regras_cfop/.test(sql)) return [{ ...regras.normalizar(corpo).colunas, CODIGO: 1 }];
			if (/FROM principal\.transacoes/.test(sql)) return transacoes;
			return [];
		});
	});
	test('ler: só as transações liberadas, com a quantidade das outras; os totais não mudam', async () => {
		const r = await consulta.ler(1, null, { filiais: [1] });
		expect(r.transacoes.map((x) => x.codigo)).toEqual([5]);
		expect(r).toMatchObject({ transacoes_ocultas: 2, transacoes_outro_sentido: 1 });
		expect(r.textos.transacoes.texto).toBe('3 transações');
		expect(await consulta.ler(1)).toMatchObject({ transacoes_ocultas: 0, transacoes: [{}, {}, {}] });
	});
	test('bloqueio de troca de sentido e de exclusão continua, sem mostrar as de outras empresas', async () => {
		for (const p of [gravacao.gravar(1, { ...corpo, ent_sai: 'E' }, { filiais: [1] }), gravacao.excluir([1], { filiais: [1] })]) {
			const e = await p.catch((x) => x);
			expect(e.status).toBe(409);
			expect(e.message).toContain('5 - NOME 5 (empresa 1) e em 2 transações de empresas não liberadas para você');
			expect(JSON.stringify([e.message, e.detalhes])).not.toMatch(/NOME [67]/);
		}
		transacoes = [transacoes[1]];
		await expect(gravacao.excluir([1], { filiais: [1] })).rejects.toMatchObject({ status: 409, message: expect.stringContaining('regra 1 (1 transação de empresa não liberada para você)') });
		expect(gravou()).toBe(0);
	});
});

describe('ISS', () => {
	const iss = require('../../services/geral/regra_iss');
	const BASE = { descricao: 'ISS', aliq_issqn: '2', aplic_serv: 'E', subaplic_serv: 'F' };
	const banco = { 1: [2], 2: [1, 2], 3: [1] };
	const req = { filiais: [1] }; // a requisição (ler e listar) e as opções (gravar e excluir)
	let conflito;
	let gravados;
	beforeEach(() => {
		conflito = [];
		gravados = [];
		publico.query.mockImplementation(async (sql, { replacements: r = {} } = {}) => {
			if (/^\s*(INSERT|UPDATE|DELETE)/.test(sql)) { gravados.push([sql, r]); return [99]; }
			if (/SHOW TABLES LIKE 'regras_issqn'/.test(sql)) return [{}];
			if (/SHOW/.test(sql)) return [];
			if (/COUNT\(\*\) total/.test(sql)) return [{ total: 0 }];
			if (/empresas WHERE FILIAL IN/.test(sql)) return r.codigos.map((codigo) => ({ codigo }));
			if (/^SELECT CODIGO codigo, DESCRICAO/.test(sql)) return conflito;
			if (/^SELECT REGRA regra/.test(sql)) return conflito.map((c) => ({ regra: c.codigo, item: 2 }));
			if (/WHERE r\.CODIGO = :codigo/.test(sql)) return banco[r.codigo] ? [{ codigo: r.codigo, descricao: `REGRA ${r.codigo}`, aplic_serv: 'E', subaplic_serv: 'F' }] : [];
			if (/i\.COD_ITEM codigo/.test(sql)) return banco[r.codigo].map((codigo) => ({ codigo, nome: `FILIAL ${codigo}`, detalhe: '' }));
			return [];
		});
	});
	test('listar e ler pela filial liberada; sem usuário (rotina interna) não restringe', async () => {
		await iss.listar({}, { permitido: () => true, req });
		const lidas = publico.query.mock.calls.map((c) => c[0]).filter((s) => /FROM regras_issqn r WHERE/.test(s));
		expect(lidas).toHaveLength(2);
		for (const s of lidas) expect(s).toContain('IFNULL(fi.COD_ITEM, 0) IN (0,1)');
		await expect(iss.ler(1, req)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(await iss.ler(2, req)).toMatchObject({ itens_ocultos: 1, itens: [{ codigo: 1 }] });
		expect((await iss.ler(2)).itens).toHaveLength(2);
	});
	test('alterar: as ocultas ficam; recusa outra filial, outra aplicação e a regra que não vê', async () => {
		await iss.gravar(2, { ...BASE, itens: [1] }, req);
		expect(gravados.find(([s]) => /INSERT INTO publico\.itens_regra_issqn/.test(s))[1]).toMatchObject({ i0: 1, i1: 2 });
		gravados = [];
		await expect(iss.gravar(3, { ...BASE, itens: [1, 2] }, req)).rejects.toMatchObject({ tipo: 'sem_acesso' });
		await expect(iss.gravar(2, { descricao: 'ISS', aplic_serv: 'G' }, req)).rejects.toMatchObject({ tipo: 'invalido', message: expect.stringContaining('1 filial não liberada') });
		await expect(iss.gravar(1, { ...BASE, itens: [1] }, req)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		expect(gravados).toEqual([]);
	});
	test('conflito com regra que não vê: sem nome nem código', async () => {
		conflito = [{ codigo: 1, descricao: 'REGRA 1' }];
		const e = await iss.gravar(2, { ...BASE, itens: [1] }, req).catch((x) => x);
		expect(e.message).toContain('uma regra de filial não liberada para você');
		expect(e.message).not.toContain('REGRA 1');
		await expect(iss.gravar(2, { ...BASE, itens: [1, 2] })).rejects.toMatchObject({ message: expect.stringContaining('REGRA 1') });
	});
	test('excluir: não encontrada, com filial não liberada e liberada', async () => {
		await expect(iss.excluir('3,1', req)).rejects.toMatchObject({ tipo: 'nao_encontrado' });
		await expect(iss.excluir('3,2', req)).rejects.toMatchObject({ tipo: 'invalido', detalhes: { bloqueados: [expect.stringContaining('REGRA 2')] } });
		expect(gravados).toEqual([]);
		expect(await iss.excluir('3', req)).toHaveLength(1);
	});
});
