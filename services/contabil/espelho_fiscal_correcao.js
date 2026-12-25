const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const espelho = require('./espelho_fiscal');
const { problemaChave } = require('./espelho_fiscal_auditoria');
const { gravarTributos } = require('../fiscal/tributacao/nota');
const { ErroCalculo } = require('../fiscal/tributacao/contexto');

/*
 * Corrigir uma nota do espelho fiscal (decisões 7 e 8 de docs/sped_fiscal/espelho_fiscal.md), no lugar da
 * "Alteração de tributos do faturamento ESPELHO" do desktop (VENDAS/uAltTributosEspelho.pas, 033.35) e da aba
 * Detalhes do Auditar notas (chave e transação das entradas):
 * - cabeçalho, só nas entradas: chave de acesso, transação (de entrada, ativa, da mesma empresa) e data de entrada;
 * - itens: CFOP, CST (a origem, 1º dígito, não muda), CST do IPI/PIS/COFINS, alíquotas, bases e valores do ICMS,
 *   ICMS-ST, IPI, PIS e COFINS e os créditos (creditar ICMS, ICMS-ST, IPI);
 * - NF-e própria (série de origem P) autorizada, denegada ou cancelada: só PIS/COFINS e os créditos;
 * - nota cancelada não é corrigida.
 * Os totais da nota são refeitos pela soma dos itens, só nos impostos que mudaram (nada é zerado), e o total da nota
 * acompanha a diferença do IPI e do ICMS-ST, como no desktop. Item alterado à mão fica sem regra (REGRA_* = 0).
 */

const PRI = bancoEmpresa.banco('principal');
const { ErroEspelho } = espelho;

const consultar = (sql, replacements, transaction) => principal.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => principal.query(sql, { replacements, transaction });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const texto = (v) => String(v ?? '').trim();
const dataIso = (v) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : '');
const moeda = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/*
 * Campos dos itens: chave no corpo → tabela (p = mvto_produtos_espelho, t = mvto_tributos_espelho), coluna, tipo,
 * grupo do total que refaz e regra do item que zera. propria: liberado na NF-e própria autorizada.
 */
