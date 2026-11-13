const b = require('../baixa/banco');
const { digitosConta, codigoBanco } = require('./ofx');

/*
 * Sugestão automática da conciliação bancária, calculada no servidor e gravada na linha do extrato
 * (cad_extratobanco_linhas.SUGESTAO_*). Ordem (decisão aprovada em 03/11/2026):
 *   (a) lançamento já existente na conta (mv_conta não conciliado, mesma entrada/saída, valor exato);
 *   (b) título em aberto da empresa do usuário (valor, documento citado no histórico ou CPF/CNPJ do Pix);
 *   (c) regra de texto ("Textos padrão" do desktop, cad_extratobanco_texto).
 * Tolerâncias fixas: "Sugerida" (S) = valor exato e até 3 dias (ou valor exato com o CPF/CNPJ ou o documento citado);
 * "Revisar" (V) = diferença de até 10% (como a faixa do desktop) com data, documento ou CPF/CNPJ batendo, ou valor
 * exato com até 30 dias de diferença. Um lançamento/título só é sugerido para uma linha (dois Pix iguais no mesmo
 * dia recebem dois títulos diferentes, ou um fica sem par). Linhas com a sugestão escolhida pelo usuário
 * (SUGESTAO_MANUAL = 'S') não são recalculadas e reservam o que escolheram. Transações pendentes no banco
 * (SITUACAO_BANCO = 'P', Open Finance PENDING) não recebem sugestão até serem lançadas.
 */

const DIAS_SUGERIDA = 3;
const DIAS_LANCAMENTO_REVISAR = 10;
const DIAS_TITULO_EXATO_REVISAR = 30;
const PERCENTUAL_REVISAR = 0.10;
const JANELA_TITULOS = 60;

