const banco = require('./banco');
const codigos = require('./codigos');
const { calcular } = require('./calcular');
const { num, arred } = require('./numero');
const { itemDigitado, colunasDigitadas, regrasDigitadas, gruposPelaRegra } = require('./digitados');
const pedidoImpostos = require('../../vendas/pedido_impostos');

/*
 * Tributos da nota (etapa 0 do faturamento de saída, decisões de 05/12/2026): a gravação da nota (entrada, saída e
 * faturamento de pedido) grava cabeçalho e itens e depois chama `gravarTributos(codigo)`, que RELÊ a nota gravada,
 * calcula pelo serviço de tributação (o mesmo do POST /fiscal/impostos) e grava, na mesma transação:
 *   - mvto_produtos: regras e alíquotas aplicadas (CFOP, CST, ICMS, ST, IPI, FCP, DIFAL, PIS/COFINS), despesas rateadas,
 *     DIFAL e ICMS monofásico do item (as colunas que a tela do desktop grava, NF.pas l. 31474);
 *   - mvto_tributos: uma linha por item de produto (P) e de serviço (S), como TTributos.NewRecalcular_Tributos
 *     (_Shared/UTributos.pas l. 568–1712), mais o DIFAL por item que o desktop só preenche ao gerar o XML (NFe.pas l. 10325);
 *   - mvto_produtos_ibscbs / mvto_servico_ibscbs: o IBS/CBS do item;
 *   - mvto_servicos: regras e alíquotas de ISS e PIS/COFINS/CSLL;
 *   - cad_nf: os totais de impostos e o TOTAL_NF pela fórmula do cálculo (como o pedido, decisão 11 da etapa 6).
 *
 * Impostos digitados (decisão 3): item com REGRA_ICMS = 0 e CST preenchido (3 ou 4 caracteres) é digitado — como no
 * desktop, onde a regra 0 é a digitação na grade. As regras dele vêm das próprias colunas do item (devolucao.regrasDaOrigem,
 * com o CST do IPI como está) e o cálculo só aplica as contas; as colunas de regra do item não são regravadas. Quem grava
 * a nota escreve o digitado no item antes de chamar esta rotina (colunasDigitadas) e confere a permissão (033.19, ou
 * transação de impostos digitados).
 *
 * Nota de entrada pelo XML do fornecedor (services/compra/xml_nota): `importados` traz, por item, os impostos que a
 * transação manda calcular pela regra e os valores exatos do documento, lidos do XML pela própria API.
 *
 * Os impostos mandados pela tela ou pelo aplicativo nunca são gravados direto (decisão 5): a API recalcula.
 */

const texto = (v, max) => {
	const t = String(v === null || v === undefined ? '' : v).trim();
	return max ? t.slice(0, max) : t;
};
const sn = (v) => (v ? 'S' : 'N');
const letra = (v, padrao = '') => texto(v).toUpperCase().charAt(0) || padrao;

/** CFOP com ponto ("5.102"), como o desktop grava; vazio continua vazio (decisão 6). */
function cfopComPonto(cfop) {
	const d = texto(cfop).replace(/\D/g, '');
	return d.length === 4 ? `${d.charAt(0)}.${d.slice(1)}` : texto(cfop);
}

/**
 * Entrada do cálculo a partir da nota gravada (pura).
 * @param {object} nf linha de cad_nf
 * @param {object[]} produtos linhas de mvto_produtos (TIPO 'F', na ordem do ITEM)
 * @param {object[]} servicos linhas de mvto_servicos (na ordem do ITEM)
 */
