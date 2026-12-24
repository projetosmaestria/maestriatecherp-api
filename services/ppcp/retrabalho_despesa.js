const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const vencimentos = require('../../utils/vencimento');

/*
 * PPCP > Retrabalhos > Despesas (docs/retrabalhos/despesas.md; scripts_banco/script_retrabalho_despesas.sql).
 * Várias despesas por retrabalho, lançadas no SAX Web ou no aplicativo (1048.10), com o comprovante (foto/PDF) nos
 * anexos do retrabalho (retrabalho_anexo.DESPESA). A despesa fica gravada SEM financeiro: ao ser aprovada (1048.11,
 * só pelo SAX Web) gera o título a pagar em aberto para o fornecedor do comprovante (financeiro.ct_pagar, pelas
 * regras do Contas a pagar: fornecedor liberado ao colaborador, centro de custo obrigatório da empresa, teto de gastos;
 * o título entra na alçada pelo gatilho de ct_pagar como qualquer título). Aprovar = gerar o título, um passo só.
 *   Situação: P aguardando aprovação (altera e exclui) → A aprovada (travada) ou R recusada (com o motivo).
 *   Lançamento: data, descrição e valor obrigatórios; fornecedor, documento, vencimento, plano e centro opcionais.
 *   Aprovação: fornecedor, vencimento, plano financeiro e centro de custo obrigatórios (os do corpo completam os vazios).
 * O custo do retrabalho soma as pendentes e as aprovadas (recusadas ficam fora).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const FIN = () => `${P()}_financeiro`;
const consultar = (sql, replacements = {}, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => db.query(sql, { replacements, transaction });

const SITUACOES = { P: 'Aguardando aprovação', A: 'Aprovada', R: 'Recusada' };
const ORIGENS = { W: 'MaestriaTech', A: 'Aplicativo', M: 'Outros custos (migrado)' };
const MAX_DESCRICAO = 255;
const MAX_DOCUMENTO = 30;
const MAX_MOTIVO = 255;
const VALOR_MAXIMO = 99999999.99;

const ROTULOS = {
	retrabalho: 'Retrabalho', data: 'Data', descricao: 'Descrição', valor: 'Valor', fornecedor: 'Fornecedor', documento: 'Documento',
	vencimento: 'Vencimento', plano: 'Plano financeiro', centro: 'Centro de custo', situacao: 'Situação', motivo_recusa: 'Motivo da recusa',
	titulo: 'Título a pagar', comprovante: 'Comprovante', origem: 'Origem',
};

class ErroDespesa extends Error {
	constructor(status, message, erros) { super(message); this.status = status; if (erros) this.erros = erros; }
}

const pad2 = (n) => String(n).padStart(2, '0');
function hoje() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function agora() { const d = new Date(); return `${hoje()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; }
const texto = (v) => (v === undefined || v === null ? '' : String(v).replace(/\s+/g, ' ').trim());
const inteiro = (v) => { const n = parseInt(String(v === undefined || v === null ? '' : v).trim(), 10); return Number.isInteger(n) && n > 0 ? n : 0; };
const dinheiro = (v) => Math.round((Number(v) || 0) * 100) / 100;
const moedaBr = (v) => dinheiro(v).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : '');

function dataValida(v) {
	const t = String(v || '').trim().slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
	const d = new Date(`${t}T12:00:00`);
	return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t ? null : t;
}
function numeroBr(v) {
	if (v === undefined || v === null || v === '') return null;
	if (typeof v === 'number') return Number.isFinite(v) ? v : null;
	const t = String(v).trim().replace(/^R\$\s*/i, '');
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : null;
}

/* ---------------------------------------------------------------- consulta */

