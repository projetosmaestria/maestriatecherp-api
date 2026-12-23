const { QueryTypes } = require('sequelize');
const dbPrincipal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const lotesConsultas = require('../estoque/lotes_consultas');

/*
 * SERVIÇO ÚNICO DO AJUSTE DE EMPENHO DO PPCP (componentes da ordem de produção), porte da tela "Ajustes de empenho" do
 * SAX desktop (Forms And Units/PCP/AjustesEmpenho.pas). Quem usa:
 *   - a tela PPCP > Ajuste de empenho (rotas /ordens_producao/:id/empenho, controllers/ppcp/ajuste_empenho.js);
 *   - o encerramento da OP (controllers/ppcp/ordens_producao_encerramento.js): leitura dos componentes, validação e
 *     gravação do ajuste, lotes do empenho;
 *   - o "Substituir componente" do painel de operações (POST /operacoes/substituir-produto).
 *
 * Decisões de 19/11/2026 (docs/ppcp_ajuste_empenho/decisoes.md):
 *   - gravar o ajuste NÃO movimenta estoque nem custo (como o desktop): quem baixa é o encerramento, pela rotina única
 *     services/estoque/movimento.js. Utilizado + perdido acima do estoque do setor só gera aviso (dec. 3);
 *   - o perdido não fica menor que o já baixado como perda no apontamento (dec. 4);
 *   - OP encerrada é só leitura (dec. 5): gravações respondem 409;
 *   - incluir, trocar e excluir componente por ITEM, ITEM novo = máximo + 1, custo médio atual (× índice se indexado),
 *     setor obrigatório; componente com baixa (movimento PU, perda registrada, lote separado) responde 409 (dec. 6);
 *   - lotes do componente que controla lote: os com saldo no setor do componente (sem limitar aos separados, pergunta B;
 *     desde 22/12/2026 os separados para a ordem são a primeira sugestão e os separados para outras ordens não contam,
 *     docs/ppcp_op/separacao_estoque.md),
 *     gravados em lotes_series_empenho (TIPO 1 utilizado, 2 perdido; ITEM = ajuste_empenho.ITEM com 3 dígitos), que o
 *     encerramento já usa (dec. 8); "Lote obrigatório" exige esses lotes (dec. 9);
 *   - "Quantidade utilizada obrigatória" é só aviso no ajuste e bloqueio no encerramento (dec. 10);
 *   - perdas (apon_perda) com o significado do desktop: PRODUTO_ORIGINAL = componente, PRODUTO_PERDA = produto destino;
 *     só registro, sem entrada do destino no estoque (dec. 12 e 13).
 *
 * Diferenças do desktop (defeitos não repetidos): tudo numa transação; gravação sempre por OP + ITEM + PRODUTO (o desktop
 * atualizava por OP + PRODUTO, dando o mesmo valor a dois itens do mesmo produto); componente novo com ITEM, custo e
 * setor (o desktop gravava ITEM 0, CUSTO 0 e SETOR 0 e o item sumia da tela); o lote da perda sem espaços; excluir uma
 * perda apaga só ela (o desktop apagava todas as do componente).
 *
 * Todas as consultas usam o nome completo do banco (dbPrincipal), para entrar na transação de quem chama (encerramento).
 * Auditoria (utils/auditoria.js) fica com quem chama, depois do commit: as funções devolvem o "antes" e o "depois".
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const PROD = () => bancoEmpresa.banco('producao');
const numero = (v) => Number(v) || 0;
const arred = (v, casas = 7) => Math.round(numero(v) * 10 ** casas) / 10 ** casas;
const itemLote = (item) => String(numero(item)).padStart(3, '0');
const ATIVO_LOTE = 0.0000001;

class ErroAjuste extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; this.extra = extra; }
}

const q = (sql, replacements, transaction) => dbPrincipal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const exec = (sql, replacements, transaction) => dbPrincipal.query(sql, { replacements, transaction });
const temColuna = (tabela, coluna) => require('./roteiro').temColuna(`${PROD()}.${tabela}`, coluna);

function agora() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/** Casas decimais de um número (2.125 → 3). */
function casasDecimais(v) {
	const t = String(arred(v));
	if (/e-/i.test(t)) return 7;
	const i = t.indexOf('.');
	return i < 0 ? 0 : t.length - i - 1;
}

/* ------------------------------------------------------------------ parâmetros */

/**
 * Parâmetros do sistema lidos pela tela e pelo encerramento (principal.parametros, aba PCP do desktop):
 * INFORMA_UTILIZADO_AJUSTE_EMPENH, LOTE_OBRIGATORIO, COD_PROD_PRODUCAO e INDICE (custo do componente indexado).
 */
async function parametros(t) {
	const [p] = await q(`SELECT INFORMA_UTILIZADO_AJUSTE_EMPENH, LOTE_OBRIGATORIO, COD_PROD_PRODUCAO, INDICE FROM ${PRI()}.parametros LIMIT 1`, {}, t);
	return {
		informaTodos: String((p && p.INFORMA_UTILIZADO_AJUSTE_EMPENH) || 'N').trim().toUpperCase() === 'S',
		loteObrigatorio: String((p && p.LOTE_OBRIGATORIO) || 'N').trim().toUpperCase() === 'S',
		codProdProducao: numero(p && p.COD_PROD_PRODUCAO),
		indice: numero(p && p.INDICE),
	};
}

/** Casas decimais da quantidade (empresas.DECIMAL_PROD_QTDE) da empresa da OP; sem valor, 3 (como o cadastro da OP). */
async function decimaisDaEmpresa(filial, t) {
	const [e] = await q(`SELECT DECIMAL_PROD_QTDE d FROM ${PRI()}.empresas WHERE FILIAL = :filial LIMIT 1`, { filial: numero(filial) }, t);
	return e && e.d !== null && e.d !== undefined ? numero(e.d) : 3;
}

/** Setores ativos que o usuário pode usar (supervisor e acesso restrito: todos; os demais: os de setores_vendedor), como o desktop. */
async function setoresDoUsuario(req, t) {
	const livre = req && (req.restrito || helper.ehSupervisor(req.supervisor));
	return q(`SELECT s.CODIGO codigo, TRIM(s.NOME) nome, s.FILIAL filial FROM ${PRI()}.setores s WHERE s.CODIGO > 0 AND s.ATIVO = 'S'
		${livre ? '' : `AND s.CODIGO IN (SELECT sv.COD_SETOR FROM ${PUB()}.setores_vendedor sv WHERE sv.VENDEDOR = :usuario)`} ORDER BY s.NOME`,
	{ usuario: Number(req && req.userId) || 0 }, t);
}

/* ------------------------------------------------------------------ leitura */

// Unidade de fator 1 do produto (a usada nos movimentos do PCP)
const UNIDADE_BASE = () => `LEFT JOIN ${PUB()}.unid_prod u ON u.PRODUTO = p.CODIGO AND ROUND(u.FATOR_VAL, 6) = 1 AND ROUND(u.FATOR_QTDE, 6) = 1`;

/** Cabeçalho da OP (com bloquear, FOR UPDATE: serializa as gravações do ajuste da mesma OP). */
async function lerOp(id, t, bloquear) {
	const [op] = await q(`SELECT o.CODIGO, o.PRODUTO, o.QUANTIDADE, o.SITUACAO, o.FILIAL, o.LOTE_PRODUCAO, TRIM(o.LOTE) LOTE, TRIM(o.COD_PRODUCAO) COD_PRODUCAO,
		IF(o.INICIO > '1900-01-01', DATE_FORMAT(o.INICIO, '%Y-%m-%d %H:%i'), '') INICIO,
		IF(o.TERMINO > '1900-01-01', DATE_FORMAT(o.TERMINO, '%Y-%m-%d %H:%i'), '') TERMINO,
		IFNULL(o.SETOR_PRODUTO_ACABADO_ID, 0) SETOR_ACABADO
		FROM ${PROD()}.producoes o WHERE o.CODIGO = :id${bloquear ? ' FOR UPDATE' : ''}`, { id }, t);
	return op || null;
}

