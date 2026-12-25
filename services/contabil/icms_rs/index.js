const b = require('../../fiscal/dfe/banco');
const auditoria = require('../../../utils/auditoria');
const filiais = require('../../../utils/filiais_usuario');
const { PRI, lerNotas, transmitidos } = require('./leitura');
const R = require('./regras');
const trava = require('../fechamento_fiscal/trava');

/*
 * Importação e antecipação do ICMS no RS: gravação, sem HTTP (docs/sped_fiscal/regras_uf.md). Um lançamento por nota de
 * entrada e tipo, com os valores de cada item. O SPED Fiscal lê pelo mês do débito, do crédito e do pagamento
 * (services/sped_fiscal/icmsRs.js). Mudança em mês já transmitido é aceita, com o aviso de que o arquivo precisa ser substituído.
 */

const { n, r2, texto, TIPOS, FORMAS, GUIAS } = R;
const LIMITE_NOTAS = 200;
const NAO_ENCONTRADO = 'Lançamento não encontrado ou de empresa não liberada para você.';

/** tipo: 'invalido' (422) | 'nao_encontrado' (404) | 'em_uso' (409). */
class ErroIcmsRs extends Error {
	constructor(tipo, mensagem) {
		super(mensagem);
		this.tipo = tipo;
	}
}
const usuario = (req) => Number(req.userId) || null;
const mesBr = (c) => (c ? `${R.isoData(c).slice(5, 7)}/${R.isoData(c).slice(0, 4)}` : '');
const dataBr = (d) => (d ? R.isoData(d).split('-').reverse().join('/') : '');
const listar = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l[l.length - 1]}` : l[0] || '');

const ROTULOS = {
	TIPO: 'Tipo', NOTA: 'Nota', COMPETENCIA_DEBITO: 'Mês do débito', COMPETENCIA_CREDITO: 'Mês do crédito', TOTAL_DEBITO: 'Débito', TOTAL_CREDITO: 'Crédito', DATA_DESEMBARACO: 'Desembaraço', FORMA_PAGAMENTO: 'Forma de pagamento',
	GUIA_TIPO: 'Tipo da guia', GUIA_NUMERO: 'Número da guia', GUIA_VALOR: 'Valor da guia', GUIA_VENCIMENTO: 'Vencimento da guia', GUIA_PAGAMENTO: 'Pagamento da guia', AUTORIZACAO: 'Autorização da compensação', OBSERVACAO: 'Observação', ITENS: 'Valores dos itens',
};
const moeda = (v) => n(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function resumo(l, itens) {
	return {
		TIPO: TIPOS[l.TIPO], NOTA: String(l.NOTA || ''), COMPETENCIA_DEBITO: mesBr(l.COMPETENCIA_DEBITO), COMPETENCIA_CREDITO: mesBr(l.COMPETENCIA_CREDITO), TOTAL_DEBITO: r2(l.TOTAL_DEBITO), TOTAL_CREDITO: r2(l.TOTAL_CREDITO),
		DATA_DESEMBARACO: dataBr(l.DATA_DESEMBARACO), FORMA_PAGAMENTO: FORMAS[l.FORMA_PAGAMENTO] || '', GUIA_TIPO: GUIAS[l.GUIA_TIPO] || '', GUIA_NUMERO: l.GUIA_NUMERO || '', GUIA_VALOR: l.GUIA_VALOR === null || l.GUIA_VALOR === undefined ? '' : moeda(l.GUIA_VALOR),
		GUIA_VENCIMENTO: dataBr(l.GUIA_VENCIMENTO), GUIA_PAGAMENTO: dataBr(l.GUIA_PAGAMENTO), AUTORIZACAO: l.AUTORIZACAO || '', OBSERVACAO: l.OBSERVACAO || '',
		ITENS: itens.map((i) => `${i.ITEM}: ${n(i.ALIQUOTA_INTERNA) ? `${moeda(i.ALIQUOTA_INTERNA)}%, ` : ''}débito ${moeda(i.VALOR_DEBITO)}, crédito ${moeda(i.VALOR_CREDITO)}`).join(' | '),
	};
}
const registrar = (req, id, antes, depois) => auditoria.registrar(req, { tabela: 'sped_icms_rs', entidade: 'Importação e antecipação do RS', registroId: id, acao: !antes ? 'I' : !depois ? 'E' : 'A', antes, depois, rotulos: ROTULOS });

const somar = (itens, campo) => r2(itens.reduce((s, i) => s + n(i[campo]), 0));

async function gravarItens(id, itens, transaction) {
	await b.executar(`DELETE FROM ${PRI()}.sped_icms_rs_item WHERE ID_LANCAMENTO = :id`, { id }, transaction);
	const colunas = ['ID_LANCAMENTO', 'ITEM', 'PRODUTO', 'BASE', 'ALIQUOTA', 'ICMS', 'ALIQUOTA_INTERNA', 'VALOR_DEBITO', 'VALOR_CREDITO'];
	const valores = {};
	const linhas = itens.map((i, j) => `(${colunas.map((c) => { valores[`${c}_${j}`] = c === 'ID_LANCAMENTO' ? id : i[c]; return `:${c}_${j}`; }).join(', ')})`);
	await b.executar(`INSERT INTO ${PRI()}.sped_icms_rs_item (${colunas.join(', ')}) VALUES ${linhas.join(', ')}`, valores, transaction);
}

/** Os meses que os lançamentos mudam (débito, crédito e pagamento da guia) não podem estar fechados. */
const exigirAberto = (linhas, acao, transaction) => trava.exigirAberto(
	linhas.flatMap((l) => [l.COMPETENCIA_DEBITO, l.COMPETENCIA_CREDITO, l.GUIA_PAGAMENTO].filter(Boolean).map((d) => ({ filial: l.FILIAL, data: R.isoData(d) }))), acao, (m) => new ErroIcmsRs('em_uso', m), transaction,
);

/** Aviso dos meses já transmitidos que o lançamento muda. */
async function avisoTransmitidos(filial, linhas) {
	const meses = new Set(linhas.flatMap((l) => [l.COMPETENCIA_DEBITO, l.COMPETENCIA_CREDITO, l.GUIA_PAGAMENTO]).filter(Boolean).map((d) => R.isoData(d).slice(0, 7)));
	const feitos = [...await transmitidos(filial)].filter((m) => meses.has(m)).sort();
	return feitos.length ? ` O SPED Fiscal de ${listar(feitos.map(mesBr))} já foi transmitido: gere e envie o arquivo substituto.` : '';
}

/* ------------------------------------------------------------------ notas do mês */

async function empresaDoRs(req, filial, transaction) {
	const [e] = filial > 0 && (await filiais.liberada(req, filial)) ? await b.consultar(`SELECT UPPER(TRIM(ESTADO)) uf FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }, transaction) : [];
	if (!e) throw new ErroIcmsRs('nao_encontrado', 'Empresa não encontrada ou não liberada para você.');
	if (e.uf !== 'RS') throw new ErroIcmsRs('invalido', 'A importação e a antecipação desta tela são só para empresas do Rio Grande do Sul.');
}
const lerTipo = (v) => { const t = texto(v).toUpperCase(); if (!TIPOS[t]) throw new ErroIcmsRs('invalido', 'Escolha entre antecipação e importação.'); return t; };
/** A nota serve para o tipo? Antecipação: de outro estado do Brasil. Importação: com CFOP 3 e ICMS. */
const serve = (tipo, nota) => (tipo === 'IMPORTACAO' || !['RS', 'EX', ''].includes(texto(nota.uf))) && R.sugerirItens(tipo, nota.itens).length > 0;

