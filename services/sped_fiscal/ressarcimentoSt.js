const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar, algarismos } = require('./formatar');
const { motivoDaSaida } = require('../contabil/ressarcimento_st/regras');

/*
 * SPED Fiscal: ressarcimento de ICMS ST calculado pelo SAX Web (etapa 4b, docs/sped_fiscal/ressarcimento_st.md). Só leitura.
 *
 * Só para a empresa com o parâmetro ressarcimento_st_saxweb = 'S'; sem ele, o C176 continua vindo do SAX desktop
 * (espelho.lerRecuperacao). Vale a apuração FECHADA do mês (SPED > Ressarcimento de ST):
 *   RS  C176 completo em cada item de saída, um por compra usada. O crédito entra pela nota 1.603 da própria empresa (C190),
 *       então não há E111: aqui só se confere o valor. Manual para Escrituração do Ressarcimento ST da Receita Estadual, v4.0.
 *   PR  E111 com o código do parâmetro da empresa, o valor do arquivo ADRC-ST aceito pela Receita e o protocolo dele na
 *       descrição. Mês fechado antes de o SAX Web gerar o arquivo usa o valor e o protocolo da apuração.
 *   SC  E111 com o código do parâmetro e o número da AUC no E112 (Portaria SEF 396/2018, art. 13).
 */

const PRI = bancoEmpresa.banco('principal');
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const r3 = (v) => arredondar(n(v), 3);
const texto = (v) => String(v ?? '').trim();
const moeda = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const semTabela = (e) => /doesn't exist|Unknown database|Unknown column|ER_NO_SUCH_TABLE|ER_BAD_DB_ERROR|ER_BAD_FIELD_ERROR/i.test(String(e && e.message));

const TELA = 'Contábil e Escrita > SPED > Ressarcimento de ST';
const PARAMETROS = 'Empresas > Parâmetros da empresa > Contábil: SPED Fiscal';
const COD_MOTIVO = { SAIDA_OUTRA_UF: '1', EXPORTACAO: '5', SAIDA_INTERNA_NOVA_ST: '9' };
const COD_RESPONSAVEL = { REMETENTE_DIRETO: '1', REMETENTE_INDIRETO: '2', PROPRIO_DECLARANTE: '3' };