/** Componentes do empenho (ajuste_empenho), por ITEM, com o produto, a unidade base e o controle de lote. */
async function lerComponentes(id, t, bloquear) {
	return q(`SELECT a.ITEM item, a.PRODUTO produto, TRIM(p.DESCRICAO) descricao, a.QUANTIDADE previsto, a.UTILIZADO utilizado, a.PERDIDO perdido,
		a.SETOR setor, a.CUSTO custo, a.ULTIMO_VALOR ultimo_valor, p.CUSTO_MEDIO custo_medio, p.ULT_CUSTO ult_custo, TRIM(a.LOTE_PRODUTO) lote, p.CONTR_LOTE_SERIE lote_serie,
		p.MARCA marca, p.GRUPO grupo,
		(SELECT TRIM(x.SIGLA) FROM ${PUB()}.unid_prod x WHERE x.PRODUTO = a.PRODUTO AND x.PADR_SAI = 'S' ORDER BY x.ITEM LIMIT 1) unidade,
		u.SIGLA sigla_base, u.ITEM item_unid, u.FATOR_VAL fator_val, u.FATOR_QTDE fator_qtde
		FROM ${PROD()}.ajuste_empenho a
		LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = a.PRODUTO
		${UNIDADE_BASE()}
		WHERE a.PRODUCAO = :id ORDER BY a.ITEM, a.PRODUTO${bloquear ? ' FOR UPDATE' : ''}`, { id }, t);
}

/** Lotes separados no ajuste de empenho (lotes_series_empenho: TIPO 1 utilizado, 2 perdido), por item (texto do número). */
async function lotesDoEmpenho(id, t) {
	const linhas = await q(`SELECT TRIM(ITEM) item, LOTE_SERIE lote_serie, SUM(QTDE_UTILIZADO) quantidade FROM ${PRI()}.lotes_series_empenho
		WHERE LIG_ID_PRODUCAO = :id AND QTDE_UTILIZADO > 0 GROUP BY TRIM(ITEM), LOTE_SERIE ORDER BY LOTE_SERIE`, { id }, t);
	const mapa = new Map();
	for (const l of linhas) {
		const chave = String(numero(l.item));
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ lote_serie: numero(l.lote_serie), quantidade: arred(l.quantidade) });
	}
	return mapa;
}

/** Lotes separados para a ordem (Separar estoque, 424.05: lotes_series_orca com LIG_ID_PRODUCAO), por item do empenho. */
async function lotesSeparados(id, t) {
	const linhas = await q(`SELECT o.SEQUENCIA item, o.LOTE_SERIE lote_serie, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
			IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), NULL) validade, SUM(o.QTDE_SEPARADA) quantidade
		FROM ${PRI()}.lotes_series_orca o LEFT JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = o.LOTE_SERIE
		WHERE o.LIG_ID_PRODUCAO = :id AND o.QTDE_SEPARADA > 0 GROUP BY o.SEQUENCIA, o.LOTE_SERIE ORDER BY o.SEQUENCIA, o.LOTE_SERIE`, { id }, t);
	const mapa = new Map();
	for (const l of linhas) {
		const chave = String(numero(l.item));
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ lote_serie: numero(l.lote_serie), lote: l.lote || '', serie: l.serie || '', validade: l.validade || null, quantidade: arred(l.quantidade) });
	}
	return mapa;
}

/** Sugestão dos lotes: primeiro os separados para a ordem (até o disponível de cada um), depois FIFO. */
function sugerirLotes({ total, separados, saldos }) {
	const lista = saldos || [];
	const usados = new Map();
	let falta = arred(total);
	for (const s of separados || []) {
		const l = lista.find((x) => numero(x.id) === numero(s.lote_serie));
		const usar = arred(Math.min(falta, numero(s.quantidade), numero(l && l.saldo)));
		if (usar > 0) { usados.set(numero(s.lote_serie), usar); falta = arred(falta - usar); }
	}
	const deSeparados = usados.size > 0;
	const fifo = falta > ATIVO_LOTE
		? lotesConsultas.sugerirFifo(lista.map((l) => ({ id: l.id, saldo: arred(numero(l.saldo) - (usados.get(numero(l.id)) || 0)) })), falta)
		: { sugestao: [], falta: 0 };
	fifo.sugestao.forEach((x) => usados.set(numero(x.id), arred((usados.get(numero(x.id)) || 0) + x.quantidade)));
	return {
		sugestao: [...usados].map(([lote_serie, quantidade]) => ({ lote_serie, quantidade })), falta: fifo.falta,
		origem: !deSeparados ? 'automatico' : fifo.sugestao.length ? 'separado_automatico' : 'separado',
	};
}

/** Lotes escolhidos que estão separados para outras ordens de produção (saldos lidos com a ordem): lista de textos. */
function lotesDeOutrasOrdens(lotes, saldos) {
	const porLote = new Map();
	(lotes || []).forEach((l) => { const c = numero(l.lote_serie ?? l.lote_serie_id ?? l.loteSerie); porLote.set(c, arred((porLote.get(c) || 0) + numero(l.quantidade))); });
	return [...porLote].map(([c, quantidade]) => {
		const s = (saldos || []).find((x) => numero(x.id) === c);
		if (!s || !(numero(s.outras) > 0) || quantidade <= numero(s.saldo_setor) - numero(s.outras) + ATIVO_LOTE) return null;
		return `o lote/série ${[s.lote, s.serie].filter(Boolean).join('/') || c} tem ${arred(s.outras)} separado para a(s) ordem(ns) de produção ${s.ordens} e só ${Math.max(0, arred(s.saldo_setor - s.outras))} disponível (informado ${quantidade})`;
	}).filter(Boolean);
}

/** Lotes do empenho com o número do lote/série e o tipo (para a tela), por item. */
async function lotesDoEmpenhoDetalhados(id, t) {
	const linhas = await q(`SELECT TRIM(e.ITEM) item, e.LOTE_SERIE lote_serie_id, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie, e.QTDE_UTILIZADO quantidade,
		e.QTDE_SEPARADA separada, IFNULL(e.TIPO, 1) tipo
		FROM ${PRI()}.lotes_series_empenho e LEFT JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = e.LOTE_SERIE
		WHERE e.LIG_ID_PRODUCAO = :id ORDER BY e.ITEM, e.TIPO, e.SEQUENCIA, e.CODIGO`, { id }, t);
	const mapa = new Map();
	for (const l of linhas) {
		const chave = String(numero(l.item));
		if (!mapa.has(chave)) mapa.set(chave, []);
		mapa.get(chave).push({ lote_serie_id: numero(l.lote_serie_id), lote: l.lote || '', serie: l.serie || '', quantidade: arred(l.quantidade), separada: arred(l.separada), tipo: numero(l.tipo) === 2 ? 'P' : 'U' });
	}
	return mapa;
}

/**
 * Lotes de um componente que controla lote (regra pura, usada no encerramento): os informados; senão os do ajuste de
 * empenho quando somam a quantidade (utilizado + perdido); senão os separados para a ordem (Separar estoque), completados
 * pela escolha automática FIFO do desktop entre os lotes com saldo no setor. Devolve { lotes, origem: 'informado' |
 * 'empenho' | 'separado' | 'separado_automatico' | 'automatico' } ou { pendente: true, sugestao, falta }.
 */
function lotesDoComponente({ total, informados, empenho, separados, saldos }) {
	if (Array.isArray(informados) && informados.length) return { lotes: informados, origem: 'informado' };
	const soma = arred((empenho || []).reduce((s, l) => s + numero(l.quantidade), 0));
	if (empenho && empenho.length && Math.abs(soma - arred(total)) < 0.000001) return { lotes: empenho, origem: 'empenho' };
	const { sugestao, falta, origem } = sugerirLotes({ total, separados, saldos });
	if (falta <= 0.000001 && sugestao.length) return { lotes: sugestao, origem };
	return { pendente: true, sugestao, falta };
}

/**
 * Perdas já baixadas no apontamento (services/ppcp/apontamento.registrarPerda: PU com a chave da OP, o item do empenho e
 * COMPLEMENTO 'Perda no apontamento...', somadas também ao PERDIDO do empenho), por "item:produto".
 */
async function perdasBaixadas(id, t) {
	const linhas = await q(`SELECT ITEM item, PRODUTO produto, SUM(QUANTIDADE) quantidade FROM ${PRI()}.mvto_produtos
		WHERE CHAVE_MVTO = :id AND TIPO = 'PU' AND LOTE_MONTAGEM_ID IS NULL AND COMPLEMENTO LIKE 'Perda no apontamento%' GROUP BY ITEM, PRODUTO`, { id }, t); // estoque somente leitura
	return new Map(linhas.map((m) => [`${numero(m.item)}:${numero(m.produto)}`, arred(m.quantidade)]));
}

/** Estoque de cada (produto, setor) em prod_setor (só leitura; o saldo muda só pela rotina única de estoque). */
async function estoqueNosSetores(pares, t) {
	const lista = pares.filter((c) => numero(c.produto) && numero(c.setor));
	if (!lista.length) return new Map();
	const produtos = [...new Set(lista.map((c) => numero(c.produto)))];
	const linhas = await q(`SELECT PRODUTO produto, SETOR setor, ESTOQUE estoque FROM ${PRI()}.prod_setor WHERE PRODUTO IN (:produtos)`, { produtos }, t); // estoque somente leitura
	return new Map(linhas.map((l) => [`${numero(l.produto)}:${numero(l.setor)}`, arred(l.estoque)]));
}

