/*
 * Links de pagamento (services/financeiro/link_pagamento e services/financeiro/baixa/link_pagamento.js), sem banco: leitura
 * do retorno do XKEY Pagamentos e do PIX Sicredi, escolha automática do cartão, rateios, recebíveis do cartão, baixa do
 * título pelo link (conta, cartão, já baixado) e o agrupamento copiando o título de origem.
 * Banco falso: test/financeiro/banco_falso.js. Rodar: npx jest test/financeiro/link_pagamento
 */
jest.mock('../../services/financeiro/baixa/banco', () => {
	const real = jest.requireActual('../../services/financeiro/baixa/banco');
	const falso = require('./banco_falso').criar();
	return {
		...real, FIN: () => 'fin', PRI: () => 'pri', PUB: () => 'pub',
		consultar: falso.consultar, executar: falso.executar, inserir: falso.inserir,
		emTransacao: (t, rotina) => rotina(t || 'T'), comTravaCodBaixa: (trabalho) => trabalho(), __falso: falso,
	};
});
jest.mock('../../databases/sq_principal', () => ({ transaction: async () => ({ commit: async () => {} }), query: async () => [{ ok: 1 }] }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'teste' }));

const b = require('../../services/financeiro/baixa/banco');
const gateway = require('../../services/financeiro/link_pagamento/gateway');
const pix = require('../../services/financeiro/link_pagamento/pix_sicredi');
const cartao = require('../../services/financeiro/link_pagamento/cartao');
const efetivacao = require('../../services/financeiro/link_pagamento/efetivacao');
const exclusao = require('../../services/financeiro/link_pagamento/exclusao');
const { textoDoLink } = require('../../services/financeiro/link_pagamento/comum');
const baixaLink = require('../../services/financeiro/baixa/link_pagamento');
const ag = require('../../services/financeiro/agrupamento');

const falso = b.__falso;
beforeEach(() => falso.limpar());

describe('retorno do XKEY Pagamentos', () => {
	test('pago com crédito: situação do pagamento, método, parcelas, NSU e bandeira', () => {
		const r = gateway.interpretar({ status: 'WAITING', payments: [{ status: 'success', method: 'creditcard', details: { installments: 3, nsu: '123', brand: 'Visa' } }] });
		expect(r).toMatchObject({ status: 'SUCCESS', metodo: 'CREDITO', parcelas: 3, nsu: '123', bandeira: 'Visa' });
	});
	test('link cancelado vale mais que o pagamento; sem pagamento vale a do link; situação estranha vira aguardando', () => {
		expect(gateway.interpretar({ status: 'canceled', payments: [{ status: 'success' }] }).status).toBe('CANCELED');
		expect(gateway.interpretar({ status: 'success' }).status).toBe('SUCCESS');
		expect(gateway.interpretar({ status: 'processing', payments: [{ status: 'pending' }] }).status).toBe('WAITING');
	});
	test('o último pagamento da lista vale (como o desktop)', () => {
		const r = gateway.interpretar({ payments: [{ status: 'canceled', method: 'pix' }, { status: 'success', method: 'debitcard' }] });
		expect(r).toMatchObject({ status: 'SUCCESS', metodo: 'DEBITO' });
	});
});

describe('PIX Sicredi', () => {
	test('situação do link pela cobrança', () => {
		expect(pix.statusDoLink('CONCLUIDA')).toBe('SUCCESS');
		expect(pix.statusDoLink('ATIVA')).toBe('WAITING');
		expect(pix.statusDoLink('EXPIRADA')).toBe('CANCELED');
		expect(pix.statusDoLink('REMOVIDA_PELO_PSP')).toBe('CANCELED');
	});
	test('pix recebido conclui; vencida sem pagamento expira; removida mantém o motivo', () => {
		const cob = { expira_em: '2026-11-10 10:00:00' };
		expect(pix.interpretar({ status: 'ATIVA', pix: [{ endToEndId: 'E1', valor: '10.50', horario: '2026-11-10T09:00:00Z' }] }, cob)).toMatchObject({ status: 'CONCLUIDA', pago: true, valor_pago: 10.5, e2eid: 'E1' });
		expect(pix.interpretar({ status: 'ATIVA' }, cob, new Date('2026-11-10T11:00:00'))).toMatchObject({ status: 'EXPIRADA', pago: false });
		expect(pix.interpretar({ status: 'REMOVIDA_PELO_PSP' }, cob, new Date('2026-11-10T09:00:00')).status).toBe('REMOVIDA_PELO_PSP');
	});
	test('texto do link: Pix Copia e Cola no PIX, URL no gateway', () => {
		expect(textoDoLink({ app: 'SICREDI', url: 'https://x', texto_qrcode: '000201' })).toBe('000201');
		expect(textoDoLink({ app: 'i123', url: 'https://pagar', texto_qrcode: '' })).toBe('https://pagar');
	});
});