/** Apuração do mês e as compras usadas em cada item; null se quem calcula é o SAX desktop. */
async function ler(filial, ano, mes) {
	let parametros;
	try {
		[parametros] = await consultar(`SELECT ressarcimento_st_saxweb saxweb, ressarcimento_st_ajuste_rs ajuste_rs FROM ${PRI}.empresa_parametros WHERE empresa_id = :filial LIMIT 1`, { filial });
	} catch (e) {
		if (!semTabela(e)) throw e;
		return null; // base sem o script_ressarcimento_st.sql
	}
	if (!parametros || parametros.saxweb !== 'S') return null;
	const [apuracao] = await consultar(`SELECT ID, UF, SITUACAO, VALOR_TOTAL, PROTOCOLO FROM ${PRI}.ressarcimento_st_apuracao WHERE FILIAL = :filial AND ANO = :ano AND MES = :mes`, { filial, ano, mes });
	const saida = { ajusteRs: parametros.ajuste_rs === 'S', apuracao: apuracao || null, arquivo: null, linhas: [] };
	if (!apuracao || apuracao.SITUACAO !== 'FECHADA') return saida;
	if (apuracao.UF === 'PR') {
		try {
			const [arquivo] = await consultar(`SELECT PROTOCOLO, VALOR_OUTRA_UF VALOR FROM ${PRI}.ressarcimento_st_arquivo WHERE ID_APURACAO = :id AND SITUACAO = 'VALIDADO' ORDER BY ID DESC LIMIT 1`, { id: apuracao.ID });
			saida.arquivo = arquivo || null;
		} catch (e) {
			if (!semTabela(e)) throw e; // base sem o script_adrc_st.sql
		}
	}
	saida.linhas = await consultar(`SELECT I.ID_NOTA CHAVE_MVTO_SAI, I.ITEM ITEM_SAI, I.PRODUTO, I.QUANTIDADE QTDE_SAI, I.MOTIVO, DATE_FORMAT(NS.DATA_SAIDA_ENTRADA, '%Y-%m') MES_SAIDA, NS.CANCELADA CANCELADA_SAI, C.QUANTIDADE QTDE, E.ITEM ITEM_ENT, E.QUANTIDADE QTDE_ENT,
			DATE_FORMAT(E.DATA_ENTRADA, '%Y-%m-%d') DATA_ENTRADA, DATE_FORMAT(N.DATA_EMISSAO, '%Y-%m-%d') DATA_EMISSAO, E.RESPONSAVEL, E.BASE_ICMS, E.BASE_ST, E.ALIQUOTA_ST, E.VALOR_ICMS, E.VALOR_FCP_ST,
			N.NUMERO_NF NUM_ULT_E, N.CHAVE_NFE CHAVE_ULT_E, N.CLI_FOR CLI_FOR_ULT_E, N.CODIGO_CLI_FOR COD_CLI_FOR_ULT_E, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO_ULT_E, S.SERIE SERIE_ULT_E,
			M.TOTAL, M.VALOR_DESCONTO, M.FRETE, M.SEGURO, M.OUTRAS_DESP
		FROM ${PRI}.ressarcimento_st_item I
		JOIN ${PRI}.ressarcimento_st_consumo C ON C.ID_ITEM = I.ID AND C.QUANTIDADE > 0
		JOIN ${PRI}.ressarcimento_st_entrada E ON E.ID = C.ID_ENTRADA
		LEFT JOIN ${PRI}.cad_nf NS ON NS.CODIGO = I.ID_NOTA
		LEFT JOIN ${PRI}.cad_nf N ON N.CODIGO = E.ID_NOTA
		LEFT JOIN ${PRI}.series S ON S.FILIAL = N.FILIAL AND S.CODIGO = N.SERIE
		LEFT JOIN ${PRI}.mvto_produtos M ON M.CODIGO = E.ID_MVTO
		WHERE I.ID_APURACAO = :id ORDER BY I.ID_NOTA, I.ITEM, E.DATA_ENTRADA DESC, E.ID DESC`, { id: apuracao.ID });
	return saida;
}

/** Linhas que viram C176: só no RS (PR e SC lançam o total no E111). */
const linhasC176 = (st) => (st && !st.ajusteRs && st.apuracao && st.apuracao.UF === 'RS' ? st.linhas : []);

/**
 * C176 de um item de saída, um por compra. fator = unidades base em uma unidade do documento (o C170 vai na unidade do
 * documento). As quantidades somam a do C170 e os valores unitários seguem as contas do Guia Prático:
 * campo 15 = 13 × 14; campo 17 = 9 × 16 − 15, no RS com o FCP (AMPARA) somado e o campo 27 vazio.
 */