/** Perdas da OP (apon_perda), com o significado do desktop: PRODUTO_ORIGINAL = componente, PRODUTO_PERDA = destino. */
async function lerPerdas(id, t) {
	const comMvto = await temColuna('apon_perda', 'MVTO_ID');
	const comOperacao = await temColuna('apon_perda', 'OPERACAO_PRODUCAO_ID');
	const comData = await temColuna('apon_perda', 'DATA_HORA');
	const linhas = await q(`SELECT ap.ITEM item, ap.PRODUTO_ORIGINAL produto, TRIM(po.DESCRICAO) descricao, ap.PRODUTO_PERDA destino, TRIM(pd.DESCRICAO) destino_descricao,
		ap.QTDE quantidade, TRIM(ap.LOTE) lote, ap.MOTIVO motivo, TRIM(m.DESCRICAO) motivo_descricao
		${comMvto ? ', ap.MVTO_ID mvto' : ', NULL mvto'}${comOperacao ? ', ap.OPERACAO_PRODUCAO_ID operacao' : ', NULL operacao'}
		${comData ? ", DATE_FORMAT(ap.DATA_HORA, '%Y-%m-%d %H:%i') data_hora" : ', NULL data_hora'}
		FROM ${PROD()}.apon_perda ap
		LEFT JOIN ${PUB()}.cad_prod po ON po.CODIGO = ap.PRODUTO_ORIGINAL
		LEFT JOIN ${PUB()}.cad_prod pd ON pd.CODIGO = ap.PRODUTO_PERDA
		LEFT JOIN ${PROD()}.motivo_perda m ON m.CODIGO = ap.MOTIVO
		WHERE ap.PRODUCAO = :id ORDER BY ap.ITEM`, { id }, t);
	return linhas.map((l) => ({
		item: numero(l.item), produto: numero(l.produto), descricao: l.descricao || '', destino: numero(l.destino), destino_descricao: l.destino_descricao || '',
		quantidade: arred(l.quantidade), lote: l.lote || '', motivo: numero(l.motivo), motivo_descricao: l.motivo_descricao || '', data_hora: l.data_hora || null,
		// Perda apontada (baixada do estoque no apontamento): só sai excluindo o apontamento
		origem: numero(l.mvto) || numero(l.operacao) ? 'apontamento' : 'ajuste', baixada: !!numero(l.mvto),
	}));
}

/**
 * O que impede excluir ou trocar o produto de um componente (dec. 6): baixa de estoque da OP para o item (PU, inclusive
 * perda no apontamento), perda registrada com o componente e lote separado para a OP (separação de estoque, 424.05).
 * Devolve a lista de textos (vazia = livre).
 */
async function vinculosDoComponente(id, c, t) {
	const [r] = await q(`SELECT
		(SELECT COUNT(*) FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :id AND m.TIPO = 'PU' AND m.ITEM = :item AND m.PRODUTO = :produto AND m.LOTE_MONTAGEM_ID IS NULL) baixas,
		(SELECT COUNT(*) FROM ${PROD()}.apon_perda ap WHERE ap.PRODUCAO = :id AND ap.PRODUTO_ORIGINAL = :produto) perdas,
		(SELECT COUNT(*) FROM ${PRI()}.lotes_series_orca lo JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = lo.LOTE_SERIE
			WHERE lo.LIG_ID_PRODUCAO = :id AND ls.PRODUTO = :produto AND lo.QTDE_SEPARADA > 0) separados`, { id, item: numero(c.item), produto: numero(c.produto) }, t); // estoque somente leitura
	const lista = [];
	if (numero(r && r.baixas)) lista.push(`${numero(r.baixas)} baixa(s) de estoque da ordem (perda apontada ou encerramento parcial)`);
	if (numero(r && r.perdas)) lista.push(`${numero(r.perdas)} perda(s) registrada(s) com este componente`);
	if (numero(r && r.separados)) lista.push(`${numero(r.separados)} lote(s)/série(s) separado(s) para a ordem`);
	return lista;
}

/* ------------------------------------------------------------------ validação (pura) */

/**
 * Valida e normaliza o ajuste enviado (ou o gravado, sem ajuste) contra os componentes da OP. Regras do
 * AjustesEmpenho.sbValidarSalvarClick do desktop, com as decisões de 19/11/2026:
 *   - componente da OP (item + produto), quantidades >= 0, setor existente;
 *   - setor zerado com utilizado → 422;
 *   - perdido menor que o já baixado como perda no apontamento → 422 (dec. 4; `baixadas` = perdasBaixadas());
 *   - utilizado obrigatório (INFORMA_UTILIZADO_AJUSTE_EMPENH): modo 'encerrar' bloqueia (422); modo 'ajuste' devolve
 *     o aviso (dec. 10).
 * opcoes: { modo: 'encerrar' | 'ajuste', baixadas: Map, decimais }. Devolve { ajuste, avisos } no modo 'ajuste' e a
 * lista do ajuste no modo 'encerrar' (contrato do encerramento).
 */
function ajusteValidado(componentes, enviado, p, setoresValidos, opcoes = {}) {
	const { modo = 'encerrar', baixadas = new Map(), decimais = null } = opcoes;
	const porChave = new Map(componentes.map((c) => [`${numero(c.item)}:${numero(c.produto)}`, c]));
	const ajuste = componentes.map((c) => ({ ...c, utilizado: numero(c.utilizado), perdido: numero(c.perdido), setor: numero(c.setor) }));
	const erros = [];
	if (Array.isArray(enviado)) {
		for (const e of enviado) {
			const c = porChave.get(`${numero(e.item)}:${numero(e.produto)}`);
			if (!c) { erros.push(`Componente ${e.produto} (item ${e.item}) não pertence à ordem.`); continue; }
			const nome = c.descricao || c.produto;
			const alvo = ajuste.find((a) => numero(a.item) === numero(c.item) && numero(a.produto) === numero(c.produto));
			const util = e.utilizado === undefined ? alvo.utilizado : Number(e.utilizado);
			const perd = e.perdido === undefined ? alvo.perdido : Number(e.perdido);
			if (!Number.isFinite(util) || util < 0 || !Number.isFinite(perd) || perd < 0) { erros.push(`Quantidades inválidas em ${nome}.`); continue; }
			if (decimais !== null && (casasDecimais(util) > decimais || casasDecimais(perd) > decimais)) {
				erros.push(`${nome}: a quantidade aceita até ${decimais} casa(s) decimal(is) nesta empresa.`);
				continue;
			}
			const setor = e.setor === undefined ? alvo.setor : numero(e.setor);
			if (setor && !setoresValidos.has(setor)) { erros.push(`Setor ${setor} inválido em ${nome}.`); continue; }
			Object.assign(alvo, { utilizado: arred(util), perdido: arred(perd), setor });
		}
	}
	for (const a of ajuste) {
		const nome = a.descricao || a.produto;
		const baixado = baixadas.get(`${numero(a.item)}:${numero(a.produto)}`) || 0;
		if (baixado > 0 && arred(a.perdido) + ATIVO_LOTE < baixado) {
			erros.push(`${nome}: o perdido (${arred(a.perdido)}) não pode ser menor que o já baixado como perda no apontamento (${baixado}).`);
		}
	}
	if (erros.length) throw new ErroAjuste(422, erros.join(' '), { erros });
	// Regras do AjustesEmpenho.sbValidarSalvarClick
	if (ajuste.some((a) => !a.setor && a.utilizado !== 0)) throw new ErroAjuste(422, 'Existem itens utilizados com o setor zerado: informe o setor de cada componente utilizado.');
	const informado = p.informaTodos ? ajuste.length > 0 && ajuste.every((a) => a.utilizado > 0) : ajuste.some((a) => numero(a.previsto) > 0 && a.utilizado > 0);
	const avisos = [];
	if (!informado) {
		const texto = p.informaTodos
			? 'informe a quantidade utilizada de todos os componentes (parâmetro "Quantidade utilizada obrigatória no ajuste de empenho")'
			: 'informe a quantidade utilizada de pelo menos um componente';
		if (modo === 'encerrar') throw new ErroAjuste(422, `Para encerrar, ${texto}.`);
		avisos.push(`Para encerrar a ordem, ${texto}.`);
	}
	return modo === 'encerrar' ? ajuste : { ajuste, avisos };
}