describe('escolha automática do cartão', () => {
	const c = (codigo, largura, bandeira_id = 0, bandeira_nome = '') => ({ codigo, largura, bandeira_id, bandeira_nome });
	test('chaves de bandeira reconhecem os nomes do desktop', () => {
		expect([...cartao.chavesBandeira('MasterCard Crédito')]).toEqual(['MASTER']);
		expect([...cartao.chavesBandeira('American Express / Hiper')].sort()).toEqual(['AMEX', 'HIPERCARD']);
	});
	test('com a bandeira do pagamento: os da bandeira; sem nenhum dela, os sem bandeira vinculada', () => {
		const lista = [c(1, 0, 7, 'VISA'), c(2, 0, 8, 'MASTERCARD'), c(3, 0)];
		expect(cartao.escolherCartao(lista, 'visa')).toBe(1);
		expect(cartao.escolherCartao(lista, 'elo')).toBe(3);
	});
	test('menor faixa de parcelas; empate ou nenhum = o usuário escolhe (0)', () => {
		expect(cartao.escolherCartao([c(1, 11), c(2, 5)], '')).toBe(2);
		expect(cartao.escolherCartao([c(1, 5), c(2, 5)], '')).toBe(0);
		expect(cartao.escolherCartao([], 'visa')).toBe(0);
	});
});

describe('rateios', () => {
	test('baixa direta: juros e desconto pelo valor de cada título, centavos no último', () => {
		const r = efetivacao.ratear([100, 200, 100], 10, 1);
		expect(r.juros).toEqual([2.5, 5, 2.5]);
		expect(r.desconto).toEqual([0.25, 0.5, 0.25]);
		const s = efetivacao.ratear([33.33, 33.33, 33.34], 1, 0);
		expect(s.juros.reduce((a, x) => a + x, 0)).toBeCloseTo(1, 2);
	});
	test('avulso: juros/desconto do link; link antigo sem eles usa a diferença para o valor cobrado', () => {
		expect(efetivacao.ajustesDoAvulso({ valor_juros: 2, valor_desconto: 0, valor_cobrado: 120 }, 100)).toEqual({ juros: 2, desconto: 0 });
		expect(efetivacao.ajustesDoAvulso({ valor_juros: 0, valor_desconto: 0, valor_cobrado: 105 }, 100)).toEqual({ juros: 5, desconto: 0 });
		expect(efetivacao.ajustesDoAvulso({ valor_juros: 0, valor_desconto: 0, valor_cobrado: 97 }, 100)).toEqual({ juros: 0, desconto: 3 });
	});
	test('competência mm/aaaa', () => {
		expect(efetivacao.competenciaValida('11/2026')).toBe(true);
		expect(efetivacao.competenciaValida('13/2026')).toBe(false);
		expect(efetivacao.competenciaValida('01/1999')).toBe(false);
	});
});

describe('recebíveis do cartão', () => {
	test('débito: um recebível no dia seguinte, líquido com 2 casas', () => {
		expect(baixaLink.recebiveisCartao({ tipo: 'D', taxa: 1.99 }, { valor: 100, data: '2026-11-10' })).toEqual([{ parcela: 1, bruto: 100, liquido: 98.01, taxa: 1.99, vencimento: '2026-11-11' }]);
	});
	test('crédito pela administradora: um recebível no intervalo do cartão', () => {
		expect(baixaLink.recebiveisCartao({ tipo: 'C', financiamento: 'A', taxa: 3, intervalo: 30 }, { valor: 100, parcelas: 3, data: '2026-11-10' }))
			.toEqual([{ parcela: 1, bruto: 100, liquido: 97, taxa: 3, vencimento: '2026-12-10' }]);
	});
	test('crédito pela loja: um por parcela, bruto dividido com a sobra na última, a cada intervalo', () => {
		const r = baixaLink.recebiveisCartao({ tipo: 'C', financiamento: 'L', taxa: 0, intervalo: 30 }, { valor: 100, parcelas: 3, data: '2026-11-10' });
		expect(r.map((x) => x.bruto)).toEqual([33.33, 33.33, 33.34]);
		expect(r.map((x) => x.vencimento)).toEqual(['2026-12-10', '2027-01-09', '2027-02-08']);
		expect(r.every((x) => x.liquido === 33.33)).toBe(true);
	});
});

