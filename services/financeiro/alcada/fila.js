const b = require('../baixa/banco');
const motor = require('./motor');

/*
 * Fila do aprovador para o aplicativo (tela Aprovações): abas
 *   aprovar    títulos aguardando decisão (A) cuja etapa atual o usuário decide (próprio nível, substituto ou pleno acima);
 *   pendentes  títulos com dúvida em aberto (P) que o usuário decide ou cuja dúvida foi endereçada a ele;
 *   decididos  títulos que o usuário aprovou ou reprovou nos últimos 30 dias.
 * Ordem: vencimento mais próximo primeiro. Filtros: empresa, centro de custo, projeto (obra), plano financeiro
 * (natureza), tipo de pagamento, período de vencimento e texto (fornecedor ou documento). Contadores das três abas com os
 * mesmos filtros. Cada linha diz se entra na seleção múltipla (o usuário decide o título sozinho: alçada plena até o
 * nível exigido).
 */

const FIN = b.FIN;
const PRI = b.PRI;
const PUB = b.PUB;

/** Condição "o usuário :u decide a etapa atual" sobre os apelidos a (aprovacao_titulo) e p (ct_pagar). */
const DECIDE_ETAPA = () => `EXISTS (SELECT 1 FROM ${FIN()}.aprovacao_etapa e JOIN ${FIN()}.alcada_nivel ne ON ne.ID = e.NIVEL_ID
	JOIN (${motor.sqlVinculos()}) v ON (v.NIVEL_ID = e.NIVEL_ID OR (v.PLENA = 'S' AND v.ORDEM >= ne.ORDEM))
	WHERE e.ID = a.ETAPA_ATUAL AND e.SITUACAO = 'A'
	  AND v.FILIAL IN (0, p.FILIAL) AND v.CENTRO_CUSTO_ID IN (0, p.DEPART) AND v.PROJETO_ID IN (0, IFNULL(p.ID_PROJETO, 0)))`;

/** Seleção múltipla: o usuário é pleno num nível igual ou acima do exigido, com escopo do título. */
const DECIDE_SOZINHO = () => `EXISTS (SELECT 1 FROM (${motor.sqlVinculos()}) v JOIN ${FIN()}.alcada_nivel nx
	WHERE nx.ID = a.NIVEL_EXIGIDO_ID AND v.PLENA = 'S' AND v.ORDEM >= nx.ORDEM AND v.FILIAL IN (0, p.FILIAL) AND v.CENTRO_CUSTO_ID IN (0, p.DEPART) AND v.PROJETO_ID IN (0, IFNULL(p.ID_PROJETO, 0)))`;

const DESTINATARIO_DUVIDA = () => `EXISTS (SELECT 1 FROM ${FIN()}.aprovacao_pendencia pd WHERE pd.PAGAR_ID = a.PAGAR_ID AND pd.SITUACAO = 'A'
	AND (pd.DESTINATARIO_ID = :u OR (pd.DESTINATARIO = 'COMPRADOR' AND p.COMPRADOR = :u) OR (pd.DESTINATARIO = 'FINANCEIRO' AND :financeiro = 1)))`;

const ABAS = {
	aprovar: () => `a.SITUACAO = 'A' AND a.REABRIR = 'N' AND ${DECIDE_ETAPA()}`,
	pendentes: () => `a.SITUACAO = 'P' AND a.REABRIR = 'N' AND (${DECIDE_ETAPA()} OR ${DESTINATARIO_DUVIDA()})`,
	decididos: () => `EXISTS (SELECT 1 FROM ${FIN()}.aprovacao_trilha r WHERE r.PAGAR_ID = a.PAGAR_ID AND r.USUARIO_ID = :u
		AND r.ACAO IN ('APROVOU', 'REPROVOU') AND r.DATA_HORA >= DATE_SUB(NOW(), INTERVAL 30 DAY))`,
};