/**
 * Lotes enviados para um componente (regra pura): só para componente que controla lote; cada lote com saldo no setor
 * do componente (`saldos` = lotesConsultas.saldosNoSetor) e quantidade > 0; soma igual a utilizado + perdido.
 * Devolve { lotes: [{ lote_serie, quantidade, tipo }], avisos } ou lança 422.
 */
function lotesValidados(c, enviados, saldos, decimais = null) {
	const nome = c.descricao || c.produto;
	const lista = Array.isArray(enviados) ? enviados : [];
	if (String(c.lote_serie || '').toUpperCase() !== 'S') {
		if (lista.length) throw new ErroAjuste(422, `${nome} não controla lote/série: retire os lotes.`, { erros: [`${nome} não controla lote/série.`] });
		return { lotes: [], avisos: [] };
	}
	const erros = [];
	const avisos = [];
	const lotes = [];
	const usados = new Set();
	for (const l of lista) {
		const id = numero(l.lote_serie_id ?? l.lote_serie);
		const qtd = Number(l.quantidade);
		const tipo = String(l.tipo || 'U').toUpperCase() === 'P' ? 'P' : 'U';
		const saldo = (saldos || []).find((s) => numero(s.id) === id);
		if (!id || !saldo) { erros.push(`${nome}: o lote/série ${id || ''} não tem saldo no setor ${c.setor}.`); continue; }
		if (!Number.isFinite(qtd) || !(qtd > 0)) { erros.push(`${nome}: informe a quantidade do lote/série ${saldo.lote || saldo.serie || id}.`); continue; }
		if (decimais !== null && casasDecimais(qtd) > decimais) { erros.push(`${nome}: a quantidade do lote aceita até ${decimais} casa(s) decimal(is).`); continue; }
		if (usados.has(`${id}:${tipo}`)) { erros.push(`${nome}: o lote/série ${saldo.lote || saldo.serie || id} aparece mais de uma vez.`); continue; }
		usados.add(`${id}:${tipo}`);
		if (qtd > numero(saldo.saldo) + ATIVO_LOTE) avisos.push(`${nome}: o lote/série ${saldo.lote || saldo.serie || id} tem só ${numero(saldo.saldo)} no setor (informado ${arred(qtd)}).`);
		lotes.push({ lote_serie: id, quantidade: arred(qtd), tipo });
	}
	const total = arred(numero(c.utilizado) + numero(c.perdido));
	const soma = arred(lotes.reduce((s, l) => s + l.quantidade, 0));
	if (!erros.length && lista.length && Math.abs(soma - total) > 0.000001) {
		erros.push(`${nome}: a soma dos lotes/séries (${soma}) precisa ser igual ao utilizado + perdido (${total}).`);
	}
	if (!erros.length) erros.push(...lotesDeOutrasOrdens(lotes, saldos).map((x) => `${nome}: ${x}.`));
	if (erros.length) throw new ErroAjuste(422, erros.join(' '), { erros });
	return { lotes, avisos };
}

/* ------------------------------------------------------------------ gravação (na transação de quem chama) */

/** Grava setor, utilizado e perdido de um componente (por OP + ITEM + PRODUTO) e o ULTIMO_VALOR do desktop. */
async function gravarLinha(id, a, t) {
	await exec(`UPDATE ${PROD()}.ajuste_empenho ae SET ae.SETOR = :setor, ae.UTILIZADO = :utilizado, ae.PERDIDO = :perdido,
		ae.ULTIMO_VALOR = :utilizado - (SELECT COALESCE(SUM(m.QUANTIDADE), 0) FROM ${PRI()}.mvto_produtos m WHERE m.CHAVE_MVTO = :id AND m.PRODUTO = :produto AND m.TIPO = 'PU' AND m.LOTE_MONTAGEM_ID IS NULL AND IFNULL(m.COMPLEMENTO, '') NOT LIKE 'Perda no apontamento%')
		WHERE ae.PRODUCAO = :id AND ae.PRODUTO = :produto AND ae.ITEM = :item`,
	{ setor: numero(a.setor), utilizado: arred(a.utilizado), perdido: arred(a.perdido), id, produto: numero(a.produto), item: numero(a.item) }, t);
}

/**
 * Troca os lotes do empenho de um item (lotes_series_empenho), pela rotina única de estoque (services/estoque/movimento.js
 * → lotes.gravarEmpenho; a trava scripts/verificar_lotes.js não deixa gravar essa tabela em outro arquivo). Sem saldo.
 */
async function gravarLotes(id, item, lotes, t) {
	await require('../estoque/movimento').gravarLotesEmpenho({ producao: id, item, lotes }, { transaction: t });
}

const textoLotes = (lotes) => (lotes || []).map((l) => `${[l.lote, l.serie].filter(Boolean).join('/') || l.lote_serie || l.lote_serie_id} (${arred(l.quantidade)}${l.tipo === 'P' ? ', perdido' : ''})`).join(', ');

/** Produto para incluir/trocar: existente, ativo, com custo médio (× índice se indexado), unidade base e lote. */
async function lerProdutoComponente(codigo, indice, t) {
	const [p] = await q(`SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, COALESCE(p.ATIVO, 'S') ativo, p.GRUPO grupo, p.CONTR_LOTE_SERIE lote_serie,
		IF(p.INDEXADO = 'S' AND :indice > 0, p.CUSTO_MEDIO * :indice, p.CUSTO_MEDIO) custo, u.SIGLA sigla, u.FRACIONAVEL fracionavel
		FROM ${PUB()}.cad_prod p ${UNIDADE_BASE()} WHERE p.CODIGO = :codigo LIMIT 1`, { codigo: numero(codigo), indice: numero(indice) }, t);
	return p || null;
}

/* ------------------------------------------------------------------ casos de uso */

/** Contexto comum das gravações: OP travada e aberta, parâmetros, decimais, componentes travados. */
async function contextoGravacao(id, t) {
	const op = await lerOp(id, t, true);
	if (!op) throw new ErroAjuste(404, `Ordem de produção ${id} não encontrada.`);
	if (op.SITUACAO === 'E') throw new ErroAjuste(409, `A ordem de produção ${id} está encerrada: o ajuste de empenho fica só para consulta. Para ajustar, estorne o encerramento em PPCP > Ordens de produção.`);
	const [p, decimais, componentes] = await Promise.all([parametros(t), decimaisDaEmpresa(op.FILIAL, t), lerComponentes(id, t, true)]);
	return { op, p, decimais, componentes };
}

const resumoComponente = (c, nomeSetor = () => '') => ({
	produto: `${numero(c.produto)} - ${c.descricao || ''}`, previsto: arred(c.previsto ?? c.quantidade), utilizado: arred(c.utilizado), perdido: arred(c.perdido),
	setor: numero(c.setor) ? `${numero(c.setor)} - ${nomeSetor(c.setor)}` : '',
});
const ROTULOS = { produto: 'Componente', previsto: 'Quantidade prevista', utilizado: 'Utilizado', perdido: 'Perdido', setor: 'Setor', lotes: 'Lotes/séries', custo: 'Custo' };
const ROTULOS_PERDA = { componente: 'Componente', destino: 'Produto destino', quantidade: 'Quantidade', lote: 'Lote', motivo: 'Motivo' };