const CAMPOS_ITEM = {
	cfop: { tabela: 'p', coluna: 'CFOP', tipo: 'cfop', rotulo: 'CFOP' },
	cst: { tabela: 'p', coluna: 'CST', tipo: 'cst', rotulo: 'CST do ICMS', grupo: ['icms', 'st'], regra: 'REGRA_ICMS' },
	cst_ipi: { tabela: 'p', coluna: 'CST_IPI', tipo: 'cst2', rotulo: 'CST do IPI', grupo: ['ipi'], regra: 'REGRA_IPI' },
	cst_pis: { tabela: 'p', coluna: 'CST_PIS', tipo: 'cst2', rotulo: 'CST do PIS', propria: true, regra: 'REGRA_COFINS' },
	cst_cofins: { tabela: 'p', coluna: 'CST_COFINS', tipo: 'cst2', rotulo: 'CST da COFINS', propria: true, regra: 'REGRA_COFINS' },
	inci_icms: { tabela: 'p', coluna: 'INCI_ICMS', tipo: 'percentual', rotulo: 'Incidência do ICMS (%)', regra: 'REGRA_ICMS' },
	aliq_icms: { tabela: 'p', coluna: 'ALIQ_ICMS', tipo: 'percentual', rotulo: 'Alíquota do ICMS', regra: 'REGRA_ICMS' },
	aliq_st: { tabela: 'p', coluna: 'ALIQ_SUBST', tipo: 'percentual', rotulo: 'Alíquota do ICMS-ST', regra: 'REGRA_ICMS' },
	aliq_ipi: { tabela: 'p', coluna: 'ALIQ_VAL_IPI', tipo: 'valor', rotulo: 'Alíquota do IPI', regra: 'REGRA_IPI' },
	aliq_pis: { tabela: 'p', coluna: 'ALIQ_PIS', tipo: 'percentual', rotulo: 'Alíquota do PIS', propria: true, regra: 'REGRA_COFINS' },
	aliq_cofins: { tabela: 'p', coluna: 'ALIQ_COFINS', tipo: 'percentual', rotulo: 'Alíquota da COFINS', propria: true, regra: 'REGRA_COFINS' },
	creditar_icms: { tabela: 'p', coluna: 'CREDITAR_ICMS', tipo: 'sn', rotulo: 'Creditar ICMS', propria: true },
	creditar_icmsst: { tabela: 'p', coluna: 'CREDITAR_ICMSST', tipo: 'sn', rotulo: 'Creditar ICMS-ST', propria: true },
	creditar_ipi: { tabela: 'p', coluna: 'CREDITAR_IPI', tipo: 'sn', rotulo: 'Creditar IPI', propria: true },
	base_icms: { tabela: 't', coluna: 'BASE_ICMS', tipo: 'valor', rotulo: 'Base do ICMS', grupo: ['icms'] },
	valor_icms: { tabela: 't', coluna: 'VALOR_ICMS', tipo: 'valor', rotulo: 'Valor do ICMS', grupo: ['icms'] },
	base_st: { tabela: 't', coluna: 'BASE_SUBST', tipo: 'valor', rotulo: 'Base do ICMS-ST', grupo: ['st'] },
	valor_st: { tabela: 't', coluna: 'VALOR_SUBST', tipo: 'valor', rotulo: 'Valor do ICMS-ST', grupo: ['st'] },
	base_ipi: { tabela: 't', coluna: 'BASE_IPI', tipo: 'valor', rotulo: 'Base do IPI', grupo: ['ipi'] },
	valor_ipi: { tabela: 't', coluna: 'VALOR_IPI', tipo: 'valor', rotulo: 'Valor do IPI', grupo: ['ipi'] },
	base_pis: { tabela: 't', coluna: 'BASE_PIS', tipo: 'valor', rotulo: 'Base do PIS', propria: true, grupo: ['pis'] },
	valor_pis: { tabela: 't', coluna: 'VALOR_PIS', tipo: 'valor', rotulo: 'Valor do PIS', propria: true, grupo: ['pis'] },
	base_cofins: { tabela: 't', coluna: 'BASE_COFINS', tipo: 'valor', rotulo: 'Base da COFINS', propria: true, grupo: ['cofins'] },
	valor_cofins: { tabela: 't', coluna: 'VALOR_COFINS', tipo: 'valor', rotulo: 'Valor da COFINS', propria: true, grupo: ['cofins'] },
};

/** Totais da nota refeitos pela soma dos itens, por grupo de imposto (coluna de cad_nf_espelho → expressão). */
const TOTAIS = {
	icms: { BASE_ICMS: "SUM(IF(t.PROD_SERV = 'P', t.BASE_ICMS, 0))", VALOR_ICMS: "SUM(IF(t.PROD_SERV = 'P', t.VALOR_ICMS, 0))" },
	// ICMS-ST: sem os itens com ST retida anteriormente (CST 60 e CSOSN 500), líquido da ST a subtrair, como o desktop
	st: {
		BASE_ICMS_SUB: "SUM(IF(t.PROD_SERV = 'P' AND RIGHT(TRIM(p.CST), 2) <> '60' AND RIGHT(TRIM(p.CST), 3) <> '500', t.BASE_SUBST, 0))",
		VALOR_ICMS_SUB: "SUM(IF(t.PROD_SERV = 'P' AND RIGHT(TRIM(p.CST), 2) <> '60' AND RIGHT(TRIM(p.CST), 3) <> '500', t.VALOR_SUBST - COALESCE(t.VALOR_SUBTR, 0), 0))",
	},
	ipi: { BASE_IPI: "SUM(IF(t.PROD_SERV = 'P', t.BASE_IPI, 0))", VALOR_IPI: "SUM(IF(t.PROD_SERV = 'P', t.VALOR_IPI, 0))" },
	pis: { PIS_DEST: 'SUM(t.VALOR_PIS)' },
	cofins: { COFINS_DEST: 'SUM(t.VALOR_COFINS)' },
};
const ROTULOS_TOTAIS = {
	BASE_ICMS: 'Base do ICMS da nota', VALOR_ICMS: 'Valor do ICMS da nota', BASE_ICMS_SUB: 'Base do ICMS-ST da nota',
	VALOR_ICMS_SUB: 'Valor do ICMS-ST da nota', BASE_IPI: 'Base do IPI da nota', VALOR_IPI: 'Valor do IPI da nota',
	PIS_DEST: 'PIS da nota', COFINS_DEST: 'COFINS da nota', TOTAL_NF: 'Total da nota',
	CHAVE_NFE: 'Chave de acesso', TRANSACAO: 'Transação', DATA_SAIDA_ENTRADA: 'Data de entrada',
};