function filtros(q, rep) {
	const w = [];
	const lista = (v) => String(v || '').split(',').map(Number).filter((n) => n > 0);
	if (lista(q.filial).length) { w.push('p.FILIAL IN (:f_filial)'); rep.f_filial = lista(q.filial); }
	if (lista(q.centro_custo).length) { w.push('p.DEPART IN (:f_cc)'); rep.f_cc = lista(q.centro_custo); }
	if (lista(q.projeto).length) { w.push('IFNULL(p.ID_PROJETO, 0) IN (:f_pj)'); rep.f_pj = lista(q.projeto); }
	if (lista(q.plano).length) { w.push('p.CENTRO_CUSTO IN (:f_plano)'); rep.f_plano = lista(q.plano); }
	if (lista(q.tipo_pagamento).length) { w.push('p.TIPO_PAGAMENTO IN (:f_tp)'); rep.f_tp = lista(q.tipo_pagamento); }
	if (b.dataValida(q.vencimento_de)) { w.push('p.VENCIMENTO >= :f_de'); rep.f_de = b.dataValida(q.vencimento_de); }
	if (b.dataValida(q.vencimento_ate)) { w.push('p.VENCIMENTO <= :f_ate'); rep.f_ate = b.dataValida(q.vencimento_ate); }
	const texto = String(q.texto || '').trim();
	if (texto) {
		w.push(`(p.DOCUMENTO LIKE :f_txt OR f.RAZAO_SOCIAL LIKE :f_txt OR f.NOME_FANTASIA LIKE :f_txt OR p.CODIGO = :f_cod)`);
		rep.f_txt = `%${texto}%`;
		rep.f_cod = Number(texto) || 0;
	}
	return w;
}

const DE = () => `FROM ${FIN()}.aprovacao_titulo a JOIN ${FIN()}.ct_pagar p ON p.CODIGO = a.PAGAR_ID LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR`;

/**
 * Fila do usuário: { contadores: { aprovar, pendentes, decididos }, total, data: [...] }.
 * q: { aba, filial, centro_custo, projeto, plano, tipo_pagamento (listas separadas por vírgula), vencimento_de,
 *      vencimento_ate, texto, offset, limit (padrão 50, até 200) }; financeiro: o usuário tem 1022.02.
 */