async function nomesSetores(t) {
	const todos = await q(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores WHERE CODIGO > 0 ORDER BY NOME`, {}, t);
	const mapa = new Map(todos.map((s) => [numero(s.codigo), s.nome]));
	return { todos, nome: (c) => mapa.get(numero(c)) || '', ativos: null };
}

/**
 * Empenho da OP para a tela (GET /ordens_producao/:id/empenho): cabeçalho, componentes por ITEM (previsto, setor,
 * utilizado, perdido, já baixado no apontamento, estoque no setor, lotes), perdas, setores do usuário, motivos,
 * parâmetros e avisos. OP encerrada vem com somente_leitura (dec. 5).
 */
async function ler(req, id) {
	const op = await lerOp(id);
	if (!op) throw new ErroAjuste(404, `Ordem de produção ${id} não encontrada.`);
	const [p, decimais, componentes, baixadas, lotes, perdas, setores, setoresNomes, motivos] = await Promise.all([
		parametros(), decimaisDaEmpresa(op.FILIAL), lerComponentes(id), perdasBaixadas(id), lotesDoEmpenhoDetalhados(id), lerPerdas(id),
		setoresDoUsuario(req), nomesSetores(),
		q(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao FROM ${PROD()}.motivo_perda WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY DESCRICAO`),
	]);
	const [produto] = await q(`SELECT TRIM(p.DESCRICAO) descricao, u.SIGLA sigla FROM ${PUB()}.cad_prod p ${UNIDADE_BASE()} WHERE p.CODIGO = :c LIMIT 1`, { c: op.PRODUTO });
	const estoques = await estoqueNosSetores(componentes);
	const somenteLeitura = op.SITUACAO === 'E';
	const avisos = [];
	const lista = componentes.map((c) => {
		const chave = `${numero(c.item)}:${numero(c.produto)}`;
		const baixado = baixadas.get(chave) || 0;
		const estoque = numero(c.setor) ? (estoques.get(`${numero(c.produto)}:${numero(c.setor)}`) || 0) : 0;
		const aBaixar = Math.max(0, arred(numero(c.utilizado) + numero(c.perdido) - baixado));
		const acima = !somenteLeitura && numero(c.setor) > 0 && aBaixar > estoque + ATIVO_LOTE;
		if (acima) avisos.push(`${c.descricao || c.produto}: utilizado + perdido a baixar (${aBaixar}) maior que o estoque do setor ${c.setor} (${estoque}).`);
		const lotesItem = lotes.get(String(numero(c.item))) || [];
		return {
			item: numero(c.item), produto: numero(c.produto), descricao: c.descricao || (c.descricao === null ? 'Produto não cadastrado' : ''), cadastrado: c.descricao !== null && c.descricao !== undefined,
			unidade: c.sigla_base || c.unidade || '', previsto: arred(c.previsto), utilizado: arred(c.utilizado), perdido: arred(c.perdido),
			baixado_perda: baixado, setor: numero(c.setor), setor_nome: setoresNomes.nome(c.setor), estoque_setor: estoque, acima_estoque: acima,
			custo: arred(c.custo, 5), custo_total_previsto: arred(numero(c.custo) * numero(c.previsto), 2), custo_total_real: arred(numero(c.custo) * (numero(c.utilizado) + numero(c.perdido)), 2),
			lote_serie: String(c.lote_serie || '').toUpperCase() === 'S', lotes: lotesItem,
			lotes_pendentes: String(c.lote_serie || '').toUpperCase() === 'S' && arred(numero(c.utilizado) + numero(c.perdido)) > 0
				&& Math.abs(arred(lotesItem.reduce((s, l) => s + l.quantidade, 0)) - arred(numero(c.utilizado) + numero(c.perdido))) > 0.000001,
		};
	});
	if (!somenteLeitura) {
		try {
			const { avisos: avisosRegra } = ajusteValidado(componentes, null, p, new Set(), { modo: 'ajuste' });
			avisos.push(...avisosRegra);
		} catch (erro) {
			// Dado antigo fora das regras (ex.: utilizado com setor zerado): vira aviso na leitura e é cobrado ao gravar
			if (!(erro instanceof ErroAjuste)) throw erro;
			avisos.push(erro.message);
		}
		if (p.loteObrigatorio) lista.filter((c) => c.lotes_pendentes).forEach((c) => avisos.push(`${c.descricao}: informe os lotes/séries (parâmetro "Lote/série obrigatório no ajuste de empenho").`));
	}
	return {
		codigo: numero(op.CODIGO), cod_producao: op.COD_PRODUCAO || '', situacao: op.SITUACAO, filial: numero(op.FILIAL), quantidade: arred(op.QUANTIDADE),
		inicio: op.INICIO || '', termino: op.TERMINO || '', lote: op.LOTE || '',
		produto: { codigo: numero(op.PRODUTO), descricao: produto ? produto.descricao : '', unidade: produto ? produto.sigla || '' : '' },
		somente_leitura: somenteLeitura,
		aviso_somente_leitura: somenteLeitura ? 'Ordem encerrada: o ajuste de empenho fica só para consulta. Para ajustar, estorne o encerramento em PPCP > Ordens de produção.' : '',
		componentes: lista, perdas, setores, todos_setores: setoresNomes.todos, motivos,
		parametros: { informa_utilizado_todos: p.informaTodos, lote_obrigatorio: p.loteObrigatorio, cod_prod_producao: p.codProdProducao, decimais },
		custo_total_previsto: arred(lista.reduce((s, c) => s + c.custo_total_previsto, 0), 2), custo_total_real: arred(lista.reduce((s, c) => s + c.custo_total_real, 0), 2),
		avisos,
	};
}

/**
 * Grava o ajuste (PUT /ordens_producao/:id/empenho): { componentes: [{ item, produto, utilizado?, perdido?, setor?,
 * lotes?: [{ lote_serie_id, quantidade, tipo: 'U' | 'P' }] }] }. Só os componentes enviados mudam; sem movimento de
 * estoque (dec. 3). Devolve { alterados: [{ item, antes, depois, descricao }], avisos }.
 */
async function gravar(req, id, corpo = {}) {
	const enviados = Array.isArray(corpo.componentes) ? corpo.componentes : null;
	if (!enviados || !enviados.length) throw new ErroAjuste(422, 'Informe os componentes do ajuste.', { erros: ['componentes'] });
	return dbPrincipal.transaction(async (t) => {
		const { p, decimais, componentes } = await contextoGravacao(id, t);
		const baixadas = await perdasBaixadas(id, t);
		const setoresValidos = new Set((await q(`SELECT CODIGO FROM ${PRI()}.setores WHERE CODIGO > 0 AND COALESCE(ATIVO, 'S') <> 'N'`, {}, t)).map((s) => numero(s.CODIGO)));
		const { ajuste, avisos } = ajusteValidado(componentes, enviados, p, setoresValidos, { modo: 'ajuste', baixadas, decimais });

		// Setor trocado precisa ser um setor do usuário (setores_vendedor), como a busca de setor do desktop e o encerramento
		const meus = new Set((await setoresDoUsuario(req, t)).map((s) => numero(s.codigo)));
		const trocados = ajuste.filter((a, i) => a.setor && a.setor !== numero(componentes[i].setor) && !meus.has(a.setor));
		if (trocados.length) throw new ErroAjuste(422, `Você não tem acesso ao setor escolhido para ${trocados.map((f) => f.descricao || f.produto).join(', ')}.`, { erros: trocados.map((f) => `setor:${f.item}`) });
		// Os lotes separados são os do setor do componente: com separação, o setor não muda
		const separados = await lotesSeparados(id, t);
		const presos = ajuste.filter((a, i) => a.setor !== numero(componentes[i].setor) && separados.has(String(numero(a.item))));
		if (presos.length) throw new ErroAjuste(409, `${presos.map((a) => a.descricao || a.produto).join(', ')}: há lotes separados no setor atual. Para mudar o setor, retire antes a separação em PPCP > Ordens de produção > Mais ações > Separar estoque.`, { erros: presos.map((a) => `setor:${a.item}`) });

		// Lotes: os enviados (validados contra o saldo no setor) ou os já gravados; "Lote obrigatório" exige-os (dec. 9)
		const gravados = await lotesDoEmpenhoDetalhados(id, t);
		const lotesNovos = new Map();
		const erros = [];
		for (const e of enviados) {
			const a = ajuste.find((x) => numero(x.item) === numero(e.item) && numero(x.produto) === numero(e.produto));
			if (!a || e.lotes === undefined) continue;
			try {
				const saldos = Array.isArray(e.lotes) && e.lotes.length ? await lotesConsultas.saldosNoSetor(a.produto, a.setor, t, { producao: id, item: a.item }) : [];
				const r = lotesValidados(a, e.lotes, saldos, decimais);
				lotesNovos.set(numero(a.item), r.lotes);
				avisos.push(...r.avisos);
			} catch (erro) {
				if (!(erro instanceof ErroAjuste)) throw erro;
				erros.push(...(erro.extra.erros || [erro.message]));
			}
		}
		if (erros.length) throw new ErroAjuste(422, erros.join(' '), { erros });
		const pendentes = [];
		for (const a of ajuste) {
			if (String(a.lote_serie || '').toUpperCase() !== 'S') continue;
			const total = arred(a.utilizado + a.perdido);
			const lotes = lotesNovos.has(numero(a.item)) ? lotesNovos.get(numero(a.item)) : (gravados.get(String(numero(a.item))) || []);
			const soma = arred(lotes.reduce((s, l) => s + numero(l.quantidade), 0));
			if (total > 0 && Math.abs(soma - total) > 0.000001) {
				const texto = `${a.descricao || a.produto} (utilizado + perdido ${total}; lotes ${soma})`;
				if (p.loteObrigatorio) pendentes.push(texto);
				else avisos.push(`${texto}: os lotes/séries serão escolhidos no encerramento (${separados.has(String(numero(a.item))) ? 'os separados para a ordem e depois os' : 'os'} mais antigos com saldo no setor), se não forem informados aqui.`);
			}
		}
		if (pendentes.length) {
			throw new ErroAjuste(422, `Informe os lotes/séries de ${pendentes.join('; ')} (parâmetro "Lote/série obrigatório no ajuste de empenho").`, { erros: pendentes, lotes_pendentes: true });
		}

		// Estoque do setor: só aviso (o encerramento é quem baixa e confere o saldo pela rotina única)
		const estoques = await estoqueNosSetores(ajuste, t);
		for (const a of ajuste) {
			const aBaixar = Math.max(0, arred(a.utilizado + a.perdido - (baixadas.get(`${numero(a.item)}:${numero(a.produto)}`) || 0)));
			const estoque = estoques.get(`${numero(a.produto)}:${numero(a.setor)}`) || 0;
			if (a.setor && aBaixar > estoque + ATIVO_LOTE) avisos.push(`${a.descricao || a.produto}: utilizado + perdido a baixar (${aBaixar}) maior que o estoque do setor ${a.setor} (${estoque}).`);
		}

		const { nome } = await nomesSetores(t);
		const alterados = [];
		for (let i = 0; i < ajuste.length; i += 1) {
			const a = ajuste[i];
			const c = componentes[i];
			const foiEnviado = enviados.some((e) => numero(e.item) === numero(a.item) && numero(e.produto) === numero(a.produto));
			if (!foiEnviado) continue;
			const mudouLinha = numero(c.utilizado) !== a.utilizado || numero(c.perdido) !== a.perdido || numero(c.setor) !== a.setor || c.ultimo_valor === null || c.ultimo_valor === undefined;
			const lotesAntes = gravados.get(String(numero(a.item))) || [];
			const lotesDepois = lotesNovos.has(numero(a.item)) ? lotesNovos.get(numero(a.item)) : null;
			if (mudouLinha) await gravarLinha(id, a, t);
			if (lotesDepois) await gravarLotes(id, a.item, lotesDepois, t);
			const antes = { ...resumoComponente(c, nome), lotes: textoLotes(lotesAntes) };
			const depois = { ...resumoComponente(a, nome), lotes: lotesDepois ? textoLotes(await nomearLotes(lotesDepois, t)) : antes.lotes };
			alterados.push({ item: numero(a.item), descricao: `item ${numero(a.item)} - ${numero(a.produto)} ${a.descricao || ''}`.trim(), antes, depois });
		}
		return { alterados, avisos };
	});
}