function entradaDaNota(nf, produtos = [], servicos = [], tributosServicos = null) {
	const entrada = {
		empresa_id: num(nf.FILIAL),
		transacao: num(nf.TRANSACAO),
		data_emissao: nf.DATA_EMISSAO ? String(nf.DATA_EMISSAO instanceof Date ? nf.DATA_EMISSAO.toISOString() : nf.DATA_EMISSAO).slice(0, 10) : undefined,
	};
	if (letra(nf.CLI_FOR, 'C') === 'F') entrada.fornecedor_id = num(nf.CODIGO_CLI_FOR);
	else entrada.cliente_id = num(nf.CODIGO_CLI_FOR);
	const cf = letra(nf.PARA_CONSUMO);
	if (cf === 'S' || cf === 'N') entrada.consumidor_final = cf;
	const presenca = codigos.presencaDoIndice(nf.INDICADOR_PRESENCA);
	if (presenca !== null && nf.INDICADOR_PRESENCA !== null && nf.INDICADOR_PRESENCA !== undefined) entrada.presenca = presenca;
	const frete = codigos.freteDaLetra(nf.FRETE);
	if (frete !== null) entrada.frete = frete;
	if (!entrada.data_emissao) delete entrada.data_emissao;

	entrada.produtos = produtos.map((l, i) => {
		const fator = num(l.FATOR_QTDE) || 1;
		return {
			sequencia: num(l.ITEM) || i + 1,
			produto: num(l.PRODUTO),
			quantidade: num(l.QUANTIDADE) / fator,
			valor_unitario: num(l.VALOR_UNITARIO) * fator,
			// TOTAL do item é o bruto (quantidade × unitário), como o desktop grava e o UTributos lê
			valor_produtos: arred(num(l.TOTAL), 2),
			desconto: arred(num(l.VALOR_DESCONTO), 2),
			padronizado: num(l.PADRONIZADO),
		};
	});
	// Frete, seguro e outras do cabeçalho: rateados entre os produtos pelo cálculo (gravados de volta nos itens)
	if (entrada.produtos.length) {
		entrada.cabecalho = { frete: arred(num(nf.VALOR_FRETE)), seguro: arred(num(nf.VALOR_SEGURO)), outras: arred(num(nf.VALOR_OUTRAS_DESPESAS)) };
	}
	entrada.servicos = servicos.map((l, i) => ({
		sequencia: num(l.ITEM) || i + 1, servico: num(l.SERVICO), quantidade: num(l.QUANTIDADE), valor_unitario: num(l.VALOR_UNITARIO),
		desconto: arred(num(l.VALOR_DESCONTO), 2), status: texto(l.STATUS) || 'A',
		...(tributosServicos && tributosServicos.get(num(l.ITEM)) ? { tributos: tributosServicos.get(num(l.ITEM)) } : {}),
	}));
	if (entrada.servicos.length) {
		const subtrair = {};
		for (const [k, c] of [['iss', 'SUBTR_ISSQN'], ['inss', 'SUBTR_INSS'], ['irrf', 'SUBTR_IRRF'], ['csll', 'SUBTR_CSLL']]) {
			const v = letra(nf[c]);
			if (v === 'S' || v === 'N') subtrair[k] = v;
		}
		entrada.servico = {
			...(Object.keys(subtrair).length ? { subtrair } : {}),
			...(num(nf.COD_IBGE_MUNICIPIO_CREDOR_ISS) ? { municipio_incidencia_iss: num(nf.COD_IBGE_MUNICIPIO_CREDOR_ISS) } : {}),
			...(['P', 'T'].includes(letra(nf.RESP_RETENCAO_ISS)) ? { responsavel_retencao_iss: letra(nf.RESP_RETENCAO_ISS) } : {}),
			...(num(nf.ITEM_SERVICO) ? { item_lista_servico: num(nf.ITEM_SERVICO) } : {}),
			...(num(nf.ITEM_SERVICO_NBS) ? { nbs: num(nf.ITEM_SERVICO_NBS) } : {}),
		};
		if (num(nf.DEDUCOES_ISS) > 0) entrada.cabecalho = { ...(entrada.cabecalho || {}), deducoes_iss: arred(num(nf.DEDUCOES_ISS)) };
	}
	if (!entrada.servicos.length) delete entrada.servicos;
	if (!entrada.produtos.length) delete entrada.produtos;
	entrada.opcoes = {
		somar_outras_despesas_base_icms: letra(nf.SOMAR_OUTRAS_DESPESAS_BASE_ICMS, 'N'),
		somar_ipi_base_icms_devolucao: letra(nf.SOMAR_IPI_BASE_ICMS_DEVOLUCAO, 'N'),
		...(['S', 'N'].includes(letra(nf.RETER_VALOR_ICMS_DESONERADO)) ? { reter_desoneracao: letra(nf.RETER_VALOR_ICMS_DESONERADO) } : {}),
	};
	// Devolução com a nota de origem: regras copiadas do item de origem (etapa 4 do cálculo)
	if (num(nf.NF_DEVOLVIDA) > 0) entrada.devolucao = { nota_origem: num(nf.NF_DEVOLVIDA), ignorar_nota: num(nf.CODIGO) };
	return entrada;
}

/**
 * Item de produto calculado (com `regras`) → colunas de mvto_produtos. As de regra e alíquota vêm do mapeamento do pedido
 * (pro_orca tem as mesmas colunas, services/vendas/pedido_impostos.js), menos as que mvto_produtos não tem, mais as só da
 * nota. Item digitado: só as despesas rateadas e os valores calculados (as regras ficam como digitadas). Pura.
 * @param {object} it item do resultado de calcularProdutos
 * @param {object} linha linha atual de mvto_produtos (CFOP gravado)
 * @param {boolean} digitado
 */