function montarC176(nota, linhas, qtdDocumento, fator, ref) {
	const f = n(fator) || 1;
	let falta = r3(qtdDocumento);
	return linhas.map((r, i) => {
		const quantidade = i === linhas.length - 1 ? falta : Math.min(falta, r3(n(r.QTDE) / f));
		falta = r3(falta - quantidade);
		const unitario = (total) => (n(r.QTDE_ENT) > 0 ? (n(total) * f) / n(r.QTDE_ENT) : 0);
		const responsavel = COD_RESPONSAVEL[r.RESPONSAVEL] || '';
		const indireto = responsavel === '2';
		const chave = algarismos(r.CHAVE_ULT_E);
		const modelo = texto(r.MODELO_ULT_E).toUpperCase();
		const eletronica = modelo === '55' && chave.length === 44;
		const baseSt = r3(unitario(r.BASE_ST));
		const baseIcms = r2(unitario(r.BASE_ICMS));
		const limite = indireto ? r2(Math.min(baseSt, baseIcms)) : baseIcms;
		const aliquota = indireto ? r2(r.ALIQUOTA_ST) : r2(n(r.BASE_ICMS) > 0 ? (n(r.VALOR_ICMS) * 100) / n(r.BASE_ICMS) : 0);
		const icms = r3((aliquota * limite) / 100);
		const st = Math.max(0, r3((baseSt * n(r.ALIQUOTA_ST)) / 100 - icms));
		const dtDoc = texto(nota.DATA_EMISSAO instanceof Date ? nota.DATA_EMISSAO.toISOString() : nota.DATA_EMISSAO).slice(0, 10);
		return {
			REG: 'C176', COD_MOD_ULT_E: ['1', '1A'].includes(modelo) ? '01' : modelo, NUM_DOC_ULT_E: n(r.NUM_ULT_E),
			SER_ULT_E: eletronica ? chave.slice(22, 25) : texto(r.SERIE_ULT_E).slice(0, 3),
			// O validador não aceita entrada depois da nota de saída: nesse caso vale a emissão da compra
			DT_ULT_E: dtDoc && r.DATA_ENTRADA > dtDoc ? r.DATA_EMISSAO : r.DATA_ENTRADA,
			COD_PART_ULT_E: ref.participante(`${r.CLI_FOR_ULT_E}${r.COD_CLI_FOR_ULT_E}`, `C176 da nota ${nota.NUMERO_NF}`) || '',
			QUANT_ULT_E: quantidade, VL_UNIT_ULT_E: r3(unitario(n(r.TOTAL) + n(r.FRETE) + n(r.SEGURO) + n(r.OUTRAS_DESP) - n(r.VALOR_DESCONTO))), VL_UNIT_BC_ST: baseSt,
			CHAVE_NFE_ULT_E: eletronica ? chave : '', NUM_ITEM_ULT_E: n(r.ITEM_ENT) || '', VL_UNIT_BC_ICMS_ULT_E: baseIcms, ALIQ_ICMS_ULT_E: aliquota, VL_UNIT_LIMITE_BC_ICMS_ULT_E: limite,
			VL_UNIT_ICMS_ULT_E: icms, ALIQ_ST_ULT_E: r2(r.ALIQUOTA_ST), VL_UNIT_RES: r3(st + unitario(r.VALOR_FCP_ST)), COD_RESP_RET: responsavel, COD_MOT_RES: COD_MOTIVO[r.MOTIVO] || '9',
			CHAVE_NFE_RET: '', COD_PART_NFE_RET: '', SER_NFE_RET: '', NUM_NFE_RET: '', ITEM_NFE_RET: '', COD_DA: '', NUM_DA: '', VL_UNIT_RES_FCP_ST: '',
		};
	}).filter((r) => r.QUANT_ULT_E > 0);
}

/** Notas do arquivo que não batem mais com a apuração fechada. */
function mudancas(st, notas) {
	const porCodigo = new Map((notas || []).map((x) => [n(x.CODIGO), x]));
	const itens = new Map(st.linhas.map((l) => [`${l.CHAVE_MVTO_SAI}|${l.ITEM_SAI}`, l]));
	const problemas = [];
	for (const l of itens.values()) {
		const nota = porCodigo.get(n(l.CHAVE_MVTO_SAI));
		const item = nota && (nota.itens || []).find((i) => n(i.ITEM) === n(l.ITEM_SAI));
		if (!nota || !nota.sit || nota.sit.cancelada) problemas.push(`nota ${nota ? nota.NUMERO_NF : `de código ${l.CHAVE_MVTO_SAI}`} fora do arquivo`);
		else if (!item || n(item.PRODUTO) !== n(l.PRODUTO) || Math.abs(n(item.QUANTIDADE) - n(l.QTDE_SAI)) > 0.000001) problemas.push(`nota ${nota.NUMERO_NF}, item ${l.ITEM_SAI}`);
	}
	return problemas;
}