/** Notas de entrada do mês que podem ser lançadas e ainda não foram. q = { filial, tipo, mes: 'AAAA-MM' }. */
async function candidatas(req, q = {}) {
	const tipo = lerTipo(q.tipo);
	const mes = R.lerCompetencia(q.mes);
	if (!mes) throw new ErroIcmsRs('invalido', 'Informe o mês da entrada.');
	await empresaDoRs(req, Number(q.filial));
	const [a, m] = mes.split('-').map(Number);
	const fim = `${mes.slice(0, 8)}${new Date(Date.UTC(a, m, 0)).getUTCDate()}`;
	const notas = (await lerNotas({ filial: Number(q.filial), inicio: mes, fim })).filter((x) => serve(tipo, x));
	const livres = notas.filter((x) => !x.lancados.includes(tipo));
	return {
		lancadas: notas.length - livres.length, total: livres.length,
		data: livres.map((x) => {
			const itens = R.sugerirItens(tipo, x.itens);
			return { nota: x.codigo, numero: x.numero, serie: texto(x.serie), emissao: x.emissao, entrada: x.entrada, participante: x.participante || '', uf: x.uf || '', total: r2(x.total), itens: itens.length, debito: somar(itens, 'VALOR_DEBITO'), desembaraco: tipo === 'IMPORTACAO' ? x.desembaraco : null };
		}),
	};
}