/** Valor do corpo validado pelo tipo do campo; problemas acumulados em `erros`. */
function lerValor(campo, valor, onde, erros) {
	const v = texto(valor);
	switch (campo.tipo) {
	case 'cfop':
		if (!/^\d\.?\d{3}$/.test(v)) erros.push(`${onde}: CFOP inválido (ex.: 1.102).`);
		return `${v.replace('.', '').slice(0, 1)}.${v.replace('.', '').slice(1)}`;
	case 'cst':
		if (!/^\d{3,4}$/.test(v)) erros.push(`${onde}: CST do ICMS inválido (origem + CST, ex.: 000, ou origem + CSOSN, ex.: 0102).`);
		return v;
	case 'cst2':
		if (!/^\d{2}$/.test(v)) erros.push(`${onde}: ${campo.rotulo} com valor inválido (2 dígitos).`);
		return v;
	case 'sn':
		if (!['S', 'N'].includes(v.toUpperCase())) erros.push(`${onde}: ${campo.rotulo} deve ser S ou N.`);
		return v.toUpperCase();
	case 'percentual':
	case 'valor': {
		const num = Number(String(valor).replace(',', '.'));
		if (valor === '' || valor === null || !Number.isFinite(num) || num < 0 || (campo.tipo === 'percentual' && num > 100)) {
			erros.push(`${onde}: ${campo.rotulo} com valor inválido${campo.tipo === 'percentual' ? ' (de 0 a 100)' : ' (número maior ou igual a zero)'}.`);
		}
		return campo.tipo === 'valor' && campo.tabela === 't' ? r2(num) : num;
	}
	default:
		return v;
	}
}

const igual = (a, b) => (typeof b === 'number' ? Math.abs(n(a) - b) < 0.000001 : texto(a) === texto(b));

/** Nota do espelho com o que a correção precisa saber (filial liberada; 404 fora dela). */
async function lerCabecalho(req, codigo, transaction) {
	const nota = await espelho.lerNota(req, codigo);
	const [cab] = await consultar(`SELECT N.CODIGO, N.FILIAL, N.CHAVE_NFE, N.TRANSACAO, DATE_FORMAT(N.DATA_EMISSAO, '%Y-%m-%d') DATA_EMISSAO, DATE_FORMAT(N.DATA_SAIDA_ENTRADA, '%Y-%m-%d') DATA_SAIDA_ENTRADA, N.NUMERO_NF,
			N.CANCELADA, N.SITUACAO_NFE, N.TOTAL_NF, N.BASE_ICMS, N.VALOR_ICMS, N.BASE_ICMS_SUB, N.VALOR_ICMS_SUB, N.BASE_IPI, N.VALOR_IPI,
			N.PIS_DEST, N.COFINS_DEST, N.BASE_FCP, N.VALOR_FCP, N.VALOR_DIFAL, T.ENT_SAI, T.TIPO TIPO_TRANSACAO, T.TRIBUT, TRIM(S.ORIGEM) ORIGEM_SERIE, TRIM(S.MODELO) MODELO, TRIM(S.SERIE) SERIE
		FROM ${PRI}.cad_nf_espelho N
		LEFT JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
		LEFT JOIN ${PRI}.series S ON S.CODIGO = N.SERIE
		WHERE N.CODIGO = :codigo${transaction ? " FOR UPDATE" : ""}`, { codigo: nota.codigo }, transaction);
	if (!cab) throw new ErroEspelho('nao_encontrado', 'Nota não encontrada no espelho.');
	return { nota, cab };
}

const ehCancelada = (cab) => texto(cab.CANCELADA) === 'S' || texto(cab.SITUACAO_NFE) === 'C';
const ehPropriaAutorizada = (cab) => texto(cab.ORIGEM_SERIE).toUpperCase() === 'P' && ['A', 'D', 'C'].includes(texto(cab.SITUACAO_NFE));

