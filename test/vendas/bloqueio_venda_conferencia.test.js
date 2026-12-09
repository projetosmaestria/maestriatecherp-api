/*
 * Testes da conferência do bloqueio de venda ao faturar um pedido (services/vendas/bloqueio_venda/conferencia.js e
 * conferencia_regras.js), sem banco: as consultas são simuladas. Os SQLs foram conferidos no banco demo (só SELECT).
 * Rodar: npx jest test/vendas/bloqueio_venda_conferencia
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));
jest.mock('../../services/vendas/bloqueio_venda/repositorio', () => ({ ler: jest.fn() }));

const b = require('../../services/financeiro/baixa/banco');
const repositorio = require('../../services/vendas/bloqueio_venda/repositorio');
const regras = require('../../services/vendas/bloqueio_venda/conferencia_regras');
const { conferirFaturamento } = require('../../services/vendas/bloqueio_venda');

const CAMPOS_ZERADOS = {
	cliente_bloqueado: 'N', cliente_inativo: 'N', cheques_devolvidos: 'N', dias_atraso: 0, dias_sem_comprar: 0, cheques_carteira: 0, dias_serasa: 0, controle_sucata: 'N',
	comparar_a_vencer: 'N', comparar_vencidos: 'N', dias_vencidos: 0, comparar_pedidos_abertos: 'N', comparar_pedido_atual: 'N', comparar_cheques_carteira: 'N',
	comparar_cheques_devolvidos: 'N', credito_zerado: 'N', desconto_maximo: 0, grupo_bloqueados: 'N', grupo_inativos: 'N', grupo_cheques_devolvidos: 'N',
	grupo_dias_atraso: 'N', exibir_motivos: 'S', liberacao_manual: 'N',
};
const params = (campos = {}, { mensagem = 'S', bloqueio = 'S', grupo = false } = {}) => ({
	campos: { ...CAMPOS_ZERADOS, ...campos }, momentos: { fin_pedido: { mensagem, bloqueio }, faturamento_inicio: { mensagem: 'N', bloqueio: 'N' } }, bloqueio_grupo: grupo,
});

// Banco simulado: cada consulta é respondida pelo trecho do SQL
let banco;
function simular(respostas = {}) {
	banco = {
		cliente: { BLOQUEADO: 'N', ATIVO: 'S', DIAS_BLOQUEIO: 0, LIMITE_CREDITO: '0.00', REDE_GRUPO: 0, ESTADO: 'PR', FIS_JUR: 'J', CONSUMIDOR_FINAL: 'N', ATIV_EMPR: 'R', DIAS_SERASA: null },
		atraso: null, semComprar: 1, cheques: {}, receber: { a_vencer: 0, vencidos: 0 }, pedidos: {}, sucata: { saldo: 0, debitos_vencidos: 0 },
		regras: [], itens: [], grupo: [], ...respostas,
	};
	b.consultar = jest.fn(async (sql) => {
		if (/FROM publico\.cad_clie WHERE CODIGO = :cliente/.test(sql)) return [banco.cliente];
		if (/MAX\(DATEDIFF\(CURDATE\(\), VENCIMENTO\)\)/.test(sql) && !/REDE_GRUPO/.test(sql)) return [{ dias: banco.atraso }];
		if (/MAX\(DATA_EMISSAO\)/.test(sql)) return [{ dias: banco.semComprar }];
		if (/AS carteira_total/.test(sql)) return [banco.cheques];
		if (/AS a_vencer/.test(sql)) return [banco.receber];
		if (/AS ap_produtos/.test(sql)) return [banco.pedidos];
		if (/lancamento_sucata/.test(sql)) return [banco.sucata];
		if (/FROM principal\.regras_liberacao/.test(sql)) return banco.regras;
		if (/itens_regra_liberacao/.test(sql)) return banco.itens;
		if (/clientes_subregiao/.test(sql)) return [{ SUBREGIAO: 16, REGIAO: 11 }];
		if (/principal\.empresas/.test(sql)) return [{ ESTADO: 'PR' }];
		if (/publico\.cad_prod/.test(sql)) return [{ CODIGO: 5, GRUPO: 1, SUBGRUPO: 4, MARCA: 2, CLASS_FISCAL: 1237, TIPO: 7 }];
		if (/for_prod/.test(sql)) return [{ PRODUTO: 5, FORNECEDOR: 6 }];
		if (/publico\.cad_serv/.test(sql)) return [{ CODIGO: 3, GRUPO: 1 }];
		if (/REDE_GRUPO = :grupo/.test(sql)) return banco.grupo;
		throw new Error(`consulta inesperada: ${sql}`);
	});
}

const PEDIDO = { pedido: 100, cliente: 2, centroCusto: 0, empresa: 1, formaPagamento: 4, vendedores: [9], itens: [{ produto: 5, tabela: 1, permuta: 'N' }], total: 1000, descontoProdutosPct: 0, descontoServicosPct: 0 };
const conferir = (extra = {}) => conferirFaturamento({ ...PEDIDO, ...extra });
const regraGeral = (extra = {}) => ({
	CODIGO: 7, ATIVO: 'S', FIN_PEDIDO: 'S', APLIC_REG: 'G', APLIC_CENTR: 'G', APLIC_TRANS: 'G', APLIC_PED: 'G', APLIC_SERIES: 'G', APLIC_PGTO: 'G', APLIC_VEND: 'G',
	APLIC_TAB: 'G', APLIC_PROD: 'G', APLIC_SERV: 'G', SUBAPLIC_REG: 'C', SUBAPLIC_PROD: 'P', SUBAPLIC_SERV: 'S', DATA_INICIAL: null, DATA_FINAL: null, VALOR_INICIAL: '0.00',
	VALOR_FINAL: '0.00', TIPO_PROD: 'NNNNNNNNNN', ...extra,
});

beforeEach(() => simular());

describe('sem parâmetros', () => {
	test('banco sem a linha de bloq_venda: nada bloqueia e nenhuma consulta do cliente é feita', async () => {
		repositorio.ler.mockResolvedValue(params({}, { mensagem: 'N', bloqueio: 'N' }));
		simular({ cliente: { ...banco.cliente, BLOQUEADO: 'S', ATIVO: 'N' } });
		const r = await conferir();
		expect(r).toMatchObject({ bloqueado: false, aviso: false, motivos: [], excecao: null });
		expect(b.consultar).not.toHaveBeenCalled();
	});
	test('banco sem a tabela (ler lança 422): nada bloqueia', async () => {
		repositorio.ler.mockRejectedValue(new b.ErroBaixa(422, 'sem tabela'));
		expect((await conferir()).bloqueado).toBe(false);
	});
	test('etapa ligada mas nenhum critério marcado: nada bloqueia', async () => {
		repositorio.ler.mockResolvedValue(params());
		expect(await conferir()).toMatchObject({ bloqueado: false, aviso: false, motivos: [] });
	});
});

describe('permuta', () => {
	test('item em permuta é recusado antes de qualquer consulta, sem liberação manual', async () => {
		repositorio.ler.mockResolvedValue(params({ liberacao_manual: 'S' }));
		const r = await conferir({ itens: [{ produto: 5, tabela: 1, permuta: 'N' }, { produto: 8, tabela: 1, permuta: 'S' }] });
		expect(r).toMatchObject({ bloqueado: true, recusado: true, permiteLiberacaoManual: false });
		expect(r.motivos[0]).toMatch(/permuta \(produto 8\)/);
		expect(b.consultar).not.toHaveBeenCalled();
	});
});

describe('cliente', () => {
	test('bloqueado no cadastro: barra com o motivo e informa a liberação manual', async () => {
		repositorio.ler.mockResolvedValue(params({ cliente_bloqueado: 'S', liberacao_manual: 'S' }));
		simular({ cliente: { ...banco.cliente, BLOQUEADO: 'S' } });
		const r = await conferir();
		expect(r).toMatchObject({ bloqueado: true, aviso: false, permiteLiberacaoManual: true, excecao: null });
		expect(r.motivos).toEqual(['Cliente bloqueado manualmente no cadastro.', 'Nenhuma exceção de bloqueio libera a venda do(s) produto(s): 5.']);
	});
	test('inativo com só a mensagem na etapa: aviso, sem barrar', async () => {
		repositorio.ler.mockResolvedValue(params({ cliente_inativo: 'S' }, { bloqueio: 'N' }));
		simular({ cliente: { ...banco.cliente, ATIVO: 'N' } });
		const r = await conferir();
		expect(r).toMatchObject({ bloqueado: false, aviso: true });
		expect(r.motivos[0]).toBe('Cliente inativo.');
	});
	test('sem "exibir os motivos": só "Cliente bloqueado."', async () => {
		repositorio.ler.mockResolvedValue(params({ cliente_inativo: 'S', exibir_motivos: 'N' }));
		simular({ cliente: { ...banco.cliente, ATIVO: 'N' } });
		expect((await conferir()).motivos[0]).toBe('Cliente bloqueado.');
	});
	test('atraso acima do limite do parâmetro bloqueia; igual ao limite não', async () => {
		repositorio.ler.mockResolvedValue(params({ dias_atraso: 30 }));
		simular({ atraso: 31 });
		expect((await conferir()).motivos[0]).toBe('Possui recebimentos atrasados há mais de 30 dias.');
		simular({ atraso: 30 });
		expect((await conferir()).bloqueado).toBe(false);
	});
	test('DIAS_BLOQUEIO do cliente vale antes do parâmetro (mesmo com o parâmetro zerado)', async () => {
		repositorio.ler.mockResolvedValue(params({ dias_atraso: 0 }));
		simular({ cliente: { ...banco.cliente, DIAS_BLOQUEIO: 10 }, atraso: 11 });
		expect((await conferir()).motivos[0]).toMatch(/há mais de 10 dias/);
	});
	test('desconto acima do máximo (o maior entre produtos e serviços)', () => {
		const r = regras.avaliarCliente(params({ desconto_maximo: 10 }), {}, { descontoProdutosPct: 5, descontoServicosPct: 12.5 });
		expect(r.motivos[0]).toMatch(/12,5%.*10%/);
	});
	test('sem comprar: nunca comprou ou última compra além do limite', () => {
		const p = params({ dias_sem_comprar: 90 });
		expect(regras.avaliarCliente(p, { diasSemComprar: null }).bloqueado).toBe(true);
		expect(regras.avaliarCliente(p, { diasSemComprar: 91 }).bloqueado).toBe(true);
		expect(regras.avaliarCliente(p, { diasSemComprar: 90 }).bloqueado).toBe(false);
	});
	test('cheques: carteira acima do valor e devolvidos (três situações)', () => {
		const p = params({ cheques_carteira: 100, cheques_devolvidos: 'S' });
		const r = regras.avaliarCliente(p, { cheques: { carteiraTotal: 150, devolvidosQtd: 1, substituidosQtd: 1, depositadosQtd: 1 } });
		expect(r.motivos).toHaveLength(4);
	});
	test('SERASA vencido e débito de sucata vencido', () => {
		const p = params({ dias_serasa: 30, controle_sucata: 'S' });
		const r = regras.avaliarCliente(p, { cliente: { diasSerasa: 31 }, sucata: { saldo: -5, debitosVencidos: 2 } });
		expect(r.motivos).toHaveLength(2);
		expect(regras.avaliarCliente(p, { cliente: { diasSerasa: null }, sucata: { saldo: 10, debitosVencidos: 2 } }).bloqueado).toBe(false);
	});
});

describe('limite de crédito', () => {
	const cred = (campos, limite, valores, total = 0) => regras.credito(params(campos), limite, valores, total);
	test('a vencer', () => {
		expect(cred({ comparar_a_vencer: 'S' }, 1000, { aVencer: 1000.01 }).estourado).toBe(true);
		expect(cred({ comparar_a_vencer: 'S' }, 1000, { aVencer: 1000 }).estourado).toBe(false);
	});
	test('vencidos', () => expect(cred({ comparar_vencidos: 'S', dias_vencidos: 5 }, 500, { vencidos: 600 })).toMatchObject({ estourado: true, total: 600 }));
	test('pedidos em aberto + pedido atual somam', () => {
		const r = cred({ comparar_pedidos_abertos: 'S', comparar_pedido_atual: 'S' }, 1500, { pedidosAbertos: 800 }, 1000);
		expect(r).toMatchObject({ estourado: true, total: 1800 });
	});
	test('só comparativos marcados entram', () => expect(cred({ comparar_a_vencer: 'S' }, 100, { vencidos: 9999 }).estourado).toBe(false));
	test('cheques em carteira e devolvidos', () => expect(cred({ comparar_cheques_carteira: 'S', comparar_cheques_devolvidos: 'S' }, 100, { carteira: 60, devolvidos: 50 }).total).toBe(110));
	test('limite zerado só é comparado com "credito_zerado"', () => {
		expect(cred({ comparar_pedido_atual: 'S' }, 0, {}, 10).estourado).toBe(false);
		expect(cred({ comparar_pedido_atual: 'S', credito_zerado: 'S' }, 0, {}, 10).estourado).toBe(true);
	});
	test('integração: pedidos abertos lidos do banco e mensagem com os valores', async () => {
		repositorio.ler.mockResolvedValue(params({ comparar_a_vencer: 'S', comparar_pedidos_abertos: 'S', comparar_pedido_atual: 'S' }));
		simular({ cliente: { ...banco.cliente, LIMITE_CREDITO: '2000.00' }, receber: { a_vencer: '500.00', vencidos: 0 }, pedidos: { ai: '600.00', ap_produtos: '0', ap_servicos: 0, fp_produtos: 0, fp_servicos: 0 } });
		const r = await conferir();
		expect(r.bloqueado).toBe(true);
		expect(r.motivos[0]).toMatch(/R\$ 2\.000,00.*R\$ 2\.100,00/);
		// Com "Pedido atual" marcado, este pedido sai dos pedidos em aberto
		const sqlPedidos = b.consultar.mock.calls.find(([s]) => /AS ap_produtos/.test(s));
		expect(sqlPedidos[1].excluir).toBe(100);
	});
	test('limite zerado sem "credito_zerado" nem consulta os recebimentos', async () => {
		repositorio.ler.mockResolvedValue(params({ comparar_a_vencer: 'S' }));
		await conferir();
		expect(b.consultar.mock.calls.some(([s]) => /AS a_vencer/.test(s))).toBe(false);
	});
});

describe('exceções de bloqueio', () => {
	beforeEach(() => repositorio.ler.mockResolvedValue(params({ cliente_bloqueado: 'S' })));
	test('exceção geral ativa na etapa libera e devolve o código', async () => {
		simular({ cliente: { ...banco.cliente, BLOQUEADO: 'S' }, regras: [regraGeral()] });
		expect(await conferir()).toMatchObject({ bloqueado: false, aviso: false, motivos: [], excecao: 7 });
	});
	test('exceção específica por vendedor: precisa valer para todos os vendedores do pedido', async () => {
		simular({ cliente: { ...banco.cliente, BLOQUEADO: 'S' }, regras: [regraGeral({ APLIC_VEND: 'E' })], itens: [{ REGRA: 7, TIPO: 'V', COD_ITEM: 9, AUX: 0 }] });
		expect((await conferir()).excecao).toBe(7);
		const r = await conferir({ vendedores: [9, 10] });
		expect(r.bloqueado).toBe(true);
	});
	test('exceção específica de produto não libera serviço; condicional por tipo do produto', () => {
		const prod = { colunas: regraGeral({ APLIC_PROD: 'E', SUBAPLIC_PROD: 'P' }), itens: [{ tipo: 'P', codigo: 5, aux: 0 }] };
		expect(regras.encaixa(prod, { tipo: 'P', codigo: 5 })).toBe(true);
		expect(regras.encaixa(prod, { tipo: 'S', codigo: 5 })).toBe(false);
		const cond = { colunas: regraGeral({ APLIC_PROD: 'C', GRUPO: 1, FORNECEDOR: 6, TIPO_PROD: 'NNNNNNNSNN' }), itens: [] };
		expect(regras.encaixa(cond, { tipo: 'P', codigo: 5, grupo: 1, tipoProduto: 7, fornecedores: [6] })).toBe(true);
		expect(regras.encaixa(cond, { tipo: 'P', codigo: 5, grupo: 1, tipoProduto: 6, fornecedores: [6] })).toBe(false);
	});
	test('validade, faixa de valores e condicional de cliente', () => {
		const r = { colunas: regraGeral({ DATA_INICIAL: '2026-12-01', DATA_FINAL: '2026-12-31', VALOR_INICIAL: '100.00', VALOR_FINAL: '500.00', APLIC_REG: 'C', DOMINIO: 'E', PESSOA: '*', CONSUM_FINAL: '*', ATIV_EMPR: '*' }), itens: [] };
		const x = { tipo: 'P', codigo: 5, hoje: '2026-12-05', valor: 200, dominio: 'E' };
		expect(regras.encaixa(r, x)).toBe(true);
		expect(regras.encaixa(r, { ...x, hoje: '2027-01-01' })).toBe(false);
		expect(regras.encaixa(r, { ...x, valor: 600 })).toBe(false);
		expect(regras.encaixa(r, { ...x, dominio: 'I' })).toBe(false);
		expect(regras.dominio('PR', 'SC')).toBe('I');
		expect(regras.dominio('PR', 'EX')).toBe('N');
	});
	test('sem exceção que libere: lista os produtos', async () => {
		simular({ cliente: { ...banco.cliente, BLOQUEADO: 'S' }, regras: [regraGeral({ APLIC_PED: 'E' })], itens: [{ REGRA: 7, TIPO: 'O', COD_ITEM: 999, AUX: 0 }] });
		const r = await conferir();
		expect(r.bloqueado).toBe(true);
		expect(r.motivos[1]).toMatch(/produto\(s\): 5/);
	});
});

describe('rede/grupo (BLOQUEAR_GRUPO)', () => {
	const grupo = [{ CODIGO: 12, BLOQUEADO: 'S', ATIVO: 'S', DIAS_BLOQUEIO: 0, CHEQUES_DEVOLVIDOS: 0, MAIOR_ATRASO: null }, { CODIGO: 13, BLOQUEADO: 'N', ATIVO: 'S', DIAS_BLOQUEIO: 0, CHEQUES_DEVOLVIDOS: 0, MAIOR_ATRASO: 40 }];
	test('com BLOQUEAR_GRUPO: cliente do grupo bloqueado e atrasado barram (exceção não libera)', async () => {
		repositorio.ler.mockResolvedValue(params({ grupo_bloqueados: 'S', grupo_dias_atraso: 'S', dias_atraso: 30 }, { grupo: true }));
		simular({ cliente: { ...banco.cliente, REDE_GRUPO: 3 }, grupo, regras: [regraGeral()] });
		const r = await conferir();
		expect(r.bloqueado).toBe(true);
		expect(r.motivos).toEqual(['Cliente 00012 do mesmo grupo: bloqueado manualmente.', 'Cliente 00013 do mesmo grupo: com recebimentos atrasados há mais de 30 dias.']);
	});
	test('sem BLOQUEAR_GRUPO o grupo não é consultado', async () => {
		repositorio.ler.mockResolvedValue(params({ grupo_bloqueados: 'S' }, { grupo: false }));
		simular({ cliente: { ...banco.cliente, REDE_GRUPO: 3 }, grupo });
		expect((await conferir()).bloqueado).toBe(false);
		expect(b.consultar.mock.calls.some(([s]) => /REDE_GRUPO = :grupo/.test(s))).toBe(false);
	});
	test('atraso do grupo só com "Recebimentos atrasados de empresa do grupo"', () => {
		const r = regras.avaliarGrupo(params({ dias_atraso: 30 }), [{ codigo: 13, maiorAtraso: 40 }]);
		expect(r.bloqueado).toBe(false);
	});
});