/** Lotes com o número do lote/série (para o log). */
async function nomearLotes(lotes, t) {
	const ids = [...new Set(lotes.map((l) => numero(l.lote_serie)).filter(Boolean))];
	if (!ids.length) return lotes;
	const linhas = await q(`SELECT CODIGO id, TRIM(LOTE) lote, TRIM(SERIE) serie FROM ${PUB()}.lotes_series WHERE CODIGO IN (:ids)`, { ids }, t);
	const mapa = new Map(linhas.map((l) => [numero(l.id), l]));
	return lotes.map((l) => ({ ...l, lote: (mapa.get(numero(l.lote_serie)) || {}).lote || '', serie: (mapa.get(numero(l.lote_serie)) || {}).serie || '' }));
}

/** Validação comum do componente novo/trocado: produto, quantidade e setor (lista de problemas). */
async function validarComponente(req, ctx, dados, { itemAtual = null, mesmoGrupoDe = null, produtoAtual = null, setorAtual = null, quantidadeAtual = null } = {}, t) {
	const problemas = [];
	const produto = await lerProdutoComponente(dados.produto, ctx.p.indice, t);
	if (!numero(dados.produto)) problemas.push('Informe o produto do componente.');
	else if (!produto) problemas.push(`Produto ${dados.produto} não encontrado.`);
	else {
		if (produto.ativo === 'N' && numero(produto.codigo) !== numero(produtoAtual)) problemas.push(`O produto ${produto.codigo} - ${produto.descricao} está inativo.`);
		if (numero(produto.codigo) === numero(ctx.op.PRODUTO)) problemas.push('O próprio produto da ordem não pode ser componente dela.');
		const repetido = ctx.componentes.find((c) => numero(c.produto) === numero(produto.codigo) && numero(c.item) !== numero(itemAtual));
		if (repetido) problemas.push(`O produto ${produto.codigo} - ${produto.descricao} já é o componente do item ${repetido.item} desta ordem.`);
		if (mesmoGrupoDe !== null && numero(produto.grupo) !== numero(mesmoGrupoDe)) problemas.push(`O produto selecionado não pertence ao mesmo grupo do produto a ser substituído (Grupo ${mesmoGrupoDe}).`);
	}
	const quantidade = Number(dados.quantidade);
	if (!Number.isFinite(quantidade) || !(quantidade > 0)) problemas.push('Informe a quantidade prevista (maior que zero).');
	else if (quantidadeAtual !== null && arred(quantidade) === arred(quantidadeAtual)) { /* quantidade gravada (escalada pela OP) não é conferida de novo */ }
	else if (casasDecimais(quantidade) > ctx.decimais) problemas.push(`A quantidade aceita até ${ctx.decimais} casa(s) decimal(is) nesta empresa.`);
	else if (produto && produto.fracionavel === 'N' && !Number.isInteger(quantidade)) problemas.push(`A unidade ${produto.sigla || 'do produto'} não é fracionável: informe a quantidade sem casas decimais.`);
	const setor = numero(dados.setor);
	if (!setor) problemas.push('Informe o setor de onde sai o estoque do componente.');
	else if (setor !== numero(setorAtual)) {
		const [s] = await q(`SELECT CODIGO, COALESCE(ATIVO, 'S') ATIVO FROM ${PRI()}.setores WHERE CODIGO = :s`, { s: setor }, t);
		if (!s || s.ATIVO === 'N') problemas.push(`Setor ${setor} não encontrado ou inativo.`);
		else if (!(await setoresDoUsuario(req, t)).some((x) => numero(x.codigo) === setor)) problemas.push(`Você não tem acesso ao setor ${setor}.`);
	}
	if (problemas.length) throw new ErroAjuste(422, problemas.join(' '), { erros: problemas });
	return { produto, quantidade: arred(quantidade), setor };
}

/**
 * Inclui um componente (POST /ordens_producao/:id/empenho/componentes { produto, quantidade, setor }): ITEM = máximo + 1,
 * custo médio atual (× índice se indexado), setor obrigatório (dec. 6). Devolve { item, depois, descricao }.
 */
async function incluirComponente(req, id, dados = {}) {
	return dbPrincipal.transaction(async (t) => {
		const ctx = await contextoGravacao(id, t);
		const v = await validarComponente(req, ctx, dados, {}, t);
		const item = ctx.componentes.reduce((m, c) => Math.max(m, numero(c.item)), 0) + 1;
		const custo = arred(v.produto.custo, 5);
		await exec(`INSERT INTO ${PROD()}.ajuste_empenho (PRODUCAO, PRODUTO, ITEM, CUSTO, QUANTIDADE, UTILIZADO, PERDIDO, DEVOLVIDO, SUBST, PROD_SUBST, QTDE_PROD, LOTE_PRODUTO, SETOR)
			VALUES (:id, :produto, :item, :custo, :quantidade, 0, 0, 0, 0, 0, 0, '0', :setor)`, { id, produto: numero(v.produto.codigo), item, custo, quantidade: v.quantidade, setor: v.setor }, t);
		const { nome } = await nomesSetores(t);
		const depois = { ...resumoComponente({ produto: v.produto.codigo, descricao: v.produto.descricao, previsto: v.quantidade, utilizado: 0, perdido: 0, setor: v.setor }, nome), custo };
		return { item, depois, descricao: `item ${item} - ${v.produto.codigo} ${v.produto.descricao}` };
	});
}

/**
 * Altera um componente (PUT /ordens_producao/:id/empenho/componentes/:item { produto?, quantidade?, setor? }): troca o
 * produto e/ou muda a quantidade prevista e o setor. Trocar o produto de um item com baixa, perda registrada ou lote
 * separado responde 409 (dec. 6); o item trocado recomeça com utilizado/perdido 0, o custo médio atual do produto novo
 * e sem lotes. opcoes (painel de operações, dec. 14): { mesmoGrupo, atualizarTransferencias }.
 */