/** O que a tela pode editar nesta nota (GET /:codigo devolve junto). */
function editavel(cab) {
	if (ehCancelada(cab)) return { pode: false, motivo: 'Nota cancelada: não é corrigida no espelho.', cabecalho: false, campos: [] };
	const propria = ehPropriaAutorizada(cab);
	return {
		pode: true,
		motivo: propria ? 'NF-e própria autorizada: os valores do ICMS, ICMS-ST e IPI são os do XML; só PIS/COFINS e os créditos podem ser corrigidos.' : '',
		cabecalho: texto(cab.ENT_SAI) === 'E',
		campos: Object.keys(CAMPOS_ITEM).filter((c) => !propria || CAMPOS_ITEM[c].propria),
	};
}

/** Transações de entrada ativas da empresa (seletor da correção do cabeçalho). */
async function transacoesEntrada(filial) {
	const linhas = await consultar(`SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(COALESCE(NULLIF(TRIM(NATUREZA), ''), NOME, ''))) texto
		FROM ${PRI}.transacoes WHERE FILIAL = :filial AND ENT_SAI = 'E' AND COALESCE(ATIVA, 'S') <> 'N' ORDER BY CODIGO`, { filial });
	return linhas.map((l) => ({ valor: n(l.valor), texto: texto(l.texto).replace(/ - $/, '') }));
}

/** Cabeçalho (só entradas): chave, transação e data de entrada. */
async function lerCabecalhoCorpo(corpo, cab, erros, transaction) {
	const mudancas = {};
	if (!corpo || typeof corpo !== 'object') return mudancas;
	if (corpo.chave !== undefined) {
		const chave = texto(corpo.chave).replace(/\D/g, '');
		const problema = chave ? problemaChave({ chave, modelo: cab.MODELO, serie: cab.SERIE, numero: cab.NUMERO_NF, ent_sai: 'E' }) : '';
		if (problema) erros.push(`Chave de acesso: ${problema}.`);
		if (!igual(cab.CHAVE_NFE, chave)) mudancas.CHAVE_NFE = chave || null;
	}
	if (corpo.transacao !== undefined) {
		const transacao = parseInt(corpo.transacao, 10);
		const [t] = transacao > 0 ? await consultar(`SELECT CODIGO FROM ${PRI}.transacoes WHERE FILIAL = :filial AND CODIGO = :transacao
			AND ENT_SAI = 'E' AND COALESCE(ATIVA, 'S') <> 'N'`, { filial: cab.FILIAL, transacao }, transaction) : [];
		if (!t) erros.push('Transação: informe uma transação de entrada ativa da empresa da nota.');
		else if (n(cab.TRANSACAO) !== transacao) mudancas.TRANSACAO = transacao;
	}
	if (corpo.data_saida_entrada !== undefined) {
		const data = texto(corpo.data_saida_entrada);
		const emissao = cab.DATA_EMISSAO ? String(cab.DATA_EMISSAO instanceof Date ? cab.DATA_EMISSAO.toISOString() : cab.DATA_EMISSAO).slice(0, 10) : '';
		if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || Number.isNaN(Date.parse(data))) erros.push('Data de entrada inválida (AAAA-MM-DD).');
		else if (emissao && data < emissao) erros.push('Data de entrada: não pode ser anterior à emissão.');
		const atual = cab.DATA_SAIDA_ENTRADA ? String(cab.DATA_SAIDA_ENTRADA instanceof Date ? cab.DATA_SAIDA_ENTRADA.toISOString() : cab.DATA_SAIDA_ENTRADA).slice(0, 10) : '';
		if (data !== atual) mudancas.DATA_SAIDA_ENTRADA = data;
	}
	return mudancas;
}

/**
 * PUT /contabil_espelho_fiscal/:codigo — corrige a nota.
 * corpo: { nota?: { chave, transacao, data_saida_entrada }, itens?: [{ item, <campo>: valor }] }
 * @returns {{ nota, antes, depois, rotulos, alterados }} antes/depois só com o que mudou (para o log)
 */