function colunasItemNota(it, linha = {}, digitado = false) {
	const comuns = {
		FRETE: num(it.frete), SEGURO: num(it.seguro), OUTRAS_DESP: num(it.outras),
		VALOR_DIFAL: num(it.difal && it.difal.valor),
		BASE_ICMS_MONOFASICO: num(it.monofasico && it.monofasico.quantidadeBase),
		VALOR_ICMS_MONOFASICO: num(it.monofasico && it.monofasico.valor),
	};
	if (digitado) return comuns;
	const p = pedidoImpostos.colunasProduto(it);
	const { BASE_ICMS, VALOR_ICMS, BASE_ALIQUOTA_FCP, RETER_COFINS, ...colunas } = p; // eslint-disable-line no-unused-vars
	const r = it.regras || {};
	const rIcms = r.icms || {};
	const rIpi = r.ipi || {};
	const rCofins = r.cofins || {};
	const cfopRegra = (r.cfop && (r.cfop.cfopFormatado || r.cfop.cfop)) || (it.cfop && it.cfop.cfop) || '';
	return {
		...colunas,
		...comuns,
		// CFOP: o gravado (escolhido na tela) prevalece; sem ele, o da regra, com ponto
		CFOP: texto(linha.CFOP) ? texto(linha.CFOP) : cfopComPonto(cfopRegra),
		RETER_VALOR: sn(rCofins.reterValor), FRETE_COFINS: sn(rCofins.freteNaBase),
		IPI_DEVOLVIDO: sn(it.ipi && num(it.ipi.valorDevolvido) > 0), II_INCIDE_TOTAL_PRODUTOS: sn(rIpi.iiIncideTotalProdutos !== false),
		TEC: num(rIpi.tec),
		SOMA_PIS_BASE_ICMS: sn(rIcms.somarPisBaseIcms), SOMA_COFINS_BASE_ICMS: sn(rIcms.somarCofinsBaseIcms),
		SOMA_II_BASE_ICMS: sn(rIcms.somarIiBaseIcms), SOMA_FRETE_BASE_ICMS: sn(rIcms.somarFreteBaseIcms),
		CALCULO_IMPORTACAO_BASE_ICMS: sn(rIcms.importacaoBaseIcms), CALCULO_IMPORTACAO_TOTAL_NF: sn(rIcms.importacaoTotalNfIgualBaseIcms),
		SUBTRAIR_DESCONTO_BASE_ICMS: sn(rIcms.subtrairDescontoBaseIcms), USAR_DESONERACAO_ICMS: sn(rIcms.usarDesoneracao),
		ALIQUOTA_ICMS_MONOFASICO: num(it.monofasico && it.monofasico.aliquotaAdRem),
	};
}

// Colunas de regra e alíquota de cada imposto em mvto_produtos (item do XML com parte dos impostos pela regra)
const COLUNAS_DO_GRUPO = {
	icms: ['REGRA_ICMS', 'CST', 'IND_ALIQ_ECF', 'ALIQ_ICMS', 'REC_ICMS', 'INCI_ICMS', 'DIFER', 'JUST_ICMS', 'CREDITAR_ICMS', 'CREDITAR_ICMSST', 'ALIQ_SUBST',
		'INCID_SUBST', 'MARG_SUBST', 'PAUTA_SUBST', 'APLIC_MVA', 'ALIQ_SUBTR', 'INCID_SUBTR', 'JUST_SUBST', 'BASE_CALCULO_ALIQUOTA_ICMSST', 'SOMAR_FCP_BASE_CALCULO_ICMSST',
		'SOMAR_TOTAL_IPI_BASE_ICMSST', 'SOMAR_IPI_BASE_ICMS_PRESUMIDO', 'ALIQUOTA_DIFAL', 'INCIDENCIA_DIFAL', 'CALCULAR_ALIQUOTA_DIFAL', 'BASE_CALCULO_ALIQUOTA_DIFAL',
		'SOMA_PIS_BASE_ICMS', 'SOMA_COFINS_BASE_ICMS', 'SOMA_II_BASE_ICMS', 'SOMA_FRETE_BASE_ICMS', 'CALCULO_IMPORTACAO_BASE_ICMS', 'CALCULO_IMPORTACAO_TOTAL_NF',
		'SUBTRAIR_DESCONTO_BASE_ICMS', 'USAR_DESONERACAO_ICMS', 'ALIQUOTA_ICMS_MONOFASICO'],
	fcp: ['REGRA_FCP', 'ALIQ_FCP', 'BASE_ALIQUOTA_FCP', 'SOMAR_FCP_TOTAL_NOTA_FISCAL'],
	ipi: ['REGRA_IPI', 'CST_IPI', 'TIPO_TRIBUT_IPI', 'ALIQ_VAL_IPI', 'FRETE_IPI', 'JUST_IPI', 'CREDITAR_IPI', 'SUBTRAI_DESCONTO_BASE_IPI', 'CLASSE_ENQUADRAMENTO_LEGAL_IPI',
		'ENQUADRAMENTO_LEGAL_IPI', 'II_INCIDE_TOTAL_PRODUTOS', 'TEC'],
	cofins: ['REGRA_COFINS', 'ALIQ_PIS', 'ALIQ_COFINS', 'CST_PIS', 'CST_COFINS', 'JUST_PISPASEP', 'JUST_COFINS', 'RETER_VALOR', 'FRETE_COFINS', 'INCIDENCIA_PIS', 'INCIDENCIA_COFINS',
		'INCIDENCIA_IPI_PIS', 'INCIDENCIA_IPI_COFINS', 'INCIDENCIA_II_PIS', 'INCIDENCIA_II_COFINS', 'INCIDENCIA_OUTRAS_PIS', 'INCIDENCIA_OUTRAS_COFINS',
		'SOMAR_PIS_TOTAL_NOTA_FISCAL', 'SOMAR_COFINS_TOTAL_NOTA_FISCAL', 'SUBTRAIR_ICMSST_BASE_PIS', 'SUBTRAIR_ICMSST_BASE_COFINS'],
};

/** Item com impostos do documento: despesas e valores do item, mais as colunas dos impostos que vieram da regra. Pura. */
function colunasItemImportado(it, linha, grupos) {
	const todas = colunasItemNota(it, linha, false);
	const daRegra = grupos.flatMap((g) => COLUNAS_DO_GRUPO[g] || []);
	return {
		...colunasItemNota(it, linha, true),
		...(texto(linha.CFOP) ? {} : { CFOP: todas.CFOP }),
		...Object.fromEntries(daRegra.filter((c) => todas[c] !== undefined).map((c) => [c, todas[c]])),
	};
}

