/*
 * Local do produto no setor de estoque (prod_setor.LOCAL_PRODUTO) pelo endereço principal — decisão 11 de
 * docs/enderecamento/decisoes.md — e a escolha do endereço do produto num setor (decisão 13):
 * - rotina única services/enderecamento/local_produto.js: principal; sem principal, o primeiro pelo nome em ordem
 *   natural; só endereços ativos; sem endereço no setor mantém o texto digitado; limite de 200 caracteres; histórico em
 *   prod_setor_historico no formato do desktop (CadLocalProduto.pas); linha nova zerada quando o produto não está no setor;
 * - vínculo (sync, principal, retirar todos) e alteração do endereço chamam a rotina na mesma transação;
 * - rótulo da auditoria do endereço que perdeu o principal com a descrição do produto;
 * - produto que fica sem endereço ativo no setor: o local que era exatamente o nome do endereço que saiu fica vazio;
 *   texto manual diferente continua;
 * - recálculo geral (planejarSetor, recalcularSetor e scripts/recalcular_local_produto.js);
 * - rota /prod_setor: permissão 009.42 (403), local pela rotina (com histórico) e GET /prod_setor/saldos.
 * Sem banco: services/enderecamento/banco.js é trocado por um banco falso que responde por padrão de SQL.
 * Rodar: npx jest test/estoque/enderecamento_local_produto.test.js
 */