const SELECT = () => `
	d.ID id, d.RETRABALHO retrabalho, r.FILIAL filial, DATE_FORMAT(d.DATA, '%Y-%m-%d') data, d.DESCRICAO descricao, d.VALOR valor,
	d.FORNECEDOR fornecedor, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) fornecedor_nome, NULLIF(TRIM(f.RAZAO_SOCIAL), '') fornecedor_razao,
	NULLIF(TRIM(f.CNPJ), '') fornecedor_documento, d.DOCUMENTO documento, DATE_FORMAT(d.VENCIMENTO, '%Y-%m-%d') vencimento,
	d.PLANO plano, NULLIF(TRIM(pf.NOME), '') plano_nome, d.CENTRO centro, NULLIF(TRIM(cc.NOME), '') centro_nome,
	d.SITUACAO situacao, d.MOTIVO_RECUSA motivo_recusa, d.TITULO titulo, d.ORIGEM origem, d.LEITURA leitura,
	d.APROVADO_POR aprovado_por, COALESCE(NULLIF(TRIM(vp.APELIDO), ''), TRIM(vp.NOME)) aprovado_por_nome, DATE_FORMAT(d.APROVADO_EM, '%Y-%m-%d %H:%i:%s') aprovado_em,
	(SELECT a.ID FROM ${PRI()}.retrabalho_anexo a WHERE a.DESPESA = d.ID ORDER BY a.ID DESC LIMIT 1) comprovante_id,
	(SELECT a.TIPO FROM ${PRI()}.retrabalho_anexo a WHERE a.DESPESA = d.ID ORDER BY a.ID DESC LIMIT 1) comprovante_tipo,
	(SELECT a.NOME_ORIGINAL FROM ${PRI()}.retrabalho_anexo a WHERE a.DESPESA = d.ID ORDER BY a.ID DESC LIMIT 1) comprovante_nome,
	d.CRIADO_POR criado_por, COALESCE(NULLIF(TRIM(vc.APELIDO), ''), TRIM(vc.NOME)) criado_por_nome, DATE_FORMAT(d.CRIADO_EM, '%Y-%m-%d %H:%i:%s') criado_em,
	d.ALTERADO_POR alterado_por, COALESCE(NULLIF(TRIM(va.APELIDO), ''), TRIM(va.NOME)) alterado_por_nome, DATE_FORMAT(d.ALTERADO_EM, '%Y-%m-%d %H:%i:%s') alterado_em`;

const FROM = () => `
	FROM ${PRI()}.retrabalho_despesa d
	JOIN ${PRI()}.retrabalho r ON r.CODIGO = d.RETRABALHO
	LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = d.FORNECEDOR AND d.FORNECEDOR > 0
	LEFT JOIN ${PRI()}.plano_financeiro pf ON pf.CODIGO = d.PLANO AND d.PLANO > 0
	LEFT JOIN ${PRI()}.centro_custo cc ON cc.CODIGO = d.CENTRO AND d.CENTRO > 0
	LEFT JOIN ${PUB()}.cad_vend vp ON vp.CODIGO = d.APROVADO_POR AND d.APROVADO_POR > 0
	LEFT JOIN ${PUB()}.cad_vend vc ON vc.CODIGO = d.CRIADO_POR AND d.CRIADO_POR > 0
	LEFT JOIN ${PUB()}.cad_vend va ON va.CODIGO = d.ALTERADO_POR AND d.ALTERADO_POR > 0`;

function formatar(l) {
	const d = { ...l };
	['id', 'retrabalho', 'filial', 'fornecedor', 'plano', 'centro', 'aprovado_por', 'criado_por', 'alterado_por'].forEach((k) => { d[k] = Number(d[k]) || 0; });
	d.valor = dinheiro(d.valor);
	d.titulo = Number(d.titulo) || null;
	d.comprovante_id = Number(d.comprovante_id) || null;
	d.comprovante_imagem = /^image\//.test(d.comprovante_tipo || '');
	d.situacao_nome = SITUACOES[d.situacao] || d.situacao;
	d.origem_nome = ORIGENS[d.origem] || d.origem;
	try { d.leitura = d.leitura ? JSON.parse(d.leitura) : null; } catch (_) { d.leitura = null; }
	return d;
}

/** Despesas de um retrabalho (mais recentes primeiro), com o título gerado e se ele já foi pago. */
async function listar(retrabalho, transaction) {
	const linhas = await consultar(`SELECT ${SELECT()} ${FROM()} WHERE d.RETRABALHO = :retrabalho ORDER BY d.DATA DESC, d.ID DESC`, { retrabalho }, transaction);
	return completarTitulos(linhas.map(formatar), transaction);
}