/** Linha de mvto_tributos de um item de produto (como o insert do UTributos, mais o DIFAL do item). Pura. */
function linhaTributoProduto(it, { chave, item, entSai, produto }) {
	const icms = it.icms || {};
	const st = it.icmsSt || {};
	const sub = it.icmsSubtracao || {};
	const ipi = it.ipi || {};
	const fcp = it.fcp || {};
	const fcpSt = it.fcpSt || {};
	const difal = it.difal || {};
	const ii = it.ii || {};
	const c2 = (v) => arred(num(v), 2);
	return {
		CHAVE_MVTO: chave, PROD_SERV: 'P', ITEM: item, ENT_SAI: entSai, PRODUTO: produto,
		BASE_IPI: c2(ipi.base), VALOR_IPI: c2(ipi.valor), VALOR_IPI_DEVOLVIDO: c2(ipi.valorDevolvido),
		BASE_ICMS: c2(icms.base), VALOR_ICMS: c2(icms.valor), VALOR_REC_ICMS: c2(icms.recolhimento && icms.recolhimento.valor),
		VALOR_DIFER: c2(icms.valorDiferido),
		BASE_SUBST: c2(st.base), VALOR_SUBST: c2(st.valor), VALOR_MVA: c2(st.valorMva),
		BASE_SUBTR: c2(sub.base), VALOR_SUBTR: c2(sub.valor),
		BASE_PIS: c2(it.pis && it.pis.base), VALOR_PIS: c2(it.pis && it.pis.valor),
		BASE_COFINS: c2(it.cofins && it.cofins.base), VALOR_COFINS: c2(it.cofins && it.cofins.valor),
		BASE_ISS: 0, VALOR_ISS: 0, VALOR_ISS_RETIDO: 0, BASE_CSLL: 0, VALOR_CSLL: 0,
		BASE_II: c2(ii.base), VALOR_II: c2(ii.valor),
		BASE_FCP: c2(fcp.base), VALOR_FCP: c2(fcp.valor),
		BASE_FCPST: c2(fcpSt.base), VALOR_FCPST: c2(fcpSt.valor), ALIQ_FCPST: num(fcpSt.aliquota),
		ALIQ_CREDICMS: c2(icms.creditoSimples && icms.creditoSimples.aliquota), VALOR_CREDICMS: c2(icms.creditoSimples && icms.creditoSimples.valor),
		BASE_ICMS_UF_DEST: c2(difal.base), ALIQ_ICMS_UF_DEST: num(difal.aliquotaInterna), ALIQ_ICMS_INTER: num(difal.aliquotaInterestadual),
		VL_ICMS_UF_DEST: c2(difal.valor), VL_ICMS_UF_REM: c2(difal.valorRemetente), VL_FCP_UF_DEST: c2(difal.fcp && difal.fcp.valor),
	};
}

/** Linha de mvto_tributos de um serviço (como o insert de serviços do UTributos; ISS com 4 casas). Pura. */
function linhaTributoServico(it, { chave, item, entSai, servico }) {
	const iss = it.iss || {};
	const c2 = (v) => arred(num(v), 2);
	return {
		CHAVE_MVTO: chave, PROD_SERV: 'S', ITEM: item, ENT_SAI: entSai, PRODUTO: servico,
		BASE_IPI: 0, VALOR_IPI: 0, VALOR_IPI_DEVOLVIDO: 0, BASE_ICMS: 0, VALOR_ICMS: 0, VALOR_REC_ICMS: 0, VALOR_DIFER: 0,
		BASE_SUBST: 0, VALOR_SUBST: 0, VALOR_MVA: 0, BASE_SUBTR: 0, VALOR_SUBTR: 0,
		BASE_PIS: c2(it.pis && it.pis.base), VALOR_PIS: c2(it.pis && it.pis.valor),
		BASE_COFINS: c2(it.cofins && it.cofins.base), VALOR_COFINS: c2(it.cofins && it.cofins.valor),
		BASE_ISS: c2(iss.base), VALOR_ISS: arred(num(iss.valor), 4), VALOR_ISS_RETIDO: arred(num(iss.retido), 4),
		BASE_CSLL: c2(it.csll && it.csll.base), VALOR_CSLL: c2(it.csll && it.csll.valor),
		BASE_II: 0, VALOR_II: 0, ALIQ_CREDICMS: 0, VALOR_CREDICMS: 0,
	};
}