async function corrigir(req, codigo, corpo) {
	return principal.transaction(async (transaction) => {
		const { nota, cab } = await lerCabecalho(req, codigo, transaction);
		const regras = editavel(cab);
		if (!regras.pode) throw new ErroEspelho('invalido', regras.motivo, { erros: [regras.motivo] });
		const erros = [];
		const antes = {};
		const depois = {};
		const rotulos = {};

		if (corpo.nota && !regras.cabecalho) erros.push('Chave, transação e data de entrada só são corrigidas nas notas de entrada.');
		const cabMudancas = regras.cabecalho ? await lerCabecalhoCorpo(corpo.nota, cab, erros, transaction) : {};

		const itensAtuais = await consultar(`SELECT p.ITEM, p.CFOP, p.CST, p.CST_IPI, p.CST_PIS, p.CST_COFINS, p.INCI_ICMS, p.ALIQ_ICMS, p.ALIQ_SUBST,
				p.ALIQ_VAL_IPI, p.ALIQ_PIS, p.ALIQ_COFINS, p.CREDITAR_ICMS, p.CREDITAR_ICMSST, p.CREDITAR_IPI,
				t.CODIGO TRIB, t.BASE_ICMS, t.VALOR_ICMS, t.BASE_SUBST, t.VALOR_SUBST, t.BASE_IPI, t.VALOR_IPI, t.BASE_PIS, t.VALOR_PIS,
				t.BASE_COFINS, t.VALOR_COFINS
			FROM ${PRI}.mvto_produtos_espelho p
			LEFT JOIN ${PRI}.mvto_tributos_espelho t ON t.CHAVE_MVTO = p.CHAVE_MVTO AND t.PROD_SERV = 'P' AND t.ITEM = p.ITEM
			WHERE p.CHAVE_MVTO = :codigo AND p.TIPO = 'F' FOR UPDATE`, { codigo: cab.CODIGO }, transaction);
		const porItem = new Map(itensAtuais.map((i) => [n(i.ITEM), i]));
		const grupos = new Set();
		const gravacoes = [];
		(Array.isArray(corpo.itens) ? corpo.itens : []).forEach((enviado) => {
			const atual = porItem.get(n(enviado && enviado.item));
			if (!atual) {
				erros.push(`Item ${texto(enviado && enviado.item) || '?'}: não existe nesta nota.`);
				return;
			}
			const onde = `Item ${atual.ITEM}`;
			const p = {};
			const t = {};
			const zerarRegras = new Set();
			Object.entries(enviado).filter(([k]) => k !== 'item').forEach(([chave, valor]) => {
				const campo = CAMPOS_ITEM[chave];
				if (!campo) return;
				if (!regras.campos.includes(chave)) {
					erros.push(`${onde}: ${campo.rotulo} não pode ser corrigido nesta nota. ${regras.motivo}`.trim());
					return;
				}
				const novo = lerValor(campo, valor, onde, erros);
				if (igual(atual[campo.coluna], novo)) return;
				if (chave === 'cst' && /^\d{3,4}$/.test(novo) && texto(atual.CST) && texto(atual.CST)[0] !== novo[0]) erros.push(`${onde}: a origem da mercadoria (1º dígito do CST) não muda.`);
				if (campo.tabela === 't' && !atual.TRIB) erros.push(`${onde}: sem a linha de tributos no espelho; use "Atualizar do faturamento".`);
				(campo.tabela === 'p' ? p : t)[campo.coluna] = novo;
				(campo.grupo || []).forEach((g) => grupos.add(g));
				if (campo.regra) zerarRegras.add(campo.regra);
				const k = `item_${atual.ITEM}_${chave}`;
				antes[k] = campo.tipo === 'valor' ? moeda(atual[campo.coluna]) : texto(atual[campo.coluna]);
				depois[k] = campo.tipo === 'valor' ? moeda(novo) : texto(novo);
				rotulos[k] = `${onde} · ${campo.rotulo}`;
			});
			if (t.BASE_PIS !== undefined) t.BASE_PIS_COFINS = t.BASE_PIS;
			zerarRegras.forEach((r) => { p[r] = 0; });
			if (Object.keys(p).length || Object.keys(t).length) gravacoes.push({ item: atual.ITEM, p, t });
		});
		if (erros.length) throw new ErroEspelho('invalido', erros.join(' '), { erros });
		if (!gravacoes.length && !Object.keys(cabMudancas).length) return { nota, antes, depois, rotulos, alterados: 0 };
		// Mês (o atual e o novo, se a data de entrada mudou) com SPED Fiscal já gerado: só com a confirmação
		const datas = [dataIso(cab.DATA_SAIDA_ENTRADA), cabMudancas.DATA_SAIDA_ENTRADA].filter(Boolean).sort();
		if (datas.length) {
			await espelho.exigirMesAberto(datas.map((data) => ({ filial: cab.FILIAL, data })), 'corrigir a nota', transaction);
			const gerados = await espelho.spedGerado([cab.FILIAL], datas[0], datas[datas.length - 1]);
			espelho.exigirConfirmacaoSped(gerados, corpo.confirmar_sped === true || corpo.confirmar_sped === 'S', 'corrigir a nota');
		}

		const sets = (obj, prefixo) => Object.keys(obj).map((c) => `${c} = :${prefixo}${c}`).join(', ');
		const valores = (obj, prefixo) => Object.fromEntries(Object.entries(obj).map(([c, v]) => [`${prefixo}${c}`, v]));
		for (const g of gravacoes) {
			if (Object.keys(g.p).length) {
				await executar(`UPDATE ${PRI}.mvto_produtos_espelho SET ${sets(g.p, 'p_')} WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND TIPO = 'F'`,
					{ ...valores(g.p, 'p_'), codigo: cab.CODIGO, item: g.item }, transaction);
			}
			if (Object.keys(g.t).length) {
				await executar(`UPDATE ${PRI}.mvto_tributos_espelho SET ${sets(g.t, 't_')} WHERE CHAVE_MVTO = :codigo AND ITEM = :item AND PROD_SERV = 'P'`,
					{ ...valores(g.t, 't_'), codigo: cab.CODIGO, item: g.item }, transaction);
			}
		}

		// Totais dos impostos que mudaram, pela soma dos itens; o total da nota acompanha a diferença do IPI e da ST
		const totais = { ...cabMudancas };
		if (grupos.size) {
			const expr = [...grupos].flatMap((g) => Object.entries(TOTAIS[g]).map(([c, e]) => `ROUND(COALESCE(${e}, 0), 2) ${c}`));
			const [soma] = await consultar(`SELECT ${expr.join(', ')} FROM ${PRI}.mvto_tributos_espelho t
				LEFT JOIN ${PRI}.mvto_produtos_espelho p ON p.CHAVE_MVTO = t.CHAVE_MVTO AND p.ITEM = t.ITEM AND p.TIPO = 'F' AND t.PROD_SERV = 'P'
				WHERE t.CHAVE_MVTO = :codigo`, { codigo: cab.CODIGO }, transaction);
			Object.entries(soma).forEach(([c, v]) => { if (!igual(cab[c], r2(v))) totais[c] = r2(v); });
			const delta = ['VALOR_IPI', 'VALOR_ICMS_SUB'].reduce((s, c) => s + (totais[c] !== undefined ? totais[c] - n(cab[c]) : 0), 0);
			if (Math.abs(delta) >= 0.005) totais.TOTAL_NF = r2(n(cab.TOTAL_NF) + delta);
		}
		if (Object.keys(totais).length) {
			await executar(`UPDATE ${PRI}.cad_nf_espelho SET ${sets(totais, 'n_')} WHERE CODIGO = :codigo`, { ...valores(totais, 'n_'), codigo: cab.CODIGO }, transaction);
			Object.entries(totais).forEach(([c, v]) => {
				const k = c.toLowerCase();
				const ehValor = !['CHAVE_NFE', 'TRANSACAO', 'DATA_SAIDA_ENTRADA'].includes(c);
				antes[k] = ehValor ? moeda(cab[c]) : texto(c === 'DATA_SAIDA_ENTRADA' && cab[c] instanceof Date ? cab[c].toISOString().slice(0, 10) : cab[c]);
				depois[k] = ehValor ? moeda(v) : texto(v);
				rotulos[k] = ROTULOS_TOTAIS[c];
			});
		}
		return { nota, antes, depois, rotulos, alterados: Object.keys(depois).length };
	});
}

