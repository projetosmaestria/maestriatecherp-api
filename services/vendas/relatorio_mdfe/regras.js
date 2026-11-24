const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { texto, inteiro, dataIso, r2 } = require('../../../utils/valores');
const t = require('./tabelas');

/*
 * Regras puras do Relatório MDF-e (u_relatoriosMDFe.pas e relatorioMdfe.fr3 do desktop): filtros, condições da
 * consulta, a chave e o rótulo de cada agrupamento, os dias até o encerramento, os totais por grupo e a descrição dos
 * filtros. Diferenças de propósito em relação ao desktop:
 *   - o MDF-e com mais de um condutor aparece uma vez só (o desktop repetia a linha e somava a carga e o peso de novo);
 *     no agrupamento por motorista vale o primeiro condutor informado;
 *   - os dias contam da emissão até o encerramento e ficam em branco sem encerramento (o desktop fazia transmissão
 *     menos encerramento, dando números negativos, e mostrava 0000-00-00 no encerramento vazio);
 *   - a semana é a de segunda a domingo de cada ano, em ordem de data (o desktop ordenava pelo número da semana,
 *     misturando anos e em ordem decrescente);
 *   - "Todas" as empresas são só as liberadas ao usuário (o desktop ignorava a liberação de filial nessa opção).
 */

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const br = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const escolha = (v, opcoes, padrao) => (Object.prototype.hasOwnProperty.call(opcoes, texto(v)) ? texto(v) : padrao);
const somaDias = (iso, dias) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + dias); return d.toISOString().slice(0, 10); };
const diferencaDias = (de, ate) => Math.round((new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000);

/** Primeiro condutor do MDF-e (o nome gravado no MDF-e ou, sem ele, o do cadastro do vendedor pelo CPF). */
const CONDUTOR = (pri, pub) => `(SELECT COALESCE(NULLIF(TRIM(c.nome), ''), TRIM(v.NOME)) FROM ${pri}.cad_mdfe_condutor c
	LEFT JOIN ${pub}.cad_vend v ON v.CPF = c.cpfcnpj AND c.cpfcnpj <> '' WHERE c.codigo_mdfe = a.codigo ORDER BY c.codigo LIMIT 1)`;

/** Filtros normalizados. Período obrigatório (como no desktop) e de até MAXIMO_DIAS dias. */
function normalizarFiltros(q = {}) {
	const situacoes = q.situacoes === undefined ? t.SITUACOES_PADRAO : texto(q.situacoes).split(',').map(texto).filter((s) => t.SITUACOES[s]);
	const f = {
		empresa: inteiro(q.empresa),
		de: dataIso(q.de),
		ate: dataIso(q.ate),
		situacoes: [...new Set(situacoes)],
		agrupar: escolha(q.agrupar, t.AGRUPAMENTOS, 'nenhum'),
		periodicidade: escolha(q.periodicidade, t.PERIODICIDADES, 'diario'),
		texto: texto(q.texto).slice(0, 60),
	};
	const problemas = [];
	if (!f.de || !f.ate) problemas.push('Informe a data inicial e a final da emissão.');
	else if (f.de > f.ate) problemas.push('A data inicial é depois da data final.');
	else if (diferencaDias(f.de, f.ate) > t.MAXIMO_DIAS) problemas.push(`Escolha um período de até ${t.MAXIMO_DIAS} dias.`);
	if (!f.situacoes.length) problemas.push('Marque ao menos uma situação do MDF-e.');
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return f;
}

/**
 * WHERE da consulta (alias a = cad_mdfe). filiais = condição das empresas liberadas ao usuário (' AND a.filial IN (...)').
 * Busca: só números até 9 dígitos = número do MDF-e; 10 ou mais = parte da chave; com letras = placa ou condutor.
 */
function condicoes(f, { pri, filiais = '' }) {
	const sql = ['a.codigo > 0', 'a.data_emissao BETWEEN :de AND :ate', 'a.situacao_mdfe IN (:situacoes)'];
	const params = { de: f.de, ate: f.ate, situacoes: f.situacoes };
	if (f.empresa) { sql.push('a.filial = :empresa'); params.empresa = f.empresa; }
	const busca = f.texto.replace(/[^0-9A-Za-zÀ-ÿ ]/g, '').trim();
	const semEspaco = busca.replace(/\s+/g, '').toUpperCase();
	if (/^\d{1,9}$/.test(semEspaco)) {
		sql.push('a.numero_mdfe = :numero');
		params.numero = Number(semEspaco);
	} else if (/^\d{10,44}$/.test(semEspaco)) {
		sql.push('a.chave_mdfe LIKE :chave');
		params.chave = `%${semEspaco}%`;
	} else if (busca) {
		sql.push(`(REPLACE(a.veiculo_placa, '-', '') LIKE :placa OR REPLACE(a.reboque_placa, '-', '') LIKE :placa
			OR EXISTS (SELECT 1 FROM ${pri}.cad_mdfe_condutor cb WHERE cb.codigo_mdfe = a.codigo AND cb.nome LIKE :nome))`);
		params.placa = `%${semEspaco}%`;
		params.nome = `%${busca.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
	}
	return { sql: sql.join(' AND ') + filiais, params };
}

/** Chave SQL do grupo e a ordem do relatório (o GroupHeader e o ORDER BY do desktop). */
function agrupamento(f, { pri, pub }) {
	if (f.agrupar === 'motorista') return { chave: `COALESCE(${CONDUTOR(pri, pub)}, '')`, ordem: 'grupo, a.data_emissao, a.numero_mdfe, a.codigo' };
	if (f.agrupar === 'veiculo') return { chave: "UPPER(REPLACE(TRIM(a.veiculo_placa), '-', ''))", ordem: 'grupo, a.data_emissao, a.numero_mdfe, a.codigo' };
	if (f.agrupar === 'periodo') {
		const chave = {
			diario: "DATE_FORMAT(a.data_emissao, '%Y-%m-%d')",
			semanal: "DATE_FORMAT(DATE_SUB(a.data_emissao, INTERVAL WEEKDAY(a.data_emissao) DAY), '%Y-%m-%d')",
			mensal: "DATE_FORMAT(a.data_emissao, '%Y-%m')",
		}[f.periodicidade];
		return { chave, ordem: 'grupo, a.data_emissao, a.numero_mdfe, a.codigo' };
	}
	return { chave: "''", ordem: 'a.codigo' };
}

/** Rótulo do grupo, como o CAB_GRUPO do desktop. */
function rotuloGrupo(f, chave) {
	if (f.agrupar === 'motorista') return `Condutor: ${chave || '(sem condutor informado)'}`;
	if (f.agrupar === 'veiculo') return `Veículo: ${chave || '(sem placa)'}`;
	if (f.agrupar === 'periodo') {
		if (f.periodicidade === 'semanal') return `Semana de ${br(chave)} a ${br(somaDias(chave, 6))}`;
		if (f.periodicidade === 'mensal') return `Mês: ${chave.split('-').reverse().join('/')}`;
		return `Data de emissão: ${br(chave)}`;
	}
	return '';
}

/** Dias da emissão até o encerramento; null sem encerramento. */
const diasAteEncerramento = (emissao, encerramento) => (emissao && encerramento ? diferencaDias(emissao, encerramento) : null);

/** Grupos com a quantidade, a carga e o peso (o rodapé do grupo) e o total geral. linhas na ordem da consulta. */
function totalizar(linhas, f) {
	const grupos = new Map();
	const geral = { quantidade: 0, carga: 0, peso: 0 };
	const somar = (alvo, l) => {
		alvo.quantidade += 1;
		alvo.carga = r2(alvo.carga + l.valor_carga);
		alvo.peso = Math.round((alvo.peso + l.peso_bruto) * 10000) / 10000;
	};
	for (const l of linhas) {
		if (!grupos.has(l.grupo)) grupos.set(l.grupo, { chave: l.grupo, rotulo: rotuloGrupo(f, l.grupo), quantidade: 0, carga: 0, peso: 0 });
		somar(grupos.get(l.grupo), l);
		somar(geral, l);
	}
	return { grupos: f.agrupar === 'nenhum' ? [] : [...grupos.values()], geral };
}

/** Texto dos filtros para o cabeçalho do relatório (o [FILTRO] do desktop, com os nomes das situações). */
function descricaoFiltros(f, nomes = {}) {
	const partes = [`Emissão: ${br(f.de)} a ${br(f.ate)}`, `Empresa: ${f.empresa ? nomes.empresa || f.empresa : 'todas'}`];
	const todas = Object.keys(t.SITUACOES).every((s) => f.situacoes.includes(s));
	partes.push(`Situação: ${todas ? 'todas' : f.situacoes.map((s) => t.SITUACOES[s]).join(', ')}`);
	if (f.agrupar !== 'nenhum') partes.push(`Agrupado por ${t.AGRUPAMENTOS[f.agrupar].toLowerCase()}${f.agrupar === 'periodo' ? ` (${t.PERIODICIDADES[f.periodicidade].toLowerCase()})` : ''}`);
	if (f.texto) partes.push(`Busca: "${f.texto}"`);
	return partes.join(' · ');
}

/** Série e número do documento pela chave de acesso (NF-e e CT-e: série nas posições 23-25, número nas 26-34). */
function documentoDaChave(chave) {
	const c = texto(chave).replace(/\D/g, '');
	if (c.length !== 44) return { serie: '', numero: '' };
	return { serie: String(Number(c.slice(22, 25))), numero: String(Number(c.slice(25, 34))) };
}

module.exports = { erro, CONDUTOR, normalizarFiltros, condicoes, agrupamento, rotuloGrupo, diasAteEncerramento, totalizar, descricaoFiltros, documentoDaChave };