const cent = (v) => Math.round((Number(v) || 0) * 100);
const dias = (a, c) => Math.round(Math.abs(Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(c).slice(0, 10)}T00:00:00Z`)) / 86400000);
const normal = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const dataBr = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '');
const textoDias = (n) => (n === 0 ? 'mesma data' : `${n} ${n === 1 ? 'dia' : 'dias'} de diferença`);

/**
 * Cálculo puro (sem banco). Entradas:
 *   linhas: [{ codigo, tipo: 'C'|'D', data, valor, descricao, documento, cnpj_cpf }]
 *   lancamentos: [{ id, tipo, data, valor, historico }]
 *   titulos: [{ tipo: 'R'|'P', codigo, documento, valor (total devido), vencimento, pessoa, pessoa_doc }]
 *   regras: [{ codigo, descricao, banco, conta, tipo_texto }]
 *   conta: { codigo, banco }; desvinculados: Set('linha|R|titulo'); reservados: { lancamentos: Set, titulos: Set('R|10') }
 * Devolve Map(codigo da linha -> { tipo, id, pagar_receb, nivel, diferenca, motivo } | null).
 */
function sugerir({ linhas, lancamentos = [], titulos = [], regras = [], conta = {}, desvinculados = new Set(), reservados = {} }) {
	const usadosL = new Set(reservados.lancamentos || []);
	const usadosT = new Set(reservados.titulos || []);
	const resultado = new Map();
	const ordem = [...linhas].sort((x, y) => String(x.data).localeCompare(String(y.data)) || x.codigo - y.codigo);
	const bancoConta = codigoBanco(conta.banco);
	const regrasValidas = regras
		.filter((r) => normal(r.descricao).length >= 2)
		.filter((r) => !(Number(r.conta) > 0) || Number(r.conta) === Number(conta.codigo))
		.filter((r) => { const bc = codigoBanco(r.banco); return !bc || bc === '000' || !bancoConta || bc === bancoConta; })
		.sort((x, y) => normal(y.descricao).length - normal(x.descricao).length);

	for (const l of ordem) {
		const valor = cent(l.valor);
		// (a) lançamento da conta
		let melhor = null;
		for (const mv of lancamentos) {
			if (usadosL.has(Number(mv.id)) || mv.tipo !== l.tipo || cent(mv.valor) !== valor) continue;
			const d = dias(l.data, mv.data);
			if (d > DIAS_LANCAMENTO_REVISAR) continue;
			if (!melhor || d < melhor.d) melhor = { d, mv };
		}
		if (melhor) {
			usadosL.add(Number(melhor.mv.id));
			resultado.set(l.codigo, {
				tipo: 'L', id: Number(melhor.mv.id), pagar_receb: null, nivel: melhor.d <= DIAS_SUGERIDA ? 'S' : 'V', diferenca: 0,
				motivo: `Lançamento ${melhor.mv.id} já existente na conta · mesmo valor · ${textoDias(melhor.d)}`,
			});
			continue;
		}

		// (b) título em aberto
		const pr = l.tipo === 'C' ? 'R' : 'P';
		const texto = normal(`${l.descricao} ${l.documento || ''}`);
		const docPix = String(l.cnpj_cpf || '').replace(/\D/g, '');
		let melhorT = null;
		for (const t of titulos) {
			if (t.tipo !== pr || usadosT.has(`${pr}|${t.codigo}`) || desvinculados.has(`${l.codigo}|${pr}|${t.codigo}`)) continue;
			const vt = cent(t.valor);
			if (!(vt > 0)) continue;
			const dif = valor - vt;
			const pct = Math.abs(dif) / vt;
			if (pct > PERCENTUAL_REVISAR) continue;
			const d = dias(l.data, t.vencimento);
			const docT = normal(t.documento);
			const bateDoc = docT.length >= 3 && texto.includes(docT);
			const doc = String(t.pessoa_doc || '').replace(/\D/g, '');
			const batePessoa = docPix.length >= 11 && doc === docPix;
			let nivel = null;
			if (dif === 0 && (d <= DIAS_SUGERIDA || batePessoa || bateDoc)) nivel = 'S';
			else if ((dif === 0 && d <= DIAS_TITULO_EXATO_REVISAR) || d <= DIAS_SUGERIDA || batePessoa || bateDoc) nivel = 'V';
			if (!nivel) continue;
			const pontos = (nivel === 'S' ? 1000 : 500) + (batePessoa ? 300 : 0) + (bateDoc ? 200 : 0) - d - Math.round(pct * 1000);
			if (!melhorT || pontos > melhorT.pontos || (pontos === melhorT.pontos && t.codigo < melhorT.t.codigo)) melhorT = { pontos, t, d, dif, nivel, bateDoc, batePessoa };
		}
		if (melhorT) {
			const { t, d, dif, nivel, bateDoc, batePessoa } = melhorT;
			usadosT.add(`${pr}|${t.codigo}`);
			const razoes = [dif === 0 ? 'mesmo valor' : `diferença de ${(dif / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, `vencimento ${dataBr(t.vencimento)}`];
			if (batePessoa) razoes.push('CPF/CNPJ do Pix');
			if (bateDoc) razoes.push('documento no histórico');
			resultado.set(l.codigo, {
				tipo: 'T', id: Number(t.codigo), pagar_receb: pr, nivel, diferenca: dif / 100,
				motivo: `Título ${t.documento || t.codigo}${t.pessoa ? ` · ${String(t.pessoa).trim().slice(0, 60)}` : ''} · ${razoes.join(' · ')}`.slice(0, 200),
			});
			continue;
		}

		// (c) regra de texto
		const descricao = normal(l.descricao);
		const regra = regrasValidas.find((r) => descricao.includes(normal(r.descricao)));
		if (regra) {
			resultado.set(l.codigo, { tipo: 'R', id: Number(regra.codigo), pagar_receb: null, nivel: 'S', diferenca: 0, motivo: `Regra "${String(regra.descricao).trim()}"`.slice(0, 200) });
			continue;
		}
		resultado.set(l.codigo, null);
	}
	return resultado;
}