/** Serviço calculado → colunas de mvto_servicos (o que a tela do desktop grava, NF.pas l. 32515). Pura. */
function colunasServicoNota(it, linha = {}) {
	const r = it.regras || {};
	const rCofins = r.cofins || {};
	const cfopRegra = (r.cfop && (r.cfop.cfopFormatado || r.cfop.cfop)) || '';
	const s = pedidoImpostos.colunasServico(it);
	return {
		CFOP: texto(linha.CFOP) ? texto(linha.CFOP) : cfopComPonto(cfopRegra),
		REGRA_ISS: s.REGRA_ISSQN, ALIQ_ISS: s.ALIQ_ISSQN, RETER_ISS: s.RETER_ISSQN,
		REGRA_COFINS: s.REGRA_COFINS, CST_PIS: s.CST_PIS, CST_COFINS: s.CST_COFINS, ALIQ_PIS: s.ALIQ_PIS, ALIQ_COFINS: s.ALIQ_COFINS,
		ALIQ_CSLL: s.ALIQ_CSLL, JUST_PISPASEP: s.JUST_PISPASEP, JUST_COFINS: s.JUST_COFINS, JUST_CSLL: s.JUST_CSLL,
		RETER_PIS_COFINS: sn(rCofins.reterValor), TOTALIZA_EM_CSLL: sn(rCofins.totalizaEmCsll),
	};
}

/** Mensagem do crédito de ICMS do Simples nos dados adicionais (DADOS5), como o desktop (UTributos l. 1660). Pura. */
function mensagemCreditoSimples(itens) {
	const credito = (itens || []).reduce((s, i) => s + num(i.icms && i.icms.creditoSimples && i.icms.creditoSimples.valor), 0);
	if (!(credito > 0)) return '';
	const comAliquota = (itens || []).find((i) => num(i.icms && i.icms.creditoSimples && i.icms.creditoSimples.aliquota) > 0);
	const aliq = comAliquota ? num(comAliquota.icms.creditoSimples.aliquota) : 0;
	const br = (v, casas = 2) => v.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas });
	return `PERMITE O CRÉDITO DE ICMS NO VALOR DE R$${br(arred(credito))} COM A ALÍQUOTA DE ${br(aliq)} %`;
}

/**
 * Totais do cálculo → colunas de cad_nf (pura). TOTAL_NF = total do cálculo + adicional financeiro da nota.
 * PIS/COFINS/CSLL_DEST são os dos serviços (o quadro de serviços do desktop), como o pedido.
 * @param {object} r resultado de calcular()
 * @param {object} nf linha de cad_nf (ADIC_FINANCEIRO, DADOS5)
 * @param {object} somas `{ produtosBruto, descontoProdutos, descontoServicos }` das linhas gravadas
 */
function cabecalhoNota(r, nf = {}, somas = {}) {
	const p = (r && r.produtos && r.produtos.totais) || {};
	const s = (r && r.servicos && r.servicos.totais) || {};
	const total = r && r.total ? num(r.total.total) : 0;
	const colunas = {
		BASE_ICMS: num(p.baseIcms), VALOR_ICMS: num(p.icms), VALOR_ICMS_REC: num(p.icmsRecolhido),
		BASE_ICMS_SUB: num(p.baseIcmsSt), VALOR_ICMS_SUB: num(p.icmsSt),
		BASE_IPI: num(p.baseIpi), VALOR_IPI: num(p.ipi), VALOR_IPI_DEVOLVIDO: num(p.ipiDevolvido),
		BASE_FCP: num(p.baseFcp), VALOR_FCP: num(p.fcp), BASE_FCPST: num(p.baseFcpSt), VALOR_FCPST: num(p.fcpSt),
		VALOR_DIFAL: num(p.difal), BASE_II: num(p.baseII), VALOR_II: num(p.ii), VALOR_ICMS_DESONERADO: num(p.icmsDesonerado),
		BASE_ICMS_MONOFASICO: num(p.monofasicoQuantidade), VALOR_ICMS_MONOFASICO: num(p.monofasico),
		TOTAL_PRODUTOS: arred(num(somas.produtosBruto)), DESC_PROD: arred(num(somas.descontoProdutos)),
		TOTAL_SERVICOS: num(s.servicos), DESC_SERV: arred(num(somas.descontoServicos)),
		BASE_ISSQN: num(s.baseIss), ISSQN: num(s.iss), ISSQN_RETIDO: num(s.issRetido),
		INSS: num(s.inss && s.inss.valor), IRRF: num(s.irrf && s.irrf.valor),
		PIS_DEST: num(s.pis), COFINS_DEST: num(s.cofins), CSLL_DEST: num(s.csll),
		TOTAL_NF: arred(total + num(nf.ADIC_FINANCEIRO)),
	};
	const credito = mensagemCreditoSimples(r && r.produtos && r.produtos.itens);
	if (credito) colunas.DADOS5 = credito;
	return colunas;
}

// ---------------------------------------------------------------------------------------------------------------
// Banco

const colunasExistentes = new Map();
/** Colunas da tabela no banco da empresa (cache por banco): grava só o que existe (bases em versões diferentes do desktop). */
async function colunasDa(tabela, transaction) {
	const nomeBanco = String(banco.PRI()).replace(/`/g, ''); // o nome vem entre crases para o SQL
	const chave = `${nomeBanco}.${tabela}`;
	if (!colunasExistentes.has(chave)) {
		const linhas = await banco.consultar(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :b AND TABLE_NAME = :t`,
			{ b: nomeBanco, t: tabela }, transaction);
		if (!linhas || !linhas.length) throw new Error(`gravarTributos: tabela ${chave} não encontrada no banco`);
		colunasExistentes.set(chave, new Set(linhas.map((l) => l.c)));
	}
	return colunasExistentes.get(chave);
}
const filtrar = (valores, colunas) => Object.fromEntries(Object.entries(valores).filter(([k]) => colunas.has(k)));

