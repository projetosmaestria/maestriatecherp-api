const dias = require('../../financeiro/remessa_pagamento/dias_uteis');

/*
 * Área do contador (docs/contador/01_decisoes.md, etapa 2): regras puras, sem banco. Situação de cada item do mês e os
 * prazos. Só entra prazo com data certa: os federais, definidos em lei, e os do ICMS que a empresa informou em Parâmetros
 * da empresa. O do SPED Fiscal muda conforme o estado e aparece sem data.
 */

const SITUACOES = { OK: 'Em dia', PENDENTE: 'Pendente', ATENCAO: 'Atenção', ANDAMENTO: 'Em andamento', NEUTRO: 'Sem pendência' };
const NOMES_MODELO = require('../../vendas/exportacao_lote/tabelas').NOMES_MODELO;

const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const p2 = (v) => String(v).padStart(2, '0');
const br = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
const plural = (q, um, varios) => `${q.toLocaleString('pt-BR')} ${q === 1 ? um : varios}`;
const mesValido = (v) => /^(19|20)\d{2}-(0[1-9]|1[0-2])$/.test(String(v || ''));
const ehSimples = (regime) => ['S', 'SE'].includes(String(regime || '').trim().toUpperCase());

/** Mês 'AAAA-MM' deslocado. */
function somarMeses(mes, q) {
	const k = n(mes.slice(0, 4)) * 12 + n(mes.slice(5, 7)) - 1 + q;
	return `${Math.floor(k / 12)}-${p2((k % 12) + 1)}`;
}
const ultimoDia = (mes) => `${mes}-${p2(new Date(Date.UTC(n(mes.slice(0, 4)), n(mes.slice(5, 7)), 0)).getUTCDate())}`;

function deslocar(data, passo) {
	const d = new Date(`${data}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + passo);
	return d.toISOString().slice(0, 10);
}
/** Dia útil anterior, se a data não for útil. */
function diaUtilAnterior(data) {
	let d = data;
	while (!dias.ehDiaUtil(d)) d = deslocar(d, -1);
	return d;
}
/** Enésimo dia útil do mês (feriados nacionais e Carnaval, como na agenda tributária da Receita). */
function diaUtilDoMes(mes, ordem) {
	let d = `${mes}-01`;
	for (let q = 0; ; d = deslocar(d, 1)) if (dias.ehDiaUtil(d) && ++q === ordem) return d;
}
/** Dia fixo do mês, ou o último quando o mês é mais curto (como o vencimento do E116). */
function diaDoMes(mes, dia) {
	const ultimo = ultimoDia(mes);
	return dia > n(ultimo.slice(8)) ? ultimo : `${mes}-${p2(dia)}`;
}

/** Situação de um prazo: dias que faltam (negativo = passou). */
function comPrazo(prazo, hoje) {
	if (!prazo.data) return { ...prazo, data: null, faltam: null };
	return { ...prazo, faltam: Math.round((Date.parse(`${prazo.data}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000) };
}

/**
 * Prazos do mês, os com data primeiro. simples: empresa do Simples Nacional; temPisCofins: o mês ainda tem PIS/COFINS;
 * vencimentos: { icms, st, difal } = dia do mês seguinte informado pela empresa (nulo = não informado); feito: { sped_contribuicoes, sped_fiscal }.
 */
function prazos({ mes, hoje, simples, temPisCofins, vencimentos = {}, feito = {} }) {
	const seguinte = somarMeses(mes, 1);
	const lista = [];
	if (simples) lista.push({ chave: 'das', titulo: 'DAS do Simples Nacional', data: dias.proximoDiaUtil(`${seguinte}-20`), detalhe: 'Dia 20 do mês seguinte ou o próximo dia útil' });
	const icms = [['icms', 'ICMS próprio'], ['st', 'ICMS ST'], ['difal', 'DIFAL e FCP']];
	for (const [chave, titulo] of icms) {
		const dia = n(vencimentos[chave]);
		if (dia) lista.push({ chave, titulo, data: diaDoMes(seguinte, dia), detalhe: `Dia ${dia}, informado nos parâmetros da empresa. Se não for dia útil, confira a regra do estado` });
		else if (chave === 'icms' && !simples) lista.push({ chave, titulo, data: null, sem_parametro: true, detalhe: 'Informe o dia em Empresas > Parâmetros da empresa > Regras das telas > Contábil: SPED Fiscal' });
	}
	if (!simples && temPisCofins) {
		lista.push({ chave: 'pis_cofins', titulo: 'PIS e COFINS', data: diaUtilAnterior(`${seguinte}-25`), detalhe: 'Dia 25 do mês seguinte ou o dia útil anterior' });
		lista.push({ chave: 'sped_contribuicoes', titulo: 'Entrega do SPED PIS/COFINS', data: diaUtilDoMes(somarMeses(mes, 2), 10), feito: !!feito.sped_contribuicoes, detalhe: '10º dia útil do segundo mês seguinte' });
	}
	lista.push({ chave: 'sped_fiscal', titulo: 'Entrega do SPED Fiscal', data: null, feito: !!feito.sped_fiscal, detalhe: simples ? 'O prazo e a obrigação no Simples Nacional são definidos por cada estado' : 'O prazo é definido por cada estado' });
	return lista.map((p) => comPrazo(p, hoje)).sort((a, b) => (a.data || '9999').localeCompare(b.data || '9999'));
}