async function fila(usuarioId, q = {}, { financeiro = false } = {}) {
	const aba = ABAS[q.aba] ? q.aba : 'aprovar';
	const rep = { u: Number(usuarioId) || 0, financeiro: financeiro ? 1 : 0 };
	const extra = filtros(q, rep);
	const onde = (nome) => [ABAS[nome](), ...extra].join(' AND ');
	const contadores = {};
	for (const nome of Object.keys(ABAS)) {
		const [c] = await b.consultar(`SELECT COUNT(*) AS n ${DE()} WHERE ${onde(nome)}`, rep);
		contadores[nome] = Number(c.n) || 0;
	}
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 200);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const linhas = await b.consultar(`SELECT p.CODIGO AS codigo, p.FILIAL AS filial, TRIM(p.DOCUMENTO) AS documento, p.PARCELA AS parcela,
			IF(p.CHAVE_MVTO > 0, (SELECT COUNT(*) FROM ${FIN()}.ct_pagar x WHERE x.CHAVE_MVTO = p.CHAVE_MVTO AND x.FORNECEDOR = p.FORNECEDOR), 0) AS parcelas,
			p.VALOR AS valor, DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, p.FORNECEDOR AS fornecedor,
			TRIM(f.RAZAO_SOCIAL) AS fornecedor_nome, TRIM(f.NOME_FANTASIA) AS fornecedor_fantasia,
			(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL) AS empresa,
			(SELECT TRIM(NOME) FROM ${PRI()}.centro_custo c WHERE c.CODIGO = p.DEPART) AS centro_custo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.projeto j WHERE j.ID_PROJETO = p.ID_PROJETO) AS projeto,
			(SELECT TRIM(NOME) FROM ${PRI()}.plano_financeiro pf WHERE pf.CODIGO = p.CENTRO_CUSTO) AS natureza,
			(SELECT TRIM(NOME) FROM ${FIN()}.tip_rece tr WHERE tr.CODIGO = p.TIPO_PAGAMENTO) AS tipo_pagamento,
			a.SITUACAO AS situacao, DATE_FORMAT(a.PRAZO_SLA, '%Y-%m-%d %H:%i:%s') AS prazo_sla,
			(SELECT CODIGO FROM ${FIN()}.alcada_nivel n WHERE n.ID = a.NIVEL_EXIGIDO_ID) AS alcada,
			(SELECT n.CODIGO FROM ${FIN()}.aprovacao_etapa e JOIN ${FIN()}.alcada_nivel n ON n.ID = e.NIVEL_ID WHERE e.ID = a.ETAPA_ATUAL) AS nivel_atual,
			IF(${DECIDE_SOZINHO()}, 1, 0) AS selecionavel,
			(SELECT CONCAT(r.ACAO, '|', DATE_FORMAT(r.DATA_HORA, '%Y-%m-%d %H:%i:%s')) FROM ${FIN()}.aprovacao_trilha r
			  WHERE r.PAGAR_ID = a.PAGAR_ID AND r.USUARIO_ID = :u AND r.ACAO IN ('APROVOU', 'REPROVOU') ORDER BY r.ID DESC LIMIT 1) AS minha_decisao
		${DE()} WHERE ${onde(aba)} ORDER BY p.VENCIMENTO, p.CODIGO LIMIT ${limit} OFFSET ${offset}`, rep);
	return {
		aba, contadores, total: contadores[aba], offset, limit,
		data: linhas.map((l) => {
			const [acao, quando] = String(l.minha_decisao || '').split('|');
			return {
				...l, valor: b.r2(l.valor), parcelas: Number(l.parcelas) || 0, selecionavel: aba !== 'decididos' && l.situacao === 'A' && Number(l.selecionavel) === 1,
				prazo_vencido: !!l.prazo_sla && l.prazo_sla < motor.agoraTexto(),
				minha_decisao: acao ? { acao, data_hora: quando } : null,
			};
		}),
	};
}

/** Opções dos filtros a partir dos títulos das abas A aprovar e Pendentes do usuário. */
async function opcoesFiltros(usuarioId, { financeiro = false } = {}) {
	const rep = { u: Number(usuarioId) || 0, financeiro: financeiro ? 1 : 0 };
	const base = `${DE()} WHERE (${ABAS.aprovar()}) OR (${ABAS.pendentes()})`;
	const distintos = (col, nome) => b.consultar(`SELECT DISTINCT ${col} AS valor, ${nome} AS texto ${base} HAVING valor > 0 ORDER BY texto`, rep);
	const [empresas, centros, projetos, planos, tipos] = await Promise.all([
		distintos('p.FILIAL', `(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL)`),
		distintos('p.DEPART', `(SELECT TRIM(NOME) FROM ${PRI()}.centro_custo c WHERE c.CODIGO = p.DEPART)`),
		distintos('IFNULL(p.ID_PROJETO, 0)', `(SELECT TRIM(DESCRICAO) FROM ${PUB()}.projeto j WHERE j.ID_PROJETO = p.ID_PROJETO)`),
		distintos('p.CENTRO_CUSTO', `(SELECT TRIM(NOME) FROM ${PRI()}.plano_financeiro pf WHERE pf.CODIGO = p.CENTRO_CUSTO)`),
		distintos('p.TIPO_PAGAMENTO', `(SELECT TRIM(NOME) FROM ${FIN()}.tip_rece tr WHERE tr.CODIGO = p.TIPO_PAGAMENTO)`),
	]);
	return { empresas, centros_custo: centros, projetos, naturezas: planos, tipos_pagamento: tipos };
}