/** Uma despesa (com a empresa do retrabalho liberada ao usuário; senão null). */
async function carregar(id, { req, transaction, travar = false } = {}) {
	const visivel = req ? await filiais.condicao(req, 'r.FILIAL') : '';
	const [l] = await consultar(`SELECT ${SELECT()} ${FROM()} WHERE d.ID = :id${visivel}${travar ? ' FOR UPDATE' : ''}`, { id }, transaction);
	return l ? formatar(l) : null;
}

async function carregarVarios(ids, { req, transaction } = {}) {
	const lista = [...new Set(ids.map(inteiro).filter(Boolean))];
	if (!lista.length) return [];
	const visivel = req ? await filiais.condicao(req, 'r.FILIAL') : '';
	const linhas = await consultar(`SELECT ${SELECT()} ${FROM()} WHERE d.ID IN (:lista)${visivel}`, { lista }, transaction);
	return linhas.map(formatar);
}

/** Situação do título gerado: { titulo_situacao: 'aberto'|'pago'|'parcial'|'excluido' }. */
async function completarTitulos(lista, transaction) {
	const codigos = lista.map((d) => d.titulo).filter(Boolean);
	if (!codigos.length) return lista;
	const titulos = await consultar(`SELECT CODIGO codigo, VALOR valor, IFNULL(VALOR_PAGO, 0) pago, DATE_FORMAT(VENCIMENTO, '%Y-%m-%d') vencimento
		FROM ${FIN()}.ct_pagar WHERE CODIGO IN (:codigos)`, { codigos }, transaction).catch(() => []);
	const mapa = new Map(titulos.map((t) => [Number(t.codigo), t]));
	return lista.map((d) => {
		if (!d.titulo) return d;
		const t = mapa.get(d.titulo);
		const situacao = !t ? 'excluido' : Number(t.pago) <= 0 ? 'aberto' : Number(t.pago) + 0.009 >= Number(t.valor) ? 'pago' : 'parcial';
		return { ...d, titulo_situacao: situacao };
	});
}

/** Totais das despesas de um retrabalho (o custo soma pendentes e aprovadas). */
async function totais(retrabalho, transaction) {
	const [t] = await consultar(`SELECT COUNT(*) qtd, SUM(SITUACAO = 'P') qtd_p,
			COALESCE(SUM(IF(SITUACAO <> 'R', VALOR, 0)), 0) total, COALESCE(SUM(IF(SITUACAO = 'P', VALOR, 0)), 0) pendentes,
			COALESCE(SUM(IF(SITUACAO = 'A', VALOR, 0)), 0) aprovadas
		FROM ${PRI()}.retrabalho_despesa WHERE RETRABALHO = :retrabalho`, { retrabalho }, transaction).catch(() => [{}]);
	return {
		quantidade: Number(t.qtd) || 0, pendentes_quantidade: Number(t.qtd_p) || 0,
		total: dinheiro(t.total), pendentes: dinheiro(t.pendentes), aprovadas: dinheiro(t.aprovadas),
	};
}

/**
 * Despesas de vários retrabalhos (fila de aprovação): situacao (P/A/R, várias por vírgula; padrão P), retrabalho,
 * fornecedor, data_inicio/data_fim, busca (descrição, documento, fornecedor). Empresas liberadas ao usuário.
 */