/** E111 do PR e de SC ({ codigo, valor, descricao, processo }), ou null com o problema em `bloqueios`. */
function montarAjuste({ apuracao, arquivo, parametros, opcoes, periodo }, avisos, bloqueios) {
	const uf = apuracao.UF;
	const valor = r2(arquivo ? arquivo.VALOR : apuracao.VALOR_TOTAL);
	if (valor <= 0) return null;
	const falta = (reg, mensagem) => { bloqueios.push({ reg, chave: `ressarcimento de ST ${periodo}`, mensagem }); return null; };
	const codigo = texto(parametros.ajusteRessarcimentoSt).toUpperCase();
	const protocolo = texto(arquivo ? arquivo.PROTOCOLO : apuracao.PROTOCOLO);
	if (!codigo) return falta('E111', `Falta o código do ajuste do ressarcimento de ST: informe em ${PARAMETROS}.`);
	if (codigo.slice(2, 4) !== '02') return falta('E111', `O código ${codigo} do ressarcimento de ST não é de "outros créditos" da apuração do ICMS (${uf} + 02 + 4 algarismos): corrija nos parâmetros da empresa.`);
	if (!protocolo) return falta('E111', `A apuração do ressarcimento de ST foi fechada sem ${uf === 'SC' ? 'o número da AUC (autorização de utilização de crédito)' : 'o protocolo do ADRC-ST'}: reabra em ${TELA}, informe o número e feche de novo. Se a empresa não vai usar o crédito, desmarque a opção "Ressarcimento de ICMS ST nas saídas".`);
	if (arquivo && Math.abs(valor - r2(apuracao.VALOR_TOTAL)) > 0.004) return falta('E111', `O arquivo ADRC-ST com protocolo tem R$ ${moeda(valor)} e a apuração, R$ ${moeda(apuracao.VALOR_TOTAL)}: confira em ${TELA}.`);
	if ((opcoes.ajustesApuracao || []).some((a) => texto(a.codigo).toUpperCase() === codigo)) avisos.push({ reg: 'E111', chave: codigo, mensagem: `o ajuste ${codigo} do ressarcimento de ST também foi digitado nos ajustes da apuração: o crédito pode estar em dobro` });
	const ajuste = { codigo, valor, descricao: `RESSARCIMENTO DE ICMS ST ${periodo} ${uf === 'SC' ? 'AUC' : 'ADRC-ST PROTOCOLO'} ${protocolo}` };
	if (uf === 'SC') ajuste.processo = { numProc: protocolo, indProc: '0', proc: 'AUTORIZACAO DE UTILIZACAO DE CREDITO - AUC' };
	return ajuste;
}

/**
 * Confere a apuração com o arquivo e monta o ajuste. ctx = { ano, mes, opcoes, parametros }; registrosCD = os dos blocos C e
 * D. Devolve { avisos, bloqueios, ajuste, resumo }.
 */