function conexao(transaction) {
	if (!transaction) throw new Error('gravarTributos: chame dentro da transação da gravação da nota');
	return transaction.sequelize;
}
async function executar(transaction, sql, replacements) {
	return conexao(transaction).query(sql, { replacements, transaction });
}
async function atualizar(transaction, tabela, valores, onde) {
	const campos = Object.keys(valores);
	if (!campos.length) return;
	await executar(transaction, `UPDATE ${banco.PRI()}.${tabela} SET ${campos.map((c) => `${c} = :v_${c}`).join(', ')} WHERE ${Object.keys(onde).map((c) => `${c} = :w_${c}`).join(' AND ')}`, {
		...Object.fromEntries(campos.map((c) => [`v_${c}`, valores[c]])),
		...Object.fromEntries(Object.entries(onde).map(([c, v]) => [`w_${c}`, v])),
	});
}
async function inserir(transaction, tabela, valores) {
	const campos = Object.keys(valores);
	await executar(transaction, `INSERT INTO ${banco.PRI()}.${tabela} (${campos.join(', ')}) VALUES (${campos.map((c) => `:${c}`).join(', ')})`, valores);
}

/**
 * Espelho fiscal: atualiza a linha de tributos do item (CHAVE_MVTO + PROD_SERV + ITEM) mantendo o CODIGO; sem ela, insere
 * com o CODIGO da linha do faturamento. Devolve false se não há linha em nenhum dos dois.
 */
async function atualizarTributoEspelho(transaction, tabela, valores) {
	const chave = { CHAVE_MVTO: valores.CHAVE_MVTO, PROD_SERV: valores.PROD_SERV, ITEM: valores.ITEM };
	const onde = 'CHAVE_MVTO = :CHAVE_MVTO AND PROD_SERV = :PROD_SERV AND ITEM = :ITEM';
	const atual = await banco.primeira(`SELECT CODIGO FROM ${banco.PRI()}.${tabela} WHERE ${onde} LIMIT 1`, chave, transaction);
	if (atual) {
		const resto = Object.fromEntries(Object.entries(valores).filter(([k]) => !(k in chave) && k !== 'CODIGO'));
		await atualizar(transaction, tabela, resto, { CODIGO: num(atual.CODIGO) });
		return true;
	}
	const origem = await banco.primeira(`SELECT CODIGO FROM ${banco.PRI()}.${tabela.replace(/_espelho$/, '')} WHERE ${onde} LIMIT 1`, chave, transaction);
	if (!origem) return false;
	await inserir(transaction, tabela, { ...valores, CODIGO: num(origem.CODIGO) });
	return true;
}

/** O que gravarTributos gravaria (somenteCalcular): colunas dos itens, das linhas de tributos e do cabeçalho. */
function previstoDaNota({ r, nf, somas, produtos, servicos, digitados, codigo, colunas }) {
	const itensP = (r && r.produtos && r.produtos.itens) || [];
	const itensS = (r && r.servicos && r.servicos.itens) || [];
	const entSaiNota = letra(r && r.cabecalho && r.cabecalho.transacao && r.cabecalho.transacao.entSai, 'S');
	const cab = cabecalhoNota(r, nf, somas);
	if (cab.DADOS5 && texto(nf.DADOS5)) delete cab.DADOS5;
	return {
		previsto: {
			produtos: produtos.map((l, i) => (itensP[i] ? {
				item: num(l.ITEM),
				colunas: filtrar(colunasItemNota(itensP[i], l, digitados[i]), colunas.colProd),
				tributos: filtrar(linhaTributoProduto(itensP[i], { chave: num(codigo), item: num(l.ITEM), entSai: texto(l.ENT_SAI) || 'S', produto: num(l.PRODUTO) }), colunas.colTrib),
			} : null)).filter(Boolean),
			servicos: servicos.map((l, i) => (itensS[i] ? {
				item: num(l.ITEM),
				colunas: filtrar(colunasServicoNota(itensS[i], l), colunas.colServ),
				tributos: filtrar(linhaTributoServico(itensS[i], { chave: num(codigo), item: num(l.ITEM), entSai: entSaiNota, servico: num(l.SERVICO) }), colunas.colTrib),
			} : null)).filter(Boolean),
			cabecalho: filtrar(cab, colunas.colNf),
		},
		avisos: [...((r && r.avisos) || [])],
		resultado: r,
	};
}

/** Texto em latin1 seguro (as colunas do desktop são latin1): troca o que não cabe por "?". */
const latin1 = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === 'string' ? v.replace(/[^\u0000-ÿ]/g, '?') : v]));