describe('telefone do WhatsApp', () => {
	test('acrescenta o 55 e ignora valores de preenchimento', () => {
		expect(exclusao.telefoneWhatsApp('(43) 99999-0000')).toBe('5543999990000');
		expect(exclusao.telefoneWhatsApp('5543999990000')).toBe('5543999990000');
		expect(exclusao.telefoneWhatsApp('(  )    -')).toBe('');
		expect(exclusao.telefoneWhatsApp('0000000000')).toBe('');
	});
});

describe('baixa do título pelo link', () => {
	const titulo = (extra = {}) => ({
		codigo: 50, filial: 1, documento: 'NF 10/1', cliente: 7, valor: 100, valor_pago: 0, data_pagamento: null, juros: 0, desconto: 0, plano: 120, centro: 3,
		agrup_origem: 0, agrup_destino: 0, chave_mvto: 0, cliente_nome: 'Cliente Teste', tipo_recebimento: 4, tipo_nome: 'PIX', conta: 9, movimento_conta: 'S', antecipado: 'N', ...extra,
	});
	beforeEach(() => {
		falso.quando(/FROM fin\.ct_receb R\s+LEFT JOIN fin\.tip_rece/, [titulo()]);
		falso.quando(/CONCILIACAO_BAIXA/, [{ c: 'N' }]);
		falso.quando(/TIPO_PGTO_COMIS/, [{ tipo: 'P', liberacao: 'AP' }]);
	});
	test('PIX/boleto: valor + juros − desconto, lançamento na conta do tipo de recebimento e vínculo com o código da baixa', async () => {
		const logs = [];
		const r = await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX' }, juros: 5, desconto: 2, codBaixa: 77, logs });
		expect(r).toMatchObject({ destino: 'conta', valor_pago: 103, conta: 9 });
		const upd = falso.gravados(/UPDATE fin\.ct_receb SET DATA_PGTO/)[0];
		expect(upd.repl).toMatchObject({ valor: 103, juros: 5, desconto: 2, x_RECEBIMENTO_ANTECIPADO: 'N', x_VALOR_ORIGINAL: 100 });
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)[0].repl).toMatchObject({ conta: 9, tipo: 'C', valor: 103, conciliado: 'N' });
		expect(falso.gravados(/INSERT INTO fin\.contas_mvtos/)[0].repl).toMatchObject({ titulo: 50, codBaixa: 77, tipo: 'R' });
		expect(falso.gravados(/comis_pgto/).length).toBe(1);
		expect(logs.join('\n')).toMatch(/BAIXA DE RECEBIMENTO VIA LINK DE PAGAMENTO - Cod\.: 50/);
	});
	test('XKEY Pagamentos: o título de outro tipo assume o primeiro tipo marcado para link da filial antes da baixa', async () => {
		falso.quando(/FROM fin\.tip_rece\s+WHERE INCREAZY/, [{ tipo: 12 }]);
		const logs = [];
		await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX' }, codBaixa: 1, logs });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET TIPO_RECEBIMENTO/)[0].repl).toMatchObject({ tipo: 12, codigo: 50 });
		expect(logs.join('\n')).toMatch(/TIPO DE RECEBIMENTO ALTERADO PELO LINK DE PAGAMENTO - Titulo: 50; Link: 1; Tipo anterior: 4; Tipo do link: 12/);
	});
	test('XKEY Pagamentos: título que já tem o tipo marcado não muda de tipo', async () => {
		falso.quando(/FROM fin\.tip_rece\s+WHERE INCREAZY/, [{ tipo: 4 }]);
		await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX' }, codBaixa: 1 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET TIPO_RECEBIMENTO/)).toHaveLength(0);
	});
	test('PIX Sicredi: o título assume o tipo de recebimento da cobrança Pix', async () => {
		falso.quando(/FROM fin\.conta_receber_pix/, [{ tipo: 21 }]);
		await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX', pix_id: 8 }, codBaixa: 1 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET TIPO_RECEBIMENTO/)[0].repl).toMatchObject({ tipo: 21, codigo: 50 });
	});
	test('sem tipo marcado na filial o título segue com o seu tipo e a baixa acontece', async () => {
		const r = await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX' }, codBaixa: 1 });
		expect(falso.gravados(/UPDATE fin\.ct_receb SET TIPO_RECEBIMENTO/)).toHaveLength(0);
		expect(r).toMatchObject({ destino: 'conta', tipo_anterior: 4 });
	});
	test('título já baixado não é baixado de novo', async () => {
		falso.quando(/FROM fin\.ct_receb R\s+LEFT JOIN fin\.tip_rece/, [titulo({ valor_pago: 100 })]);
		const r = await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX' }, codBaixa: 1 });
		expect(r.ja_baixado).toBe(true);
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
	test('tipo que gera movimento sem conta: 409 sem gravar', async () => {
		falso.quando(/FROM fin\.ct_receb R\s+LEFT JOIN fin\.tip_rece/, [titulo({ conta: 0 })]);
		await expect(baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'PIX' }, codBaixa: 1 })).rejects.toMatchObject({ status: 409 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
	test('cartão de crédito: recebíveis em cartao_mvtos ligados ao título, sem lançamento na conta', async () => {
		falso.quando(/FROM fin\.ct_cartao CC/, [{ codigo: 33, conta: 9, cartao: 2, nome: 'Visa Crédito', taxa: 2, tipo: 'C', financiamento: 'L', intervalo: 30, integrar_conciliadora: 'N', ativo: 'S', filial: 1 }]);
		const r = await baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'CREDITO', parcelas_pagas: 2, nsu: '999' }, cartaoId: 33, codBaixa: 5 });
		expect(r.destino).toBe('cartao');
		expect(falso.gravados(/INSERT INTO fin\.cartao_mvtos/)).toHaveLength(2);
		expect(falso.gravados(/INSERT INTO fin\.contas_cartoes/)).toHaveLength(2);
		expect(falso.gravados(/INSERT INTO fin\.mv_conta/)).toHaveLength(0);
	});
	test('cartão de outra empresa ou de outro tipo: 409', async () => {
		falso.quando(/FROM fin\.ct_cartao CC/, [{ codigo: 33, conta: 9, cartao: 2, nome: 'Débito', taxa: 0, tipo: 'D', financiamento: '', intervalo: 0, ativo: 'S', filial: 1 }]);
		await expect(baixaLink.baixarTitulo('T', { codigo: 50, link: { id: 1, metodo: 'CREDITO' }, cartaoId: 33, codBaixa: 5 })).rejects.toMatchObject({ status: 409 });
	});
});