function montar(ctx, dados, registrosCD) {
	const st = dados.ressarcimentoSt;
	const avisos = [];
	const bloqueios = [];
	const saida = { avisos, bloqueios, ajuste: null, resumo: null };
	if (!st || st.ajusteRs) return saida;
	const { opcoes = {}, parametros = {} } = ctx;
	const periodo = `${String(ctx.mes).padStart(2, '0')}/${ctx.ano}`;
	const apuracao = st.apuracao;
	if (!apuracao) {
		const ufEmpresa = texto((dados.empresa || {}).ESTADO).toUpperCase();
		const comDireito = (dados.notas || []).some((x) => x.ENT_SAI === 'S' && x.sit && !x.sit.cancelada && (x.itens || []).some((i) => motivoDaSaida(i.CFOP || x.CFOP, i.VALOR_SUBST, ufEmpresa)));
		if (comDireito) avisos.push({ reg: 'C176', chave: '', mensagem: `o ressarcimento de ST de ${periodo} não foi apurado e há vendas que podem dar direito a ele: confira em ${TELA}` });
		return saida;
	}
	if (apuracao.SITUACAO !== 'FECHADA') {
		bloqueios.push({ reg: 'C176', chave: periodo, mensagem: `O ressarcimento de ST de ${periodo} ainda está aberto: feche o mês em ${TELA} ou desmarque a opção "Ressarcimento de ICMS ST nas saídas".` });
		return saida;
	}
	// O ADRC-ST segue o mês da emissão; o arquivo do SPED, o da saída: a nota que saiu no mês seguinte vai no SPED de lá
	const emOutroMes = apuracao.UF === 'PR' ? st.linhas.filter((l) => l.MES_SAIDA && l.CANCELADA_SAI !== 'S' && l.MES_SAIDA !== `${ctx.ano}-${String(ctx.mes).padStart(2, '0')}`) : [];
	if (emOutroMes.length) avisos.push({ reg: 'E111', chave: '', mensagem: `${new Set(emOutroMes.map((l) => l.CHAVE_MVTO_SAI)).size} venda(s) do ressarcimento de ST foram emitidas em ${periodo} e saíram em outro mês: o débito delas está no SPED do mês da saída, confira com o contador` });
	for (const chave of mudancas({ ...st, linhas: st.linhas.filter((l) => !emOutroMes.includes(l)) }, dados.notas)) bloqueios.push({ reg: 'C176', chave, mensagem: `Notas mudaram depois de o ressarcimento de ST ser fechado: reabra e apure de novo em ${TELA}.` });
	const total = r2(apuracao.VALOR_TOTAL);
	saida.resumo = { uf: apuracao.UF, apuracao: n(apuracao.ID), total, codigoAjuste: null };
	if (apuracao.UF !== 'RS') {
		saida.ajuste = montarAjuste({ apuracao, arquivo: st.arquivo, parametros, opcoes, periodo }, avisos, bloqueios);
		saida.resumo.codigoAjuste = saida.ajuste ? saida.ajuste.codigo : null;
		return saida;
	}
	const c176 = registrosCD.filter((r) => r.REG === 'C176');
	const nota1603 = r2(registrosCD.filter((r) => r.REG === 'C190' && algarismos(r.CFOP) === '1603').reduce((s, r) => s + n(r.VL_ICMS), 0));
	const totalC176 = r2(c176.reduce((s, r) => s + n(r.QUANT_ULT_E) * (n(r.VL_UNIT_ICMS_ULT_E) + n(r.VL_UNIT_RES)), 0));
	Object.assign(saida.resumo, { registros: c176.length, totalC176, nota1603 });
	if (total > 0 && !nota1603) avisos.push({ reg: 'C176', chave: '', mensagem: `não há crédito de nota com CFOP 1.603 no período: no RS o ressarcimento de R$ ${moeda(total)} só entra na apuração por ela` });
	else if (Math.abs(nota1603 - total) > 0.01) avisos.push({ reg: 'C176', chave: '', mensagem: `o crédito das notas com CFOP 1.603 (R$ ${moeda(nota1603)}) é diferente do ressarcimento apurado (R$ ${moeda(total)})` });
	// Os campos do C176 têm 2 e 3 casas: só diferença maior que o arredondamento merece conferência
	const folga = Math.max(1, c176.reduce((s, r) => s + n(r.QUANT_ULT_E) * 0.01, 0));
	if (Math.abs(totalC176 - total) > folga) avisos.push({ reg: 'C176', chave: '', mensagem: `a soma dos registros C176 (R$ ${moeda(totalC176)}) é diferente do ressarcimento apurado (R$ ${moeda(total)})` });
	if (c176.some((r) => r.COD_RESP_RET === '3')) avisos.push({ reg: 'C176', chave: '', mensagem: 'há compra com o ST recolhido pela própria empresa: o número da guia não vai no C176, complete no validador se a SEFAZ exigir' });
	if (st.linhas.some((l) => n(l.VALOR_FCP_ST) > 0)) avisos.push({ reg: 'C176', chave: '', mensagem: 'há FCP (AMPARA) somado ao valor do ressarcimento no C176, como manda a Receita Estadual do RS: confira se o validador aceita' });
	return saida;
}

module.exports = { ler, linhasC176, montarC176, montar, COD_MOTIVO, COD_RESPONSAVEL };
