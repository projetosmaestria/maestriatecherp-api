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
 * exato com até 30 dias de diferença. Valor diferente só com o CPF/CNPJ ou o documento batendo (o vencimento próximo não
 * basta: em 11/2026 um Pix de outro cliente foi sugerido para um título de valor parecido). Pix com o CPF/CNPJ de quem
 * pagou/recebeu e título de outra pessoa: só com o valor exato, e como "Revisar". O CPF/CNPJ da linha é o do Open
 * Finance quando não for o da própria empresa; senão, o primeiro CPF/CNPJ válido citado na descrição. Sem par, se a
 * mesma pessoa tem título(s) baixado(s) até 3 dias da linha somando o valor, a linha avisa que provavelmente já foi
 * baixado (SUGESTAO_MOTIVO sem SUGESTAO_TIPO). Um lançamento/título só é sugerido para uma linha (dois Pix iguais no mesmo
 * dia recebem dois títulos diferentes, ou um fica sem par). Linhas com a sugestão escolhida pelo usuário
 * (SUGESTAO_MANUAL = 'S') não são recalculadas e reservam o que escolheram. A marcação SITUACAO_BANCO = 'P' (Open Finance
 * PENDING) é apenas informativa: não bloqueia o reconhecimento de já conciliados nem o cálculo de sugestões.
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
const digitos = (v) => String(v || '').replace(/\D/g, '');

/** CPF (11) ou CNPJ (14) com os dígitos verificadores certos. */
function documentoValido(doc) {
	const d = digitos(doc);
	if (!/^(\d{11}|\d{14})$/.test(d) || /^(\d)\1+$/.test(d)) return false;
	const dv = (base, pesos) => { const r = pesos.reduce((s, p, i) => s + Number(base[i]) * p, 0) % 11; return r < 2 ? 0 : 11 - r; };
	if (d.length === 11) {
		const p1 = [10, 9, 8, 7, 6, 5, 4, 3, 2];
		const p2 = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2];
		return dv(d, p1) === Number(d[9]) && dv(d, p2) === Number(d[10]);
	}
	const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
	const p2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
	return dv(d, p1) === Number(d[12]) && dv(d, p2) === Number(d[13]);
}

/**
 * CPF/CNPJ de quem pagou ou recebeu: o da linha (Open Finance/OFX) quando válido e não for de uma empresa do próprio
 * sistema; senão, o primeiro CPF/CNPJ válido (com ou sem pontuação) citado na descrição. proprios: Set de dígitos.
 */
function documentoDaLinha(l, proprios = new Set()) {
	const serve = (d) => documentoValido(d) && !proprios.has(d);
	const daLinha = digitos(l.cnpj_cpf);
	if (serve(daLinha)) return daLinha;
	const texto = `${l.descricao || ''} ${l.documento || ''}`;
	const achados = texto.match(/(?<![\d])(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}|\d{3}\.?\d{3}\.?\d{3}-?\d{2})(?![\d])/g) || [];
	return achados.map(digitos).find(serve) || '';
}

const textoDias = (n) => (n === 0 ? 'mesma data' : `${n} ${n === 1 ? 'dia' : 'dias'} de diferença`);

/**
 * Cálculo puro (sem banco). Entradas:
 *   linhas: [{ codigo, tipo: 'C'|'D', data, valor, descricao, documento, cnpj_cpf }]
 *   lancamentos: [{ id, tipo, data, valor, historico }]
 *   titulos: [{ tipo: 'R'|'P', codigo, documento, valor (total devido), vencimento, pessoa, pessoa_doc }]
 *   regras: [{ codigo, descricao, banco, conta, tipo_texto }]
 *   conta: { codigo, banco }; desvinculados: Set('linha|R|titulo'); reservados: { lancamentos: Set, titulos: Set('R|10') }
 *   proprios: Set(CNPJs das empresas do sistema, só dígitos)
 *   baixados: [{ tipo: 'R'|'P', codigo, documento, valor_pago, data_pgto, pessoa, pessoa_doc }] (títulos já baixados perto das datas)
 * Devolve Map(codigo da linha -> { tipo, id, pagar_receb, nivel, diferenca, motivo } | null).
 */