async function trocarComponente(req, id, item, dados = {}, opcoes = {}) {
	return dbPrincipal.transaction(async (t) => {
		const ctx = await contextoGravacao(id, t);
		const c = ctx.componentes.find((x) => numero(x.item) === numero(item));
		if (!c) throw new ErroAjuste(404, `O item ${item} não existe no empenho da ordem ${id}.`);
		const novoProduto = dados.produto === undefined || dados.produto === null || dados.produto === '' ? numero(c.produto) : numero(dados.produto);
		const trocaProduto = novoProduto !== numero(c.produto);
		const v = await validarComponente(req, ctx, {
			produto: novoProduto, quantidade: dados.quantidade === undefined ? numero(c.previsto) : dados.quantidade, setor: dados.setor === undefined ? numero(c.setor) : dados.setor,
		}, { itemAtual: c.item, mesmoGrupoDe: opcoes.mesmoGrupo && trocaProduto ? numero(c.grupo) : null, produtoAtual: c.produto, setorAtual: c.setor, quantidadeAtual: numero(c.previsto) }, t);
		if (trocaProduto) {
			const vinculos = await vinculosDoComponente(id, c, t);
			if (vinculos.length) {
				throw new ErroAjuste(409, `O componente ${c.produto} - ${c.descricao || ''} (item ${c.item}) não pode ser trocado: tem ${vinculos.join(', ')}. Ajuste o utilizado e o perdido dele e inclua o produto novo como outro componente.`, { vinculos });
			}
		}
		if (!trocaProduto && String(c.lote_serie || '').toUpperCase() === 'S') {
			const separado = arred(((await lotesSeparados(id, t)).get(String(numero(c.item))) || []).reduce((s, l) => s + l.quantidade, 0));
			if (separado > 0 && (v.setor !== numero(c.setor) || (v.quantidade < numero(c.previsto) && v.quantidade + ATIVO_LOTE < separado))) {
				throw new ErroAjuste(409, `O componente ${c.produto} - ${c.descricao || ''} (item ${c.item}) tem ${separado} separado para a ordem no setor ${numero(c.setor)}: para mudar o setor ou prever menos que o separado, ajuste antes a separação em PPCP > Ordens de produção > Mais ações > Separar estoque.`, { vinculos: ['separacao'] });
			}
		}
		if (v.setor !== numero(c.setor) && String(c.lote_serie || '').toUpperCase() === 'S') {
			// Lotes escolhidos no setor antigo não valem no setor novo
			await gravarLotes(id, c.item, [], t);
		}
		const custo = trocaProduto ? arred(v.produto.custo, 5) : arred(c.custo, 5);
		if (trocaProduto) {
			await exec(`UPDATE ${PROD()}.ajuste_empenho SET PRODUTO = :novo, CUSTO = :custo, QUANTIDADE = :quantidade, SETOR = :setor, UTILIZADO = 0, PERDIDO = 0, ULTIMO_VALOR = NULL
				WHERE PRODUCAO = :id AND ITEM = :item AND PRODUTO = :produto`, { novo: novoProduto, custo, quantidade: v.quantidade, setor: v.setor, id, item: numero(c.item), produto: numero(c.produto) }, t);
			await gravarLotes(id, c.item, [], t);
			if (opcoes.atualizarTransferencias) {
				// Transferências ainda em aberto para a OP com o produto antigo passam ao novo (como o painel de operações já fazia)
				await exec(`UPDATE ${PRI()}.prod_movint pm JOIN ${PRI()}.movinterno m ON m.CODIGO = pm.CODIGO SET pm.PRODUTO = :novo, pm.CUSTO = :custo
					WHERE pm.ORDEM_PRODUCAO_ID = :id AND pm.PRODUTO = :produto AND m.SITUACAO = 'A'`, { novo: novoProduto, custo, id, produto: numero(c.produto) }, t);
			}
		} else {
			await exec(`UPDATE ${PROD()}.ajuste_empenho SET QUANTIDADE = :quantidade, SETOR = :setor WHERE PRODUCAO = :id AND ITEM = :item AND PRODUTO = :produto`,
				{ quantidade: v.quantidade, setor: v.setor, id, item: numero(c.item), produto: numero(c.produto) }, t);
		}
		const { nome } = await nomesSetores(t);
		const antes = { ...resumoComponente(c, nome), custo: arred(c.custo, 5) };
		const depois = { ...resumoComponente({ produto: novoProduto, descricao: v.produto.descricao, previsto: v.quantidade, utilizado: trocaProduto ? 0 : c.utilizado, perdido: trocaProduto ? 0 : c.perdido, setor: v.setor }, nome), custo };
		return { item: numero(c.item), trocaProduto, antes, depois, descricao: `item ${numero(c.item)} - ${novoProduto} ${v.produto.descricao}`, produtoAnterior: { codigo: numero(c.produto), descricao: c.descricao || '' }, produtoNovo: { codigo: novoProduto, descricao: v.produto.descricao } };
	});
}

/**
 * Exclui um componente (DELETE /ordens_producao/:id/empenho/componentes/:item): 409 com baixa, perda registrada ou lote
 * separado (dec. 6); a ordem fica com pelo menos um componente (422). Apaga também os lotes do empenho do item.
 */
async function excluirComponente(req, id, item) {
	return dbPrincipal.transaction(async (t) => {
		const ctx = await contextoGravacao(id, t);
		const c = ctx.componentes.find((x) => numero(x.item) === numero(item));
		if (!c) throw new ErroAjuste(404, `O item ${item} não existe no empenho da ordem ${id}.`);
		const vinculos = await vinculosDoComponente(id, c, t);
		if (vinculos.length) {
			throw new ErroAjuste(409, `O componente ${c.produto} - ${c.descricao || ''} (item ${c.item}) não pode ser excluído: tem ${vinculos.join(', ')}. Zere o utilizado dele no ajuste em vez de excluir.`, { vinculos });
		}
		if (ctx.componentes.length <= 1) throw new ErroAjuste(422, 'A ordem de produção precisa de pelo menos um componente: inclua outro antes de excluir este.');
		await exec(`DELETE FROM ${PROD()}.ajuste_empenho WHERE PRODUCAO = :id AND ITEM = :item AND PRODUTO = :produto`, { id, item: numero(c.item), produto: numero(c.produto) }, t);
		await gravarLotes(id, c.item, [], t);
		const { nome } = await nomesSetores(t);
		return { item: numero(c.item), antes: { ...resumoComponente(c, nome), custo: arred(c.custo, 5) }, descricao: `item ${numero(c.item)} - ${numero(c.produto)} ${c.descricao || ''}`.trim() };
	});
}

/**
 * Registra uma perda (POST /ordens_producao/:id/empenho/perdas { item (do componente), produto_destino, motivo,
 * quantidade, lote?, perdido_componente? }) em apon_perda como o desktop: PRODUTO_ORIGINAL = componente, PRODUTO_PERDA =
 * produto destino (sem destino, o próprio componente). Só registro, sem estoque: o destino diferente do
 * componente entra no estoque no encerramento da OP (services/ppcp/perda_destino.js). Com perdido_componente,
 * grava também o perdido do componente (o "Qtde. prod. origem" do desktop), não menor que o já baixado (dec. 4).
 */
