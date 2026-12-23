const { QueryTypes } = require('sequelize');
const principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const { UFS: UF_IBGE } = require('../fiscal/dfe/constantes');
const { arredondar, alfanumerico, algarismos } = require('./formatar');

/*
 * SPED Fiscal: registros do bloco 1 informados na janela "Gerar arquivo" (etapa 4c, entrega 4; docs/sped_fiscal/bloco_1.md).
 * Só leitura.
 *
 *   1100/1105  exportações averbadas no mês (opção `exportacoes`): os dados da declaração são digitados e as notas são
 *              escolhidas entre as de exportação da empresa; um 1105 por nota e produto. O desktop não gera o registro.
 *   1400       valor agregado por município (opção `valoresAgregados`): item da tabela da UF ou produto, município e valor.
 *              O desktop só marca o indicador do 1010, sem gerar o registro.
 * Fora: 1110 (origem da mercadoria de terceiros na exportação indireta), que sai como aviso.
 */

const PRI = bancoEmpresa.banco('principal');
const PUB = bancoEmpresa.banco('publico');
const consultar = (sql, replacements) => principal.query(sql, { replacements, type: QueryTypes.SELECT });
const texto = (v) => String(v ?? '').trim();
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? '').slice(0, 10));
const dataValida = (v) => { const d = new Date(`${v}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
const MESES_NOTAS = 12;
const MAX_NOTAS = 500;

const DOCUMENTOS = [
	{ valor: '2', texto: 'DU-E - declaração única' }, { valor: '0', texto: 'DE - declaração de exportação' }, { valor: '1', texto: 'DSE - declaração simplificada' },
];
const CONHECIMENTOS = Object.entries({
	'01': 'AWB', '02': 'MAWB', '03': 'HAWB', '04': 'COMAT', '06': 'R. expressas', '07': 'Etiq. rexpressas', '08': 'HR. expressas', '09': 'AV7', 10: 'BL', 11: 'MBL', 12: 'HBL',
	13: 'CRT', 14: 'DSIC', 16: 'COMAT BL', 17: 'RWB', 18: 'HRWB', 19: 'TIF/DTA', 20: 'CP2', 91: 'Não IATA', 92: 'MNAO IATA', 93: 'HNAO IATA', 99: 'Outros',
}).map(([valor, t]) => ({ valor, texto: `${valor} - ${t}` })).sort((a, b) => a.valor.localeCompare(b.valor));

/** País do SISCOMEX (3 algarismos): o 2º, o 3º e o 4º dos cinco do código do BACEN (Guia, 1100, campo 12). */
function paisSiscomex(bacen) {
	const t = algarismos(bacen);
	return t && !/^0+$/.test(t) && t.length <= 5 ? t.padStart(5, '0').slice(1, 4) : '';
}

// Função, e não constante: o banco da empresa só é conhecido dentro da requisição
const sqlNotas = () => `FROM ${PRI}.cad_nf_espelho N
	JOIN ${PRI}.series S ON S.CODIGO = N.SERIE AND S.FILIAL = N.FILIAL
	JOIN ${PRI}.transacoes T ON T.FILIAL = N.FILIAL AND T.CODIGO = N.TRANSACAO
	WHERE N.FILIAL = :filial AND T.ENT_SAI = 'S' AND S.ORIGEM = 'P' AND S.GERAR = 'S' AND IFNULL(N.CANCELADA, 'N') <> 'S' AND IFNULL(N.SITUACAO_NFE, '') NOT IN ('C', 'D', 'R')
		AND N.NUMERO_NF > 0 AND (IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) = '01'
			OR (IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) = '55' AND IFNULL(N.SITUACAO_NFE, 'N') <> 'N'))
		AND (N.CFOP LIKE '7%' OR EXISTS (SELECT 1 FROM ${PRI}.mvto_produtos_espelho M WHERE M.CHAVE_MVTO = N.CODIGO AND M.CFOP LIKE '7%'))`;

/** Notas de exportação dos últimos 12 meses até o fim do período, para a escolha na tela. */
async function notasExportacao(filial, dtFin) {
	const linhas = await consultar(`SELECT N.CODIGO, N.NUMERO_NF, S.SERIE, DATE_FORMAT(N.DATA_EMISSAO, '%Y-%m-%d') EMISSAO, N.TOTAL_NF,
			IF(N.CLI_FOR = 'C', (SELECT NOME FROM ${PUB}.cad_clie WHERE CODIGO = N.CODIGO_CLI_FOR), (SELECT RAZAO_SOCIAL FROM ${PUB}.cad_forn WHERE CODIGO = N.CODIGO_CLI_FOR)) CLIENTE,
			IF(N.CLI_FOR = 'C', (SELECT PAIS FROM ${PUB}.cad_clie WHERE CODIGO = N.CODIGO_CLI_FOR), (SELECT PAIS FROM ${PUB}.cad_forn WHERE CODIGO = N.CODIGO_CLI_FOR)) PAIS
		${sqlNotas()} AND N.DATA_SAIDA_ENTRADA > DATE_SUB(:dtFin, INTERVAL ${MESES_NOTAS} MONTH) AND N.DATA_SAIDA_ENTRADA <= :dtFin
		ORDER BY N.DATA_SAIDA_ENTRADA DESC, N.CODIGO DESC LIMIT ${MAX_NOTAS}`, { filial: Number(filial), dtFin });
	return linhas.map((l) => ({ codigo: Number(l.CODIGO), numero: Number(l.NUMERO_NF), serie: texto(l.SERIE), emissao: l.EMISSAO, valor: Number(l.TOTAL_NF) || 0, cliente: texto(l.CLIENTE), pais: paisSiscomex(l.PAIS) }));
}

/** Notas escolhidas, com os produtos de exportação de cada uma. */
async function lerNotas(filial, codigos) {
	if (!codigos.length) return new Map();
	const notas = await consultar(`SELECT N.CODIGO, N.NUMERO_NF, N.CHAVE_NFE, DATE_FORMAT(N.DATA_EMISSAO, '%Y-%m-%d') DATA_EMISSAO, S.SERIE, IFNULL(NULLIF(TRIM(S.MOD_SINTEGRA), ''), S.MODELO) MODELO
		${sqlNotas()} AND N.CODIGO IN (:codigos)`, { filial: Number(filial), codigos });
	const mapa = new Map(notas.map((l) => [Number(l.CODIGO), { ...l, produtos: [] }]));
	const itens = mapa.size ? await consultar(`SELECT M.CHAVE_MVTO, M.PRODUTO, MIN(M.ITEM) ORDEM FROM ${PRI}.mvto_produtos_espelho M JOIN ${PRI}.cad_nf_espelho N ON N.CODIGO = M.CHAVE_MVTO
		WHERE M.CHAVE_MVTO IN (:codigos) AND M.TIPO <> 'ORIGEM' AND M.PRODUTO > 0 AND IFNULL(NULLIF(TRIM(M.CFOP), ''), N.CFOP) LIKE '7%'
		GROUP BY M.CHAVE_MVTO, M.PRODUTO ORDER BY M.CHAVE_MVTO, ORDEM`, { codigos: [...mapa.keys()] }) : [];
	for (const i of itens) mapa.get(Number(i.CHAVE_MVTO)).produtos.push(Number(i.PRODUTO));
	return mapa;
}

/** Uma declaração conferida: { registro, erros }. */
function declaracao(x, { dtFin }) {
	const erros = [];
	const doc = texto(x.documento);
	const data = (chave, rotulo, obrigatoria) => {
		const v = isoData(x[chave]);
		if (!v) { if (obrigatoria) erros.push(`informe ${rotulo}`); return ''; }
		if (!dataValida(v)) erros.push(`${rotulo} não é uma data válida`);
		else if (v > dtFin) erros.push(`${rotulo} é depois do fim do período`);
		return v;
	};
	if (!DOCUMENTOS.some((d) => d.valor === doc)) erros.push('escolha o tipo da declaração');
	const numero = alfanumerico(x.numero);
	if (!numero || numero.length > 14) erros.push('informe o número da declaração, com até 14 caracteres');
	else if (doc === '2' && !/^\d{2}BR\d{10}$/.test(numero)) erros.push('o número da DU-E tem 2 algarismos, BR e mais 10 algarismos');
	if (!['0', '1'].includes(texto(x.natureza))) erros.push('escolha exportação direta ou indireta');
	const comRe = doc === '0';
	const re = comRe ? algarismos(x.numeroRe) : '';
	if (comRe && (!re || re.length > 12)) erros.push('a DE pede o número do registro de exportação (RE), com até 12 algarismos');
	if (!CONHECIMENTOS.some((c) => c.valor === texto(x.tipoConhecimento))) erros.push('escolha o tipo do conhecimento de embarque');
	const conhecimento = texto(x.conhecimento);
	if (conhecimento.length > 18) erros.push('o número do conhecimento de embarque tem no máximo 18 caracteres');
	const pais = algarismos(x.pais);
	if (!/^\d{3}$/.test(pais) || pais === '000') erros.push('informe o país de destino com os 3 algarismos do SISCOMEX');
	else if (pais === '105') erros.push('o país de destino está como Brasil (105)');
	const registro = {
		REG: '1100', IND_DOC: doc, NRO_DE: numero, DT_DE: data('data', 'a data da declaração', true), NAT_EXP: texto(x.natureza), NRO_RE: re, DT_RE: comRe ? data('dataRe', 'a data do registro de exportação', true) : '',
		CHC_EMB: conhecimento, DT_CHC: data('dataConhecimento', 'a data do conhecimento de embarque', false), DT_AVB: data('dataAverbacao', 'a data da averbação', true), TP_CHC: texto(x.tipoConhecimento), PAIS: pais,
	};
	return { registro, erros };
}

/** 1100 e 1105. notasLidas (testes) = Map de lerNotas. */
async function exportacoes(ctx, ref, avisos, bloqueios) {
	const lista = ctx.opcoes.exportacoes || [];
	const saida = [];
	if (!lista.length) return { registros: saida, notas: new Set() };
	const codigosDe = (x) => [...new Set((Array.isArray(x.notas) ? x.notas : []).map(Number).filter((c) => Number.isInteger(c) && c > 0))];
	const notas = ctx.notasExportacao || await lerNotas(ctx.filial, [...new Set(lista.flatMap(codigosDe))]);
	const vistas = new Set();
	const usadas = new Set();
	for (const [i, x] of lista.entries()) {
		const { registro, erros } = declaracao(x, ctx);
		const nome = `${i + 1}ª exportação${registro.NRO_DE ? ` (${registro.NRO_DE})` : ''}`;
		const chave = [registro.IND_DOC, registro.NRO_DE, registro.NRO_RE].join('|');
		if (registro.NRO_DE && vistas.has(chave)) erros.push('a declaração está repetida');
		vistas.add(chave);
		const codigos = codigosDe(x);
		if (!codigos.length) erros.push('escolha ao menos uma nota de exportação');
		const filhos = [];
		for (const codigo of codigos) {
			const nota = notas.get(codigo);
			if (!nota) { erros.push('uma das notas não é mais uma nota de exportação válida da empresa: escolha de novo'); continue; }
			if (nota.DATA_EMISSAO > ctx.dtFin) erros.push(`a nota ${nota.NUMERO_NF} foi emitida depois do fim do período`);
			if (!nota.produtos.length) erros.push(`a nota ${nota.NUMERO_NF} não tem produto com CFOP de exportação`);
			const chaveNfe = algarismos(nota.CHAVE_NFE);
			if (nota.MODELO === '55' && chaveNfe.length !== 44) erros.push(`a nota ${nota.NUMERO_NF} está sem a chave de acesso`);
			usadas.add(codigo);
			for (const produto of nota.produtos) {
				ref.item(`P${produto}`);
				filhos.push({ REG: '1105', COD_MOD: nota.MODELO, SERIE: texto(nota.SERIE).slice(0, 3), NUM_DOC: Number(nota.NUMERO_NF), CHV_NFE: nota.MODELO === '55' ? chaveNfe : '', DT_DOC: nota.DATA_EMISSAO, COD_ITEM: `P${produto}` });
			}
		}
		if (erros.length) { for (const e of erros) bloqueios.push({ reg: '1100', chave: nome, mensagem: `Exportação: ${e}.` }); continue; }
		if (registro.DT_AVB < ctx.dtIni) avisos.push({ reg: '1100', chave: nome, mensagem: 'exportação averbada antes do período: ela é informada no mês da averbação' });
		if (registro.NAT_EXP === '1') avisos.push({ reg: '1100', chave: nome, mensagem: 'exportação indireta: a origem das mercadorias de terceiros (registro 1110) não é gerada e precisa ser completada no validador da Receita' });
		saida.push(registro, ...filhos);
	}
	return { registros: saida, notas: usadas };
}

/** 1400. municipios (testes) = Set dos códigos existentes. */
async function valoresAgregados(ctx, ref, bloqueios) {
	const lista = ctx.opcoes.valoresAgregados || [];
	if (!lista.length) return [];
	const codigos = [...new Set(lista.map((x) => algarismos(x.municipio)).filter((c) => c.length === 7))];
	const existentes = ctx.municipios || new Set(codigos.length ? (await consultar(`SELECT CODIGO_IBGE FROM ${PUB}.municipios WHERE CODIGO_IBGE IN (:codigos)`, { codigos })).map((m) => texto(m.CODIGO_IBGE)) : []);
	const uf = texto(ctx.ufPropria).toUpperCase();
	const vistos = new Set();
	const saida = [];
	for (const [i, x] of lista.entries()) {
		const erros = [];
		const doProduto = x.origem === 'PRODUTO';
		const item = texto(x.item).toUpperCase();
		const mun = algarismos(x.municipio);
		const valor = arredondar(Number(x.valor) || 0, 2);
		if (doProduto ? !/^P?[1-9]\d*$/.test(item) : !item || item.length > 60) erros.push(doProduto ? 'escolha o produto' : 'informe o código do item da tabela do estado');
		if (doProduto && uf === 'SC') erros.push('Santa Catarina não aceita o código do produto, só o da tabela do estado');
		if (!existentes.has(mun)) erros.push('escolha o município');
		else if (UF_IBGE[uf] && mun.slice(0, 2) !== String(UF_IBGE[uf])) erros.push(`o município precisa ser de ${uf}`);
		if (!(valor > 0)) erros.push('informe um valor maior que zero');
		const codigo = doProduto ? `P${item.replace(/^P/, '')}` : item;
		const chave = `${codigo}|${mun}`;
		if (!erros.length && vistos.has(chave)) erros.push('o item já foi informado para o mesmo município');
		vistos.add(chave);
		if (erros.length) { for (const e of erros) bloqueios.push({ reg: '1400', chave: `${i + 1}ª linha${item ? ` (${item})` : ''}`, mensagem: `Valor agregado por município: ${e}.` }); continue; }
		if (doProduto) ref.item(codigo);
		saida.push({ REG: '1400', COD_ITEM_IPM: codigo, MUN: mun, VALOR: valor });
	}
	return saida;
}

module.exports = { exportacoes, valoresAgregados, notasExportacao, lerNotas, paisSiscomex, DOCUMENTOS, CONHECIMENTOS };
