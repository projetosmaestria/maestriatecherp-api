const b = require('../dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const { PRI, FIN, exigir } = require('./estrutura');
const regras = require('./regras');
const parametros = require('./parametros');

/*
 * Painel da CBS (decisões 2 a 5): semáforo por empresa (filial liberada ao usuário) com os motivos e os blocos Buscas,
 * Débitos, Créditos, DARF e Pagamentos. Só lê o que as buscas já gravaram (decisão 1).
 *
 *   - Credencial e buscas são da raiz do CNPJ e valem para todas as filiais dela.
 *   - O que não tem filial (documento só da Receita, PCONT, DARF sem título) fica na matriz da raiz (a menor filial) e só
 *     aparece para quem tem todas as filiais da raiz, como nas telas de origem; o filtro do atalho vai sem empresa.
 *   - Cada bloco confere a permissão da tela de origem: sem ela, { bloqueado, mensagem, caminho, codigo } (cadeado).
 *   - Débitos e créditos: o mês atual e os dois anteriores (regras.JANELA_MESES); o saldo devedor é o do período
 *     anterior (o do DARF a pagar). O crédito travado olha até 400 dias para trás.
 *
 * contexto: { req (usuário: filiais liberadas), pode(codigo) → Promise<boolean>, agora? { data, hora, completo } }.
 */

const RAIZ = 'Cadastros > Colaboradores > Busque o Vendedor > Coluna de Ações > Permissões de Acesso > Aba Contábil e Escrita > Escrita Fiscal > Relatórios';
const TELAS = {
	'1052.01': ['1052 - Créditos de CBS/IBS', 'consultar os créditos de CBS/IBS'],
	'1060.01': ['1060 - Débitos de CBS', 'consultar os débitos de CBS'],
	'1063.01': ['1063 - Pagamentos de CBS', 'consultar os pagamentos de CBS'],
	'1064.01': ['1064 - Painel da CBS', 'consultar o painel da CBS'],
};
const caminho = (codigo) => `${RAIZ} > ${TELAS[codigo][0]} > Marcar Consultar (${codigo})`;
const bloqueado = (codigo, extra = '') => ({ bloqueado: true, codigo, mensagem: `Você não tem permissão para ${TELAS[codigo][1]}${extra}.`, caminho: caminho(codigo) });
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const formatarCnpj = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d);
const FMT = "'%Y-%m-%d %H:%i:%s'";

/** Data e hora locais do servidor ({ data: 'AAAA-MM-DD', hora: 'HH:MM', completo }). */
function agoraLocal(d = new Date()) {
	const t = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString();
	return { data: t.slice(0, 10), hora: t.slice(11, 16), completo: `${t.slice(0, 10)} ${t.slice(11, 19)}` };
}