function sugerir({ linhas, lancamentos = [], titulos = [], regras = [], conta = {}, desvinculados = new Set(), reservados = {}, proprios = new Set(), baixados = [] }) {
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
		const docPix = documentoDaLinha(l, proprios);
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
			const doc = digitos(t.pessoa_doc);
			const batePessoa = docPix.length >= 11 && doc === docPix;
			// Pix de uma pessoa e título de outra: só com o valor exato, e para revisar
			const outraPessoa = docPix.length >= 11 && documentoValido(doc) && doc !== docPix;
			let nivel = null;
			if (outraPessoa) {
				if (dif === 0 && (d <= DIAS_TITULO_EXATO_REVISAR || bateDoc)) nivel = 'V';
			} else if (dif === 0 && (d <= DIAS_SUGERIDA || batePessoa || bateDoc)) nivel = 'S';
			else if ((dif === 0 && d <= DIAS_TITULO_EXATO_REVISAR) || batePessoa || bateDoc) nivel = 'V';
			if (!nivel) continue;
			const pontos = (nivel === 'S' ? 1000 : 500) + (batePessoa ? 300 : 0) + (bateDoc ? 200 : 0) - (outraPessoa ? 300 : 0) - d - Math.round(pct * 1000);
			if (!melhorT || pontos > melhorT.pontos || (pontos === melhorT.pontos && t.codigo < melhorT.t.codigo)) melhorT = { pontos, t, d, dif, nivel, bateDoc, batePessoa, outraPessoa };
		}
		if (melhorT) {
			const { t, d, dif, nivel, bateDoc, batePessoa, outraPessoa } = melhorT;
			usadosT.add(`${pr}|${t.codigo}`);
			const razoes = [dif === 0 ? 'mesmo valor' : `diferença de ${(dif / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, `vencimento ${dataBr(t.vencimento)}`];
			if (batePessoa) razoes.push('CPF/CNPJ do Pix');
			if (bateDoc) razoes.push('documento no histórico');
			if (outraPessoa) razoes.push('atenção: o Pix é de outro CPF/CNPJ');
			resultado.set(l.codigo, {
				tipo: 'T', id: Number(t.codigo), pagar_receb: pr, nivel, diferenca: dif / 100,
				motivo: `Título ${t.documento || t.codigo}${t.pessoa ? ` · ${String(t.pessoa).trim().slice(0, 60)}` : ''} · ${razoes.join(' · ')}`.slice(0, 200),
			});
			continue;
		}

		// Sem título em aberto: a mesma pessoa tem título(s) baixado(s) perto da data somando o valor da linha?
		if (docPix.length >= 11) {
			const daPessoa = baixados.filter((t) => t.tipo === pr && digitos(t.pessoa_doc) === docPix && dias(l.data, t.data_pgto) <= DIAS_SUGERIDA);
			const porData = new Map();
			for (const t of daPessoa) {
				if (!porData.has(t.data_pgto)) porData.set(t.data_pgto, []);
				porData.get(t.data_pgto).push(t);
			}
			const grupo = [...porData.entries()].sort((a, c) => dias(l.data, a[0]) - dias(l.data, c[0]))
				.map(([, ts]) => ts).find((ts) => ts.reduce((s, t) => s + cent(t.valor_pago), 0) === valor
					|| ts.some((t) => cent(t.valor_pago) === valor));
			if (grupo) {
				const usados = grupo.some((t) => cent(t.valor_pago) === valor) && grupo.reduce((s, t) => s + cent(t.valor_pago), 0) !== valor
					? [grupo.find((t) => cent(t.valor_pago) === valor)] : grupo;
				const docs = [...new Set(usados.map((t) => t.documento || t.codigo))].join(', ');
				const pessoa = String(usados[0].pessoa || '').trim().slice(0, 60);
				resultado.set(l.codigo, {
					tipo: null, id: null, pagar_receb: null, nivel: null, diferenca: 0,
					motivo: `Provavelmente já baixado: título ${docs}${pessoa ? ` · ${pessoa}` : ''} · ${pr === 'R' ? 'recebido' : 'pago'} em ${dataBr(usados[0].data_pgto)} · mesmo CPF/CNPJ e valor`.slice(0, 200),
				});
				continue;
			}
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
		WHERE CT_MOVTO_ID = :conta AND DATA BETWEEN :inicio AND :fim AND IFNULL(CONCILIADO, 'N') <> 'S' AND IFNULL(IGNORADA, 'N') <> 'S' AND TIPO IN ('C', 'D')`, cond, t);
	let linhas = todas.filter((l) => l.manual !== 'S');
	if (!linhas.length) return { linhas: 0 };
	const reservados = { lancamentos: new Set(), titulos: new Set() };
	todas.filter((l) => l.manual === 'S').forEach((l) => {
		if (l.sug_tipo === 'L') reservados.lancamentos.add(Number(l.sug_id));
		if (l.sug_tipo === 'T') reservados.titulos.add(`${l.sug_pr}|${l.sug_id}`);
	});
	// Lançamentos já vinculados a outra linha (conciliada) não voltam a ser sugeridos
	const vinculados = await b.consultar(`SELECT MV_CONTA_ID AS mv FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CT_MOVTO_ID = :conta AND IFNULL(MV_CONTA_ID, '') <> ''`, cond, t);
	vinculados.forEach((v) => String(v.mv).split(/[;,\s]+/).map(Number).filter((n) => n > 0).forEach((n) => reservados.lancamentos.add(n)));

	// Título já baixado e lançamento já conciliado fora da conciliação bancária (desktop, conciliação de cartões ou
	// marketplace, baixa com conciliação): a linha é ligada a esse lançamento e passa para "Conciliadas"
	const jaConciliadas = await reconhecerJaConciliadas(t, { conta, linhas, inicio, fim, reservados });
	if (jaConciliadas.size) linhas = linhas.filter((l) => !jaConciliadas.has(l.codigo));
	if (!linhas.length) return { linhas: 0, ja_conciliadas: jaConciliadas.size };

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
	const proprios = new Set((await b.consultar(`SELECT CNPJ AS cnpj FROM ${b.PRI()}.empresas`, {}, t).catch(() => []))
		.map((e) => digitos(e.cnpj)).filter((d) => d.length === 14));
	const docs = [...new Set(linhas.map((l) => documentoDaLinha(l, proprios)).filter(Boolean))];
	const semDoc = (col) => `REPLACE(REPLACE(REPLACE(REPLACE(${col}, '.', ''), '/', ''), '-', ''), ' ', '')`;
	const iniB = somaDias(inicio, -DIAS_SUGERIDA);
	const fimB = somaDias(fim, DIAS_SUGERIDA);
	const baixados = !docs.length ? [] : [
		...(temC ? await b.consultar(`SELECT 'R' AS tipo, r.CODIGO AS codigo, TRIM(r.DOCUMENTO) AS documento, r.VALOR_PAGO AS valor_pago,
			DATE_FORMAT(r.DATA_PGTO, '%Y-%m-%d') AS data_pgto, c.NOME AS pessoa, c.CPF AS pessoa_doc
			FROM ${b.FIN()}.ct_receb r INNER JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = r.CLIENTE
			WHERE IFNULL(r.VALOR_PAGO, 0) > 0 AND r.DATA_PGTO BETWEEN :ini AND :fim AND ${semDoc('c.CPF')} IN (:docs) ${condFilial('r.FILIAL')}`, { ini: iniB, fim: fimB, docs }, t) : []),
		...(temD ? await b.consultar(`SELECT 'P' AS tipo, p.CODIGO AS codigo, TRIM(p.DOCUMENTO) AS documento, p.VALOR_PAGO AS valor_pago,
			DATE_FORMAT(p.DATA_PGTO, '%Y-%m-%d') AS data_pgto, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL) AS pessoa, f.CNPJ AS pessoa_doc
			FROM ${b.FIN()}.ct_pagar p INNER JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR
			WHERE IFNULL(p.VALOR_PAGO, 0) > 0 AND p.DATA_PGTO BETWEEN :ini AND :fim AND ${semDoc('f.CNPJ')} IN (:docs) ${condFilial('p.FILIAL')}`, { ini: iniB, fim: fimB, docs }, t) : []),
	];

	const sugestoes = sugerir({ linhas, lancamentos, titulos: [...receber, ...pagar], regras, conta: c, desvinculados, reservados, proprios, baixados });
	for (const [codigo, s] of sugestoes) {
		await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SUGESTAO_TIPO = :tipo, SUGESTAO_ID = :id, SUGESTAO_PAGAR_RECEB = :pr,
			SUGESTAO_NIVEL = :nivel, SUGESTAO_DIFERENCA = :dif, SUGESTAO_MOTIVO = :motivo WHERE CODIGO = :codigo AND SUGESTAO_MANUAL <> 'S'`, {
			codigo, tipo: s ? s.tipo : null, id: s ? s.id : null, pr: s ? s.pagar_receb : null, nivel: s ? s.nivel : null, dif: s ? s.diferenca : null, motivo: s ? s.motivo : null,
		}, t);
	}
	return { linhas: sugestoes.size, sugeridas: [...sugestoes.values()].filter((s) => s && s.nivel === 'S').length, ja_conciliadas: jaConciliadas.size };
}

/**
 * Pares das linhas pendentes com lançamentos da conta que já estão conciliados e não estão ligados a nenhuma linha do
 * extrato: mesma entrada/saída, mesmo valor e até DIAS_SUGERIDA dias da data do movimento ou da data de conciliação
 * (o mais próximo primeiro; cada lançamento serve a uma linha só).
 * Função pura: linhas [{ codigo, tipo, data, valor }], lancamentos [{ id, tipo, data, data_conciliacao?, valor }].
 */
function parearJaConciliadas(linhas, lancamentos) {
	const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) && String(v).slice(0, 10) > '1900-01-01';
	const pares = [];
	for (const l of linhas) {
		for (const mv of lancamentos) {
			if (mv.tipo !== l.tipo || cent(mv.valor) !== cent(l.valor)) continue;
			const dists = [];
			if (dataValida(mv.data)) dists.push(dias(l.data, mv.data));
			if (dataValida(mv.data_conciliacao)) dists.push(dias(l.data, mv.data_conciliacao));
			if (!dists.length) continue;
			const d = Math.min(...dists);
			if (d <= DIAS_SUGERIDA) pares.push({ linha: l.codigo, mv: Number(mv.id), d });
		}
	}
	pares.sort((a, b) => a.d - b.d || a.linha - b.linha || a.mv - b.mv);
	const usadasL = new Set();
	const usadosM = new Set();
	const escolhidos = new Map();
	for (const p of pares) {
		if (usadasL.has(p.linha) || usadosM.has(p.mv)) continue;
		usadasL.add(p.linha); usadosM.add(p.mv);
		escolhidos.set(p.linha, p.mv);
	}
	return escolhidos;
}

const MAX_TITULOS_GRUPO = 4;
const MAX_GRUPOS_CANDIDATOS = 30;

/**
 * Pares das linhas pendentes com GRUPOS de lançamentos já conciliados, somados por título: a baixa de um título com juros
 * gera no desktop um lançamento do título e outro dos juros ("LANÇAMENTO DE JUROS NA BAIXA DO DOCUMENTO"), e o banco
 * credita a soma numa linha só; uma linha também pode juntar vários títulos (ex.: crédito de cobrança com 2 boletos).
 * Grupo = lançamentos ligados ao mesmo título (contas_mvtos) com a mesma data de movimento (lançamento ligado a vários
 * títulos une os grupos). Só entra grupo completo (todos os lançamentos dele conciliados, livres e da mesma natureza) e a
 * até DIAS_SUGERIDA dias da linha. A linha é ligada só quando há UMA combinação de até MAX_TITULOS_GRUPO grupos que soma
 * o valor exato: primeiro com os grupos do mesmo dia da linha (movimento ou conciliação); sem nenhuma, com a janela toda;
 * duas ou mais combinações deixam a linha como está (o usuário escolhe pelo Buscar). Cada grupo serve a uma linha só.
 * Função pura: linhas [{ codigo, tipo, data, valor }], lancamentos [{ id, tipo, data, data_conciliacao?, valor }] (os
 * conciliados livres da janela), vinculos [{ mv, titulo, data }] (todos os lançamentos dos títulos envolvidos, com a data
 * do movimento, inclusive os que não estão em `lancamentos`). Devolve Map(linha → [ids dos lançamentos]).
 */
function parearPorTitulo(linhas, lancamentos, vinculos) {
	const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '').slice(0, 10)) && String(v).slice(0, 10) > '1900-01-01';
	const livres = new Map(lancamentos.map((mv) => [Number(mv.id), mv]));
	// União dos lançamentos pelos títulos (chave título + data do movimento)
	const pai = new Map();
	const raiz = (x) => { let r = x; while (pai.get(r) !== r) r = pai.get(r); pai.set(x, r); return r; };
	const unir = (a, c) => { const ra = raiz(a); const rc = raiz(c); if (ra !== rc) pai.set(ra, rc); };
	for (const v of vinculos) {
		const mv = `m${Number(v.mv)}`;
		const chave = `t${v.titulo}|${String(v.data || '').slice(0, 10)}`;
		[mv, chave].forEach((n) => { if (!pai.has(n)) pai.set(n, n); });
		unir(mv, chave);
	}
	const componentes = new Map();
	for (const n of pai.keys()) {
		if (!n.startsWith('m')) continue;
		const r = raiz(n);
		if (!componentes.has(r)) componentes.set(r, []);
		componentes.get(r).push(Number(n.slice(1)));
	}
	const grupos = [];
	for (const ids of componentes.values()) {
		const mvs = ids.map((id) => livres.get(id));
		if (mvs.some((mv) => !mv)) continue; // grupo incompleto: algum lançamento não está conciliado, livre ou na janela
		const tipo = mvs[0].tipo;
		if (mvs.some((mv) => mv.tipo !== tipo)) continue;
		const total = mvs.reduce((s, mv) => s + cent(mv.valor), 0);
		if (!(total > 0)) continue;
		// Data da conciliação comum a todos os lançamentos do grupo (null se diferem): vários títulos só se juntam no mesmo dia
		const concs = [...new Set(mvs.map((mv) => (dataValida(mv.data_conciliacao) ? String(mv.data_conciliacao).slice(0, 10) : '')))];
		grupos.push({ ids: ids.sort((x, y) => x - y), tipo, total, mvs, conc: concs.length === 1 && concs[0] ? concs[0] : null });
	}
	if (!grupos.length) return new Map();
	const distancia = (g, data) => Math.max(...g.mvs.map((mv) => {
		const d = [];
		if (dataValida(mv.data)) d.push(dias(data, mv.data));
		if (dataValida(mv.data_conciliacao)) d.push(dias(data, mv.data_conciliacao));
		return d.length ? Math.min(...d) : Infinity;
	}));
	/** Até 2 combinações de grupos que somam o alvo (2 = ambíguo), com no mínimo `minimo` grupos. */
	const somas = (cands, alvo, minimo, achadas) => {
		const ordem = [...cands].sort((x, y) => y.total - x.total);
		const busca = (inicio, resto, escolhidos) => {
			if (achadas.length > 1) return;
			if (resto === 0) { if (escolhidos.length >= minimo) achadas.push([...escolhidos]); return; }
			if (escolhidos.length >= MAX_TITULOS_GRUPO) return;
			for (let i = inicio; i < ordem.length; i += 1) {
				if (ordem[i].total > resto) continue;
				escolhidos.push(ordem[i]);
				busca(i + 1, resto - ordem[i].total, escolhidos);
				escolhidos.pop();
				if (achadas.length > 1) return;
			}
		};
		busca(0, alvo, []);
	};
	/**
	 * Combinações para a linha: um título sozinho (baixa + juros) ou vários títulos conciliados no mesmo dia (o lote que o
	 * desktop conciliou junto). Títulos de dias de conciliação diferentes não se juntam: em 12/2026, na base do cliente,
	 * somas por coincidência juntavam títulos de clientes e dias diferentes (ex.: resgate de aplicação = 3 boletos).
	 */
	const combinacoes = (cands, alvo) => {
		const achadas = cands.filter((g) => g.total === alvo).map((g) => [g]);
		const porDia = new Map();
		cands.filter((g) => g.conc).forEach((g) => { if (!porDia.has(g.conc)) porDia.set(g.conc, []); porDia.get(g.conc).push(g); });
		for (const lista of porDia.values()) {
			if (achadas.length > 1) break;
			if (lista.length > 1) somas(lista, alvo, 2, achadas);
		}
		return achadas;
	};
	const usados = new Set();
	const escolhidos = new Map();
	for (const l of [...linhas].sort((x, y) => String(x.data).localeCompare(String(y.data)) || x.codigo - y.codigo)) {
		const alvo = cent(l.valor);
		const cands = grupos.filter((g) => !usados.has(g) && g.tipo === l.tipo && g.total <= alvo)
			.map((g) => ({ g, d: distancia(g, l.data) })).filter((x) => x.d <= DIAS_SUGERIDA)
			.sort((x, y) => x.d - y.d || x.g.ids[0] - y.g.ids[0]).slice(0, MAX_GRUPOS_CANDIDATOS);
		if (!cands.length) continue;
		let achadas = combinacoes(cands.filter((x) => x.d === 0).map((x) => ({ ...x.g, ref: x.g })), alvo);
		if (!achadas.length) achadas = combinacoes(cands.map((x) => ({ ...x.g, ref: x.g })), alvo);
		if (achadas.length !== 1) continue;
		achadas[0].forEach((g) => usados.add(g.ref));
		escolhidos.set(l.codigo, achadas[0].flatMap((g) => g.ids).sort((x, y) => x - y));
	}
	return escolhidos;
}

/**
 * Só o reconhecimento das linhas já conciliadas fora (sem recalcular as sugestões): roda ao carregar a lista do extrato,
 * para a linha passar a "Conciliadas" assim que a conta é aberta. Devolve quantas linhas foram ligadas.
 */
async function reconhecerNoPeriodo(t, { conta, inicio, fim }) {
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TIPO AS tipo, DATE_FORMAT(DATA, '%Y-%m-%d') AS data, ABS(VALOR) AS valor
		FROM ${b.PUB()}.cad_extratobanco_linhas
		WHERE CT_MOVTO_ID = :conta AND DATA BETWEEN :inicio AND :fim AND IFNULL(CONCILIADO, 'N') <> 'S' AND IFNULL(IGNORADA, 'N') <> 'S' AND TIPO IN ('C', 'D')
		  AND SUGESTAO_MANUAL <> 'S'`, { conta, inicio, fim }, t);
	if (!linhas.length) return 0;
	const reservados = { lancamentos: new Set(), titulos: new Set() };
	const vinculados = await b.consultar(`SELECT MV_CONTA_ID AS mv FROM ${b.PUB()}.cad_extratobanco_linhas WHERE CT_MOVTO_ID = :conta AND IFNULL(MV_CONTA_ID, '') <> ''`, { conta }, t);
	vinculados.forEach((v) => String(v.mv).split(/[;,\s]+/).map(Number).filter((n) => n > 0).forEach((n) => reservados.lancamentos.add(n)));
	return (await reconhecerJaConciliadas(t, { conta, linhas, inicio, fim, reservados })).size;
}

