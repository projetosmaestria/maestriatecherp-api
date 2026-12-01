/*
 * Testes da regra de IBS/CBS (services/fiscal/tributacao/regras/ibscbs.js): filtros, UF (decisão 9), TIPO dos itens
 * (decisão 11), "N" = não se aplica (decisão 12), serviço (decisão 10), prioridades e padrões sem regra. Sem banco.
 * Rodar: npx jest test/fiscal
 */
const { montarCabecalho } = require('../../services/fiscal/tributacao/contexto');
const ibscbs = require('../../services/fiscal/tributacao/regras/ibscbs');

const empresa = { FILIAL: 1, ESTADO: 'SP', SUFRAMA: '', ATIV_EMPR: 'I', REGIME_TRIBUT: 'N', CONTRIB: 'S', COD_CIDADE_IBGE: 3550308, INDICADOR_PRESENCA: 0, FRETE: 'C' };
const cliente = { CODIGO: 7, ESTADO: 'MG', SUFRAMA: '', ATIV_EMPR: 'R', REGIME_TRIBUT: 'S', CONTRIB: 'S', FIS_JUR: 'J', COD_CIDADE_IBGE: 3106200, CONSUMIDOR_FINAL: 'N', INDICADOR_PRESENCA: -1, FRETE: '' };
const venda = { ID: 96, CODIGO: 48, TIPO: 'V', ENT_SAI: 'S', CLI_FOR: 'C', TRIBUT: 'S', TRANSF_IMPOSTOS: 'N' };
const ctxVenda = (extra = {}) => montarCabecalho({ empresa, parceiro: { ...cliente, ...extra }, tipoParceiro: 'C', transacao: venda });

const produto = { codigo: 10, grupo: 3, subgrupo: 4, marca: 5, classFiscal: 200, tipo: 2, origem: '0', cest: '0107500', ppb: '' };

/** Regra com os padrões do banco (tudo "*" e geral). */
function regra(id, extra = {}) {
	return {
		ID: id, EMPRESA_ID: 0, DESCRICAO: `Regra ${id}`, DOCUMENTO_FISCAL: 'NFE', SITUACAO_TRIBUTARIA_ID: '000', CLASSIFICACAO_TRIBUTARIA_ID: 1,
		TIPO_TRANSACAO: '*', UF_EMITENTE: '*', REGIME_EMITENTE: 'N', INVERTER_DESTINATARIO_EMITENTE: 'N', APLICACAO_ATIVIDADE: 'G',
		SUFRAMA_EMITENTE: '*', ATIVIDADE_EMITENTE: '*', UF_DESTINATARIO: '*', CONSUMIDOR_FINAL: '*', CONTRIBUINTE: '*',
		SUFRAMA_DESTINATARIO: '*', ATIVIDADE_DESTINATARIO: '*', APLICACAO_LOCAL: 'G', APLICACAO_PRODUTO: 'G', SUBAPLICACAO_PRODUTO: 'C',
		GRUPO_ID: 0, SUBGRUPO_ID: 0, MARCA_ID: 0, CLASSIFICACAO_FISCAL_ID: 0, TIPO_PRODUTO: 'SSSSSSSSSS', APLICACAO_TRANSACAO: 'G',
		ORIGEM_CST: '*', REGIME_DESTINATARIO: '*', APLICACAO_SERVICO: 'G', SUBAPLICACAO_SERVICO: 'S',
		ALIQUOTA_IBS_ESTADUAL: '0.10', ALIQUOTA_IBS_MUNICIPAL: '0.00', ALIQUOTA_CBS: '0.90',
		itens: [], ufs: [], cnaes: [], ...extra,
	};
}

const entradaProduto = (ctx = ctxVenda(), p = produto, cnaes = []) => ibscbs.montarEntrada(ctx, { produto: p }, cnaes);
const id = (r) => (r ? r.ID : 0);