const item = (situacao, texto, extra = {}) => ({ situacao, situacao_nome: SITUACOES[situacao], texto, ...extra });

/** Geração que vale no mês: a transmitida, senão a concluída, senão a última. As linhas vêm da mais nova para a mais antiga. */
const geracaoQueVale = (linhas) => ['T', 'C'].map((s) => linhas.find((l) => l.situacao === s)).find(Boolean) || linhas[0] || null;

/** Situação de um SPED no mês. linhas: [{ id, situacao: P|C|E|T, transmitida_em, gerada_em }]. */
function situacaoSped(linhas, { mes, hoje, simples = false }) {
	const g = geracaoQueVale(linhas);
	if (g) {
		const extra = { id: n(g.id) };
		if (g.situacao === 'T') return item('OK', g.transmitida_em ? `Transmitido em ${br(g.transmitida_em)}` : 'Transmitido', extra);
		if (g.situacao === 'C') return item('PENDENTE', `Gerado${g.gerada_em ? ` em ${br(g.gerada_em)}` : ''}, ainda não marcado como transmitido`, extra);
		if (g.situacao === 'P') return item('ANDAMENTO', 'O arquivo está sendo gerado', extra);
		return item('ATENCAO', 'A última geração terminou com erro', extra);
	}
	if (simples) return item('NEUTRO', 'Não gerado. No Simples Nacional, confira se o estado exige', { situacao_nome: 'Não gerado' });
	if (hoje.slice(0, 7) <= mes) return item('NEUTRO', 'O mês ainda não terminou');
	return item('PENDENTE', 'Ainda não gerado');
}

function situacaoCompetencia(linha, { mes, hoje }) {
	if (!linha) return item(hoje.slice(0, 7) <= mes ? 'NEUTRO' : 'PENDENTE', 'Competência não cadastrada');
	return linha.situacao === 'E' ? item('OK', linha.encerrada_em ? `Encerrada em ${br(linha.encerrada_em)}` : 'Encerrada') : item('PENDENTE', 'Aberta');
}
/** Mês fiscal (fiscal_fechamento). Aberto depois de terminado = pendente. */
function situacaoFechamento(linha, { mes, hoje }) {
	if (linha && linha.situacao === 'FECHADO') return item('OK', `Mês fechado em ${br(linha.data)}`);
	return item(hoje.slice(0, 7) <= mes ? 'NEUTRO' : 'PENDENTE', 'Mês aberto: confira e feche');
}

/** Soma as linhas { modelo, classe: AUTORIZADA|CANCELADA|DENEGADA|PENDENTE, quantidade, valor, nao_exportadas } por modelo. */
function resumoDocumentos(linhas, entradas = {}) {
	const modelos = new Map();
	for (const l of linhas) {
		const m = modelos.get(l.modelo) || { modelo: l.modelo, nome: NOMES_MODELO[l.modelo] || l.modelo, autorizadas: 0, valor: 0, canceladas: 0, denegadas: 0, pendentes: 0, nao_exportadas: 0 };
		const q = n(l.quantidade);
		if (l.classe === 'AUTORIZADA') { m.autorizadas += q; m.valor = r2(m.valor + n(l.valor)); m.nao_exportadas += n(l.nao_exportadas); }
		else if (l.classe === 'CANCELADA') m.canceladas += q;
		else if (l.classe === 'DENEGADA') m.denegadas += q;
		else m.pendentes += q;
		modelos.set(l.modelo, m);
	}
	const lista = [...modelos.values()].sort((a, b) => b.autorizadas - a.autorizadas || a.modelo.localeCompare(b.modelo));
	const soma = (c) => r2(lista.reduce((s, m) => s + m[c], 0));
	const totais = { autorizadas: soma('autorizadas'), valor: soma('valor'), canceladas: soma('canceladas'), denegadas: soma('denegadas'), pendentes: soma('pendentes'), nao_exportadas: soma('nao_exportadas') };
	const situacao = totais.pendentes ? item('ATENCAO', `${plural(totais.pendentes, 'documento emitido sem autorização', 'documentos emitidos sem autorização')}`)
		: lista.length ? item('OK', plural(totais.autorizadas, 'documento autorizado', 'documentos autorizados'))
			: item('NEUTRO', 'Nenhum documento emitido no mês');
	return { ...situacao, modelos: lista, totais, entradas: { quantidade: n(entradas.quantidade), valor: r2(entradas.valor) } };
}

module.exports = {
	SITUACOES, mesValido, ehSimples, somarMeses, ultimoDia, diaUtilAnterior, diaUtilDoMes, diaDoMes, prazos, geracaoQueVale, situacaoSped, situacaoCompetencia, situacaoFechamento, resumoDocumentos,
};