async function registrarPerda(req, id, dados = {}) {
	return dbPrincipal.transaction(async (t) => {
		const ctx = await contextoGravacao(id, t);
		const problemas = [];
		const c = ctx.componentes.find((x) => numero(x.item) === numero(dados.item));
		if (!c) problemas.push('Escolha o componente de origem da perda (um componente desta ordem).');
		const destinoCodigo = numero(dados.produto_destino) || (c ? numero(c.produto) : 0);
		const [destino] = destinoCodigo ? await q(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, COALESCE(ATIVO, 'S') ativo FROM ${PUB()}.cad_prod WHERE CODIGO = :c`, { c: destinoCodigo }, t) : [];
		if (numero(dados.produto_destino) && !destino) problemas.push(`Produto destino ${dados.produto_destino} não encontrado.`);
		else if (destino && destino.ativo === 'N' && destinoCodigo !== numero(c && c.produto)) problemas.push(`O produto destino ${destino.codigo} - ${destino.descricao} está inativo.`);
		const [motivo] = numero(dados.motivo) ? await q(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, COALESCE(ATIVO, 'S') ativo FROM ${PROD()}.motivo_perda WHERE CODIGO = :m`, { m: numero(dados.motivo) }, t) : [];
		if (!motivo) problemas.push('Escolha o motivo da perda.');
		else if (motivo.ativo === 'N') problemas.push(`O motivo ${motivo.descricao} está inativo.`);
		const quantidade = Number(dados.quantidade);
		if (!Number.isFinite(quantidade) || !(quantidade > 0)) problemas.push('Informe a quantidade perdida (maior que zero).');
		else if (casasDecimais(quantidade) > ctx.decimais) problemas.push(`A quantidade aceita até ${ctx.decimais} casa(s) decimal(is) nesta empresa.`);
		const lote = String(dados.lote || '').trim();
		if (lote.length > 255) problemas.push('Lote: no máximo 255 caracteres.');
		let perdidoComponente = null;
		if (c && dados.perdido_componente !== undefined && dados.perdido_componente !== null && dados.perdido_componente !== '') {
			perdidoComponente = Number(dados.perdido_componente);
			const baixado = (await perdasBaixadas(id, t)).get(`${numero(c.item)}:${numero(c.produto)}`) || 0;
			if (!Number.isFinite(perdidoComponente) || perdidoComponente < 0) problemas.push('Perdido do componente inválido.');
			else if (perdidoComponente + ATIVO_LOTE < baixado) problemas.push(`O perdido do componente (${arred(perdidoComponente)}) não pode ser menor que o já baixado como perda no apontamento (${baixado}).`);
		}
		if (problemas.length) throw new ErroAjuste(422, problemas.join(' '), { erros: problemas });

		const [prox] = await q(`SELECT COALESCE(MAX(ITEM), 0) + 1 item FROM ${PROD()}.apon_perda WHERE PRODUCAO = :id FOR UPDATE`, { id }, t);
		const extras = {};
		if (await temColuna('apon_perda', 'SETOR')) extras.SETOR = numero(c.setor) || null;
		if (await temColuna('apon_perda', 'USUARIO_ID')) extras.USUARIO_ID = numero(req && req.userId) || null;
		if (await temColuna('apon_perda', 'DATA_HORA')) extras.DATA_HORA = agora();
		const colunas = ['ITEM', 'PRODUCAO', 'PRODUTO_ORIGINAL', 'PRODUTO_PERDA', 'QTDE', 'LOTE', 'MOTIVO', ...Object.keys(extras)];
		const valores = { ITEM: numero(prox && prox.item) || 1, PRODUCAO: id, PRODUTO_ORIGINAL: numero(c.produto), PRODUTO_PERDA: destinoCodigo, QTDE: arred(quantidade), LOTE: lote || null, MOTIVO: numero(motivo.codigo), ...extras };
		await exec(`INSERT INTO ${PROD()}.apon_perda (${colunas.join(', ')}) VALUES (${colunas.map((x) => `:${x}`).join(', ')})`, valores, t);

		let componente = null;
		if (perdidoComponente !== null && arred(perdidoComponente) !== arred(c.perdido)) {
			await gravarLinha(id, { ...c, perdido: arred(perdidoComponente) }, t);
			const { nome } = await nomesSetores(t);
			componente = { item: numero(c.item), descricao: `item ${numero(c.item)} - ${numero(c.produto)} ${c.descricao || ''}`.trim(), antes: resumoComponente(c, nome), depois: resumoComponente({ ...c, perdido: arred(perdidoComponente) }, nome) };
		}
		const depois = {
			componente: `${numero(c.produto)} - ${c.descricao || ''} (item ${numero(c.item)})`, destino: `${destinoCodigo} - ${destino ? destino.descricao : ''}`,
			quantidade: arred(quantidade), lote, motivo: `${motivo.codigo} - ${motivo.descricao}`,
		};
		return { item: valores.ITEM, depois, componente, descricao: `perda ${valores.ITEM}` };
	});
}

/**
 * Remove uma perda registrada (DELETE /ordens_producao/:id/empenho/perdas/:item). A perda apontada (baixada do estoque
 * no apontamento) responde 409: sai excluindo o apontamento, que estorna a baixa.
 */
async function removerPerda(req, id, item) {
	return dbPrincipal.transaction(async (t) => {
		await contextoGravacao(id, t);
		const perda = (await lerPerdas(id, t)).find((x) => x.item === numero(item));
		if (!perda) throw new ErroAjuste(404, `A perda ${item} não existe nesta ordem.`);
		if (perda.origem === 'apontamento') {
			throw new ErroAjuste(409, `A perda ${item} foi apontada na operação${perda.baixada ? ' e já baixou o componente do estoque' : ''}: para desfazer, exclua o apontamento em PPCP > Operações/Apontamentos.`, { vinculos: ['apontamento'] });
		}
		await exec(`DELETE FROM ${PROD()}.apon_perda WHERE PRODUCAO = :id AND ITEM = :item`, { id, item: numero(item) }, t);
		const antes = {
			componente: `${perda.produto} - ${perda.descricao}`, destino: `${perda.destino} - ${perda.destino_descricao}`, quantidade: perda.quantidade, lote: perda.lote,
			motivo: `${perda.motivo} - ${perda.motivo_descricao}`,
		};
		return { item: numero(item), antes, descricao: `perda ${numero(item)}` };
	});
}

/**
 * Lotes com saldo no setor de um componente (GET /ordens_producao/:id/empenho/componentes/:item/lotes?setor=), os já
 * escolhidos e a sugestão para utilizado + perdido: os separados para a ordem e, no que faltar, FIFO do desktop (sem
 * limitar aos separados, pergunta B). O separado para outras ordens não entra no saldo.
 */
async function lotesDisponiveis(id, item, setorInformado) {
	const c = (await lerComponentes(id)).find((x) => numero(x.item) === numero(item));
	if (!c) throw new ErroAjuste(404, `O item ${item} não existe no empenho da ordem ${id}.`);
	if (String(c.lote_serie || '').toUpperCase() !== 'S') throw new ErroAjuste(422, `${c.descricao || c.produto} não controla lote/série.`);
	const setor = numero(setorInformado) || numero(c.setor);
	if (!setor) throw new ErroAjuste(422, 'Informe o setor do componente para ver os lotes com saldo.');
	const saldos = (await lotesConsultas.saldosNoSetor(c.produto, setor, null, { producao: id, item: c.item })).filter((s) => numero(s.saldo) > 0);
	const total = arred(numero(c.utilizado) + numero(c.perdido));
	const separados = (await lotesSeparados(id)).get(String(numero(c.item))) || [];
	const sugerido = sugerirLotes({ total, separados: setor === numero(c.setor) ? separados : [], saldos });
	return {
		item: numero(c.item), produto: numero(c.produto), descricao: c.descricao || '', setor, total,
		lotes: saldos.map((s) => ({ lote_serie_id: numero(s.id), lote: s.lote || '', serie: s.serie || '', validade: s.validade || null, saldo: arred(s.saldo) })),
		escolhidos: (await lotesDoEmpenhoDetalhados(id)).get(String(numero(c.item))) || [],
		separados: separados.map(({ lote_serie, ...l }) => ({ lote_serie_id: lote_serie, ...l })),
		sugestao: sugerido.sugestao.map((x) => ({ lote_serie_id: numero(x.lote_serie), quantidade: arred(x.quantidade) })), falta: arred(sugerido.falta),
	};
}

/**
 * A OP tem ajuste de empenho gravado? (trava da alteração da OP, dec. 7). Expressão SQL (parâmetro :id = código da OP)
 * que soma: linhas com utilizado/perdido diferente de zero, ULTIMO_VALOR gravado (o Salvar do desktop, a tela e o
 * encerramento gravam) ou item 0 (componente incluído pelo desktop); lotes do empenho; perdas registradas; e alterações
 * do empenho pela tela do SAX Web (log_alteracao da tabela ajuste_empenho: componente incluído, trocado, excluído ou setor
 * mudado). Usada dentro da consulta de quem chama (services/ppcp/ordem_producao.lerAtual, na transação dele).
 */
function sqlAjusteGravado() {
	return `((SELECT COUNT(*) FROM ${PROD()}.ajuste_empenho a WHERE a.PRODUCAO = :id AND (a.UTILIZADO <> 0 OR a.PERDIDO <> 0 OR a.ULTIMO_VALOR IS NOT NULL OR a.ITEM = 0))
		+ (SELECT COUNT(*) FROM ${PRI()}.lotes_series_empenho l WHERE l.LIG_ID_PRODUCAO = :id)
		+ (SELECT COUNT(*) FROM ${PROD()}.apon_perda ap WHERE ap.PRODUCAO = :id)
		+ (SELECT COUNT(*) FROM ${bancoEmpresa.banco('xlog')}.log_alteracao g WHERE g.TABELA = 'ajuste_empenho' AND g.REGISTRO_ID = CAST(:id AS CHAR)))`;
}

module.exports = {
	ErroAjuste, ROTULOS, ROTULOS_PERDA, casasDecimais, parametros, decimaisDaEmpresa, setoresDoUsuario, lerOp, lerComponentes, lotesDoEmpenho,
	lotesDoEmpenhoDetalhados, lotesDoComponente, lotesSeparados, sugerirLotes, lotesDeOutrasOrdens, perdasBaixadas, estoqueNosSetores, lerPerdas, vinculosDoComponente, ajusteValidado,
	lotesValidados, gravarLinha, gravarLotes, ler, gravar, incluirComponente, trocarComponente, excluirComponente, registrarPerda, removerPerda,
	lotesDisponiveis, sqlAjusteGravado,
};