// Linha pendente da conta que entra no reprocessamento (inclui linhas marcadas como pendentes no banco pelo Open Finance)
const PENDENTE_DA_CONTA = `CT_MOVTO_ID = :conta AND IFNULL(CONCILIADO, 'N') <> 'S' AND IFNULL(IGNORADA, 'N') <> 'S' AND TIPO IN ('C', 'D')`;

/**
 * Botão "Reprocessar extrato" da tela: a importação e a abertura da conta só procuram os pares no período sincronizado ou
 * filtrado, então linhas importadas antes (ou fora do período da tela) ficavam sem procurar de novo. Aqui vale toda
 * linha pendente da conta, de qualquer data: as sugestões automáticas são limpas e refeitas pelo recalcular (primeiro
 * as linhas cujo lançamento já foi conciliado fora daqui passam a "Conciliadas", depois lançamento, título e regra).
 * Não muda: linhas conciliadas e ignoradas, a sugestão escolhida pelo usuário (SUGESTAO_MANUAL = 'S'), os pares que
 * ele desfez (cad_extratobanco_desvinculados) e as linhas importadas (nada é apagado nem importado de novo).
 * Devolve { pendentes, inicio, fim, ja_conciliadas, sugeridas, revisar, sem_sugestao }.
 */
async function reprocessar(t, { conta, filiais = null }) {
	const [p] = await b.consultar(`SELECT COUNT(*) AS qtd, DATE_FORMAT(MIN(DATA), '%Y-%m-%d') AS inicio, DATE_FORMAT(MAX(DATA), '%Y-%m-%d') AS fim
		FROM ${b.PUB()}.cad_extratobanco_linhas WHERE ${PENDENTE_DA_CONTA}`, { conta }, t);
	const pendentes = Number(p && p.qtd) || 0;
	const vazio = { pendentes, inicio: (p && p.inicio) || null, fim: (p && p.fim) || null, ja_conciliadas: 0, sugeridas: 0, revisar: 0, sem_sugestao: 0 };
	if (!pendentes || !p.inicio || !p.fim) return vazio;
	await b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET SUGESTAO_TIPO = NULL, SUGESTAO_ID = NULL, SUGESTAO_PAGAR_RECEB = NULL,
		SUGESTAO_NIVEL = NULL, SUGESTAO_DIFERENCA = NULL, SUGESTAO_MOTIVO = NULL WHERE ${PENDENTE_DA_CONTA} AND SUGESTAO_MANUAL <> 'S'`, { conta }, t);
	const r = await recalcular(t, { conta, inicio: p.inicio, fim: p.fim, filiais });
	const [depois] = await b.consultar(`SELECT SUM(SUGESTAO_NIVEL = 'S') AS sugeridas, SUM(SUGESTAO_NIVEL = 'V') AS revisar, SUM(SUGESTAO_TIPO IS NULL) AS sem_sugestao
		FROM ${b.PUB()}.cad_extratobanco_linhas WHERE ${PENDENTE_DA_CONTA} AND SUGESTAO_MANUAL <> 'S'`, { conta }, t);
	return {
		...vazio, ja_conciliadas: Number(r.ja_conciliadas) || 0,
		sugeridas: Number(depois && depois.sugeridas) || 0, revisar: Number(depois && depois.revisar) || 0, sem_sugestao: Number(depois && depois.sem_sugestao) || 0,
	};
}

/** Liga as linhas pendentes aos lançamentos já conciliados (ação J); não mexe no lançamento nem no saldo conciliado. */
async function reconhecerJaConciliadas(t, { conta, linhas, inicio, fim, reservados }) {
	const lancamentos = (await b.consultar(`SELECT CODIGO AS id, CREDITO_DEBITO AS tipo, DATE_FORMAT(DATA_MVTO, '%Y-%m-%d') AS data,
		DATE_FORMAT(DATA_CONCILIACAO, '%Y-%m-%d') AS data_conciliacao, VALOR AS valor
		FROM ${b.FIN()}.mv_conta WHERE CONTA = :conta AND CONCILIADO = 'S'
		  AND (DATA_MVTO BETWEEN :ini AND :fim OR (DATA_CONCILIACAO > '1900-01-01' AND DATA_CONCILIACAO BETWEEN :ini AND :fim))`,
	{ conta, ini: somaDias(inicio, -DIAS_SUGERIDA), fim: somaDias(fim, DIAS_SUGERIDA) }, t)).filter((mv) => !reservados.lancamentos.has(Number(mv.id)));
	if (!lancamentos.length) return new Map();
	const pares = parearJaConciliadas(linhas, lancamentos);
	const hora = `${b.agora().data} ${b.agora().hora}`;
	const ligar = (linha, mv) => b.executar(`UPDATE ${b.PUB()}.cad_extratobanco_linhas SET CONCILIADO = 'S', MV_CONTA_ID = :mv, CONCILIACAO_ACAO = 'J', CONCILIACAO_USUARIO = NULL,
			CONCILIACAO_EM = :hora, SUGESTAO_TIPO = NULL, SUGESTAO_ID = NULL, SUGESTAO_PAGAR_RECEB = NULL, SUGESTAO_NIVEL = NULL, SUGESTAO_DIFERENCA = NULL, SUGESTAO_MOTIVO = NULL
			WHERE CODIGO = :linha AND IFNULL(CONCILIADO, 'N') <> 'S' AND SUGESTAO_MANUAL <> 'S'`, { mv: String(mv), hora, linha }, t);
	for (const [linha, mv] of pares) {
		await ligar(linha, mv);
		reservados.lancamentos.add(mv);
	}
	// Linhas que sobraram: lançamentos somados por título (baixa + juros) e linhas com vários títulos
	const restantes = linhas.filter((l) => !pares.has(l.codigo));
	const livres = lancamentos.filter((mv) => !reservados.lancamentos.has(Number(mv.id)));
	if (!restantes.length || !livres.length) return pares;
	const vinculos = await b.consultar(`SELECT y.MVTO_CONTA AS mv, CONCAT(y.PAGAR_RECEB, y.CT_PAGAR_RECEB) AS titulo, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') AS data
		FROM ${b.FIN()}.contas_mvtos x
		INNER JOIN ${b.FIN()}.contas_mvtos y ON y.PAGAR_RECEB = x.PAGAR_RECEB AND y.CT_PAGAR_RECEB = x.CT_PAGAR_RECEB
		INNER JOIN ${b.FIN()}.mv_conta m ON m.CODIGO = y.MVTO_CONTA AND m.CONTA = :conta
		WHERE x.MVTO_CONTA IN (:ids)`, { conta, ids: livres.map((mv) => Number(mv.id)) }, t);
	const grupos = parearPorTitulo(restantes, livres, vinculos);
	for (const [linha, ids] of grupos) {
		await ligar(linha, ids.join('; '));
		ids.forEach((id) => reservados.lancamentos.add(id));
		pares.set(linha, ids.join('; '));
	}
	return pares;
}

module.exports = { sugerir, documentoDaLinha, documentoValido, recalcular, reprocessar, lerRegras, parearJaConciliadas, parearPorTitulo, reconhecerNoPeriodo, somaDias, DIAS_SUGERIDA, PERCENTUAL_REVISAR, digitosConta };