/* ------------------------------------------------------------------ gravação */

function conferirDesembaraco(data, nota) {
	if (!R.dataValida(data)) throw new ErroIcmsRs('invalido', `Informe a data do desembaraço da nota ${nota.numero}.`);
	if (data > nota.entrada) throw new ErroIcmsRs('invalido', `O desembaraço da nota ${nota.numero} (${dataBr(data)}) não pode ser depois da entrada dela (${dataBr(nota.entrada)}).`);
	return data;
}

/** corpo = { tipo, forma_pagamento, notas: [{ nota, data_desembaraco }] }: inclui com os valores sugeridos. */
async function incluir(req, corpo = {}) {
	const tipo = lerTipo(corpo.tipo);
	const importacao = tipo === 'IMPORTACAO';
	const pedidas = new Map((Array.isArray(corpo.notas) ? corpo.notas : []).map((x) => (x && typeof x === 'object' ? x : { nota: x })).filter((x) => Number(x.nota) > 0).map((x) => [Number(x.nota), x]));
	if (!pedidas.size) throw new ErroIcmsRs('invalido', 'Escolha as notas.');
	if (pedidas.size > LIMITE_NOTAS) throw new ErroIcmsRs('invalido', `Inclua até ${LIMITE_NOTAS} notas por vez.`);
	const forma = importacao ? texto(corpo.forma_pagamento).toUpperCase() : null;
	if (importacao && !FORMAS[forma]) throw new ErroIcmsRs('invalido', 'Escolha a forma de pagamento da importação.');
	const gravados = await b.emTransacao(null, async (transaction) => {
		const notas = await lerNotas({ ids: [...pedidas.keys()] }, transaction);
		if (notas.length !== pedidas.size) throw new ErroIcmsRs('nao_encontrado', 'Alguma das notas não foi encontrada, foi cancelada ou não é de entrada.');
		for (const f of new Set(notas.map((x) => x.filial))) await empresaDoRs(req, f, transaction);
		const repetidas = notas.filter((x) => x.lancados.includes(tipo));
		if (repetidas.length) throw new ErroIcmsRs('em_uso', `Já lançada(s) como ${TIPOS[tipo].toLowerCase()}: nota(s) ${listar(repetidas.map((x) => x.numero))}.`);
		const fora = notas.filter((x) => !serve(tipo, x));
		if (fora.length) throw new ErroIcmsRs('invalido', `Sem item para ${TIPOS[tipo].toLowerCase()}: nota(s) ${listar(fora.map((x) => x.numero))}.`);
		const saida = [];
		for (const nota of notas) {
			const itens = R.sugerirItens(tipo, nota.itens);
			const desembaraco = importacao ? conferirDesembaraco(texto(pedidas.get(nota.codigo).data_desembaraco) || nota.desembaraco, nota) : null;
			const c = R.competencias({ tipo, entrada: nota.entrada, desembaraco, forma });
			const linha = {
				FILIAL: nota.filial, TIPO: tipo, ID_NOTA: nota.codigo, COMPETENCIA_DEBITO: c.debito, COMPETENCIA_CREDITO: c.credito, TOTAL_DEBITO: somar(itens, 'VALOR_DEBITO'), TOTAL_CREDITO: somar(itens, 'VALOR_CREDITO'),
				DATA_DESEMBARACO: desembaraco, FORMA_PAGAMENTO: forma, ID_USUARIO: usuario(req), DATA_INCLUSAO: new Date(),
			};
			await exigirAberto([linha], 'incluir a nota', transaction);
			const id = await b.inserir(`INSERT INTO ${PRI()}.sped_icms_rs (${Object.keys(linha).join(', ')}) VALUES (${Object.keys(linha).map((k) => `:${k}`).join(', ')})`, linha, transaction);
			await gravarItens(id, itens, transaction);
			saida.push({ id, linha: { ...linha, NOTA: nota.numero }, itens });
		}
		return saida;
	});
	for (const g of gravados) await registrar(req, g.id, null, resumo(g.linha, g.itens));
	return { codigos: gravados.map((g) => g.id), aviso: await avisoTransmitidos(gravados[0].linha.FILIAL, gravados.map((g) => g.linha)) };
}