const somaDias = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Regras de texto (Textos padrão) com o tipo. */
function lerRegras(t) {
	return b.consultar(`SELECT x.CODIGO AS codigo, CONVERT(x.DESCRICAO USING utf8) AS descricao, TRIM(x.BANCO) AS banco, x.CT_MOVTO_ID AS conta,
		x.TIPO_TEXTO_ID AS tipo_id, tp.TIPO_TEXTO AS tipo_texto, x.CENTRO_CUSTO AS plano, x.LIG_ID_CENTROCUSTO AS centro, CONVERT(x.HISTORICO USING utf8) AS historico,
		x.GERA_CONTAS_A_PAGAR AS gera_pagar, x.FORNECEDOR_ID AS fornecedor, x.FILIAL_ID AS filial, x.TIPO_RECEBIMENTO_ID AS tipo_recebimento
		FROM ${b.PUB()}.cad_extratobanco_texto x LEFT JOIN ${b.PUB()}.cad_extratobanco_tipo tp ON tp.CODIGO = x.TIPO_TEXTO_ID`, {}, t);
}

/**
 * Recalcula e grava as sugestões das linhas pendentes da conta no período (sem escolha manual).
 * filiais: null (todas) ou lista das empresas cujos títulos podem ser sugeridos.
 */
async function recalcular(t, { conta, inicio, fim, filiais = null }) {
	const [c] = await b.consultar(`SELECT CODIGO AS codigo, BANCO AS banco, FILIAL AS filial FROM ${b.FIN()}.ct_mvto WHERE CODIGO = :conta`, { conta }, t);
	if (!c) return { linhas: 0 };
	const cond = { conta, inicio, fim };
	const todas = await b.consultar(`SELECT CODIGO AS codigo, TIPO AS tipo, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, ABS(VALOR) AS valor,
		CONVERT(DESCRICAO USING utf8) AS descricao, NUMERO_DOCUMENTO AS documento, CNPJ_CPF AS cnpj_cpf, SUGESTAO_MANUAL AS manual,
		SUGESTAO_TIPO AS sug_tipo, SUGESTAO_ID AS sug_id, SUGESTAO_PAGAR_RECEB AS sug_pr
		FROM ${b.PUB()}.cad_extratobanco_linhas
		WHERE CT_MOVTO_ID = :conta AND DATA BETWEEN :inicio AND :fim AND IFNULL(CONCILIADO, 'N') <> 'S' AND IFNULL(IGNORADA, 'N') <> 'S' AND TIPO IN ('C', 'D')
		  AND IFNULL(SITUACAO_BANCO, '') <> 'P'`, cond, t);
	const linhas = todas.filter((l) => l.manual !== 'S');
	if (!linhas.length) return { linhas: 0 };
	const reservados = { lancamentos: new Set(), titulos: new Set() };
	todas.filter((l) => l.manual === 'S').forEach((l) => {
		if (l.sug_tipo === 'L') reservados.lancamentos.add(Number(l.sug_id));
		if (l.sug_tipo === 'T') reservados.titulos.add(`${l.sug_pr}|${l.sug_id}`);
	});
	// Lançamentos já vinculados a outra linha (conciliada) não voltam a ser sugeridos
	const vinculados = await b.consultar(`SELECT MV_CONTA_ID AS mv FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CT_MOVTO_ID = :conta AND IFNULL(MV_CONTA_ID, '') <> ''`, cond, t);
	vinculados.forEach((v) => String(v.mv).split(/[;,\s]+/).map(Number).filter((n) => n > 0).forEach((n) => reservados.lancamentos.add(n)));

	const ini = somaDias(inicio, -JANELA_TITULOS);
	const fimJ = somaDias(fim, JANELA_TITULOS);
	const lancamentos = await b.consultar(`SELECT CODIGO AS id, CREDITO_DEBITO AS tipo, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data, VALOR AS valor
		FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND IFNULL(CONCILIADO, 'N') <> 'S' AND DATA_MVTO BETWEEN :ini AND :fim`,
	{ conta, ini: somaDias(inicio, -DIAS_LANCAMENTO_REVISAR), fim: somaDias(fim, DIAS_LANCAMENTO_REVISAR) }, t);
	const condFilial = (col) => (filiais === null ? '' : (filiais.length ? ` AND ${col} IN (${filiais.map(Number).join(',')})` : ' AND 1 = 0'));
	const temC = linhas.some((l) => l.tipo === 'C');
	const temD = linhas.some((l) => l.tipo === 'D');
	const receber = temC ? await b.consultar(`SELECT 'R' AS tipo, r.CODIGO AS codigo, TRIM(r.DOCUMENTO) AS documento,
		(r.VALOR - IFNULL(r.DESCONTO, 0) + IFNULL(r.JUROS, 0) + IFNULL(r.VALOR_MULTA, 0) + IFNULL(r.ACRESCIMO, 0)) AS valor,
		DATE_FORMAT(r.VENCIMENTO, '%Y-%m-%d') AS vencimento, c.NOME AS pessoa, c.CPF AS pessoa_doc
		FROM ${b.FIN()}.ct_receb r LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = r.CLIENTE
		WHERE IFNULL(r.VALOR_PAGO, 0) <= 0 AND (r.DATA_PGTO IS NULL OR r.DATA_PGTO < '1900-01-01') AND IFNULL(r.AGRUP_DESTINO, 0) = 0
		  AND r.VENCIMENTO BETWEEN :ini AND :fim ${condFilial('r.FILIAL')}
		  AND NOT EXISTS (SELECT 1 FROM ${b.FIN()}.contas_cartoes cc WHERE cc.CT_RECEB = r.CODIGO)`, { ini, fim: fimJ }, t) : [];
	const pagar = temD ? await b.consultar(`SELECT 'P' AS tipo, p.CODIGO AS codigo, TRIM(p.DOCUMENTO) AS documento,
		(p.VALOR - IFNULL(p.DESCONTO, 0) + IFNULL(p.JUROS, 0) + IFNULL(p.VALOR_MULTA, 0)) AS valor,
		DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) AS pessoa, f.CNPJ AS pessoa_doc
		FROM ${b.FIN()}.ct_pagar p LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
		WHERE IFNULL(p.VALOR_PAGO, 0) <= 0 AND (p.DATA_PGTO IS NULL OR p.DATA_PGTO < '1900-01-01') AND IFNULL(p.AGRUP_DESTINO, 0) = 0
		  AND p.VENCIMENTO BETWEEN :ini AND :fim ${condFilial('p.FILIAL')}`, { ini, fim: fimJ }, t) : [];
	const desv = await b.consultar(`SELECT d.LINHA_ID AS linha, d.TITULO_ID AS titulo, d.TIPO_TITULO AS tipo FROM ${b.PUB()}.cad_extratobanco_desvinculados d
		WHERE d.LINHA_ID IN (:ids)`, { ids: linhas.map((l) => l.codigo) }, t).catch(() => []);
	const desvinculados = new Set(desv.map((d) => `${d.linha}|${/^r/i.test(d.tipo) ? 'R' : 'P'}|${d.titulo}`));
	const regras = await lerRegras(t);

	const sugestoes = sugerir({ linhas, lancamentos, titulos: [...receber, ...pagar], regras, conta: c, desvinculados, reservados });
	for (const [codigo, s] of sugestoes) {
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SUGESTAO_TIPO = :tipo, SUGESTAO_ID = :id, SUGESTAO_PAGAR_RECEB = :pr,
			SUGESTAO_NIVEL = :nivel, SUGESTAO_DIFERENCA = :dif, SUGESTAO_MOTIVO = :motivo WHERE CODIGO = :codigo AND SUGESTAO_MANUAL <> 'S'`, {
			codigo, tipo: s ? s.tipo : null, id: s ? s.id : null, pr: s ? s.pagar_receb : null, nivel: s ? s.nivel : null, dif: s ? s.diferenca : null, motivo: s ? s.motivo : null,
		}, t);
	}
	return { linhas: sugestoes.size, sugeridas: [...sugestoes.values()].filter((s) => s && s.nivel === 'S').length };
}

module.exports = { sugerir, recalcular, lerRegras, somaDias, DIAS_SUGERIDA, PERCENTUAL_REVISAR, digitosConta };