/* ------------------------------------------------------------------ recalcular (382.04) */

const MAX_RECALCULO = 200;
// Totais comparados (coluna de cad_nf_espelho → rótulo)
const TOTAIS_RECALCULO = {
	BASE_ICMS: 'Base do ICMS', VALOR_ICMS: 'Valor do ICMS', BASE_ICMS_SUB: 'Base do ICMS-ST', VALOR_ICMS_SUB: 'Valor do ICMS-ST',
	BASE_IPI: 'Base do IPI', VALOR_IPI: 'Valor do IPI', PIS_DEST: 'PIS', COFINS_DEST: 'COFINS', BASE_FCP: 'Base do FCP',
	VALOR_FCP: 'Valor do FCP', VALOR_DIFAL: 'DIFAL', TOTAL_NF: 'Total da nota',
};
// Colunas dos itens comparadas (produto e linha de tributos)
const ITEM_RECALCULO = {
	colunas: { CFOP: 'CFOP', CST: 'CST do ICMS', ALIQ_ICMS: 'Alíquota do ICMS', CST_IPI: 'CST do IPI', CST_PIS: 'CST do PIS', CST_COFINS: 'CST da COFINS' },
	tributos: { BASE_ICMS: 'Base do ICMS', VALOR_ICMS: 'Valor do ICMS', VALOR_SUBST: 'Valor do ICMS-ST', VALOR_IPI: 'Valor do IPI', VALOR_PIS: 'Valor do PIS', VALOR_COFINS: 'Valor da COFINS' },
};

