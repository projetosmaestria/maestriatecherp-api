const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { arredondar, algarismos } = require('./formatar');
const { serieFiscal } = require('./referencias');

/*
 * SPED Fiscal: importação e antecipação do ICMS nas empresas do RS (etapa 4d, docs/sped_fiscal/regras_uf.md). Só leitura: os
 * dados são os de SPED > Importação e antecipação (RS), tabelas sped_icms_rs e sped_icms_rs_item.
 *
 *   Importação (IN DRP 45/98, Título I, Capítulo XXXVIII, e quadro-resumo da Receita Estadual, IN RE 096/2022):
 *     mês do desembaraço  E111 RS000009 (nota emitida até o fim do mês, com um E113 por mercadoria) ou RS000019 (nota depois)
 *     mês do pagamento    E111 RS020020 (com E113 por nota) ou RS020220 (nota emitida depois), só no pago no desembaraço
 *     mês do crédito      E111 RS020102, ou RS020002 no sistema especial de pagamento, com E113 por nota
 *     nota                C112 com a guia e C197 RS99993007 (desembaraço em mês anterior) ou RS99993008 (no mesmo mês) por
 *                         item, mais o RS99993001 com o valor compensado. O ICMS sai do C170 e do C190: o crédito é só no E111
 *   Antecipação (RICMS/RS, Livro I, art. 46, § 4º): E111 RS001503 no mês do débito e RS021401 no do crédito, com E113.
 */

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const moeda = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const data = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;

const TELA = 'Contábil e Escrita > SPED > Importação e antecipação (RS)';
const CFOP_IMPORTACAO = /^3/;
const DESCRICOES = {
	RS000009: 'Importação: débito do desembaraço com nota emitida', RS000019: 'Importação: débito do desembaraço com nota ainda não emitida',
	RS020020: 'Importação: imposto pago no mês', RS020220: 'Importação: imposto pago no mês, nota ainda não emitida',
	RS020102: 'Importação: crédito', RS020002: 'Importação: crédito, sistema especial de pagamento',
	RS001503: 'Antecipação: débito', RS021401: 'Antecipação: crédito do mês anterior',
};