describe('entrada da busca', () => {
	test('usa transacoes.ID, SUFRAMA S/N e CEST numérico', () => {
		const e = entradaProduto();
		expect(e.transacaoId).toBe(96);
		expect(e.ufOrigem).toBe('SP');
		expect(e.ufDestino).toBe('MG');
		expect(e.suframaDestino).toBe('N');
		expect(e.produto.cest).toBe(107500);
		expect(e.localidade).toBe(3106200);
	});
	test('consumidor final presencial sem frete: produto usa a UF de origem; serviço não', () => {
		const ctx = montarCabecalho({ empresa, parceiro: { ...cliente, CONSUMIDOR_FINAL: 'S' }, tipoParceiro: 'C', transacao: venda, presenca: 1, frete: 9 });
		expect(ibscbs.montarEntrada(ctx, { produto }).ufDestino).toBe('SP');
		expect(ibscbs.montarEntrada(ctx, { servico: 5 }).ufDestino).toBe('MG');
	});
	test('serviço aceita o código ou o objeto e o item da lista/NBS do cabeçalho', () => {
		expect(ibscbs.montarEntrada(ctxVenda(), { servico: 5 }).servico).toEqual({ codigo: 5, itemLista: 0, nbs: 0 });
		expect(ibscbs.montarEntrada(ctxVenda(), { servico: { codigo: 5 }, itemListaServico: 174, nbs: 841 }).servico)
			.toEqual({ codigo: 5, itemLista: 174, nbs: 841 });
	});
});

describe('UF da regra (decisão 9)', () => {
	test('regra sem linha de UF vale para todas (no desktop nunca casava)', () => {
		expect(id(ibscbs.escolher([regra(1)], entradaProduto()))).toBe(1);
	});
	test('a lista de UFs vale e a UF específica vem antes do "*"', () => {
		const e = entradaProduto();
		expect(id(ibscbs.escolher([regra(1, { ufs: ['SP', 'RJ'] })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { ufs: ['*'] }), regra(2, { ufs: ['RJ', 'MG'] })], e))).toBe(2);
		expect(id(ibscbs.escolher([regra(1), regra(2, { ufs: ['MG'] })], e))).toBe(2);
	});
	test('ramo invertido usa a UF de origem na lista e troca os papéis', () => {
		const e = entradaProduto();
		const inv = { INVERTER_DESTINATARIO_EMITENTE: 'S', UF_EMITENTE: 'MG', REGIME_EMITENTE: 'S', REGIME_DESTINATARIO: 'N' };
		expect(id(ibscbs.escolher([regra(1, { ...inv, ufs: ['SP'] })], e))).toBe(1);
		expect(id(ibscbs.escolher([regra(1, { ...inv, ufs: ['MG'] })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { ...inv, UF_EMITENTE: 'SP' })], e))).toBe(0);
	});
	test('UF_DESTINATARIO do cabeçalho continua filtrando', () => {
		expect(id(ibscbs.escolher([regra(1, { UF_DESTINATARIO: 'RJ' })], entradaProduto()))).toBe(0);
		expect(id(ibscbs.escolher([regra(1), regra(2, { UF_DESTINATARIO: 'MG' })], entradaProduto()))).toBe(2);
	});
});