/** Por que a nota não é recalculada ('' se pode). Como o desktop (UTributos.Recalcular_Nota) + a decisão 9. */
function motivoSemRecalculo(cab) {
	if (ehCancelada(cab)) return 'nota cancelada';
	if (ehPropriaAutorizada(cab)) return 'NF-e própria autorizada: os impostos são os do XML';
	if (['L', 'H'].includes(texto(cab.TIPO_TRANSACAO).toUpperCase())) return 'nota de complemento';
	if (texto(cab.TRIBUT).toUpperCase() === 'N') return 'transação sem tributação';
	return '';
}

const valorComparado = (v) => (typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(texto(v)) ? r2(v) : texto(v));

/** Atual × recalculado de uma nota (totais e itens que mudam). */
async function compararRecalculo(cab, previsto, transaction) {
	const totais = Object.entries(TOTAIS_RECALCULO)
		.filter(([c]) => previsto.cabecalho[c] !== undefined && !igual(r2(cab[c]), r2(previsto.cabecalho[c])))
		.map(([c, rotulo]) => ({ campo: c, rotulo, atual: r2(cab[c]), recalculado: r2(previsto.cabecalho[c]) }));
	const atuais = await consultar(`SELECT p.ITEM, p.CFOP, p.CST, p.ALIQ_ICMS, p.CST_IPI, p.CST_PIS, p.CST_COFINS,
			t.BASE_ICMS, t.VALOR_ICMS, t.VALOR_SUBST, t.VALOR_IPI, t.VALOR_PIS, t.VALOR_COFINS
		FROM ${PRI}.mvto_produtos_espelho p
		LEFT JOIN ${PRI}.mvto_tributos_espelho t ON t.CHAVE_MVTO = p.CHAVE_MVTO AND t.PROD_SERV = 'P' AND t.ITEM = p.ITEM
		WHERE p.CHAVE_MVTO = :codigo AND p.TIPO = 'F'`, { codigo: cab.CODIGO }, transaction);
	const porItem = new Map(atuais.map((a) => [n(a.ITEM), a]));
	const itens = previsto.produtos.map((p) => {
		const a = porItem.get(p.item) || {};
		const mudancas = ['colunas', 'tributos'].flatMap((grupo) => Object.entries(ITEM_RECALCULO[grupo])
			.filter(([c]) => p[grupo][c] !== undefined && !igual(valorComparado(a[c]), valorComparado(p[grupo][c])))
			.map(([c, rotulo]) => ({ campo: c, rotulo, atual: valorComparado(a[c]), recalculado: valorComparado(p[grupo][c]) })));
		return { item: p.item, mudancas };
	}).filter((i) => i.mudancas.length);
	return { totais, itens };
}

/**
 * POST /contabil_espelho_fiscal/recalcular — { codigos, gravar, confirmar_sped }.
 * Sem gravar: atual × recalculado de cada nota. Gravando: regrava itens, tributos e totais pelo serviço único de
 * tributação (services/fiscal/tributacao/nota.js com as tabelas do espelho), uma transação por nota.
 * @returns {{ notas: { codigo, numero, filial, situacao: 'igual'|'diferente'|'recalculada'|'fora'|'erro', motivo?, totais, itens, avisos }[] }}
 */