/** Lançamentos que mexem no período ou na nota dele. Base sem o script_sped_icms_rs.sql: null. */
async function ler(filial, dtIni, dtFin) {
	const PRI = bancoEmpresa.banco('principal');
	const notaNoPeriodo = 'NF.DATA_SAIDA_ENTRADA >= :dtIni AND NF.DATA_SAIDA_ENTRADA <= :dtFin';
	try {
		const linhas = await consultar(`SELECT L.ID, L.TIPO, L.ID_NOTA, ${data('L.COMPETENCIA_DEBITO')} COMPETENCIA_DEBITO, ${data('L.COMPETENCIA_CREDITO')} COMPETENCIA_CREDITO, L.TOTAL_DEBITO, L.TOTAL_CREDITO,
				${data('L.DATA_DESEMBARACO')} DATA_DESEMBARACO, L.FORMA_PAGAMENTO, L.GUIA_TIPO, L.GUIA_NUMERO, L.GUIA_VALOR, ${data('L.GUIA_VENCIMENTO')} GUIA_VENCIMENTO, ${data('L.GUIA_PAGAMENTO')} GUIA_PAGAMENTO, L.AUTORIZACAO,
				NF.CODIGO, NF.NUMERO_NF, NF.CHAVE_NFE, NF.SITUACAO_NFE, NF.CANCELADA, NF.CLI_FOR, NF.CODIGO_CLI_FOR, ${data('NF.DATA_EMISSAO')} DATA_EMISSAO, ${data('NF.DATA_SAIDA_ENTRADA')} DATA_SAIDA_ENTRADA,
				IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO, S.ORIGEM, S.SERIE SERIE_CADASTRO, 'E' ENT_SAI
			FROM ${PRI}.sped_icms_rs L
			LEFT JOIN ${PRI}.cad_nf_espelho NF ON NF.CODIGO = L.ID_NOTA
			LEFT JOIN ${PRI}.series S ON S.FILIAL = NF.FILIAL AND S.CODIGO = NF.SERIE
			WHERE L.FILIAL = :filial AND (L.COMPETENCIA_DEBITO = :dtIni OR L.COMPETENCIA_CREDITO = :dtIni OR (L.GUIA_PAGAMENTO >= :dtIni AND L.GUIA_PAGAMENTO <= :dtFin) OR (${notaNoPeriodo}))
			ORDER BY NF.DATA_EMISSAO, NF.NUMERO_NF, L.ID`, { filial, dtIni, dtFin });
		const ids = linhas.map((l) => n(l.ID));
		const itens = ids.length ? await consultar(`SELECT ID_LANCAMENTO, ITEM, PRODUTO, ICMS, VALOR_DEBITO, VALOR_CREDITO FROM ${PRI}.sped_icms_rs_item WHERE ID_LANCAMENTO IN (:ids) ORDER BY ID_LANCAMENTO, ITEM`, { ids }) : [];
		return linhas.map((l) => ({ ...l, itens: itens.filter((i) => n(i.ID_LANCAMENTO) === n(l.ID)) }));
	} catch (e) {
		if (!/doesn't exist|não existe|ER_NO_SUCH_TABLE/i.test(String(e.message))) throw e;
		return null;
	}
}

/* ------------------------------------------------------------------ registros da nota (bloco C) */

const importacaoDaNota = (nota, dados) => (nota.ENT_SAI === 'E' && (dados.icmsRs || []).find((l) => l.TIPO === 'IMPORTACAO' && n(l.ID_NOTA) === n(nota.CODIGO))) || null;

/** Tira o ICMS próprio dos itens importados (C100, C170 e C190). O valor da operação não muda. */
function zerarIcms(calculados) {
	for (const v of calculados.filter((x) => CFOP_IMPORTACAO.test(x.cfop))) Object.assign(v, { bc: 0, aliq: 0, icms: 0, fcp: 0, redBc: 0 });
}

/** C110 + C112 com a guia do imposto pago no desembaraço. */
function guiaDaNota(l, ref) {
	if (!l || l.FORMA_PAGAMENTO !== 'PAGAMENTO_FATO_GERADOR' || !l.GUIA_PAGAMENTO) return [];
	ref.informacaoComplementar('GUIARS', 'ICMS da importação recolhido em documento de arrecadação');
	return [
		{ REG: 'C110', COD_INF: 'GUIARS', TXT_COMPL: '' },
		{ REG: 'C112', COD_DA: l.GUIA_TIPO === 'GNRE' ? '1' : '0', UF: 'RS', NUM_DA: texto(l.GUIA_NUMERO), COD_AUT: '', VL_DA: r2(l.GUIA_VALOR), DT_VCTO: l.GUIA_VENCIMENTO, DT_PGTO: l.GUIA_PAGAMENTO },
	];
}

/** C195 + C197 da importação: um por item; código do item e valor só quando há crédito. */
function ajustesDaNota(l, codVer, dados, ref, codItem) {
	if (!l) return [];
	const codigo = texto(l.DATA_DESEMBARACO).slice(0, 7) < texto(l.DATA_SAIDA_ENTRADA).slice(0, 7) ? 'RS99993007' : 'RS99993008';
	const linha = (cod, item, valor, outros = '') => {
		const aj = { REG: 'C197', COD_AJ: cod, DESCR_COMPL_AJ: '', COD_ITEM: item, VL_BC_ICMS: '', ALIQ_ICMS: '', VL_ICMS: valor, VL_OUTROS: outros };
		if (codVer >= '021') aj.IND_BENEFICIO = (dados.beneficios || new Map()).get(cod) || '0';
		return aj;
	};
	const tributados = l.itens.filter((i) => n(i.VALOR_DEBITO) > 0 || n(i.VALOR_CREDITO) > 0);
	if (!tributados.length) return [];
	const ajustes = tributados.filter((i) => n(i.VALOR_CREDITO) > 0).map((i) => linha(codigo, codItem(n(i.PRODUTO)), r2(i.VALOR_CREDITO)));
	if (tributados.some((i) => !(n(i.VALOR_CREDITO) > 0))) ajustes.push(linha(codigo, '', ''));
	if (l.FORMA_PAGAMENTO === 'COMPENSACAO_SALDO') ajustes.push(linha('RS99993001', '', r2(l.TOTAL_DEBITO), n(l.AUTORIZACAO) || ''));
	ref.observacao('IMPRS', 'ICMS da importação');
	return [{ REG: 'C195', COD_OBS: 'IMPRS', TXT_COMPL: '' }, ...ajustes];
}

/* ------------------------------------------------------------------ ajustes da apuração (E111 e E113) */

const cancelada = (l) => !l.CODIGO || ['C', 'D', 'R'].includes(l.SITUACAO_NFE) || texto(l.CANCELADA).toUpperCase() === 'S';

/** E113 da nota: um por item ou um só, com o total. */
function documentos(l, campo, porItem, ref) {
	const chave = algarismos(l.CHAVE_NFE);
	const modelo = texto(l.MODELO).toUpperCase();
	const doc = {
		codPart: ref.participante(`${l.CLI_FOR}${l.CODIGO_CLI_FOR}`, `E113 da nota ${l.NUMERO_NF}`) || '', modelo, serie: serieFiscal({ ...l, MODELO: modelo }), numero: l.NUMERO_NF, data: l.DATA_EMISSAO,
		codItem: '', chave: modelo === '55' && chave.length === 44 ? chave : '',
	};
	if (!porItem) return [{ ...doc, valor: r2(l[campo === 'VALOR_DEBITO' ? 'TOTAL_DEBITO' : 'TOTAL_CREDITO']) }];
	return l.itens.filter((i) => n(i[campo]) > 0).map((i) => ({ ...doc, codItem: ref.item(`P${n(i.PRODUTO)}`, '') || '', valor: r2(i[campo]) }));
}

/** Pontos a conferir das notas de importação do mês: sem lançamento, ou com o ICMS mudado depois dele. */
function conferirNotas(dados, avisos) {
	for (const nota of dados.notas || []) {
		if (nota.ENT_SAI !== 'E' || !nota.sit || nota.sit.cancelada) continue;
		const icms = r2((nota.itens || []).filter((i) => CFOP_IMPORTACAO.test(algarismos(i.CFOP))).reduce((s, i) => s + n(i.VALOR_ICMS), 0));
		if (!(icms > 0)) continue;
		const l = importacaoDaNota(nota, dados);
		if (!l) avisos.push({ reg: 'E111', chave: `nota ${nota.NUMERO_NF}`, mensagem: `importação com R$ ${moeda(icms)} de ICMS sem o lançamento em ${TELA}: o débito não foi gerado e o crédito ficou junto com o das outras compras` });
		else if (Math.abs(icms - r2(l.itens.reduce((s, i) => s + n(i.ICMS), 0))) > 0.01) avisos.push({ reg: 'E111', chave: `nota ${nota.NUMERO_NF}`, mensagem: `o ICMS da nota de importação mudou depois do lançamento em ${TELA}: exclua e inclua a nota de novo` });
		if ((nota.itens || []).some((i) => CFOP_IMPORTACAO.test(algarismos(i.CFOP)) && n(i.VALOR_SUBST) > 0)) avisos.push({ reg: 'E220', chave: `nota ${nota.NUMERO_NF}`, mensagem: 'importação com ICMS ST: o arquivo não gera os ajustes da ST da importação, informe em "Ajustes da apuração da ST"' });
	}
}

/** Ajustes do mês pela soma dos lançamentos. Devolve { ajustes (para o bloco E), avisos, resumo }. */
function montar({ dtIni, dtFin, opcoes = {} }, dados, ref) {
	const saida = { ajustes: [], avisos: [], resumo: null };
	if (texto((dados.empresa || {}).ESTADO).toUpperCase() !== 'RS') return saida;
	const porCodigo = new Map();
	const somar = (codigo, valor, docs) => {
		if (!(r2(valor) > 0)) return;
		if (!porCodigo.has(codigo)) porCodigo.set(codigo, { codigo, descricao: DESCRICOES[codigo], valor: 0, documentos: [] });
		const a = porCodigo.get(codigo);
		a.valor = r2(a.valor + n(valor));
		a.documentos.push(...docs());
	};
	for (const l of dados.icmsRs || []) {
		const ident = `nota ${l.NUMERO_NF || l.ID_NOTA}`;
		if (cancelada(l)) {
			saida.avisos.push({ reg: 'E111', chave: ident, mensagem: `a nota foi cancelada ou excluída e ficou fora dos ajustes: exclua o lançamento em ${TELA}` });
			continue;
		}
		const importacao = l.TIPO === 'IMPORTACAO';
		const emitida = l.DATA_EMISSAO <= dtFin;
		if (l.COMPETENCIA_DEBITO === dtIni) {
			const codigo = !importacao ? 'RS001503' : emitida ? 'RS000009' : 'RS000019';
			somar(codigo, l.TOTAL_DEBITO, () => (codigo === 'RS000019' ? [] : documentos(l, 'VALOR_DEBITO', true, ref)));
		}
		if (l.COMPETENCIA_CREDITO === dtIni) {
			const codigo = !importacao ? 'RS021401' : l.FORMA_PAGAMENTO === 'SISTEMA_ESPECIAL' ? 'RS020002' : 'RS020102';
			somar(codigo, l.TOTAL_CREDITO, () => documentos(l, 'VALOR_CREDITO', false, ref));
		}
		if (!importacao) continue;
		if (l.FORMA_PAGAMENTO === 'PAGAMENTO_FATO_GERADOR') {
			if (l.GUIA_PAGAMENTO && l.GUIA_PAGAMENTO >= dtIni && l.GUIA_PAGAMENTO <= dtFin) somar(emitida ? 'RS020020' : 'RS020220', l.TOTAL_DEBITO, () => (emitida ? documentos(l, 'VALOR_DEBITO', false, ref) : []));
			else if (!l.GUIA_PAGAMENTO) saida.avisos.push({ reg: 'C112', chave: ident, mensagem: `importação paga no desembaraço sem a guia informada em ${TELA}: o débito ficou sem o crédito do pagamento` });
		}
		if (l.FORMA_PAGAMENTO === 'COMPENSACAO_SALDO' && !texto(l.AUTORIZACAO)) saida.avisos.push({ reg: 'C197', chave: ident, mensagem: `importação compensada com saldo credor sem o número da autorização em ${TELA}` });
	}
	saida.ajustes = [...porCodigo.values()].sort((a, c) => a.codigo.localeCompare(c.codigo));
	const digitados = saida.ajustes.filter((a) => (opcoes.ajustesApuracao || []).some((x) => texto(x.codigo).toUpperCase() === a.codigo)).map((a) => a.codigo);
	if (digitados.length) saida.avisos.push({ reg: 'E111', chave: digitados.join(', '), mensagem: `ajuste digitado na geração e calculado em ${TELA}: confira se o valor não ficou em dobro` });
	conferirNotas(dados, saida.avisos);
	const total = (letra) => r2(saida.ajustes.filter((a) => a.codigo[3] === letra).reduce((s, a) => s + a.valor, 0));
	if (saida.ajustes.length) saida.resumo = { debitos: total('0'), creditos: total('2') };
	return saida;
}

module.exports = { ler, importacaoDaNota, zerarIcms, guiaDaNota, ajustesDaNota, montar };