jest.mock('../../services/enderecamento/banco', () => {
	const estado = { regras: [], gravacoes: [] };
	const responder = (sql, repl) => {
		const r = estado.regras.find(([padrao]) => padrao.test(sql));
		if (!r) return [];
		return typeof r[1] === 'function' ? r[1](repl, sql) : r[1];
	};
	return {
		estado,
		PRI: () => '`t_principal`',
		PUB: () => '`t_publico`',
		consultar: jest.fn(async (sql, repl, t) => responder(sql, repl || {}, t)),
		executar: jest.fn(async (sql, repl, t) => { estado.gravacoes.push({ sql, repl: repl || {}, t }); return [undefined, 1]; }),
		inserir: jest.fn(async (sql, repl, t) => { estado.gravacoes.push({ sql, repl: repl || {}, t }); return 100; }),
		transacao: jest.fn(async (fn) => fn({ transacao: true })),
		escapar: (v) => (typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`),
	};
});
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}) }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]),
	liberada: jest.fn(async (req, filial) => Number(filial) === 1),
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
	where: jest.fn(async () => ({})),
}));
jest.mock('../../models/compra/produto_setor', () => ({ findOne: jest.fn(), create: jest.fn(), findAll: jest.fn(), count: jest.fn(), destroy: jest.fn() }));

const banco = require('../../services/enderecamento/banco');
const auditoria = require('../../utils/auditoria');
const ProdSetor = require('../../models/compra/produto_setor');
const local = require('../../services/enderecamento/local_produto');
const vinculo = require('../../controllers/enderecamento/vinculo_prod_enderecamento');
const endereco = require('../../controllers/enderecamento/enderecamento');
const prodSetor = require('../../controllers/auxiliares/prod_setor');
const helper = require('../../utils/helper.util');
const script = require('../../scripts/recalcular_local_produto');

// ---- apoio ----
const quando = (padrao, resposta) => banco.estado.regras.unshift([padrao, resposta]);
const gravados = (padrao) => banco.estado.gravacoes.filter((g) => padrao.test(g.sql));
const pedir = async (fn, req = {}) => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.send = (j) => { res.corpo = j; return res; };
	await fn({ userId: 3, query: {}, params: {}, body: {}, headers: {}, ...req }, res);
	return res;
};
// Endereços ativos dos produtos no setor (o que a consulta da rotina devolve)
const enderecosAtivos = (linhas) => quando(/JOIN `t_principal`\.enderecamento_area a ON a\.codigo = e\.id_area\s+WHERE v\.produto_id IN \(:produtos\)/, linhas);
// Linha(s) de prod_setor do produto no setor
const linhaSetor = (linhas) => quando(/SELECT CODIGO, SETOR, PRODUTO, LOCAL_PRODUTO FROM `t_principal`\.prod_setor/, linhas);
const historicos = () => gravados(/INSERT INTO `t_principal`\.prod_setor_historico/);
const atualizacoesLocal = () => gravados(/UPDATE `t_principal`\.prod_setor SET LOCAL_PRODUTO/);
// Local atual lido para conferir o nome do endereço que saiu
const localAtual = (texto) => quando(/SELECT LOCAL_PRODUTO FROM `t_principal`\.prod_setor WHERE SETOR = :setor AND PRODUTO = :produto/, [{ LOCAL_PRODUTO: texto }]);

beforeEach(() => {
	jest.clearAllMocks();
	banco.estado.regras = [];
	banco.estado.gravacoes = [];
	helper.verificarPermissao.mockImplementation(async () => true);
});

// =====================================================================================================
describe('escolha do endereço do produto no setor', () => {
	test('principal primeiro; sem principal, o primeiro pelo nome em ordem natural (A1-2 antes de A1-10)', () => {
		expect(local.escolher([{ codigo: 1, nome: 'B1', principal: 'N' }, { codigo: 2, nome: 'C9', principal: 'S' }]).codigo).toBe(2);
		expect(local.escolher([{ codigo: 1, nome: 'A1-10', principal: 'N' }, { codigo: 2, nome: 'a1-2', principal: 'N' }]).codigo).toBe(2);
		expect(local.escolher([])).toBeNull();
	});

	test('só endereços ativos, do setor de estoque e da empresa pedidos; quantidade de endereços do produto', async () => {
		enderecosAtivos((repl, sql) => {
			expect(sql).toMatch(/e\.ativo = 1/);
			expect(sql).toMatch(/a\.setor_id = :setor/);
			expect(sql).toMatch(/e\.id_filial = :filial/);
			expect(repl).toMatchObject({ setor: 2, filial: 1, produtos: [7, 8] });
			return [
				{ produto_id: 7, principal: 'N', codigo: 31, nome: 'A1-10', area_descricao: 'Pega', setor_descricao: 'Setor 1', qtd_minima: '0.0000', qtd_maxima: '0.0000' },
				{ produto_id: 7, principal: 'N', codigo: 32, nome: 'A1-2', area_descricao: 'Pega', setor_descricao: 'Setor 1', qtd_minima: '1.0000', qtd_maxima: '5.0000' },
				{ produto_id: 7, principal: 'N', codigo: 33, nome: 'EX1', area_descricao: 'Excedente', setor_descricao: null, qtd_minima: '10.0000', qtd_maxima: '100.0000' },
				{ produto_id: 8, principal: 'S', codigo: 40, nome: 'Z9' },
				{ produto_id: 8, principal: 'N', codigo: 41, nome: 'A1' },
			];
		});
		const mapa = await local.enderecosNoSetor({ setor: 2, filial: 1, produtos: [7, 8, 7] });
		expect(mapa.get(7)).toMatchObject({ codigo: 32, nome: 'A1-2', principal: 'N', quantidade: 3 });
		expect(mapa.get(8)).toMatchObject({ codigo: 40, nome: 'Z9', principal: 'S', quantidade: 2 });
		// Lista de todos os endereços contados: o escolhido primeiro e os demais pelo nome, com área, setor, mínimo e máximo
		expect(mapa.get(7).enderecos).toEqual([
			{ codigo: 32, nome: 'A1-2', principal: 'N', area_descricao: 'Pega', setor_descricao: 'Setor 1', qtd_minima: 1, qtd_maxima: 5 },
			{ codigo: 31, nome: 'A1-10', principal: 'N', area_descricao: 'Pega', setor_descricao: 'Setor 1', qtd_minima: 0, qtd_maxima: 0 },
			{ codigo: 33, nome: 'EX1', principal: 'N', area_descricao: 'Excedente', setor_descricao: '', qtd_minima: 10, qtd_maxima: 100 },
		]);
		expect(mapa.get(8).enderecos.map((e) => e.nome)).toEqual(['Z9', 'A1']);
	});

	test('sem setor e sem empresa: não consulta', async () => {
		const mapa = await local.enderecosNoSetor({ setor: 0, filial: 0, produtos: [7] });
		expect(mapa.size).toBe(0);
		expect(banco.consultar).not.toHaveBeenCalled();
	});
});

// =====================================================================================================
describe('rotina do LOCAL_PRODUTO', () => {
	const t = { transacao: true };

	test('com principal: grava o nome do principal em todas as linhas do produto no setor e o histórico como o desktop', async () => {
		enderecosAtivos([{ produto_id: 7, principal: 'S', codigo: 40, nome: 'Z9' }, { produto_id: 7, principal: 'N', codigo: 41, nome: 'A1' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: 'Prateleira do fundo ' }]);
		const r = await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3 }, { transaction: t });
		expect(r).toEqual([{ produto: 7, setor: 2, endereco: 40, alterado: true, mantido: false }]);
		const [u] = atualizacoesLocal();
		expect(u.sql).toMatch(/WHERE SETOR = :setor AND PRODUTO = :produto/);
		expect(u.repl).toMatchObject({ local: 'Z9', setor: 2, produto: 7 });
		const [h] = historicos();
		expect(h.sql).toMatch(/\(SETOR_ID, PRODUTO_ID, VENDEDOR_ID, LOCAL_ANTERIOR, LOCAL_ATUAL, DATA_ALTERACAO, HORA_ALTERACAO\)/);
		expect(h.repl).toMatchObject({ setor: 2, produto: 7, usuario: 3, anterior: 'Prateleira do fundo', atual: 'Z9' });
		expect(h.repl.data).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(h.repl.hora).toMatch(/^\d{2}:\d{2}:\d{2}$/);
		// tudo na transação de quem chamou, e a linha travada antes de gravar
		expect(banco.estado.gravacoes.every((g) => g.t === t)).toBe(true);
		expect(banco.consultar.mock.calls.some(([s, , tr]) => /prod_setor WHERE .* FOR UPDATE/s.test(s) && tr === t)).toBe(true);
	});

	test('sem principal: o primeiro endereço pelo nome', async () => {
		enderecosAtivos([{ produto_id: 7, principal: 'N', codigo: 31, nome: 'A1-10' }, { produto_id: 7, principal: 'N', codigo: 32, nome: 'A1-2' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: '' }]);
		await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3 });
		expect(atualizacoesLocal()[0].repl.local).toBe('A1-2');
		expect(historicos()[0].repl).toMatchObject({ anterior: '', atual: 'A1-2' });
	});

	test('sem endereço ativo no setor e sem endereço que saiu (ex.: recálculo): mantém o texto digitado, sem gravar', async () => {
		enderecosAtivos([]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: 'Corredor 3 - P2' }]);
		const r = await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3 });
		expect(r).toEqual([{ produto: 7, setor: 2, endereco: null, alterado: false, mantido: true, limpo: false }]);
		expect(banco.estado.gravacoes).toHaveLength(0);
	});

	test('sem endereço ativo e o local era o nome do endereço que saiu (sem diferenciar maiúsculas): fica vazio, com histórico', async () => {
		enderecosAtivos([]);
		localAtual(' a2-1 ');
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: ' a2-1 ' }]);
		const r = await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3, saiu: 'A2-1' });
		expect(r).toEqual([{ produto: 7, setor: 2, endereco: null, alterado: true, mantido: false, limpo: true }]);
		expect(atualizacoesLocal()[0].repl.local).toBe('');
		expect(historicos()[0].repl).toMatchObject({ anterior: 'a2-1', atual: '' });
	});

	test('sem endereço ativo e o local é um texto manual diferente do endereço que saiu: mantém', async () => {
		enderecosAtivos([]);
		localAtual('Corredor 3 - P2');
		const r = await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3, saiu: ['A2-1', 'A2-01'] });
		expect(r[0]).toMatchObject({ mantido: true, limpo: false });
		expect(banco.estado.gravacoes).toHaveLength(0);
	});

	test('mesmo texto já gravado: nada é gravado', async () => {
		enderecosAtivos([{ produto_id: 7, principal: 'S', codigo: 40, nome: 'Z9' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: ' Z9 ' }]);
		const r = await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3 });
		expect(r[0].alterado).toBe(false);
		expect(banco.estado.gravacoes).toHaveLength(0);
	});

	test('limite de 200 caracteres (no local e no histórico)', async () => {
		const longo = `${'X'.repeat(199)}YZZ`;
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: 'Antigo' }]);
		await local.gravar({ produto: 7, setor: 2, local: longo, usuario: 3 });
		expect(atualizacoesLocal()[0].repl.local).toHaveLength(200);
		expect(atualizacoesLocal()[0].repl.local.endsWith('Y')).toBe(true);
		expect(historicos()[0].repl.atual).toHaveLength(200);
	});

	test('produto fora do setor: cria a linha zerada com a unidade de entrada (sem mexer em saldo) e grava o histórico', async () => {
		enderecosAtivos([{ produto_id: 7, principal: 'S', codigo: 40, nome: 'Z9' }]);
		linhaSetor([]);
		quando(/FROM `t_publico`\.unid_prod WHERE PRODUTO = :produto AND PADR_ENT = 'S'/, [{ CODIGO: 55, FATOR_QTDE: '12.0000000' }]);
		await local.atualizarPeloEndereco({ setor: 2, produtos: [7], usuario: 3 });
		const [ins] = gravados(/INSERT INTO `t_principal`\.prod_setor \(/);
		expect(ins.sql).toMatch(/SELECT s\.CODIGO, :produto, 0, 0, :local, :unid, :fator FROM `t_principal`\.setores s WHERE s\.CODIGO = :setor/);
		expect(ins.repl).toMatchObject({ setor: 2, produto: 7, local: 'Z9', unid: 55, fator: 12 });
		expect(historicos()[0].repl).toMatchObject({ anterior: '', atual: 'Z9' });
	});

	test('linha por código (rota /prod_setor): grava só aquela linha', async () => {
		linhaSetor((repl, sql) => { expect(sql).toMatch(/WHERE CODIGO = :linha/); return [{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: 'A' }]; });
		await local.gravar({ linha: 900, local: 'B', usuario: 3 });
		expect(atualizacoesLocal()[0].sql).toMatch(/WHERE CODIGO = :linha/);
		expect(historicos()[0].repl).toMatchObject({ setor: 2, produto: 7, anterior: 'A', atual: 'B' });
	});
});

// =====================================================================================================
describe('vínculo e endereço chamam a rotina na mesma transação', () => {
	const enderecoVinc = (x = {}) => quando(/WHERE e\.codigo = :codigo$/, [{ codigo: 30, nome: 'A1-1', ativo: 1, id_filial: 1, id_area: 10, setor_estoque_id: 2, exige: 'N', ...x }]);
	const atuais = (lista) => quando(/WHERE v\.enderecamento_id = :codigo ORDER BY/, lista.map((v) => ({ codigo: 500 + v.produto_id, enderecamento_id: 30, qtd_minima: 0, qtd_maxima: 0, principal: 'N', produto_descricao: `Produto ${v.produto_id}`, endereco_nome: 'A1-1', endereco_ativo: 1, id_filial: 1, ...v })));
	const produtos = (lista) => quando(/FROM `t_publico`\.cad_prod WHERE CODIGO IN/, lista.map((c) => ({ codigo: c, descricao: `Produto ${c}`, ativo: 'S' })));
	const produtosDaRotina = () => banco.consultar.mock.calls.filter(([s]) => /JOIN `t_principal`\.enderecamento_area a ON a\.codigo = e\.id_area\s+WHERE v\.produto_id IN/.test(s));

	test('sync: recalcula só os produtos que entraram, saíram ou trocaram o principal, no setor da área e na transação', async () => {
		enderecoVinc();
		atuais([{ produto_id: 1, qtd_minima: 1, qtd_maxima: 5 }, { produto_id: 3 }, { produto_id: 4 }]);
		produtos([1, 2, 4]);
		enderecosAtivos([{ produto_id: 2, principal: 'N', codigo: 30, nome: 'A1-1' }, { produto_id: 4, principal: 'S', codigo: 30, nome: 'A1-1' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 0, LOCAL_PRODUTO: 'Antigo' }]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [
			{ produto_id: 1, qtd_minima: 2, qtd_maxima: 5 }, // só mín./máx.: o local não muda
			{ produto_id: 2 }, // entrou
			{ produto_id: 4, principal: 'S' }, // virou principal
		] } });
		expect(r.statusCode).toBe(200);
		const [chamada] = produtosDaRotina();
		expect(chamada[1]).toMatchObject({ setor: 2, produtos: [3, 2, 4] });
		expect(chamada[2]).toEqual({ transacao: true });
		// produto 3 saiu e não tem outro endereço no setor: mantém o texto; 2 e 4 recebem A1-1 com histórico
		expect(atualizacoesLocal().map((g) => g.repl.produto)).toEqual([2, 4]);
		expect(historicos().map((g) => g.repl.usuario)).toEqual([3, 3]);
		expect(banco.estado.gravacoes.every((g) => g.t && g.t.transacao)).toBe(true);
	});

	test('produto retirado que fica sem endereço no setor: o local que era este endereço fica vazio', async () => {
		enderecoVinc();
		atuais([{ produto_id: 3 }]);
		localAtual('A1-1');
		linhaSetor([{ CODIGO: 903, SETOR: 2, PRODUTO: 3, LOCAL_PRODUTO: 'A1-1' }]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [] } });
		expect(r.statusCode).toBe(200);
		expect(atualizacoesLocal()[0].repl).toMatchObject({ local: '', setor: 2, produto: 3 });
		expect(historicos()[0].repl).toMatchObject({ anterior: 'A1-1', atual: '', usuario: 3 });
		expect(historicos()[0].t).toEqual({ transacao: true });
	});

	test('endereço sem setor de estoque (área sem setor): não mexe no local', async () => {
		enderecoVinc({ setor_estoque_id: null });
		atuais([]);
		produtos([2]);
		const r = await pedir(vinculo.sync, { body: { enderecamento_id: 30, produtos: [{ produto_id: 2 }] } });
		expect(r.statusCode).toBe(200);
		expect(produtosDaRotina()).toHaveLength(0);
		expect(gravados(/prod_setor/)).toHaveLength(0);
	});

	test('marcar o principal: recalcula o produto e o log do outro endereço traz a descrição do produto', async () => {
		enderecoVinc();
		atuais([{ produto_id: 1, produto_descricao: 'Parafuso sextavado' }]);
		quando(/v\.principal = 'S' AND v\.enderecamento_id <> :endereco AND a\.setor_id = :setor/, (repl, sql) => {
			expect(sql).toMatch(/LEFT JOIN `t_publico`\.cad_prod p ON p\.CODIGO = v\.produto_id/);
			return [{ codigo: 777, enderecamento_id: 31, nome: 'A1-2', produto_descricao: 'Parafuso sextavado ' }];
		});
		enderecosAtivos([{ produto_id: 1, principal: 'S', codigo: 30, nome: 'A1-1' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 1, LOCAL_PRODUTO: 'A1-2' }]);
		const r = await pedir(vinculo.principal, { body: { enderecamento_id: 30, produto_id: 1, principal: 'S' } });
		expect(r.statusCode).toBe(200);
		expect(atualizacoesLocal()[0].repl).toMatchObject({ local: 'A1-1', produto: 1, setor: 2 });
		expect(historicos()[0].repl).toMatchObject({ anterior: 'A1-2', atual: 'A1-1' });
		expect(auditoria.registrar).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
			registroId: 31, rotulos: { p1: 'Produto 1 - Parafuso sextavado' },
		}));
	});

	test('retirar todos os produtos: apaga e recalcula na mesma transação (sem outro endereço e com texto manual, mantém)', async () => {
		enderecoVinc();
		atuais([{ produto_id: 1 }, { produto_id: 2 }]);
		quando(/SELECT COUNT\(\*\) qtd FROM `t_principal`\.vinculo_prod_ender_requisicao/, [{ qtd: 0 }]);
		enderecosAtivos([{ produto_id: 2, principal: 'N', codigo: 33, nome: 'B2' }]);
		linhaSetor([{ CODIGO: 901, SETOR: 2, PRODUTO: 2, LOCAL_PRODUTO: 'A1-1' }]);
		const r = await pedir(vinculo.deleteByEnderecamento, { params: { id: '30' } });
		expect(r.statusCode).toBe(200);
		expect(banco.transacao).toHaveBeenCalledTimes(1);
		expect(gravados(/DELETE FROM `t_principal`\.vinculo_prod_enderecamento/)[0].t).toEqual({ transacao: true });
		expect(atualizacoesLocal().map((g) => [g.repl.produto, g.repl.local])).toEqual([[2, 'B2']]);
	});

	describe('alterar o endereço', () => {
		const linhaEndereco = (x = {}) => ({
			codigo: 30, nome: 'A1-1', seta: null, ativo: 1, data_cadastro: null, filial_id: 1, area_id: 10, setor_id: 20, area_descricao: 'Porta-paletes', area_ativo: 'S',
			exige_qtd_min_max: 'N', area_filial_id: 1, setor_estoque_id: 2, setor_estoque_nome: 'Depósito', setor_descricao: 'Rua A', setor_ativo: 'S', setor_area_id: 10,
			setor_filial_id: 1, empresa_nome: 'Exemplo', qtd_produtos: 2, reposicoes_pendentes: 0, ...x,
		});
		const preparar = () => {
			quando(/WHERE e\.codigo = :codigo/, [linhaEndereco()]);
			quando(/FROM `t_principal`\.enderecamento_setor st LEFT JOIN `t_principal`\.enderecamento_area a ON a\.codigo = st\.area_id WHERE st\.codigo = :setorId/,
				[{ codigo: 20, descricao: 'Rua A', ativo: 'S', area_id: 10, area_descricao: 'Porta-paletes', area_ativo: 'S', filial_id: 1 }]);
			quando(/SELECT produto_id FROM `t_principal`\.vinculo_prod_enderecamento WHERE enderecamento_id = :codigo/, [{ produto_id: 1 }, { produto_id: 2 }]);
		};

		test('renomear endereço com produtos recalcula o local deles na transação da alteração', async () => {
			preparar();
			const r = await pedir(endereco.update, { params: { id: '30' }, body: { nome: 'A1-01' } });
			expect(r.statusCode).toBe(200);
			expect(banco.transacao).toHaveBeenCalledTimes(1);
			const chamada = banco.consultar.mock.calls.find(([s]) => /JOIN `t_principal`\.enderecamento_area a ON a\.codigo = e\.id_area\s+WHERE v\.produto_id IN/.test(s));
			expect(chamada[1]).toMatchObject({ setor: 2, produtos: [1, 2] });
			expect(chamada[2]).toEqual({ transacao: true });
		});

		test('inativar: produto sem outro endereço ativo e com o local igual ao nome do endereço fica com o local vazio', async () => {
			preparar();
			localAtual('A1-1');
			linhaSetor([{ CODIGO: 901, SETOR: 2, PRODUTO: 1, LOCAL_PRODUTO: 'A1-1' }]);
			const r = await pedir(endereco.update, { params: { id: '30' }, body: { ativo: false } });
			expect(r.statusCode).toBe(200);
			expect(atualizacoesLocal().map((g) => g.repl.local)).toEqual(['', '']);
			expect(historicos()).toHaveLength(2);
		});

		test('só trocar a seta não recalcula', async () => {
			preparar();
			const r = await pedir(endereco.update, { params: { id: '30' }, body: { seta: 'D' } });
			expect(r.statusCode).toBe(200);
			expect(banco.consultar.mock.calls.some(([s]) => /WHERE v\.produto_id IN/.test(s))).toBe(false);
		});
	});
});

// =====================================================================================================
describe('recálculo geral', () => {
	test('planejar: só produtos com endereço ativo; lista antes → depois e a linha que seria criada, sem gravar', async () => {
		quando(/SELECT DISTINCT v\.produto_id produto/, [{ produto: 1 }, { produto: 2 }, { produto: 3 }]);
		enderecosAtivos([
			{ produto_id: 1, principal: 'N', codigo: 31, nome: 'A1-2' }, { produto_id: 1, principal: 'N', codigo: 32, nome: 'A1-1' },
			{ produto_id: 2, principal: 'S', codigo: 33, nome: 'B1' }, { produto_id: 3, principal: 'S', codigo: 34, nome: 'C1' },
		]);
		quando(/SELECT PRODUTO, LOCAL_PRODUTO FROM `t_principal`\.prod_setor WHERE SETOR = :setor AND PRODUTO IN/, [
			{ PRODUTO: 1, LOCAL_PRODUTO: 'A1-1 / A1-2' }, { PRODUTO: 2, LOCAL_PRODUTO: 'B1' },
		]);
		const plano = await local.planejarSetor(2);
		expect(plano).toEqual({ setor: 2, produtos: 3, mudancas: [
			{ produto: 1, antes: 'A1-1 / A1-2', depois: 'A1-1', criaLinha: false },
			{ produto: 3, antes: null, depois: 'C1', criaLinha: true },
		] });
		expect(banco.estado.gravacoes).toHaveLength(0);
	});

	test('recalcular o setor: uma transação, pela rotina, com histórico do usuário informado', async () => {
		quando(/SELECT DISTINCT v\.produto_id produto/, [{ produto: 1 }]);
		enderecosAtivos([{ produto_id: 1, principal: 'S', codigo: 31, nome: 'A1-2' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 1, LOCAL_PRODUTO: 'A1-1 / A1-2' }]);
		const r = await local.recalcularSetor(2, { usuario: 9 });
		expect(r).toEqual({ setor: 2, produtos: 1, alterados: 1 });
		expect(banco.transacao).toHaveBeenCalledTimes(1);
		expect(historicos()[0].repl).toMatchObject({ usuario: 9, anterior: 'A1-1 / A1-2', atual: 'A1-2' });
		expect(banco.estado.gravacoes.every((g) => g.t && g.t.transacao)).toBe(true);
	});

	test('script: simular é o padrão (não grava); --gravar exige --usuario; setor escolhido', async () => {
		expect(script.lerOpcoes(['dp']).gravar).toBe(false);
		expect(script.lerOpcoes(['dp', '--gravar']).erro).toMatch(/--usuario/);
		expect(script.lerOpcoes(['dp', '--gravar', '--simular', '--usuario=1']).erro).toMatch(/não os dois/);
		expect(script.lerOpcoes([]).erro).toMatch(/prefixo/);
		const op = script.lerOpcoes(['dp', '--setor=2', '--gravar', '--usuario=4', '--exemplos=1']);
		expect(op).toMatchObject({ prefixo: 'dp', setor: 2, gravar: true, usuario: 4, exemplos: 1 });

		quando(/SELECT DISTINCT v\.produto_id produto/, [{ produto: 1 }]);
		enderecosAtivos([{ produto_id: 1, principal: 'S', codigo: 31, nome: 'A1-2' }]);
		quando(/SELECT PRODUTO, LOCAL_PRODUTO FROM `t_principal`\.prod_setor WHERE SETOR = :setor AND PRODUTO IN/, [{ PRODUTO: 1, LOCAL_PRODUTO: 'X' }]);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 1, LOCAL_PRODUTO: 'X' }]);
		const linhas = [];
		const simulado = await script.executar(script.lerOpcoes(['dp', '--setor=2']), { log: (t) => linhas.push(t) });
		expect(simulado).toMatchObject({ setores: 1, produtos: 1, mudancas: 1, alterados: 0 });
		expect(banco.estado.gravacoes).toHaveLength(0);
		expect(linhas.join('\n')).toMatch(/produto 1: "X" → "A1-2"/);
		const gravado = await script.executar(op, { log: () => {} });
		expect(gravado).toMatchObject({ alterados: 1 });
		expect(historicos()[0].repl.usuario).toBe(4);
	});
});

// =====================================================================================================
describe('rota /prod_setor', () => {
	test.each([['incluir', 'create', { body: { produto: 7, setor: 2, local_produto: 'A' } }], ['alterar', 'update', { params: { id: '900' }, body: { codigo: 900, local_produto: 'B' } }]])(
		'%s sem a 009.42: 403 com o caminho e nada gravado', async (_n, fn, req) => {
			helper.verificarPermissao.mockImplementation(async (c) => c !== '009.42');
			const r = await pedir(prodSetor[fn], req);
			expect(r.statusCode).toBe(403);
			expect(r.corpo.message).toMatch(/Altera Local do Produto \(009\.42\)/);
			expect(ProdSetor.findOne).not.toHaveBeenCalled();
			expect(ProdSetor.create).not.toHaveBeenCalled();
			expect(banco.estado.gravacoes).toHaveLength(0);
		});

	test('saldos: produto sem linha no setor vem com 0 (sem 404), saldo × fator (0 vale 1)', async () => {
		quando(/FROM `t_principal`\.setores WHERE CODIGO = :setor/, [{ CODIGO: 2, FILIAL: 1 }]);
		quando(/SUM\(ESTOQUE \* IF\(FATOR_QTDE > 0, FATOR_QTDE, 1\)\) saldo/, (repl) => {
			expect(repl).toEqual({ setor: 2, produtos: [7, 8] });
			return [{ produto: 7, saldo: '24.0000000' }];
		});
		const r = await pedir(prodSetor.saldos, { query: { setor: '2', produtos: '7,8,7' } });
		expect(r.statusCode).toBe(200);
		expect(r.corpo.data).toEqual({ 7: 24, 8: 0 });
	});

	test('saldos: setor de empresa não liberada responde 404; sem setor, 422', async () => {
		quando(/FROM `t_principal`\.setores WHERE CODIGO = :setor/, [{ CODIGO: 5, FILIAL: 2 }]);
		expect((await pedir(prodSetor.saldos, { query: { setor: '5', produtos: '7' } })).statusCode).toBe(404);
		expect((await pedir(prodSetor.saldos, { query: { produtos: '7' } })).statusCode).toBe(422);
	});

	test('alterar o local pela rota genérica grava pela rotina, com histórico', async () => {
		const registro = { produto: 7, setor: 2, getDataValue: () => 900, update: jest.fn() };
		ProdSetor.findOne.mockResolvedValue(registro);
		linhaSetor([{ CODIGO: 900, SETOR: 2, PRODUTO: 7, LOCAL_PRODUTO: 'A' }]);
		const r = await pedir(prodSetor.update, { params: { id: '900' }, body: { codigo: 900, local_produto: 'B', estoque_minimo: '3' } });
		expect(r.statusCode).toBe(200);
		expect(registro.update).toHaveBeenCalledWith({ estoque_minimo: 3 });
		expect(atualizacoesLocal()[0].repl).toMatchObject({ local: 'B', linha: 900 });
		expect(historicos()[0].repl).toMatchObject({ setor: 2, produto: 7, usuario: 3, anterior: 'A', atual: 'B' });
	});
});