/** Todas as empresas, com a raiz, a matriz da raiz e se o usuário tem a raiz inteira. */
async function empresas(req) {
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(NOME_REDUZ) NOME, TRIM(RAZAO_SOCIAL) RAZAO, CNPJ FROM ${PRI}.empresas ORDER BY FILIAL`);
	const todas = linhas.map((l) => ({ filial: Number(l.FILIAL), nome: l.NOME || l.RAZAO || '', cnpj: soDigitos(l.CNPJ) }))
		.map((e) => ({ ...e, base: e.cnpj.slice(0, 8) })).filter((e) => e.base.length === 8);
	const permitidas = await filiais.permitidas(req);
	const liberada = (f) => permitidas === null || permitidas.includes(f);
	const matriz = new Map();
	const completa = new Map();
	for (const e of todas) {
		if (!matriz.has(e.base)) matriz.set(e.base, e.filial);
		completa.set(e.base, (completa.has(e.base) ? completa.get(e.base) : true) && liberada(e.filial));
	}
	return { todas, liberadas: todas.filter((e) => liberada(e.filial)), matriz, completa };
}

/** Filial a que a linha pertence no painel (sem filial: a matriz, só para quem tem a raiz inteira). Nulo = não aparece. */
function filialDa(linha, emp) {
	if (linha.filial !== null && linha.filial !== undefined) return Number(linha.filial);
	return emp.completa.get(linha.base) ? emp.matriz.get(linha.base) : null;
}

// Buscas da Receita: tabela, filtro e estrutura de cada API
const TABELAS_BUSCA = {
	CREDITOS: ['credito_ibscbs_consulta', "TRIBUTO = 'CBS' AND TIPO = 'API'", 'creditos'],
	DEBITOS: ['debito_cbs_consulta', '1 = 1', 'debitos'],
	PAGAMENTOS: ['cbs_pagamento_consulta', "API = 'PAGAMENTOS'", 'pagamentos'],
	RECOLHIMENTOS: ['cbs_pagamento_consulta', "API = 'RECOLHIMENTOS'", 'pagamentos'],
};

/**
 * Situação das buscas por raiz e API: Map(base → { API: { ultima, dias, usadas, concluidasHoje, abertasHoje,
 * falhasHoje, falhasAutomaticasHoje, falha: { em, mensagem } | null } }). e: estrutura do painel.
 */
async function estadoBuscas(bases, e) {
	const mapa = new Map(bases.map((x) => [x, {}]));
	if (!bases.length) return mapa;
	for (const [api, [tabela, filtro, tela]] of Object.entries(TABELAS_BUSCA)) {
		if (!e[tela]) continue;
		const linhas = await b.consultar(`SELECT CNPJ_BASE base, MAX(IF(SITUACAO = 'CONCLUIDA', ID, NULL)) ultima_id,
				DATE_FORMAT(MAX(IF(SITUACAO = 'CONCLUIDA', CONCLUIDA_EM, NULL)), ${FMT}) ultima, DATEDIFF(NOW(), MAX(IF(SITUACAO = 'CONCLUIDA', CONCLUIDA_EM, NULL))) dias,
				SUM(SOLICITADA_EM >= CURDATE()) usadas, SUM(SOLICITADA_EM >= CURDATE() AND SITUACAO = 'CONCLUIDA') concluidas_hoje,
				SUM(SOLICITADA_EM >= CURDATE() AND SITUACAO IN ('PENDENTE', 'EM_PROCESSAMENTO')) abertas_hoje,
				SUM(SOLICITADA_EM >= CURDATE() AND SITUACAO IN ('ERRO', 'EXPIRADA') AND ORIGEM = 'AUTOMATICA') falhas_automaticas_hoje,
				SUM(SOLICITADA_EM >= CURDATE() AND SITUACAO IN ('ERRO', 'EXPIRADA')) falhas_hoje,
				MAX(IF(SITUACAO IN ('ERRO', 'EXPIRADA'), ID, NULL)) falha_id
			FROM ${PRI}.${tabela} WHERE ${filtro} AND CNPJ_BASE IN (:bases) GROUP BY CNPJ_BASE`, { bases });
		for (const l of linhas) {
			const ultimaId = Number(l.ultima_id) || 0;
			const falhaId = Number(l.falha_id) || 0;
			let falha = null;
			if (falhaId > ultimaId) {
				const [f] = await b.consultar(`SELECT DATE_FORMAT(SOLICITADA_EM, ${FMT}) em, MENSAGEM mensagem FROM ${PRI}.${tabela} WHERE ID = :id`, { id: falhaId });
				if (f) falha = { em: f.em, mensagem: f.mensagem || 'A Receita não concluiu a busca.' };
			}
			mapa.get(l.base)[api] = {
				ultima: l.ultima || null, dias: l.dias === null ? null : Number(l.dias), usadas: Number(l.usadas) || 0, concluidasHoje: Number(l.concluidas_hoje) || 0,
				abertasHoje: Number(l.abertas_hoje) || 0, falhasHoje: Number(l.falhas_hoje) || 0, falhasAutomaticasHoje: Number(l.falhas_automaticas_hoje) || 0, falha,
			};
		}
	}
	return mapa;
}

/** Credencial e busca diária por raiz: Map(base → linha de credito_ibscbs_configuracao). */
async function configuracoes(bases) {
	if (!bases.length) return new Map();
	// Último "Testar credencial" (script_credencial_cbs; sem ele, nulo)
	const teste = await require('../credencial_cbs/estrutura').existe()
		? `DATE_FORMAT(CREDENCIAL_TESTADA_EM, ${FMT}) testada_em, CREDENCIAL_TESTE teste, CREDENCIAL_TESTE_MENSAGEM teste_mensagem`
		: 'NULL testada_em, NULL teste, NULL teste_mensagem';
	const linhas = await b.consultar(`SELECT CNPJ_BASE base, CLIENT_ID IS NOT NULL AND CLIENT_SECRET IS NOT NULL possui, AMBIENTE ambiente, AGENDADO agendado,
			DATEDIFF(NOW(), CREDENCIAL_EM) credencial_dias, DATE_FORMAT(CREDENCIAL_RECUSADA_EM, ${FMT}) recusada_em, CREDENCIAL_RECUSA_MENSAGEM recusa_mensagem, ${teste}
		FROM ${PRI}.credito_ibscbs_configuracao WHERE CNPJ_BASE IN (:bases)`, { bases });
	return new Map(linhas.map((l) => [l.base, l]));
}

/** Bloco Buscas de uma raiz (decisão 4). */
function blocoBuscas(config, estado, agora) {
	const c = config || {};
	const possui = Number(c.possui) === 1;
	const situacao = !possui ? 'SEM_CREDENCIAL' : c.recusada_em ? 'RECUSADA' : 'OK';
	const ambiente = c.ambiente || 'PRODUCAO_RESTRITA';
	const agendado = c.agendado === 'S';
	const apis = Object.entries(regras.APIS).map(([api, def]) => {
		const s = (estado || {})[api] || { ultima: null, dias: null, usadas: 0, concluidasHoje: 0, abertasHoje: 0, falhasHoje: 0, falha: null };
		const restantes = Math.max(0, regras.BUSCAS_POR_DIA - s.usadas);
		const sit = regras.situacaoApi({ ultima: s.ultima ? { dias: s.dias } : null, falha: s.falha });
		return {
			api, rotulo: def.rotulo, ultima_concluida: s.ultima, dias_sem_busca: s.dias, usadas_hoje: s.usadas, restantes_hoje: restantes,
			proxima_automatica: regras.proximaAutomatica({ agora, api, agendado, credencial: situacao, falhouHoje: s.falhasHoje > 0, concluidaHoje: s.concluidasHoje > 0 || s.abertasHoje > 0, restantes }),
			ultima_falha: s.falha, situacao: sit, situacao_rotulo: regras.SITUACOES_API[sit], link: def.link,
		};
	});
	return {
		credencial: {
			situacao, rotulo: regras.CREDENCIAL[situacao], recusada_em: c.recusada_em || null, mensagem: situacao === 'RECUSADA' ? c.recusa_mensagem || '' : '',
			// Último "Testar credencial" (informativo: não muda o semáforo)
			testada_em: c.testada_em || null, teste_resultado: c.teste || null,
			teste: c.teste ? { resultado: c.teste, rotulo: require('../credencial_cbs/regras').RESULTADOS[c.teste], mensagem: c.teste_mensagem || '', em: c.testada_em || null } : null,
		},
		ambiente, ambiente_rotulo: ambiente === 'PRODUCAO' ? 'Produção' : 'Produção restrita (testes da Receita)', agendado,
		credencial_dias: c.credencial_dias === null || c.credencial_dias === undefined ? null : Number(c.credencial_dias), apis,
	};
}

/** Débitos pendentes por situação (janela do painel) e o saldo do período anterior segundo a Receita. */
async function dadosDebitos(bases, jan, periodo) {
	const cat = require('../debito_cbs/catalogo');
	const x = cat.expressoes();
	const [pendentes, saldos] = await Promise.all([
		b.consultar(`SELECT T.base, T.filial, T.situacao, COUNT(*) quantidade FROM (SELECT D.CNPJ_BASE base, D.FILIAL filial, ${x.situacao} situacao, ${x.pendente} pendente
			${cat.origem()} WHERE D.CNPJ_BASE IN (:bases) AND D.EMISSAO BETWEEN :de AND :ate) T WHERE T.pendente = 'S' GROUP BY T.base, T.filial, T.situacao`, { bases, ...jan }),
		b.consultar(`SELECT D.CNPJ_BASE base, D.FILIAL filial, 'T' situacao, SUM(O.SALDO_DEVEDOR) saldo, SUM(O.APURADO) apurado FROM ${PRI}.debito_cbs_oficial O
			JOIN ${PRI}.debito_cbs_documento D ON D.ID = O.DOCUMENTO_ID WHERE D.CNPJ_BASE IN (:bases) AND O.PERIODO = :periodo GROUP BY D.CNPJ_BASE, D.FILIAL`, { bases, periodo: `${periodo}-01` }),
	]);
	return { pendentes, saldos };
}

/** Créditos: a apropriar, apropriado e divergências (janela) e o crédito travado por fornecedor (parâmetro de cada filial). */
async function dadosCreditos(bases, jan, diasPorFilial, hoje) {
	const cat = require('../credito_ibscbs/catalogo');
	const e = await require('../credito_ibscbs/estrutura').estrutura();
	const x = cat.expressoes('CBS', e);
	const from = cat.origem('CBS', e);
	const casos = [...diasPorFilial.entries()].map(([f, d]) => `WHEN ${Number(f)} THEN ${Number(d)}`).join(' ');
	const [totais, divergentes, travados] = await Promise.all([
		b.consultar(`SELECT D.CNPJ_BASE base, D.FILIAL filial, 'T' situacao, SUM(${x.aApropriar}) a_apropriar, SUM(${x.apropriado}) apropriado ${from}
			WHERE D.CNPJ_BASE IN (:bases) AND (D.TIPO = 'AQUISICAO' OR ${x.apurado} <> 0) AND D.EMISSAO BETWEEN :de AND :ate GROUP BY D.CNPJ_BASE, D.FILIAL`, { bases, ...jan }),
		b.consultar(`SELECT T.base, T.filial, T.situacao, COUNT(*) quantidade FROM (SELECT D.CNPJ_BASE base, D.FILIAL filial, ${x.situacao} situacao ${from}
			WHERE D.CNPJ_BASE IN (:bases) AND (D.TIPO = 'AQUISICAO' OR ${x.apurado} <> 0) AND D.EMISSAO BETWEEN :de AND :ate) T WHERE T.situacao IN (:situacoes) GROUP BY T.base, T.filial, T.situacao`,
		{ bases, ...jan, situacoes: regras.CREDITOS_ATENCAO }),
		casos ? b.consultar(`SELECT T.base, T.filial, T.doc, MAX(T.nome) nome, MAX(T.fornecedor) fornecedor, SUM(T.valor) valor, COUNT(*) notas, DATE_FORMAT(MIN(T.emissao), '%Y-%m-%d') desde
			FROM (SELECT D.CNPJ_BASE base, D.FILIAL filial, D.EMITENTE_DOC doc, D.EMITENTE_NOME nome, NF.CODIGO_CLI_FOR fornecedor, ${x.aApropriar} valor, D.EMISSAO emissao, ${x.situacao} situacao
				${from} LEFT JOIN ${PRI}.cad_nf NF ON NF.CODIGO = D.NOTA
				WHERE D.CNPJ_BASE IN (:bases) AND D.FILIAL IS NOT NULL AND D.TIPO = 'AQUISICAO' AND D.EMISSAO >= DATE_SUB(:hoje, INTERVAL 400 DAY)
					AND D.EMISSAO < DATE_SUB(:hoje, INTERVAL (CASE D.FILIAL ${casos} ELSE ${regras.PADROES.dias_credito_travado} END) DAY)) T
			WHERE T.situacao = 'AGUARDANDO_FORNECEDOR' AND T.valor > 0 GROUP BY T.base, T.filial, T.doc ORDER BY valor DESC`, { bases, hoje }) : [],
	]);
	return { totais, divergentes, travados };
}

/** DARFs gerados ainda sem pagamento (como a conferência do DARF: o ligado a um pagamento da Receita fica de fora). */
async function dadosDarf(bases, pagamentos) {
	const ligado = pagamentos ? ` AND NOT EXISTS (SELECT 1 FROM ${PRI}.cbs_pagamento PG WHERE PG.DARF_ID = D.ID)` : '';
	// baixas-somente-leitura: só lê a baixa do título do DARF
	return b.consultar(`SELECT D.ID id, D.CNPJ_BASE base, D.FILIAL filial, D.TIPO tipo, D.SITUACAO situacao, D.AMBIENTE ambiente, DATE_FORMAT(D.PERIODO, '%Y-%m') periodo,
			DATE_FORMAT(D.VENCIMENTO, '%Y-%m-%d') vencimento, D.VALOR_TOTAL total, IF(P.DATA_PGTO IS NULL OR P.DATA_PGTO = '0000-00-00', NULL, DATE_FORMAT(P.DATA_PGTO, '%Y-%m-%d')) titulo_pago_em
		FROM ${PRI}.cbs_darf D LEFT JOIN ${FIN}.ct_pagar P ON P.CODIGO = D.PAGAR_ID WHERE D.CNPJ_BASE IN (:bases) AND D.SITUACAO IN ('GERADO', 'VENCIDO')${ligado} ORDER BY D.VENCIMENTO, D.ID`, { bases });
}

/** Pagamentos pendentes por situação. */
const dadosPagamentos = (bases) => b.consultar(`SELECT CNPJ_BASE base, FILIAL filial, SITUACAO situacao, COUNT(*) quantidade, SUM(TOTAL) total FROM ${PRI}.cbs_pagamento
	WHERE CNPJ_BASE IN (:bases) AND SITUACAO IN (:pendentes) GROUP BY CNPJ_BASE, FILIAL, SITUACAO`, { bases, pendentes: require('../pagamento_cbs/regras').PENDENTES });

/**
 * Soma linhas { base, filial, situacao, ...campos } por filial do painel e situação: Map(filial → Map(situacao →
 * { campos..., sem_filial })). sem_filial: alguma linha veio sem filial (o atalho vai sem o filtro de empresa).
 */
function porFilial(linhas, emp, campos = ['quantidade']) {
	const mapa = new Map();
	for (const l of linhas || []) {
		const f = filialDa(l, emp);
		if (f === null) continue;
		if (!mapa.has(f)) mapa.set(f, new Map());
		const s = mapa.get(f);
		const atual = s.get(l.situacao) || { ...Object.fromEntries(campos.map((c) => [c, 0])), sem_filial: false };
		for (const c of campos) atual[c] = c === 'quantidade' ? atual[c] + Number(l[c]) : regras.r2(atual[c] + Number(l[c]));
		if (l.filial === null || l.filial === undefined) atual.sem_filial = true;
		s.set(l.situacao, atual);
	}
	return mapa;
}

/** Lista { situacao, rotulo, quantidade, ... } de uma filial, da maior quantidade para a menor. */
function listaDa(mapa, filial, rotulos, campos = []) {
	return [...((mapa.get(filial) || new Map()).entries())].map(([situacao, v]) => ({
		situacao, rotulo: rotulos[situacao] || situacao, quantidade: v.quantidade, ...Object.fromEntries(campos.map((c) => [c, v[c]])), ...(v.sem_filial ? { sem_filial: true } : {}),
	})).sort((a, c) => c.quantidade - a.quantidade);
}

/** Classifica os DARFs: vencidos, vencendo em até 2 dias e baixados sem a Receita confirmar (decisões 3 e 12). */
function classificarDarf(lista, hoje) {
	const darf = require('../darf_cbs/regras');
	const ate = regras.somarDias(hoje, darf.DIAS_AVISO_VENCIMENTO);
	const item = (d) => ({
		id: Number(d.id), tipo: d.tipo, tipo_rotulo: darf.TIPOS[d.tipo] || '', periodo: d.periodo ? `${d.periodo.slice(5, 7)}/${d.periodo.slice(0, 4)}` : null, vencimento: d.vencimento, total: regras.r2(d.total),
	});
	const r = { vencendo: [], vencidos: [], sem_confirmacao: [] };
	for (const d of lista) {
		if (d.titulo_pago_em) {
			if (darf.diasUteisEntre(d.titulo_pago_em, hoje) >= darf.DIAS_UTEIS_CONFIRMACAO) r.sem_confirmacao.push({ ...item(d), titulo_pago_em: d.titulo_pago_em });
		} else if (d.situacao === 'VENCIDO' || (d.vencimento && d.vencimento < hoje)) r.vencidos.push(item(d));
		else if (d.vencimento && d.vencimento <= ate) r.vencendo.push(item(d));
	}
	return r;
}

/** Painel completo para o contexto. Devolve { gerado_em, parametros, resumo, empresas } (formato de GET /painel_cbs). */
async function montar({ req = null, pode, agora = agoraLocal() } = {}) {
	const e = await exigir();
	const emp = await empresas(req);
	const lista = emp.liberadas;
	const bases = [...new Set(lista.map((x) => x.base))];
	const [p1052, p1060, p1063] = await Promise.all(['1052.01', '1060.01', '1063.01'].map((c) => pode(c)));
	const params = await parametros.ler(lista.map((x) => x.filial));
	const hoje = agora.data;
	const jan = regras.janela(hoje);
	const periodo = regras.periodoAnterior(hoje);
	const [configs, buscas] = bases.length ? await Promise.all([configuracoes(bases), estadoBuscas(bases, e)]) : [new Map(), new Map()];

	const deb = bases.length && p1060 && e.debitos ? await dadosDebitos(bases, jan, periodo) : null;
	const cred = bases.length && p1052 ? await dadosCreditos(bases, jan, new Map(lista.map((x) => [x.filial, params.get(x.filial).dias_credito_travado])), hoje) : null;
	const darfs = bases.length && (p1060 || p1052) && e.darf ? (await dadosDarf(bases, e.pagamentos)).filter((d) => (d.tipo === 'CONTRIBUINTE' ? p1060 : p1052)) : null;
	const pags = bases.length && p1063 && e.pagamentos ? await dadosPagamentos(bases) : null;

	const rotDeb = require('../debito_cbs/regras').SITUACOES;
	const rotCred = require('../credito_ibscbs/regras').SITUACOES;
	const rotPag = require('../pagamento_cbs/regras').SITUACOES;
	const debPend = deb && porFilial(deb.pendentes, emp);
	const debSaldo = deb && porFilial(deb.saldos, emp, ['saldo', 'apurado']);
	const credTot = cred && porFilial(cred.totais, emp, ['a_apropriar', 'apropriado']);
	const credDiv = cred && porFilial(cred.divergentes, emp);
	const pagPend = pags && porFilial(pags, emp, ['quantidade', 'total']);

	const saida = [];
	for (const x of lista) {
		const p = params.get(x.filial);
		const empresa = { filial: x.filial, nome: x.nome, cnpj: formatarCnpj(x.cnpj), base: x.base, buscas: blocoBuscas(configs.get(x.base), buscas.get(x.base), agora) };
		if (!p1060) empresa.debitos = bloqueado('1060.01');
		else if (!deb) empresa.debitos = { sem_script: true, periodo, saldo_devedor: 0, apurado: 0, pendentes: [], total_pendentes: 0, de: jan.de, ate: jan.ate };
		else {
			const s = (debSaldo.get(x.filial) || new Map()).get('T') || { saldo: 0, apurado: 0 };
			const pend = listaDa(debPend, x.filial, rotDeb);
			empresa.debitos = { periodo, saldo_devedor: regras.r2(s.saldo), apurado: regras.r2(s.apurado), pendentes: pend, total_pendentes: regras.contagem(pend), de: jan.de, ate: jan.ate };
		}
		if (!p1052) empresa.creditos = bloqueado('1052.01');
		else {
			const t = (credTot.get(x.filial) || new Map()).get('T') || { a_apropriar: 0, apropriado: 0 };
			const div = listaDa(credDiv, x.filial, rotCred);
			const fornecedores = cred.travados.filter((l) => Number(l.filial) === x.filial).map((l) => ({
				fornecedor: Number(l.fornecedor) || null, nome: l.nome || '', cnpj: formatarCnpj(soDigitos(l.doc)), valor: regras.r2(l.valor), notas: Number(l.notas), desde: l.desde,
			}));
			empresa.creditos = {
				a_apropriar: regras.r2(t.a_apropriar), apropriado: regras.r2(t.apropriado), divergentes: div, total_divergentes: regras.contagem(div), de: jan.de, ate: jan.ate,
				travado: { total: regras.r2(fornecedores.reduce((s, f) => s + f.valor, 0)), dias: p.dias_credito_travado, ate: regras.somarDias(hoje, -p.dias_credito_travado - 1), fornecedores },
			};
		}
		if (!p1060 && !p1052) empresa.darf = bloqueado('1060.01', ' nem os créditos de CBS/IBS');
		else if (!darfs) empresa.darf = { sem_script: true, vencendo: [], vencidos: [], sem_confirmacao: [] };
		else {
			empresa.darf = classificarDarf(darfs.filter((d) => filialDa(d, emp) === x.filial), hoje);
			// Só uma das duas permissões: os DARFs da outra tela ficam de fora (o aviso diz qual liberar)
			if (!p1060) empresa.darf.parcial = bloqueado('1060.01');
			if (!p1052) empresa.darf.parcial = bloqueado('1052.01');
		}
		if (!p1063) empresa.pagamentos = bloqueado('1063.01');
		else if (!pags) empresa.pagamentos = { sem_script: true, pendentes: [], total_pendentes: 0 };
		else {
			const pend = listaDa(pagPend, x.filial, rotPag, ['total']);
			empresa.pagamentos = { pendentes: pend, total_pendentes: regras.contagem(pend) };
		}
		empresa.motivos = regras.motivos(empresa, { dias: p.dias_credito_travado });
		empresa.semaforo = regras.semaforo(empresa.motivos);
		empresa.semaforo_rotulo = regras.SEMAFOROS[empresa.semaforo];
		saida.push(empresa);
	}
	const conta = (s) => saida.filter((x) => x.semaforo === s).length;
	const unico = lista.length === 1 ? params.get(lista[0].filial) : null;
	return {
		gerado_em: agora.completo,
		parametros: { ...(unico || regras.PADROES), por_empresa: Object.fromEntries([...params.entries()].map(([f, v]) => [String(f), v])) },
		resumo: { criticos: conta('CRITICO'), atencao: conta('ATENCAO'), em_dia: conta('EM_DIA') }, empresas: saida,
	};
}

module.exports = { montar, empresas, estadoBuscas, configuracoes, blocoBuscas, classificarDarf, porFilial, listaDa, filialDa, agoraLocal, bloqueado, caminho, TABELAS_BUSCA, RAIZ };