/**
 * Calcula e grava os tributos da nota (relê o que foi gravado). Deve rodar dentro da transação da gravação da nota.
 * @param {number} codigo cad_nf.CODIGO
 * @param {object} opcoes
 * @param {object} opcoes.transaction transação do Sequelize (obrigatória para gravar)
 * @param {boolean} [opcoes.espelho] lê e grava nas tabelas do espelho fiscal (cad_nf_espelho, mvto_*_espelho), usado pelo
 *   recálculo do Espelho fiscal; IBS/CBS não têm espelho e ficam de fora
 * @param {Map} [opcoes.tributosProdutos] ITEM de mvto_produtos → impostos digitados por grupo ({ grupos }); os demais seguem a regra
 * @param {Map} [opcoes.ibscbsProdutos] ITEM de mvto_produtos → IBS/CBS digitado (ibscbs_digitado.js); os demais seguem a regra ou o documento
 * @param {Map} [opcoes.tributosServicos] ITEM de mvto_servicos → impostos digitados no serviço (servico.tributos do corpo);
 *   sem ele, os serviços seguem a regra fiscal
 * @param {object} [opcoes.valoresServicos] `{ inss, irrf }` retidos digitados na nota (R$); sem eles, a alíquota dos parâmetros
 * @param {boolean} [opcoes.somenteCalcular] não grava: devolve em `previsto` as colunas que seriam gravadas (itens,
 *   tributos e cabeçalho) para comparar com o que está na nota
 * @param {boolean} [opcoes.ignorarDigitados] todos os itens pela regra fiscal, inclusive os digitados ("Recalcular pelas
 *   regras" da alteração de tributos da nota)
 * @param {Map} [opcoes.colunasProdutos] só com somenteCalcular: ITEM de mvto_produtos → colunas que substituem as gravadas
 *   (o que o usuário está digitando na alteração de tributos, antes de gravar)
 * @param {Map} [opcoes.importados] nota de entrada pelo XML: ITEM → `{ calcular: string[], valores: object }`
 * @returns {Promise<{ total: number, totais: object, avisos: string[], resultado: object }>}
 * @throws {ErroCalculo} 422 com a lista dos problemas do cálculo
 */