async function travar(req, ids, transaction) {
	const linhas = ids.length ? await b.consultar(`SELECT l.*, nf.NUMERO_NF NOTA FROM ${PRI()}.sped_icms_rs l LEFT JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = l.ID_NOTA WHERE l.ID IN (:ids) FOR UPDATE`, { ids }, transaction) : [];
	for (const l of linhas) if (!(await filiais.liberada(req, n(l.FILIAL)))) throw new ErroIcmsRs('nao_encontrado', NAO_ENCONTRADO);
	if (!linhas.length || linhas.length !== ids.length) throw new ErroIcmsRs('nao_encontrado', NAO_ENCONTRADO);
	const itens = await b.consultar(`SELECT * FROM ${PRI()}.sped_icms_rs_item WHERE ID_LANCAMENTO IN (:ids) ORDER BY ITEM`, { ids }, transaction);
	return linhas.map((l) => ({ ...l, itens: itens.filter((i) => n(i.ID_LANCAMENTO) === n(l.ID)) }));
}

const valorInformado = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

/** Valores dos itens informados na tela, conferidos. Na antecipação o débito vazio volta para a conta da alíquota. */
function lerItens(atual, informados) {
	const erros = [];
	const itens = atual.itens.map((i) => {
		const x = (Array.isArray(informados) ? informados : []).find((y) => Number(y.item) === n(i.ITEM));
		if (!x) return i;
		const interna = atual.TIPO === 'ANTECIPACAO' ? valorInformado(x.aliquota_interna) ?? n(i.ALIQUOTA_INTERNA) : null;
		const debito = valorInformado(x.valor_debito) ?? (atual.TIPO === 'ANTECIPACAO' ? R.antecipacao({ base: i.BASE, icms: i.ICMS, interna }) : n(i.ICMS));
		const credito = valorInformado(x.valor_credito) ?? debito;
		if (interna !== null && !(interna > 0 && interna < 100)) erros.push(`Item ${i.ITEM}: alíquota interna inválida.`);
		if (!(debito >= 0) || !(credito >= 0)) erros.push(`Item ${i.ITEM}: o débito e o crédito não podem ser negativos.`);
		else if (r2(credito) > r2(debito)) erros.push(`Item ${i.ITEM}: o crédito não pode passar do débito.`);
		return { ...i, ALIQUOTA_INTERNA: interna, VALOR_DEBITO: r2(debito), VALOR_CREDITO: r2(credito) };
	});
	return { itens, erros };
}

/** Desembaraço, forma de pagamento, guia e autorização da importação. */
function lerImportacao(corpo, erros, entrada) {
	const forma = texto(corpo.forma_pagamento).toUpperCase();
	const novo = { FORMA_PAGAMENTO: forma, DATA_DESEMBARACO: texto(corpo.data_desembaraco), GUIA_TIPO: null, GUIA_NUMERO: null, GUIA_VALOR: null, GUIA_VENCIMENTO: null, GUIA_PAGAMENTO: null, AUTORIZACAO: null };
	if (!FORMAS[forma]) erros.push('Escolha a forma de pagamento.');
	if (!R.dataValida(novo.DATA_DESEMBARACO)) erros.push('Informe a data do desembaraço.');
	else if (novo.DATA_DESEMBARACO > entrada) erros.push(`O desembaraço não pode ser depois da entrada da nota (${dataBr(entrada)}).`);
	if (forma === 'COMPENSACAO_SALDO') {
		novo.AUTORIZACAO = texto(corpo.autorizacao) || null;
		if (novo.AUTORIZACAO && !/^\d{1,15}$/.test(novo.AUTORIZACAO)) erros.push('O número da autorização da compensação tem só algarismos (até 15).');
	}
	const g = corpo.guia || {};
	if (forma === 'PAGAMENTO_FATO_GERADOR' && ['tipo', 'numero', 'valor', 'vencimento', 'pagamento'].some((c) => texto(g[c]))) {
		Object.assign(novo, { GUIA_TIPO: texto(g.tipo).toUpperCase(), GUIA_NUMERO: texto(g.numero), GUIA_VALOR: r2(g.valor), GUIA_VENCIMENTO: texto(g.vencimento), GUIA_PAGAMENTO: texto(g.pagamento) });
		if (!GUIAS[novo.GUIA_TIPO]) erros.push('Escolha o tipo da guia.');
		if (!novo.GUIA_NUMERO || novo.GUIA_NUMERO.length > 60) erros.push('Informe o número da guia (até 60 caracteres).');
		if (!(novo.GUIA_VALOR > 0)) erros.push('Informe o valor da guia.');
		if (!R.dataValida(novo.GUIA_VENCIMENTO)) erros.push('Informe o vencimento da guia.');
		if (!R.dataValida(novo.GUIA_PAGAMENTO)) erros.push('Informe a data de pagamento da guia.');
	}
	return novo;
}