async function recalcular(req, corpo) {
	const codigos = [...new Set(String(Array.isArray(corpo.codigos) ? corpo.codigos.join(',') : corpo.codigos || '')
		.split(',').map((c) => parseInt(c, 10)).filter((c) => c > 0))];
	if (!codigos.length) throw new ErroEspelho('invalido', 'Escolha ao menos uma nota.');
	if (codigos.length > MAX_RECALCULO) throw new ErroEspelho('invalido', `Escolha no máximo ${MAX_RECALCULO} notas por vez.`);
	const gravar = corpo.gravar === true || corpo.gravar === 'S';
	const cabecalhos = [];
	for (const codigo of codigos) cabecalhos.push((await lerCabecalho(req, codigo)).cab);
	if (gravar) {
		const recalculaveis = cabecalhos.filter((c) => !motivoSemRecalculo(c));
		await espelho.exigirMesAberto(recalculaveis.map((c) => ({ filial: c.FILIAL, data: c.DATA_SAIDA_ENTRADA })), 'recalcular as notas');
		const porFilial = new Map();
		recalculaveis.forEach((c) => porFilial.set(c.FILIAL, [...(porFilial.get(c.FILIAL) || []), c.DATA_SAIDA_ENTRADA].sort()));
		const gerados = (await Promise.all([...porFilial].map(([f, d]) => espelho.spedGerado([f], d[0], d[d.length - 1])))).flat();
		espelho.exigirConfirmacaoSped(gerados, corpo.confirmar_sped === true || corpo.confirmar_sped === 'S', 'recalcular as notas');
	}
	const notas = [];
	for (const cab of cabecalhos) {
		const base = { codigo: n(cab.CODIGO), numero: n(cab.NUMERO_NF), filial: n(cab.FILIAL), data: cab.DATA_SAIDA_ENTRADA };
		const motivo = motivoSemRecalculo(cab);
		if (motivo) {
			notas.push({ ...base, situacao: 'fora', motivo, totais: [], itens: [], avisos: [] });
			continue;
		}
		try {
			notas.push(await principal.transaction(async (transaction) => {
				const { previsto, avisos } = await gravarTributos(cab.CODIGO, { transaction, espelho: true, somenteCalcular: true });
				// No espelho (como no desktop e no que o SPED lê), PIS_DEST e COFINS_DEST são a soma do PIS e da COFINS dos itens;
				// o cabeçalho do serviço de tributação põe ali só os dos serviços
				const somaItens = (c) => r2([...previsto.produtos, ...previsto.servicos].reduce((t, i) => t + n(i.tributos[c]), 0));
				const pisCofins = { PIS_DEST: somaItens('VALOR_PIS'), COFINS_DEST: somaItens('VALOR_COFINS') };
				Object.assign(previsto.cabecalho, pisCofins);
				const comp = await compararRecalculo(cab, previsto, transaction);
				const muda = comp.totais.length || comp.itens.length;
				if (gravar && muda) {
					await gravarTributos(cab.CODIGO, { transaction, espelho: true });
					await executar(`UPDATE ${PRI}.cad_nf_espelho SET PIS_DEST = :PIS_DEST, COFINS_DEST = :COFINS_DEST WHERE CODIGO = :codigo`,
						{ ...pisCofins, codigo: cab.CODIGO }, transaction);
				}
				return { ...base, situacao: !muda ? 'igual' : (gravar ? 'recalculada' : 'diferente'), ...comp, avisos };
			}));
		} catch (erro) {
			if (!(erro instanceof ErroCalculo)) throw erro;
			// problema do cálculo desta nota (regra que falta, cadastro incompleto): as demais seguem
			const detalhes = Array.isArray(erro.detalhes) ? erro.detalhes.map((d) => (typeof d === 'string' ? d : d.mensagem || d.message || '')).filter(Boolean) : [];
			notas.push({ ...base, situacao: 'erro', motivo: detalhes.length ? detalhes.join(' ') : erro.message, totais: [], itens: [], avisos: [] });
		}
	}
	return { gravar, notas };
}

module.exports = {
	corrigir, editavel, lerCabecalho, recalcular, transacoesEntrada, motivoSemRecalculo, compararRecalculo,
	CAMPOS_ITEM, TOTAIS, ehPropriaAutorizada, ehCancelada, MAX_RECALCULO,
};