async function listarTodas(req, q = {}) {
	const where = ['1 = 1'];
	const repl = {};
	const situacoes = String(q.situacao === undefined ? 'P' : q.situacao).split(',').map((s) => s.trim().toUpperCase()).filter((s) => SITUACOES[s]);
	if (situacoes.length) { where.push('d.SITUACAO IN (:situacoes)'); repl.situacoes = situacoes; }
	if (inteiro(q.retrabalho)) { where.push('d.RETRABALHO = :retrabalho'); repl.retrabalho = inteiro(q.retrabalho); }
	if (inteiro(q.fornecedor)) { where.push('d.FORNECEDOR = :fornecedor'); repl.fornecedor = inteiro(q.fornecedor); }
	if (dataValida(q.data_inicio)) { where.push('d.DATA >= :di'); repl.di = dataValida(q.data_inicio); }
	if (dataValida(q.data_fim)) { where.push('d.DATA <= :df'); repl.df = dataValida(q.data_fim); }
	const busca = texto(q.busca);
	if (busca) {
		where.push("CONCAT_WS(' ', d.DESCRICAO, d.DOCUMENTO, f.NOME_FANTASIA, f.RAZAO_SOCIAL, d.RETRABALHO) LIKE :busca");
		repl.busca = `%${busca.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
	}
	const visivel = await filiais.condicao(req, 'r.FILIAL');
	const limite = Math.min(inteiro(q.limit) || 200, 1000);
	const [linhas, [tot]] = await Promise.all([
		consultar(`SELECT ${SELECT()}, r.DESCRICAO retrabalho_descricao ${FROM()} WHERE ${where.join(' AND ')}${visivel} ORDER BY d.DATA, d.ID LIMIT ${limite}`, repl),
		consultar(`SELECT COUNT(*) n, COALESCE(SUM(d.VALOR), 0) v ${FROM()} WHERE ${where.join(' AND ')}${visivel}`, repl),
	]);
	const data = await completarTitulos(linhas.map((l) => ({ ...formatar(l), retrabalho_descricao: String(l.retrabalho_descricao || '').slice(0, 120) })));
	return { total: Number(tot.n) || 0, valor_total: dinheiro(tot.v), data };
}

/* ---------------------------------------------------------------- validação */

async function existeFornecedor(codigo, transaction) {
	const [f] = await consultar(`SELECT CODIGO c, ATIVO a FROM ${PUB()}.cad_forn WHERE CODIGO = :codigo`, { codigo }, transaction);
	return f ? { ativo: f.a !== 'N' } : null;
}
async function existePlano(codigo, transaction) {
	const [p] = await consultar(`SELECT CODIGO c, ATIVO a FROM ${PRI()}.plano_financeiro WHERE CODIGO = :codigo`, { codigo }, transaction);
	return p ? { ativo: p.a !== 'N' } : null;
}
async function existeCentro(codigo, transaction) {
	const [c] = await consultar(`SELECT CODIGO c, ATIVO a FROM ${PRI()}.centro_custo WHERE CODIGO = :codigo`, { codigo }, transaction);
	return c ? { ativo: c.a !== 'N' } : null;
}

/**
 * Valida o lançamento (inclusão ou alteração; `atual` = gravada, os campos não enviados ficam como estão).
 * Devolve { erros, dados }.
 */
async function validar(corpo = {}, { atual = null, transaction } = {}) {
	const erros = [];
	const tem = (k) => Object.prototype.hasOwnProperty.call(corpo, k) && corpo[k] !== undefined;
	const v = (k, padrao) => (tem(k) ? corpo[k] : atual ? atual[k] : padrao);

	const dataRaw = v('data', hoje());
	const data = dataValida(dataRaw);
	if (!data) erros.push('Informe a data da despesa.');
	else if (data > hoje()) erros.push('A data da despesa não pode ser futura.');
	const descricao = texto(v('descricao', ''));
	if (!descricao) erros.push('Descreva a despesa (ex.: frete da devolução, diária da equipe).');
	else if (descricao.length > MAX_DESCRICAO) erros.push(`A descrição aceita até ${MAX_DESCRICAO} caracteres.`);
	const valor = numeroBr(v('valor', null));
	if (valor === null || valor <= 0) erros.push('Informe o valor da despesa (maior que zero).');
	else if (valor > VALOR_MAXIMO) erros.push('Valor da despesa muito alto.');
	const documento = texto(v('documento', ''));
	if (documento.length > MAX_DOCUMENTO) erros.push(`O documento aceita até ${MAX_DOCUMENTO} caracteres.`);

	const vencRaw = v('vencimento', null);
	const vencimento = vencRaw ? dataValida(vencRaw) : null;
	if (vencRaw && !vencimento) erros.push('Vencimento inválido.');
	else if (vencimentos.erro(vencimento, atual && atual.vencimento)) erros.push(vencimentos.erro(vencimento));

	const fornecedor = inteiro(v('fornecedor', 0));
	if (fornecedor && fornecedor !== (atual ? atual.fornecedor : 0)) {
		const f = await existeFornecedor(fornecedor, transaction);
		if (!f) erros.push(`Fornecedor ${fornecedor} não encontrado.`);
	}
	const plano = inteiro(v('plano', 0));
	if (plano && plano !== (atual ? atual.plano : 0)) {
		const p = await existePlano(plano, transaction);
		if (!p) erros.push(`Plano financeiro ${plano} não encontrado.`);
		else if (!p.ativo) erros.push(`O plano financeiro ${plano} está inativo.`);
	}
	const centro = inteiro(v('centro', 0));
	if (centro && centro !== (atual ? atual.centro : 0)) {
		const c = await existeCentro(centro, transaction);
		if (!c) erros.push(`Centro de custo ${centro} não encontrado.`);
		else if (!c.ativo) erros.push(`O centro de custo ${centro} está inativo.`);
	}
	const origem = String(v('origem', 'W') || 'W').trim().toUpperCase() === 'A' ? 'A' : 'W';
	let leitura = atual && atual.leitura ? atual.leitura : null;
	if (tem('leitura')) leitura = corpo.leitura && typeof corpo.leitura === 'object' ? corpo.leitura : null;

	return {
		erros,
		dados: {
			data, descricao: descricao.slice(0, MAX_DESCRICAO), valor: dinheiro(valor), documento: documento.slice(0, MAX_DOCUMENTO), vencimento,
			fornecedor, plano, centro, origem, leitura: leitura ? JSON.stringify(leitura).slice(0, 60000) : null,
		},
	};
}

/* ---------------------------------------------------------------- gravação */

async function inserir(retrabalho, d, usuario, transaction) {
	const [id] = await db.query(`INSERT INTO ${PRI()}.retrabalho_despesa (RETRABALHO, DATA, DESCRICAO, VALOR, FORNECEDOR, DOCUMENTO, VENCIMENTO, PLANO, CENTRO,
			SITUACAO, ORIGEM, LEITURA, CRIADO_POR, CRIADO_EM)
		VALUES (:retrabalho, :data, :descricao, :valor, :fornecedor, :documento, :vencimento, :plano, :centro, 'P', :origem, :leitura, :usuario, :agora)`,
	{ replacements: { ...d, retrabalho, usuario, agora: agora() }, transaction, type: QueryTypes.INSERT });
	return Number(id);
}

async function atualizar(id, d, usuario, transaction) {
	await executar(`UPDATE ${PRI()}.retrabalho_despesa SET DATA = :data, DESCRICAO = :descricao, VALOR = :valor, FORNECEDOR = :fornecedor, DOCUMENTO = :documento,
			VENCIMENTO = :vencimento, PLANO = :plano, CENTRO = :centro, LEITURA = :leitura, ALTERADO_POR = :usuario, ALTERADO_EM = :agora
		WHERE ID = :id AND SITUACAO = 'P'`, { ...d, id, usuario, agora: agora() }, transaction);
}

/** Grava o comprovante (já lido por servicoRetrabalho.lerAnexos) ligado à despesa. Troca o anterior, se houver. */
async function gravarComprovante(retrabalho, despesa, arquivo, { usuario, origem = 'W', trocar = true }, transaction) {
	if (trocar) await executar(`DELETE FROM ${PRI()}.retrabalho_anexo WHERE DESPESA = :despesa`, { despesa }, transaction);
	await db.query(`INSERT INTO ${PRI()}.retrabalho_anexo (RETRABALHO, DESPESA, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO, ORIGEM, CRIADO_POR, CRIADO_EM)
		VALUES (:retrabalho, :despesa, :nome, :tipo, :tamanho, :conteudo, :origem, :usuario, :agora)`,
	{ replacements: { retrabalho, despesa, nome: arquivo.nome, tipo: arquivo.tipo, tamanho: arquivo.tamanho, conteudo: arquivo.conteudo, origem, usuario, agora: agora() }, transaction, type: QueryTypes.INSERT });
}

async function excluir(ids, transaction) {
	await executar(`DELETE FROM ${PRI()}.retrabalho_despesa WHERE ID IN (:ids) AND SITUACAO <> 'A'`, { ids }, transaction);
}

/** Motivo de a despesa não poder ser alterada/excluída (ou ''). */
function travada(d, acao = 'alterar') {
	if (d.situacao === 'A') return `A despesa ${d.id} já foi aprovada${d.titulo ? ` e gerou o título ${d.titulo} no Contas a pagar` : ''}: não pode ${acao === 'excluir' ? 'ser excluída' : 'ser alterada'}.`;
	if (d.situacao === 'R' && acao !== 'excluir') return `A despesa ${d.id} foi recusada: não pode ser alterada (exclua e lance de novo, se for o caso).`;
	return '';
}

/* ---------------------------------------------------------------- aprovação */

/** Histórico do título: "Retrabalho 12 - despesa 34: frete da devolução (doc. 4321)". */
function historicoTitulo(d) {
	return `Retrabalho ${d.retrabalho} - despesa ${d.id}: ${d.descricao}${d.documento ? ` (doc. ${d.documento})` : ''}`.slice(0, 1000);
}

/**
 * Confere o que falta para aprovar uma despesa com os dados do corpo completando os vazios (`comuns`: fornecedor,
 * vencimento, plano, centro, tipo_pagamento). Devolve { erros, titulo } com os campos do título.
 */
function montarTitulo(d, comuns = {}) {
	const erros = [];
	const fornecedor = d.fornecedor || inteiro(comuns.fornecedor);
	const vencimento = d.vencimento || dataValida(comuns.vencimento);
	const plano = inteiro(comuns.plano) || d.plano;
	const centro = inteiro(comuns.centro) || d.centro;
	const rotulo = `Despesa ${d.id} (${d.descricao}, R$ ${moedaBr(d.valor)})`;
	if (d.situacao !== 'P') erros.push(`${rotulo}: está ${SITUACOES[d.situacao] ? SITUACOES[d.situacao].toLowerCase() : d.situacao}.`);
	if (!fornecedor) erros.push(`${rotulo}: informe o fornecedor.`);
	if (!vencimento) erros.push(`${rotulo}: informe o vencimento.`);
	else if (vencimentos.erro(vencimento)) erros.push(`${rotulo}: ${vencimentos.erro(vencimento)}`);
	if (!plano) erros.push(`${rotulo}: informe o plano financeiro.`);
	if (!centro) erros.push(`${rotulo}: informe o centro de custo.`);
	const competencia = `${(vencimento || d.data).slice(5, 7)}/${(vencimento || d.data).slice(0, 4)}`;
	return {
		erros,
		titulo: {
			filial: d.filial, fornecedor, vencimento, centro_custo: plano, depart: centro, valor: d.valor, documento: (d.documento || `RET${d.retrabalho}-${d.id}`).slice(0, 30),
			historico: historicoTitulo(d), tipo_pagamento: inteiro(comuns.tipo_pagamento), competencia, parcela: 1, serie: 0, comprador: 0, parcial: 'N',
			desconto: 0, juros: 0, chave_mvto: 0, valor_pago: 0, data_lancamento: hoje(), data_cadastro: hoje(), id_projeto: null,
		},
	};
}

module.exports = {
	SITUACOES, ORIGENS, ROTULOS, MAX_DESCRICAO, ErroDespesa,
	hoje, agora, inteiro, dinheiro, dataValida, numeroBr, moedaBr, dataBr,
	listar, listarTodas, carregar, carregarVarios, totais, completarTitulos, validar, inserir, atualizar, gravarComprovante, excluir, travada,
	montarTitulo, existeFornecedor, existePlano, existeCentro, consultar, executar,
};