/** Grava os valores dos itens, os meses e os dados da importação. */
async function alterar(req, id, corpo = {}) {
	const r = await b.emTransacao(null, async (transaction) => {
		const [atual] = await travar(req, [Number(id) || 0], transaction);
		const [nota] = await b.consultar(`SELECT DATE_FORMAT(DATA_SAIDA_ENTRADA, '%Y-%m-%d') entrada FROM ${PRI()}.cad_nf_espelho WHERE CODIGO = :id`, { id: atual.ID_NOTA }, transaction);
		if (!nota) throw new ErroIcmsRs('em_uso', 'A nota deste lançamento não existe mais no espelho fiscal. Exclua o lançamento.');
		const { itens, erros } = lerItens(atual, corpo.itens);
		const novo = { TOTAL_DEBITO: somar(itens, 'VALOR_DEBITO'), TOTAL_CREDITO: somar(itens, 'VALOR_CREDITO'), OBSERVACAO: texto(corpo.observacao).slice(0, 255) || null };
		if (atual.TIPO === 'IMPORTACAO') Object.assign(novo, lerImportacao(corpo, erros, nota.entrada));
		if (!(novo.TOTAL_DEBITO > 0) && !erros.length) erros.push('O débito total não pode ficar zerado. Se a nota não tem imposto a lançar, exclua o lançamento.');
		if (erros.length) throw new ErroIcmsRs('invalido', erros.join(' '));
		const c = R.competencias({ tipo: atual.TIPO, entrada: nota.entrada, desembaraco: novo.DATA_DESEMBARACO, forma: novo.FORMA_PAGAMENTO });
		const credito = texto(corpo.mes_credito) ? R.lerCompetencia(corpo.mes_credito) : c.credito;
		if (!credito) throw new ErroIcmsRs('invalido', 'Mês do crédito inválido.');
		if (credito < R.competencia(nota.entrada)) throw new ErroIcmsRs('invalido', `O mês do crédito não pode ser antes da entrada da nota (${dataBr(nota.entrada)}).`);
		Object.assign(novo, { COMPETENCIA_DEBITO: c.debito, COMPETENCIA_CREDITO: novo.TOTAL_CREDITO > 0 ? credito : null, ID_USUARIO: usuario(req), DATA_ALTERACAO: new Date() });
		await exigirAberto([atual, { ...atual, ...novo }], 'alterar o lançamento', transaction);
		await b.executar(`UPDATE ${PRI()}.sped_icms_rs SET ${Object.keys(novo).map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...novo, id: atual.ID }, transaction);
		await gravarItens(atual.ID, itens, transaction);
		return { atual, novo: { ...atual, ...novo }, itens };
	});
	await registrar(req, Number(id), resumo(r.atual, r.atual.itens), resumo(r.novo, r.itens));
	return { aviso: await avisoTransmitidos(n(r.atual.FILIAL), [r.atual, r.novo]) };
}

/** Exclui os lançamentos escolhidos, todos ou nenhum. */
async function excluir(req, codigos) {
	const ids = [...new Set((Array.isArray(codigos) ? codigos : [codigos]).map(Number).filter((x) => x > 0))];
	if (!ids.length) throw new ErroIcmsRs('invalido', 'Escolha os lançamentos.');
	const linhas = await b.emTransacao(null, async (transaction) => {
		const l = await travar(req, ids, transaction);
		await exigirAberto(l, 'excluir os lançamentos', transaction);
		await b.executar(`DELETE FROM ${PRI()}.sped_icms_rs WHERE ID IN (:ids)`, { ids }, transaction);
		return l;
	});
	const avisos = new Set();
	for (const f of new Set(linhas.map((l) => n(l.FILIAL)))) avisos.add(await avisoTransmitidos(f, linhas.filter((l) => n(l.FILIAL) === f)));
	for (const l of linhas) await registrar(req, n(l.ID), resumo(l, l.itens), null);
	return { excluidos: linhas.length, aviso: [...avisos].join('') };
}

module.exports = { ErroIcmsRs, NAO_ENCONTRADO, candidatas, incluir, alterar, excluir };