describe('TIPO dos itens (decisão 11) e aplicação', () => {
	test('transação específica pelo ID e só item TIPO T', () => {
		const e = entradaProduto();
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_TRANSACAO: 'E', itens: [{ TIPO: 'T', ITEM_ID: 96 }] })], e))).toBe(1);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_TRANSACAO: 'E', itens: [{ TIPO: 'T', ITEM_ID: 48 }] })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_TRANSACAO: 'E', itens: [{ TIPO: 'P', ITEM_ID: 96 }] })], e))).toBe(0);
	});
	test('produto específico: P, C, CEST e grupo com o TIPO certo (grupo/CEST gravados como "")', () => {
		const e = entradaProduto();
		const esp = (sub, itens) => regra(1, { APLICACAO_PRODUTO: 'E', SUBAPLICACAO_PRODUTO: sub, itens });
		expect(id(ibscbs.escolher([esp('P', [{ TIPO: 'P', ITEM_ID: 10 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([esp('P', [{ TIPO: 'T', ITEM_ID: 10 }])], e))).toBe(0);
		expect(id(ibscbs.escolher([esp('C', [{ TIPO: 'C', ITEM_ID: 200 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([esp('N', [{ TIPO: '', ITEM_ID: 107500 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([esp('G', [{ TIPO: '', ITEM_ID: 3 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([esp('G', [{ TIPO: 'L', ITEM_ID: 3 }])], e))).toBe(0);
	});
	test('condicional: grupo, marca e posição do tipo do produto', () => {
		const e = entradaProduto();
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'C', GRUPO_ID: 3, MARCA_ID: 5 })], e))).toBe(1);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'C', GRUPO_ID: 9 })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'C', TIPO_PRODUTO: 'SSNSSSSSSS' })], e))).toBe(0);
	});
	test('"N" = não se aplica (decisão 12): regra só de serviço não vale para produto', () => {
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'N' })], entradaProduto()))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_SERVICO: 'N' })], ibscbs.montarEntrada(ctxVenda(), { servico: 5 })))).toBe(0);
	});
	test('origem do produto em ORIGEM_CST', () => {
		const e = entradaProduto();
		expect(id(ibscbs.escolher([regra(1, { ORIGEM_CST: '1;2;' })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { ORIGEM_CST: '0;1;' })], e))).toBe(1);
	});
	test('localidade e atividade específicas', () => {
		const e = entradaProduto(ctxVenda(), produto, [62]);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_LOCAL: 'E', itens: [{ TIPO: 'L', ITEM_ID: 3106200 }] })], e))).toBe(1);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_ATIVIDADE: 'E', cnaes: [62] })], e))).toBe(1);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_ATIVIDADE: 'E', cnaes: [10] })], e))).toBe(0);
	});
	test('empresa, tipo de transação e consumidor final', () => {
		const e = entradaProduto();
		expect(id(ibscbs.escolher([regra(1, { EMPRESA_ID: 2 })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { TIPO_TRANSACAO: 'C' })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { CONSUMIDOR_FINAL: 'S' })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { DOCUMENTO_FISCAL: 'CTE' })], e))).toBe(0);
	});
});

describe('prioridades', () => {
	test('transação específica antes da geral, mesmo com produto mais específico', () => {
		const r = [
			regra(1, { APLICACAO_PRODUTO: 'E', SUBAPLICACAO_PRODUTO: 'P', itens: [{ TIPO: 'P', ITEM_ID: 10 }] }),
			regra(2, { APLICACAO_TRANSACAO: 'E', itens: [{ TIPO: 'T', ITEM_ID: 96 }] }),
		];
		expect(id(ibscbs.escolher(r, entradaProduto()))).toBe(2);
	});
	test('produto: específica (P antes de C) > condicional > geral', () => {
		const r = [
			regra(1),
			regra(2, { APLICACAO_PRODUTO: 'C', GRUPO_ID: 3 }),
			regra(3, { APLICACAO_PRODUTO: 'E', SUBAPLICACAO_PRODUTO: 'C', itens: [{ TIPO: 'C', ITEM_ID: 200 }] }),
			regra(4, { APLICACAO_PRODUTO: 'E', SUBAPLICACAO_PRODUTO: 'P', itens: [{ TIPO: 'P', ITEM_ID: 10 }] }),
		];
		const e = entradaProduto();
		expect(id(ibscbs.escolher(r, e))).toBe(4);
		expect(id(ibscbs.escolher(r.slice(0, 3), e))).toBe(3);
		expect(id(ibscbs.escolher(r.slice(0, 2), e))).toBe(2);
	});
	test('valor específico antes do "*" e desempate pelo ID', () => {
		const e = entradaProduto();
		expect(id(ibscbs.escolher([regra(1), regra(2, { UF_EMITENTE: 'SP' })], e))).toBe(2);
		expect(id(ibscbs.escolher([regra(1), regra(2, { TIPO_TRANSACAO: 'V' })], e))).toBe(2);
		expect(id(ibscbs.escolher([regra(1), regra(2, { EMPRESA_ID: 1 })], e))).toBe(2);
		expect(id(ibscbs.escolher([regra(3), regra(2)], e))).toBe(2);
	});
});