async function gravarTributos(codigo, { transaction, espelho = false, somenteCalcular = false, importados = new Map(), tributosServicos = null, tributosProdutos = null, ibscbsProdutos = null, valoresServicos = null, ignorarDigitados = false, colunasProdutos = null } = {}) {
	if (!somenteCalcular) conexao(transaction);
	const sx = espelho ? '_espelho' : '';
	const T = { nf: `cad_nf${sx}`, produtos: `mvto_produtos${sx}`, servicos: `mvto_servicos${sx}`, tributos: `mvto_tributos${sx}` };
	const nf = await banco.primeira(`SELECT * FROM ${banco.PRI()}.${T.nf} WHERE CODIGO = :codigo`, { codigo }, transaction);
	if (!nf) throw new Error(`Nota ${codigo} não encontrada para gravar os tributos`);
	const produtos = await banco.consultar(`
		SELECT mp.*, rf.BASE_ALIQUOTA AS FCP_BASE_ALIQUOTA, rf.SOMAR_TOTAL_NOTA AS FCP_SOMAR_TOTAL_NOTA
		FROM ${banco.PRI()}.${T.produtos} mp
		LEFT JOIN ${banco.PUB()}.regras_fcp rf ON rf.CODIGO = mp.REGRA_FCP
		WHERE mp.CHAVE_MVTO = :codigo AND mp.TIPO = 'F' ORDER BY mp.ITEM`, { codigo }, transaction);
	const servicos = await banco.consultar(`SELECT * FROM ${banco.PRI()}.${T.servicos} WHERE CHAVE_MVTO = :codigo ORDER BY ITEM`, { codigo }, transaction);

	if (somenteCalcular && colunasProdutos) produtos.forEach((l) => Object.assign(l, colunasProdutos.get(num(l.ITEM)) || {}));
	const digitados = produtos.map((l) => !ignorarDigitados && itemDigitado(l));
	const regrasInformadas = new Map();
	digitados.forEach((d, i) => { if (d) regrasInformadas.set(i, regrasDigitadas(produtos[i])); });
	const importado = (i) => (digitados[i] ? importados.get(num(produtos[i].ITEM)) : null) || null;
	const valoresInformados = new Map();
	produtos.forEach((l, i) => {
		const x = importado(i);
		if (!x) return;
		regrasInformadas.get(i).buscar = gruposPelaRegra(x.calcular);
		if (x.valores) valoresInformados.set(i, x.valores);
	});

	const entrada = entradaDaNota(nf, produtos, servicos, tributosServicos);
	if (valoresServicos && entrada.servico) entrada.servico.valores = valoresServicos;
	const somas = {
		produtosBruto: produtos.reduce((s, l) => s + num(l.TOTAL), 0),
		descontoProdutos: produtos.reduce((s, l) => s + num(l.VALOR_DESCONTO), 0),
		descontoServicos: servicos.reduce((s, l) => s + num(l.VALOR_DESCONTO), 0),
	};

	// Produtos com impostos digitados por grupo: por cima da regra, no mesmo cálculo (nota só de serviços vem sem `produtos`)
	if (tributosProdutos) (entrada.produtos || []).forEach((p, i) => { if (!digitados[i] && tributosProdutos.get(p.sequencia)) p.tributos = tributosProdutos.get(p.sequencia); });
	if (ibscbsProdutos) (entrada.produtos || []).forEach((p) => { if (ibscbsProdutos.get(p.sequencia)) p.ibscbs = ibscbsProdutos.get(p.sequencia); });

	let r = null;
	if (produtos.length || servicos.length) {
		r = await calcular(entrada, { transaction, incluirRegras: true, regrasInformadas, valoresInformados });
	}

	const [colProd, colTrib, colServ, colNf] = await Promise.all([T.produtos, T.tributos, T.servicos, T.nf].map((t) => colunasDa(t, transaction)));
	if (somenteCalcular) return previstoDaNota({ r, nf, somas, produtos, servicos, digitados, codigo, colunas: { colProd, colTrib, colServ, colNf } });
	// No espelho o CODIGO das linhas de tributos é o da origem (sem auto incremento): atualiza a linha de cada item
	const semLinha = [];
	const gravarTributo = espelho
		? async (valores) => { if (!(await atualizarTributoEspelho(transaction, T.tributos, valores))) semLinha.push(num(valores.ITEM)); }
		: (valores) => inserir(transaction, T.tributos, valores);
	if (!espelho) await executar(transaction, `DELETE FROM ${banco.PRI()}.${T.tributos} WHERE CHAVE_MVTO = :codigo`, { codigo });

	const itensP = (r && r.produtos && r.produtos.itens) || [];
	const semCfop = [];
	if (produtos.length && !espelho) {
		await executar(transaction, `DELETE FROM ${banco.PRI()}.mvto_produtos_ibscbs WHERE MOVIMENTO_PRODUTO_ID IN (:ids)`, { ids: produtos.map((l) => num(l.CODIGO)) });
	}
	for (let i = 0; i < produtos.length; i += 1) {
		const l = produtos[i];
		const it = itensP[i];
		if (!it) continue;
		const colunasItem = importado(i) ? colunasItemImportado(it, l, gruposPelaRegra(importado(i).calcular)) : colunasItemNota(it, l, digitados[i]);
		if (!texto(colunasItem.CFOP !== undefined ? colunasItem.CFOP : l.CFOP)) semCfop.push(num(l.ITEM));
		await atualizar(transaction, T.produtos, latin1(filtrar(colunasItem, colProd)), { CODIGO: num(l.CODIGO) });
		await gravarTributo(filtrar(linhaTributoProduto(it, {
			chave: num(codigo), item: num(l.ITEM), entSai: texto(l.ENT_SAI) || 'S', produto: num(l.PRODUTO),
		}), colTrib));
		if (!espelho) await inserir(transaction, 'mvto_produtos_ibscbs', { MOVIMENTO_PRODUTO_ID: num(l.CODIGO), ...latin1(pedidoImpostos.linhaIbsCbs(it.ibscbs)) });
	}

	const itensS = (r && r.servicos && r.servicos.itens) || [];
	if (servicos.length && !espelho) {
		await executar(transaction, `DELETE FROM ${banco.PRI()}.mvto_servico_ibscbs WHERE MOVIMENTO_SERVICO_ID IN (:ids)`, { ids: servicos.map((l) => num(l.CODIGO)) });
	}
	const entSaiNota = letra(r && r.cabecalho && r.cabecalho.transacao && r.cabecalho.transacao.entSai, 'S');
	for (let i = 0; i < servicos.length; i += 1) {
		const l = servicos[i];
		const it = itensS[i];
		if (!it) continue;
		await atualizar(transaction, T.servicos, latin1(filtrar(colunasServicoNota(it, l), colServ)), { CODIGO: num(l.CODIGO) });
		await gravarTributo(filtrar(linhaTributoServico(it, {
			chave: num(codigo), item: num(l.ITEM), entSai: entSaiNota, servico: num(l.SERVICO),
		}), colTrib));
		if (!espelho && it.ibscbs && (num(it.ibscbs.regraId) > 0 || texto(it.ibscbs.cst))) {
			await inserir(transaction, 'mvto_servico_ibscbs', { MOVIMENTO_SERVICO_ID: num(l.CODIGO), ...latin1(pedidoImpostos.linhaIbsCbs(it.ibscbs)) });
		}
	}

	const cab = cabecalhoNota(r, nf, somas);
	if (cab.DADOS5 && texto(nf.DADOS5)) delete cab.DADOS5; // o digitado nos dados adicionais prevalece, como o desktop
	await atualizar(transaction, T.nf, latin1(filtrar(cab, colNf)), { CODIGO: num(codigo) });

	const avisos = [...((r && r.avisos) || [])];
	if (semLinha.length) {
		avisos.push(`${semLinha.length === 1 ? `O item ${semLinha[0]} não tem` : `Os itens ${semLinha.join(', ')} não têm`} linha de tributos no espelho nem no faturamento: os tributos dele(s) não foram gravados.`);
	}
	if (semCfop.length) {
		avisos.push(`${semCfop.length === 1 ? `O item ${semCfop[0]} ficou` : `Os itens ${semCfop.join(', ')} ficaram`} sem CFOP: escolha o CFOP na nota ou cadastre a regra de CFOP da transação.`);
	}
	return { total: cab.TOTAL_NF, totais: cab, avisos, resultado: r };
}

module.exports = {
	gravarTributos,
	// puras (testes)
	cfopComPonto, itemDigitado, colunasDigitadas, regrasDigitadas, entradaDaNota, colunasItemNota, colunasItemImportado, linhaTributoProduto,
	linhaTributoServico, colunasServicoNota, cabecalhoNota, mensagemCreditoSimples,
};