/** Dados do título para o detalhe do aplicativo (nota, fornecedor, banco, alertas). */
async function detalheTitulo(pagarId) {
	const [x] = await b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DOCUMENTO) AS documento, p.PARCELA AS parcela, p.VALOR AS valor,
			DATE_FORMAT(p.VENCIMENTO, '%Y-%m-%d') AS vencimento, DATE_FORMAT(p.DATA_LANCAMENTO, '%Y-%m-%d') AS lancamento,
			(SELECT DATE_FORMAT(n.DATA_EMISSAO, '%Y-%m-%d') FROM ${PRI()}.cad_nf n WHERE n.CODIGO = p.CHAVE_MVTO AND p.CHAVE_MVTO > 0) AS emissao,
			(SELECT n.NUMERO_NF FROM ${PRI()}.cad_nf n WHERE n.CODIGO = p.CHAVE_MVTO AND p.CHAVE_MVTO > 0) AS numero_nf,
			CONVERT(p.HISTORICO USING latin1) AS historico,
			TRIM(f.RAZAO_SOCIAL) AS fornecedor_nome, TRIM(f.NOME_FANTASIA) AS fornecedor_fantasia, TRIM(f.CNPJ) AS fornecedor_cnpj,
			TRIM(f.BANCO) AS banco, TRIM(f.AGENCIA) AS agencia, TRIM(f.CONTA) AS conta, TRIM(f.NOME_TITULAR_CONTA) AS titular_conta, TRIM(f.CHAVE_PIX) AS chave_pix,
			(SELECT TRIM(NOME) FROM ${FIN()}.tip_rece tr WHERE tr.CODIGO = p.TIPO_PAGAMENTO) AS forma_pagamento,
			(SELECT COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) FROM ${PRI()}.empresas e WHERE e.FILIAL = p.FILIAL) AS empresa,
			(SELECT TRIM(NOME) FROM ${PRI()}.centro_custo c WHERE c.CODIGO = p.DEPART) AS centro_custo,
			(SELECT TRIM(DESCRICAO) FROM ${PUB()}.projeto j WHERE j.ID_PROJETO = p.ID_PROJETO) AS projeto,
			(SELECT TRIM(NOME) FROM ${PRI()}.plano_financeiro pf WHERE pf.CODIGO = p.CENTRO_CUSTO) AS natureza
		FROM ${FIN()}.ct_pagar p LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = p.FORNECEDOR WHERE p.CODIGO = :p`, { p: pagarId }).catch(async (e) => {
		// Base sem alguma coluna opcional do fornecedor (CNPJ/CHAVE_PIX): tenta sem os dados bancários
		console.error('[Alçadas] detalhe:', e.message);
		return [];
	});
	if (!x) return null;
	const tit = await motor.lerTitulo(pagarId);
	const ap = await motor.lerAprovacao(pagarId);
	const alertas = [];
	if (ap && ap.dados_bancarios_hash && tit && tit.dados_bancarios_hash !== ap.dados_bancarios_hash) {
		alertas.push('Os dados bancários do fornecedor mudaram depois que o título entrou na aprovação. Confira antes de aprovar.');
	}
	const [entrada] = await b.consultar(`SELECT DETALHE AS d FROM ${FIN()}.aprovacao_trilha WHERE PAGAR_ID = :p AND ACAO IN ('ENTRADA', 'REABERTO') ORDER BY ID DESC LIMIT 1`, { p: pagarId });
	try {
		const d = entrada && entrada.d ? JSON.parse(entrada.d) : null;
		if (d && d.nivel_exigido && d.nivel_pelo_valor && d.nivel_exigido !== d.nivel_pelo_valor) {
			alertas.push(`Pelas regras da alçada (${(d.regras || []).map((r) => r.descricao).join(', ') || 'regra'}), o nível sobe de ${d.nivel_pelo_valor} para ${d.nivel_exigido}.`);
		}
		if (d && d.sem_aprovador) alertas.push('O nível exigido não tem aprovador cadastrado para este título.');
	} catch (e) { /* detalhe antigo sem JSON */ }
	return { ...x, valor: b.r2(x.valor), historico: String(x.historico || '').trim(), alertas };
}

module.exports = { fila, opcoesFiltros, detalheTitulo };