describe('agrupamento pelo link', () => {
	test('títulos novos copiam a origem, recebem os dados escolhidos e os originais entram no grupo', async () => {
		falso.quando(/COUNT\(DISTINCT CLIENTE\)/, [{ qtde: 2, clientes: 1, filiais: 1, pagos: 0, agrupados: 0 }]);
		falso.quando(/information_schema\.COLUMNS/, ['FILIAL', 'CLIENTE', 'TIPO_RECEBIMENTO', 'CENTRO_CUSTO', 'DEPART'].map((c) => ({ c })));
		falso.quando(/GREATEST\(IFNULL\(MAX\(AGRUP_DESTINO\)/, [{ grupo: 41 }]);
		const novos = [
			{ parcela: 1, documento: 'LINK-1', valor: 60, vencimento: '2026-11-10', competencia: '11/2026' },
			{ parcela: 2, documento: 'LINK-2', valor: 40, vencimento: '2026-12-10', competencia: '11/2026' },
		];
		const r = await ag.agruparCopiandoOrigem('T', { origens: [10, 11], novos, prefixo: 'X\r\n', sobrescrever: { tipo_recebimento: 5, plano: 0 } });
		expect(r.grupo).toBe(41);
		expect(r.gerados).toHaveLength(2);
		const inserts = falso.gravados(/INSERT INTO fin\.ct_receb/);
		// Só as colunas que existem no banco, na ordem do desktop
		expect(inserts[0].sql).toMatch(/SELECT FILIAL, CLIENTE, TIPO_RECEBIMENTO, DEPART, CENTRO_CUSTO, CONCAT/);
		expect(inserts[0].repl).toMatchObject({ origem: 10, grupo: 41, valor: 60, documento: 'LINK-1' });
		expect(falso.gravados(/SET TIPO_RECEBIMENTO = :tipo_recebimento/)[0].repl).toMatchObject({ tipo_recebimento: 5 });
		expect(falso.gravados(/SET AGRUP_DESTINO = :grupo, DESCONTO = 0/)[0].repl).toMatchObject({ grupo: 41, lista: [10, 11] });
	});
	test('origem baixada ou de clientes diferentes: 409 sem gravar', async () => {
		falso.quando(/COUNT\(DISTINCT CLIENTE\)/, [{ qtde: 2, clientes: 2, filiais: 1, pagos: 0, agrupados: 0 }]);
		await expect(ag.agruparCopiandoOrigem('T', { origens: [10, 11], novos: [{ valor: 1 }] })).rejects.toMatchObject({ status: 409 });
		falso.quando(/COUNT\(DISTINCT CLIENTE\)/, [{ qtde: 2, clientes: 1, filiais: 1, pagos: 1, agrupados: 0 }]);
		await expect(ag.agruparCopiandoOrigem('T', { origens: [10, 11], novos: [{ valor: 1 }] })).rejects.toMatchObject({ status: 409 });
		expect(falso.estado.gravacoes).toHaveLength(0);
	});
});