describe('serviço (decisão 10)', () => {
	const e = ibscbs.montarEntrada(ctxVenda(), { servico: { codigo: 5, itemLista: 174, nbs: 841 } });
	const cond = (iid, itens) => regra(iid, { APLICACAO_SERVICO: 'C', itens });
	test('cada subaplicação com a sua chave e TIPO', () => {
		expect(id(ibscbs.escolher([cond(1, [{ TIPO: 'S', ITEM_ID: 5 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([cond(1, [{ TIPO: 'I', ITEM_ID: 174 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([cond(1, [{ TIPO: 'B', ITEM_ID: 841 }])], e))).toBe(1);
		expect(id(ibscbs.escolher([cond(1, [{ TIPO: 'I', ITEM_ID: 5 }])], e))).toBe(0);
		expect(id(ibscbs.escolher([cond(1, [{ TIPO: 'P', ITEM_ID: 5 }])], e))).toBe(0);
	});
	test('serviço antes de item da lista antes de NBS antes da geral', () => {
		const r = [regra(1), cond(2, [{ TIPO: 'B', ITEM_ID: 841 }]), cond(3, [{ TIPO: 'I', ITEM_ID: 174 }]), cond(4, [{ TIPO: 'S', ITEM_ID: 5 }])];
		expect(id(ibscbs.escolher(r, e))).toBe(4);
		expect(id(ibscbs.escolher(r.slice(0, 3), e))).toBe(3);
		expect(id(ibscbs.escolher(r.slice(0, 2), e))).toBe(2);
	});
	test('regra específica ou condicional de produto não vale para serviço; a geral de produto vale', () => {
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'E', SUBAPLICACAO_PRODUTO: 'P', itens: [{ TIPO: 'P', ITEM_ID: 5 }] })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'C', GRUPO_ID: 3 })], e))).toBe(0);
		expect(id(ibscbs.escolher([regra(1, { APLICACAO_PRODUTO: 'N' })], e))).toBe(1);
	});
	test('origem do produto não filtra serviço', () => {
		expect(id(ibscbs.escolher([regra(1, { ORIGEM_CST: '1;' })], e))).toBe(1);
	});
});

describe('resultado', () => {
	test('sem regra: zeros explícitos e regraId 0', () => {
		expect(ibscbs.escolher([], entradaProduto())).toBeNull();
		const r = ibscbs.formatar(null);
		expect(r.regraId).toBe(0);
		expect(r.aliquotaCbs).toBe(0);
		expect(r.situacaoTributaria).toBe('');
		expect(r.devolucaoCbs).toBe('N');
		expect(r).toEqual(ibscbs.SEM_REGRA);
	});
	test('com regra: números, flags e códigos das tabelas de CST/classificação', () => {
		const r = ibscbs.formatar(regra(5, { DEVOLUCAO_CBS: 'S', SITUACAO_TRIBUTARIA_REGULAR_ID: '000', CLASSIFICACAO_TRIBUT_REGULAR_ID: 1, ALIQUOTA_CBS_REGULAR: '0.90' }), {
			situacao: { REGIME_TRIBUTACAO: 'TRIBUTACAO_PADRAO' }, classificacao: { CODIGO: '000001' }, classificacaoRegular: { CODIGO: '000001' },
		});
		expect(r).toMatchObject({
			regraId: 5, situacaoTributaria: '000', regimeTributacao: 'TRIBUTACAO_PADRAO', classificacaoTributariaId: 1,
			classificacaoTributariaCodigo: '000001', aliquotaIbsEstadual: 0.1, aliquotaCbs: 0.9, devolucaoCbs: 'S', devolucaoIbsEstadual: 'N',
			classificacaoTributariaRegularCodigo: '000001', aliquotaCbsRegular: 0.9,
		});
	});
});
