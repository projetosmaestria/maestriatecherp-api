const { QueryTypes } = require('sequelize');
const notasAvaliacao = require('../compras/avaliacao_fornecedor/notas');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const estoque = require('../estoque/movimento');

/*
 * Compras > Pedidos > Conferência do recebimento (separação do pedido de compra), no aplicativo (caminho principal) e
 * no SAX Web. Decisões aprovadas em 13/11/2026 (saxweb-ia/decisoes/compras/conferencia_recebimento.md).
 *
 * Grava nos mesmos campos da separação de compra do SAX desktop (VENDAS/SeparPedido.pas com COMP_VEND = 'C'), que a
 * nota de entrada do desktop lê (com transacoes.VERIF_SEPAR_PROD = 'S' só entra o separado; os lotes da nota vêm da
 * separação):
 *   pro_comp.QTDE_SEPARADA        quantidade conferida do item, na unidade do item (o "separado" do desktop)
 *   lotes_series_comp             lotes/séries conferidos do item (lote novo nasce aqui, com o fornecedor do pedido)
 *   cad_comp.SIT_SEPAR            N nada conferido, P falta conferir algum item, I tudo conferido
 *   cad_comp.SETOR                setor da conferência (padrão: o do pedido; senão empresas.SETOR_PADRAO_SEPAR_PED)
 *   cad_comp.DATA_INICIO_SEPARACAO  início da primeira conferência (volta a nulo quando nada fica conferido)
 * e o que é só da web, para mensurar o processo (decisões 4 e 5):
 *   xlog.separacao_sessao / separacao_ocorrencia (TIPO_PEDIDO = 'C') e principal.fotos_separacao (TIPO_PEDIDO = 'C').
 *
 * Regras (as do desktop, sem os defeitos levantados em 13/11/2026):
 *   - só pedido aprovado (AI), aprovado em parte (AP) ou faturado em parte (FP); só itens aprovados (APROVADO = 'A'),
 *     e só os que ainda têm saldo (QUANTIDADE - QTDE_MOV) ou algo conferido;
 *   - disponível para conferir = QUANTIDADE - QTDE_MOV; acima disso só com parametros.SEPAR_SUPERIOR_COMPRA = 'S';
 *   - cada código de barras soma a quantidade da sua embalagem convertida para a unidade do item (decisão 7):
 *     fator da unidade do código (unid_prod.FATOR_QTDE) ÷ fator do item (pro_comp.FATOR_QTDE);
 *   - trocar o setor exige 028.10; conferir exige 028.09 (as duas do desktop);
 *   - tudo numa transação, com auditoria (log_alteracao + log do desktop).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const XLOG = () => `${P()}_xlog`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });

const n = (v) => {
	if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
	const x = parseFloat(String(v ?? '').replace(',', '.'));
	return Number.isFinite(x) ? x : 0;
};
const arred = (v, casas = 7) => Math.round(n(v) * 10 ** casas) / 10 ** casas;
const texto = (v) => String(v ?? '').replace(/\0/g, '').trim();
const qtd = (v) => n(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 });
const dataIso = (v) => {
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
	const t = String(v || '').slice(0, 10);
	return /^\d{4}-\d{2}-\d{2}$/.test(t) && t > '1900-01-01' ? t : '';
};
const pad2 = (x) => String(x).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

const SITUACOES_CONFERIVEIS = ['AI', 'AP', 'FP'];
const SITUACOES = { EA: 'Em aberto', AI: 'Aprovado', AP: 'Aprovado parcial', FP: 'Faturado parcial', FI: 'Finalizado', BM: 'Baixado', RE: 'Reprovado', CA: 'Cancelado' };
const NOMES_CONFERENCIA = { N: 'Não conferido', P: 'Conferido em parte', I: 'Conferido' };
const ORIGENS = { APLICATIVO: 'APLICATIVO', SAX_WEB: 'SAX_WEB' };
// Ocorrências da conferência (xlog.separacao_ocorrencia.TIPO); ACIMA_DO_VENDIDO é "acima do pedido" na compra
const TIPOS_OCORRENCIA = ['NAO_ENCONTRADO', 'FORA_DO_PEDIDO', 'ACIMA_DO_VENDIDO', 'LOTE_SERIE', 'PRODUTO_INATIVO', 'AVARIA', 'FALTA', 'OUTRO'];

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra &gt; 028 - Pedidos';
const PERMISSOES = {
	conferir: { codigo: '028.09', nome: 'Separar produtos', acao: 'conferir o recebimento (separar os produtos) dos pedidos de compra' },
	setor: { codigo: '028.10', nome: 'Alterar Setor durante a separação', acao: 'trocar o setor na conferência do recebimento' },
};

class ErroConferencia extends Error {
	constructor(status, message, extra = {}) {
		super(message);
		this.status = status;
		Object.assign(this, extra);
	}
}

const avisoPermissao = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${p.nome} (${p.codigo})</small>`;
const pode = (req, p) => helper.verificarPermissao(p.codigo, req.userId);
async function exigir(req, p) {
	if (!(await pode(req, p))) throw new ErroConferencia(403, avisoPermissao(p));
}

/* ------------------------------------------------------------------ regras puras (testadas em test/compra/) */

/** Quantidade, na unidade do item, que uma leitura do código soma: fator da embalagem lida ÷ fator do item. */
function quantidadeDaLeitura(fatorCodigo, fatorItem) {
	const fc = n(fatorCodigo) > 0 ? n(fatorCodigo) : 1;
	const fi = n(fatorItem) > 0 ? n(fatorItem) : 1;
	return arred(fc / fi);
}

/** Situação da conferência do pedido (cad_comp.SIT_SEPAR), como o desktop: N, P ou I. itens: [{ disponivel, conferido }]. */
function situacaoConferencia(itens = []) {
	const conferido = itens.reduce((s, i) => s + Math.max(0, n(i.conferido)), 0);
	if (!(conferido > 0)) return 'N';
	const falta = itens.some((i) => n(i.disponivel) - n(i.conferido) > 0.0000001);
	return falta ? 'P' : 'I';
}

/** Diferenças do resumo final: faltou (conferido < disponível) e sobrou (conferido > disponível), por item. */
function diferencas(itens = []) {
	const faltas = [];
	const sobras = [];
	for (const i of itens) {
		const d = arred(n(i.conferido) - n(i.disponivel));
		if (d < -0.0000001) faltas.push({ sequencia: i.sequencia, produto: i.produto, descricao: i.descricao, quantidade: arred(-d) });
		else if (d > 0.0000001) sobras.push({ sequencia: i.sequencia, produto: i.produto, descricao: i.descricao, quantidade: d });
	}
	return { faltas, sobras };
}

/**
 * Confere as quantidades enviadas contra os itens do pedido (sem banco). Devolve a lista de problemas (vazia = certo).
 *   itensPedido: Map sequencia → { sequencia, disponivel, descricao }; enviados: [{ sequencia, quantidade }]
 */
function conferirQuantidades(itensPedido, enviados, { permitirAcima = false } = {}) {
	const problemas = [];
	const vistos = new Set();
	for (const e of enviados) {
		const seq = parseInt(e.sequencia, 10) || 0;
		const item = itensPedido.get(seq);
		if (!item) { problemas.push(`O item ${seq || '?'} não é um item aprovado deste pedido que ainda possa ser conferido.`); continue; }
		if (vistos.has(seq)) { problemas.push(`O item ${seq} foi enviado mais de uma vez.`); continue; }
		vistos.add(seq);
		const q = n(e.quantidade);
		if (q < 0 || !Number.isFinite(Number(String(e.quantidade ?? 0).replace(',', '.')))) {
			problemas.push(`Item ${seq} (${item.descricao}): a quantidade conferida não pode ser negativa.`);
			continue;
		}
		if (!permitirAcima && q - n(item.disponivel) > 0.0000001) {
			problemas.push(`Item ${seq} (${item.descricao}): conferido ${qtd(q)} é maior que o saldo do pedido (${qtd(item.disponivel)}). Para aceitar, ligue Parâmetros do sistema > Compras: conferência do recebimento > Conferir acima da quantidade do pedido de compra.`);
		}
	}
	return problemas;
}

/* ------------------------------------------------------------------ leitura */

async function parametros(filial, transaction = null) {
	const [s] = await consultar(`SELECT SEPAR_SUPERIOR_COMPRA superior, CONTR_LOTE_SERIE tipo_lote, EXIGIR_PRAZO_VALIDADE_LOTE_MONT validade
		FROM ${PRI()}.parametros LIMIT 1`, {}, transaction).catch(() => [{}]);
	const [e] = await consultar(`SELECT SETOR_PADRAO_SEPAR_PED setor_padrao, SEPAR_AUTO_COMPRA separ_auto FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }, transaction).catch(() => [{}]);
	// Coluna do script_conferencia_recebimento.sql: sem o script, a conferência às cegas fica desligada
	const [w] = await consultar(`SELECT conferencia_cega_compra cega FROM ${PRI()}.empresa_parametros WHERE empresa_id = :filial`, { filial }, transaction).catch(() => [{}]);
	const tipo = String((s && s.tipo_lote) || 'L').toUpperCase();
	return {
		permitir_acima: String((s && s.superior) || 'N').toUpperCase() === 'S',
		tipo_lote: ['L', 'S', 'A'].includes(tipo) ? tipo : 'L',
		exigir_validade_lote: String((s && s.validade) || 'N').toUpperCase() === 'S',
		setor_padrao: parseInt(e && e.setor_padrao, 10) || 0,
		separacao_automatica: String((e && e.separ_auto) || 'N').toUpperCase() === 'S',
		conferencia_cega: String((w && w.cega) || 'N').toUpperCase() === 'S',
	};
}

/** Condição de visibilidade do pedido: empresas liberadas e fornecedores da lista do colaborador. */
async function visibilidade(req, alias = 'c') {
	return `${await filiais.condicao(req, `${alias}.FILIAL`)}${await fornecedorColaborador.condicao(req, `${alias}.FORNECEDOR`)}`;
}

async function cabecalho(req, ordem, transaction = null) {
	if (!ordem) return null;
	const [c] = await consultar(`
		SELECT c.CODIGO codigo, c.FILIAL filial, c.FORNECEDOR fornecedor, c.SITUACAO situacao, c.SIT_SEPAR sit_separ, c.SETOR setor,
		       IF(c.DATA_INICIO_SEPARACAO > '1900-01-01', DATE_FORMAT(c.DATA_INICIO_SEPARACAO, '%Y-%m-%d %H:%i:%s'), NULL) data_inicio_conferencia,
		       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) data_recebimento,
		       TRIM(c.NUMERO_PEDIDO_FORNECEDOR) pedido_fornecedor, TRIM(c.IDENTIFICACAO_INTERNA) identificacao_interna,
		       TRIM(f.RAZAO_SOCIAL) fornecedor_razao, TRIM(f.NOME_FANTASIA) fornecedor_fantasia, TRIM(f.CNPJ) fornecedor_documento,
		       TRIM(f.CIDADE) fornecedor_cidade, TRIM(e.NOME_REDUZ) empresa_nome
		  FROM ${PRI()}.cad_comp c
		  LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = c.FORNECEDOR
		  LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL
		 WHERE c.CODIGO = :ordem${await visibilidade(req, 'c')}${transaction ? ' FOR UPDATE' : ''}`, { ordem }, transaction);
	return c || null;
}

/** Itens conferíveis: aprovados, com saldo ou algo já conferido. */
async function itensDoPedido(ordem, transaction = null) {
	return consultar(`
		SELECT pc.SEQUENCIA sequencia, pc.PRODUTO produto, TRIM(pc.UNIDADE) unidade, pc.FATOR_QTDE fator, pc.QUANTIDADE quantidade,
		       pc.QTDE_MOV qtde_mov, pc.QTDE_FATURADA qtde_faturada, pc.QTDE_SEPARADA qtde_separada,
		       TRIM(p.DESCRICAO) descricao, TRIM(p.REFERENCIA) referencia, TRIM(p.NUM_FABRICANTE) num_fabricante,
		       TRIM(p.NUM_ORIGINAL) num_original, TRIM(p.OUTRO_COD) outro_cod, UPPER(p.CONTR_LOTE_SERIE) contr_lote, p.ATIVO ativo, up.FRACIONAVEL fracionavel
		  FROM ${PRI()}.pro_comp pc
		  LEFT JOIN ${PUB()}.cad_prod p ON p.CODIGO = pc.PRODUTO
		  LEFT JOIN ${PUB()}.unid_prod up ON up.PRODUTO = pc.PRODUTO AND up.ITEM = pc.ITEM_UNID
		 WHERE pc.ORDEM = :ordem AND pc.APROVADO = 'A' AND (pc.QTDE_MOV < pc.QUANTIDADE OR pc.QTDE_SEPARADA > 0)
		 ORDER BY pc.SEQUENCIA${transaction ? ' FOR UPDATE' : ''}`, { ordem }, transaction);
}

/**
 * Códigos que a leitura reconhece em cada item, com a quantidade que somam na unidade do item:
 *   unid_prod.CODIGO_BARRAS  (fator da unidade do código)
 *   pro_comp_cod_barras      (códigos do item trazidos do fornecedor; fator da unidade pela sigla)
 *   código, nº do fabricante, nº original e outro código do produto (1 na unidade básica do produto)
 */
async function codigosDosItens(ordem, itens, transaction = null) {
	const produtos = [...new Set(itens.map((i) => Number(i.produto)).filter(Boolean))];
	if (!produtos.length) return new Map();
	const unidades = await consultar(`SELECT PRODUTO produto, TRIM(SIGLA) sigla, FATOR_QTDE fator, TRIM(CODIGO_BARRAS) codigo
		FROM ${PUB()}.unid_prod WHERE PRODUTO IN (:produtos)`, { produtos }, transaction);
	const doPedido = await consultar(`SELECT SEQUENCIA sequencia, TRIM(COD_BARRAS) codigo, TRIM(UNIDADE) sigla
		FROM ${PRI()}.pro_comp_cod_barras WHERE ORCAMENTO = :ordem AND TRIM(COD_BARRAS) <> ''`, { ordem }, transaction);
	const mapa = new Map();
	for (const i of itens) {
		const seq = Number(i.sequencia);
		const lista = new Map();
		const somar = (codigo, quantidade, origem) => {
			const c = texto(codigo);
			if (!c || lista.has(c.toUpperCase())) return;
			lista.set(c.toUpperCase(), { codigo: c, quantidade: quantidadeDaLeitura(quantidade, i.fator), origem });
		};
		const doProduto = unidades.filter((u) => Number(u.produto) === Number(i.produto));
		doProduto.filter((u) => u.codigo).forEach((u) => somar(u.codigo, u.fator, `embalagem ${u.sigla}`));
		doPedido.filter((b) => Number(b.sequencia) === seq).forEach((b) => {
			const u = doProduto.find((x) => texto(x.sigla).toUpperCase() === texto(b.sigla).toUpperCase());
			somar(b.codigo, u ? u.fator : i.fator, `código do fornecedor${b.sigla ? ` (${b.sigla})` : ''}`);
		});
		[String(i.produto), i.num_fabricante, i.num_original, i.outro_cod].forEach((c) => somar(c, 1, 'código do produto'));
		mapa.set(seq, [...lista.values()]);
	}
	return mapa;
}

async function lotesDosItens(ordem, transaction = null) {
	const linhas = await consultar(`
		SELECT lsc.SEQUENCIA sequencia, lsc.LOTE_SERIE lote_serie_id, TRIM(ls.LOTE) lote, TRIM(ls.SERIE) serie,
		       IF(ls.DATA_VALID > '1900-01-01', DATE_FORMAT(ls.DATA_VALID, '%Y-%m-%d'), '') validade,
		       IF(ls.DATA_FABRIC > '1900-01-01', DATE_FORMAT(ls.DATA_FABRIC, '%Y-%m-%d'), '') fabricacao, lsc.QTDE_SEPARADA quantidade
		  FROM ${PRI()}.lotes_series_comp lsc
		  JOIN ${PUB()}.lotes_series ls ON ls.CODIGO = lsc.LOTE_SERIE
		 WHERE lsc.ORDEM = :ordem AND lsc.QTDE_SEPARADA > 0
		 ORDER BY lsc.CODIGO`, { ordem }, transaction);
	const mapa = new Map();
	for (const l of linhas) {
		const k = Number(l.sequencia);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({ lote_serie_id: Number(l.lote_serie_id), lote: l.lote || '', serie: l.serie || '', validade: l.validade || '', fabricacao: l.fabricacao || '', quantidade: n(l.quantidade) });
	}
	return mapa;
}

async function fotosPorItem(ordem) {
	const linhas = await consultar(`SELECT SEQUENCIA sequencia, COUNT(*) qtd FROM ${PRI()}.fotos_separacao
		WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO_ID = :ordem GROUP BY SEQUENCIA`, { ordem }).catch(() => []);
	return new Map(linhas.map((l) => [Number(l.sequencia), Number(l.qtd)]));
}

const nomeFornecedor = (c) => texto(c.fornecedor_fantasia) || texto(c.fornecedor_razao);

/**
 * GET /conferencia_recebimento — pedidos de compra que podem ser conferidos (AI, AP, FP), das empresas liberadas.
 * Filtros: texto (número, fornecedor, pedido do fornecedor), empresa, conferencia (N, P, I; vários por vírgula),
 * offset, limit (até 100). Ordem: previsão de entrega mais próxima primeiro, depois os mais recentes.
 */
async function listar(req) {
	await exigir(req, PERMISSOES.conferir);
	const q = req.query || {};
	const filtros = ["c.SITUACAO IN ('AI', 'AP', 'FP')"];
	const repl = {};
	const busca = texto(q.texto).slice(0, 100);
	if (busca) {
		repl.texto = `%${busca.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;
		const porNumero = /^\d{1,9}$/.test(busca) ? ' OR c.CODIGO = :numero' : '';
		if (porNumero) repl.numero = Number(busca);
		filtros.push(`(f.RAZAO_SOCIAL LIKE :texto OR f.NOME_FANTASIA LIKE :texto OR c.NUMERO_PEDIDO_FORNECEDOR LIKE :texto OR c.IDENTIFICACAO_INTERNA LIKE :texto${porNumero})`);
	}
	const empresa = parseInt(q.empresa, 10);
	if (empresa > 0) { repl.empresa = empresa; filtros.push('c.FILIAL = :empresa'); }
	const situacoes = String(q.conferencia || '').split(',').map((x) => x.trim().toUpperCase()).filter((x) => NOMES_CONFERENCIA[x]);
	if (situacoes.length) { repl.situacoes = situacoes; filtros.push('c.SIT_SEPAR IN (:situacoes)'); }
	// Só pedidos com algum item aprovado ainda conferível
	filtros.push(`EXISTS (SELECT 1 FROM ${PRI()}.pro_comp pc WHERE pc.ORDEM = c.CODIGO AND pc.APROVADO = 'A' AND (pc.QTDE_MOV < pc.QUANTIDADE OR pc.QTDE_SEPARADA > 0))`);
	const onde = `${filtros.join(' AND ')}${await visibilidade(req, 'c')}`;
	const juncoes = `LEFT JOIN ${PUB()}.cad_forn f ON f.CODIGO = c.FORNECEDOR LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = c.FILIAL`;
	const limit = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 100);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${PRI()}.cad_comp c ${juncoes} WHERE ${onde}`, repl);
	const linhas = await consultar(`
		SELECT c.CODIGO codigo, c.FILIAL filial, TRIM(e.NOME_REDUZ) empresa_nome, c.SITUACAO situacao, c.SIT_SEPAR sit_separ,
		       IF(c.DATA_PEDIDO > '1900-01-01', DATE_FORMAT(c.DATA_PEDIDO, '%Y-%m-%d'), NULL) data_pedido,
		       IF(c.DATA_RECEB > '1900-01-01', DATE_FORMAT(c.DATA_RECEB, '%Y-%m-%d'), NULL) data_recebimento,
		       TRIM(c.NUMERO_PEDIDO_FORNECEDOR) pedido_fornecedor, c.FORNECEDOR fornecedor,
		       TRIM(f.RAZAO_SOCIAL) fornecedor_razao, TRIM(f.NOME_FANTASIA) fornecedor_fantasia, TRIM(f.CIDADE) fornecedor_cidade,
		       (SELECT COUNT(*) FROM ${PRI()}.pro_comp pc WHERE pc.ORDEM = c.CODIGO AND pc.APROVADO = 'A' AND (pc.QTDE_MOV < pc.QUANTIDADE OR pc.QTDE_SEPARADA > 0)) itens,
		       (SELECT COUNT(*) FROM ${PRI()}.pro_comp pc WHERE pc.ORDEM = c.CODIGO AND pc.APROVADO = 'A' AND pc.QTDE_MOV < pc.QUANTIDADE
		           AND pc.QTDE_SEPARADA >= pc.QUANTIDADE - pc.QTDE_MOV) itens_conferidos
		  FROM ${PRI()}.cad_comp c ${juncoes}
		 WHERE ${onde}
		 ORDER BY IF(c.DATA_RECEB > '1900-01-01', 0, 1), c.DATA_RECEB, c.CODIGO DESC
		 LIMIT ${limit} OFFSET ${offset}`, repl);
	return {
		total: Number(total) || 0,
		data: linhas.map((l) => ({
			...l,
			codigo_encoded: helper.verificarCodificarPk(l.codigo),
			fornecedor_nome: nomeFornecedor(l),
			situacao_rotulo: SITUACOES[l.situacao] || l.situacao,
			conferencia_rotulo: NOMES_CONFERENCIA[l.sit_separ] || '',
			empresa_nome: l.filial ? `${l.filial} - ${texto(l.empresa_nome)}` : '',
			itens: Number(l.itens) || 0,
			itens_conferidos: Number(l.itens_conferidos) || 0,
		})),
	};
}

/** GET /conferencia_recebimento/:id — pedido, itens com códigos, lotes e fotos, parâmetros e permissões. */
async function obter(req, ordem) {
	await exigir(req, PERMISSOES.conferir);
	const c = await cabecalho(req, ordem);
	if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
	const par = await parametros(c.filial);
	const itens = await itensDoPedido(ordem);
	const [codigos, lotes, fotos, podeSetor] = await Promise.all([
		codigosDosItens(ordem, itens), lotesDosItens(ordem), fotosPorItem(ordem), pode(req, PERMISSOES.setor),
	]);
	const setor = Number(c.setor) || par.setor_padrao || 0;
	const setores = await consultar(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${PRI()}.setores
		WHERE (FILIAL = :filial OR FILIAL = 0) AND ATIVO <> 'N' ORDER BY NOME`, { filial: c.filial }).catch(() => []);
	const [sessao] = await consultar(`SELECT s.ID id, s.USUARIO_ID usuario_id, TRIM(s.APELIDO) apelido, DATE_FORMAT(s.INICIO, '%Y-%m-%d %H:%i:%s') inicio, s.ORIGEM origem
		FROM ${XLOG()}.separacao_sessao s WHERE s.TIPO_PEDIDO = 'C' AND s.ORCAMENTO = :ordem AND s.RESULTADO = 'A' ORDER BY s.ID DESC LIMIT 1`, { ordem }).catch(() => []);
	const conferivel = SITUACOES_CONFERIVEIS.includes(c.situacao);
	return {
		codigo: c.codigo,
		codigo_encoded: helper.verificarCodificarPk(c.codigo),
		filial: c.filial,
		empresa_nome: c.filial ? `${c.filial} - ${texto(c.empresa_nome)}` : '',
		fornecedor: c.fornecedor,
		fornecedor_nome: nomeFornecedor(c),
		fornecedor_razao: texto(c.fornecedor_razao),
		fornecedor_documento: texto(c.fornecedor_documento),
		fornecedor_cidade: texto(c.fornecedor_cidade),
		pedido_fornecedor: texto(c.pedido_fornecedor),
		identificacao_interna: texto(c.identificacao_interna),
		data_pedido: c.data_pedido,
		data_recebimento: c.data_recebimento,
		situacao: c.situacao,
		situacao_rotulo: SITUACOES[c.situacao] || c.situacao,
		conferivel,
		motivo_bloqueio: conferivel ? '' : `Só pedidos aprovados ou faturados em parte podem ser conferidos (situação atual: ${SITUACOES[c.situacao] || c.situacao}).`,
		sit_separ: c.sit_separ,
		conferencia_rotulo: NOMES_CONFERENCIA[c.sit_separ] || '',
		data_inicio_conferencia: c.data_inicio_conferencia,
		setor,
		setor_do_pedido: Number(c.setor) || 0,
		setores: podeSetor ? setores : setores.filter((s) => Number(s.codigo) === setor),
		sessao_em_andamento: sessao ? { ...sessao, minha: Number(sessao.usuario_id) === Number(req.userId) } : null,
		parametros: par,
		// Nota de conformidade da entrega (avaliação de fornecedores, decisão 8): pedida ao encerrar
		nota_conformidade: await notasAvaliacao.situacao('C'),
		permissoes: { trocar_setor: !!podeSetor },
		itens: itens.map((i) => {
			const disponivel = arred(Math.max(0, n(i.quantidade) - n(i.qtde_mov)));
			return {
				sequencia: Number(i.sequencia),
				produto: Number(i.produto),
				descricao: texto(i.descricao),
				referencia: texto(i.referencia),
				num_fabricante: texto(i.num_fabricante),
				unidade: texto(i.unidade),
				fator: n(i.fator) || 1,
				// Unidade do item aceita decimais (unid_prod.FRACIONAVEL): o conferido digitado pode ter casas
				fracionavel: String(i.fracionavel || 'N').toUpperCase() === 'S',
				quantidade: n(i.quantidade),
				ja_recebido: n(i.qtde_mov),
				disponivel,
				conferido: n(i.qtde_separada),
				controla_lote: i.contr_lote === 'S',
				produto_ativo: String(i.ativo || 'S').toUpperCase() !== 'N',
				codigos: codigos.get(Number(i.sequencia)) || [],
				lotes: lotes.get(Number(i.sequencia)) || [],
				fotos: fotos.get(Number(i.sequencia)) || 0,
			};
		}),
	};
}

async function apelidoDe(usuarioId, transaction = null) {
	const [v] = await consultar(`SELECT TRIM(APELIDO) apelido, TRIM(NOME) nome FROM ${PUB()}.cad_vend WHERE CODIGO = :id`, { id: usuarioId }, transaction).catch(() => []);
	return v ? (v.apelido || v.nome || '').slice(0, 20) : '';
}

const origemDe = (v) => ORIGENS[String(v || '').toUpperCase()] || ORIGENS.APLICATIVO;

/** POST /conferencia_recebimento/:id/iniciar — abre a sessão de conferência (mensuração) e marca o início no pedido. */
async function iniciar(req, ordem, dados = {}) {
	await exigir(req, PERMISSOES.conferir);
	return db_principal.transaction(async (t) => {
		const c = await cabecalho(req, ordem, t);
		if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
		if (!SITUACOES_CONFERIVEIS.includes(c.situacao)) {
			throw new ErroConferencia(409, `Só pedidos aprovados ou faturados em parte podem ser conferidos (situação atual: ${SITUACOES[c.situacao] || c.situacao}).`);
		}
		const usuario = Number(req.userId) || 0;
		// Sessão aberta do mesmo usuário neste pedido é reaproveitada (o aplicativo pode reabrir a tela)
		const [aberta] = await consultar(`SELECT ID id FROM ${XLOG()}.separacao_sessao
			WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO = :ordem AND USUARIO_ID = :usuario AND RESULTADO = 'A' ORDER BY ID DESC LIMIT 1`, { ordem, usuario }, t);
		let sessaoId = aberta ? Number(aberta.id) : 0;
		if (!sessaoId) {
			const [id] = await db_principal.query(`INSERT INTO ${XLOG()}.separacao_sessao
				(ORCAMENTO, TIPO_PEDIDO, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, ORIGEM, VERSAO_APP, INICIO, RESULTADO, LEITURAS, OCORRENCIAS)
				VALUES (:ordem, 'C', :filial, :usuario, :apelido, :estacao, :origem, :versao, NOW(), 'A', 0, 0)`, {
				replacements: {
					ordem, filial: Number(c.filial) || 0, usuario, apelido: await apelidoDe(usuario, t),
					estacao: texto(dados.estacao).slice(0, 60), origem: origemDe(dados.origem), versao: texto(dados.versao_app).slice(0, 20),
				},
				type: QueryTypes.INSERT, transaction: t,
			});
			sessaoId = Number(id);
		}
		if (!c.data_inicio_conferencia) {
			await executar(`UPDATE ${PRI()}.cad_comp SET DATA_INICIO_SEPARACAO = NOW() WHERE CODIGO = :ordem`, { ordem }, t);
		}
		return { sessao_id: sessaoId };
	});
}

async function sessaoDoPedido(ordem, sessaoId, transaction = null) {
	const id = parseInt(sessaoId, 10) || 0;
	if (!id) return null;
	const [s] = await consultar(`SELECT ID id, USUARIO_ID usuario_id, RESULTADO resultado, EMPRESA_ID empresa_id FROM ${XLOG()}.separacao_sessao
		WHERE ID = :id AND TIPO_PEDIDO = 'C' AND ORCAMENTO = :ordem`, { id, ordem }, transaction);
	return s || null;
}

/** Produto do código lido (código de barras de uma unidade, código, nº do fabricante, nº original ou outro código); 0 se nenhum. */
async function produtoPeloCodigo(codigo, transaction = null) {
	const [u] = await consultar(`SELECT PRODUTO produto FROM ${PUB()}.unid_prod WHERE CODIGO_BARRAS = :codigo LIMIT 1`, { codigo }, transaction).catch(() => []);
	if (u) return Number(u.produto) || 0;
	const numero = /^\d{1,9}$/.test(codigo) ? ' OR CODIGO = :numero' : '';
	const [p] = await consultar(`SELECT CODIGO produto FROM ${PUB()}.cad_prod
		WHERE NUM_FABRICANTE = :codigo OR NUM_ORIGINAL = :codigo OR OUTRO_COD = :codigo${numero} ORDER BY CODIGO LIMIT 1`,
	{ codigo, numero: Number(codigo) }, transaction).catch(() => []);
	return p ? Number(p.produto) || 0 : 0;
}

/** Grava ocorrências (dentro ou fora de uma transação). lista: [{ tipo, codigo_lido, produto, sequencia, ... }]. */
async function gravarOcorrencias(req, ordem, filial, sessao, lista, transaction = null) {
	const usuario = Number(req.userId) || 0;
	const apelido = await apelidoDe(usuario, transaction);
	let gravadas = 0;
	for (const o of lista) {
		let tipo = String(o.tipo || '').toUpperCase();
		// Código não encontrado no pedido: se for de um produto cadastrado, a ocorrência é "fora do pedido" (o aplicativo
		// e o SAX Web mandam só o código lido; a identificação do produto fica aqui, igual para os dois)
		if ((tipo === 'NAO_ENCONTRADO' || tipo === 'FORA_DO_PEDIDO') && !(parseInt(o.produto, 10) > 0) && texto(o.codigo_lido)) {
			const produto = await produtoPeloCodigo(texto(o.codigo_lido), transaction);
			o.produto = produto;
			tipo = produto ? 'FORA_DO_PEDIDO' : 'NAO_ENCONTRADO';
		}
		if (!TIPOS_OCORRENCIA.includes(tipo)) throw new ErroConferencia(422, `Tipo de ocorrência inválido: ${o.tipo || '(vazio)'}.`);
		await executar(`INSERT INTO ${XLOG()}.separacao_ocorrencia
			(SESSAO_ID, DATA_HORA, ORCAMENTO, TIPO_PEDIDO, EMPRESA_ID, USUARIO_ID, APELIDO, ESTACAO, TIPO, CODIGO_LIDO, PRODUTO, SEQUENCIA,
			 QTDE_PEDIDO, QTDE_SEPARADA, FATOR_QTDE, MENSAGEM)
			VALUES (:sessao, :dataHora, :ordem, 'C', :filial, :usuario, :apelido, :estacao, :tipo, :codigo, :produto, :sequencia,
			 :qtdePedido, :qtdeSeparada, :fator, :mensagem)`, {
			sessao: sessao ? Number(sessao.id) : 0,
			dataHora: dataHoraValida(o.data_hora) || agora(),
			ordem, filial: Number(filial) || 0, usuario, apelido,
			estacao: texto(o.estacao).slice(0, 60), tipo,
			codigo: texto(o.codigo_lido).slice(0, 60),
			produto: parseInt(o.produto, 10) || 0,
			sequencia: parseInt(o.sequencia, 10) || 0,
			qtdePedido: arred(o.quantidade_pedido), qtdeSeparada: arred(o.quantidade_conferida),
			fator: n(o.fator) > 0 ? arred(o.fator) : 1,
			mensagem: texto(o.mensagem).slice(0, 255),
		}, transaction);
		gravadas += 1;
	}
	if (sessao && gravadas) {
		await executar(`UPDATE ${XLOG()}.separacao_sessao SET OCORRENCIAS = OCORRENCIAS + :gravadas WHERE ID = :id`, { gravadas, id: sessao.id }, transaction);
	}
	return gravadas;
}

function dataHoraValida(v) {
	const t = String(v || '').replace('T', ' ').slice(0, 19);
	return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(t) && !Number.isNaN(Date.parse(t.replace(' ', 'T'))) ? t : '';
}

/**
 * POST /conferencia_recebimento/:id/ocorrencias — { sessao_id, ocorrencias: [{ tipo, codigo_lido, produto, sequencia,
 * quantidade_pedido, quantidade_conferida, fator, mensagem, data_hora }] }. O aplicativo grava as leituras recusadas
 * na hora (ou em lote, se estava sem rede).
 */
async function registrarOcorrencias(req, ordem, dados = {}) {
	await exigir(req, PERMISSOES.conferir);
	const lista = Array.isArray(dados.ocorrencias) ? dados.ocorrencias.slice(0, 500) : [];
	if (!lista.length) throw new ErroConferencia(422, 'Informe as ocorrências.');
	const c = await cabecalho(req, ordem);
	if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
	const sessao = await sessaoDoPedido(ordem, dados.sessao_id);
	const gravadas = await gravarOcorrencias(req, ordem, c.filial, sessao, lista);
	return { gravadas };
}

/**
 * PUT /conferencia_recebimento/:id — grava a conferência:
 *   { sessao_id, setor, itens: [{ sequencia, quantidade, lotes: [{ lote_serie_id | lote, serie, validade, fabricacao, quantidade }] }],
 *     encerrar, leituras }
 * Itens não enviados continuam como estão (gravação parcial). Com encerrar = true fecha a sessão e registra uma
 * ocorrência FALTA para cada item que ficou abaixo do saldo. Devolve a situação, as diferenças e os avisos.
 */
async function gravar(req, ordem, dados = {}) {
	await exigir(req, PERMISSOES.conferir);
	let notaConformidade = null;
	if (dados.encerrar) {
		try {
			notaConformidade = await notasAvaliacao.conferir('C', dados.nota_conformidade);
		} catch (e) {
			if (e.status === 422) throw new ErroConferencia(422, e.message, { campo: e.campo || 'nota_conformidade' });
			throw e;
		}
	}
	const enviados = Array.isArray(dados.itens) ? dados.itens : [];
	let antes = null;
	let depois = null;
	const resultado = await db_principal.transaction(async (t) => {
		const c = await cabecalho(req, ordem, t);
		if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
		if (!SITUACOES_CONFERIVEIS.includes(c.situacao)) {
			throw new ErroConferencia(409, `Só pedidos aprovados ou faturados em parte podem ser conferidos (situação atual: ${SITUACOES[c.situacao] || c.situacao}).`);
		}
		const par = await parametros(c.filial, t);
		const itens = await itensDoPedido(ordem, t);
		const porSeq = new Map(itens.map((i) => [Number(i.sequencia), {
			...i, sequencia: Number(i.sequencia), descricao: texto(i.descricao), disponivel: arred(Math.max(0, n(i.quantidade) - n(i.qtde_mov))),
		}]));

		const problemas = conferirQuantidades(porSeq, enviados, { permitirAcima: par.permitir_acima });
		if (problemas.length) throw new ErroConferencia(422, problemas.join(' '), { problemas });

		// Setor: o do pedido (ou o padrão da empresa); trocar exige 028.10 e um setor ativo da empresa
		const setorAtual = Number(c.setor) || par.setor_padrao || 0;
		let setor = setorAtual;
		if (dados.setor !== undefined && dados.setor !== null && String(dados.setor) !== '') {
			setor = parseInt(dados.setor, 10) || 0;
			if (setor !== setorAtual) {
				if (!(await pode(req, PERMISSOES.setor))) throw new ErroConferencia(403, avisoPermissao(PERMISSOES.setor));
				const [s] = await consultar(`SELECT CODIGO FROM ${PRI()}.setores WHERE CODIGO = :setor AND (FILIAL = :filial OR FILIAL = 0) AND ATIVO <> 'N'`, { setor, filial: c.filial }, t);
				if (!s) throw new ErroConferencia(422, `O setor ${setor} não existe, está inativo ou não é da empresa ${c.filial}.`);
			}
		}

		// Lotes: a rotina regrava a separação do pedido inteiro, então vão os itens enviados e os atuais dos demais
		const lotesAtuais = await lotesDosItens(ordem, t);
		const enviadosPorSeq = new Map(enviados.map((e) => [parseInt(e.sequencia, 10), e]));
		const final = [...porSeq.values()].map((i) => {
			const e = enviadosPorSeq.get(i.sequencia);
			return {
				sequencia: i.sequencia, produto: Number(i.produto), descricao: i.descricao, disponivel: i.disponivel,
				anterior: n(i.qtde_separada),
				conferido: e ? arred(e.quantidade) : n(i.qtde_separada),
				lotes: e ? (Array.isArray(e.lotes) ? e.lotes : []) : (lotesAtuais.get(i.sequencia) || []).map((l) => ({ lote_serie_id: l.lote_serie_id, quantidade: l.quantidade })),
				controla: String(i.contr_lote || '').toUpperCase() === 'S',
			};
		});
		const reserva = await estoque.separarLotesCompra({
			ordem, fornecedor: c.fornecedor,
			itens: final.map((i) => ({ sequencia: i.sequencia, produto: i.produto, quantidade: i.conferido, lotes: i.lotes })),
		}, { transaction: t, req });

		for (const i of final) {
			if (Math.abs(i.conferido - i.anterior) > 0.0000001) {
				await executar(`UPDATE ${PRI()}.pro_comp SET QTDE_SEPARADA = :q WHERE ORDEM = :ordem AND SEQUENCIA = :seq`, { q: i.conferido, ordem, seq: i.sequencia }, t);
			}
		}
		const situacao = situacaoConferencia(final);
		await executar(`UPDATE ${PRI()}.cad_comp SET SIT_SEPAR = :situacao, SETOR = :setor${situacao === 'N' ? ', DATA_INICIO_SEPARACAO = NULL' : ', DATA_INICIO_SEPARACAO = IFNULL(DATA_INICIO_SEPARACAO, NOW())'}
			WHERE CODIGO = :ordem`, { situacao, setor, ordem }, t);

		const dif = diferencas(final);
		const sessao = await sessaoDoPedido(ordem, dados.sessao_id, t);
		if (sessao) {
			const leituras = Math.max(0, parseInt(dados.leituras, 10) || 0);
			if (leituras) await executar(`UPDATE ${XLOG()}.separacao_sessao SET LEITURAS = LEITURAS + :leituras WHERE ID = :id`, { leituras, id: sessao.id }, t);
			if (dados.encerrar && sessao.resultado === 'A') {
				if (dif.faltas.length) {
					await gravarOcorrencias(req, ordem, c.filial, sessao, dif.faltas.map((f) => {
						const item = porSeq.get(f.sequencia);
						return {
							tipo: 'FALTA', produto: f.produto, sequencia: f.sequencia, quantidade_pedido: item ? item.disponivel : 0,
							quantidade_conferida: item ? arred(item.disponivel - f.quantidade) : 0,
							mensagem: `Faltou ${qtd(f.quantidade)} ${item ? texto(item.unidade) : ''} ao encerrar a conferência.`.replace(/\s+\./, '.'),
						};
					}), t);
				}
				await executar(`UPDATE ${XLOG()}.separacao_sessao SET FIM = NOW(), RESULTADO = :r WHERE ID = :id`, { r: situacao === 'I' ? 'I' : 'P', id: sessao.id }, t);
				if (notaConformidade) {
					await notasAvaliacao.gravar({ fornecedor: c.fornecedor, pedido: ordem, tipo: 'C', ...notaConformidade, usuario: req.userId }, t);
				}
			}
		}

		antes = { situacao_conferencia: NOMES_CONFERENCIA[c.sit_separ] || c.sit_separ, setor: setorAtual };
		depois = { situacao_conferencia: NOMES_CONFERENCIA[situacao], setor };
		for (const i of final) {
			if (Math.abs(i.conferido - i.anterior) > 0.0000001 || enviadosPorSeq.has(i.sequencia)) {
				const chave = `item_${i.sequencia}`;
				antes[chave] = qtd(i.anterior);
				depois[chave] = qtd(i.conferido);
			}
		}
		return {
			codigo: ordem,
			fornecedor: Number(c.fornecedor) || 0,
			situacao_conferencia: situacao,
			conferencia_rotulo: NOMES_CONFERENCIA[situacao],
			setor,
			faltas: dif.faltas,
			sobras: dif.sobras,
			lotes: reserva.lotes,
			avisos: reserva.avisos,
			itens: final.map((i) => ({ sequencia: i.sequencia, conferido: i.conferido, disponivel: i.disponivel })),
		};
	});

	if (notaConformidade) {
		depois.nota_conformidade = `${notaConformidade.nota} - ${notasAvaliacao.ESCALA[notaConformidade.nota]}${notaConformidade.observacao ? ` (${notaConformidade.observacao})` : ''}`;
		notasAvaliacao.recalcularDepois(resultado.fornecedor, null);
	}
	const rotulos = { situacao_conferencia: 'Conferência do recebimento', setor: 'Setor' };
	rotulos.nota_conformidade = 'Nota de conformidade da entrega';
	Object.keys(depois).filter((k) => k.startsWith('item_')).forEach((k) => { rotulos[k] = `Conferido do item ${k.slice(5)}`; });
	await auditoria.registrar(req, {
		tabela: 'cad_comp', entidade: 'Conferência do recebimento do pedido de compra', registroId: ordem, acao: 'A',
		antes, depois, rotulos,
	}).catch((e) => console.error('[conferencia_recebimento] auditoria:', e.message));
	return resultado;
}

/** POST /conferencia_recebimento/:id/cancelar — fecha a sessão sem gravar (resultado C). */
async function cancelarSessao(req, ordem, dados = {}) {
	await exigir(req, PERMISSOES.conferir);
	const c = await cabecalho(req, ordem);
	if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
	const sessao = await sessaoDoPedido(ordem, dados.sessao_id);
	if (!sessao) throw new ErroConferencia(404, 'Conferência não encontrada.');
	if (sessao.resultado === 'A') {
		await executar(`UPDATE ${XLOG()}.separacao_sessao SET FIM = NOW(), RESULTADO = 'C', LEITURAS = LEITURAS + :leituras WHERE ID = :id`, {
			id: sessao.id, leituras: Math.max(0, parseInt(dados.leituras, 10) || 0),
		});
	}
	return { sessao_id: Number(sessao.id), resultado: 'C' };
}

/* ------------------------------------------------------------------ fotos de avaria (decisão 5) */

const fotosArquivo = () => require('../../controllers/vendas/fotos_separacao');
const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

/** GET /conferencia_recebimento/:id/fotos?sequencia= — fotos do pedido (ou do item), com a imagem em base64. */
async function listarFotos(req, ordem, sequencia) {
	await exigir(req, PERMISSOES.conferir);
	const c = await cabecalho(req, ordem);
	if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
	const repl = { ordem };
	let filtro = '';
	if (sequencia !== undefined && sequencia !== null && String(sequencia) !== '') { repl.seq = parseInt(sequencia, 10) || 0; filtro = ' AND SEQUENCIA = :seq'; }
	const linhas = await consultar(`SELECT CODIGO codigo, SEQUENCIA sequencia, NOME_ARQUIVO nome_arquivo FROM ${PRI()}.fotos_separacao
		WHERE TIPO_PEDIDO = 'C' AND ORCAMENTO_ID = :ordem${filtro} ORDER BY CODIGO DESC`, repl);
	const { buscarImagemBase64 } = fotosArquivo();
	const data = [];
	for (const l of linhas) {
		let imagem = null;
		try { imagem = await buscarImagemBase64(l.nome_arquivo); } catch (e) { imagem = null; }
		data.push({ codigo: helper.verificarCodificarPk(l.codigo), sequencia: Number(l.sequencia), nome_arquivo: l.nome_arquivo, imagem_base64: imagem });
	}
	return { data, total: data.length };
}

/**
 * POST /conferencia_recebimento/:id/fotos — { sessao_id, sequencia, descricao, fotos: [imagem_base64...] }: registra a
 * avaria do item (ocorrência AVARIA com a descrição) e grava as fotos (até 5 por envio, 8 MB cada).
 */
async function enviarFotos(req, ordem, dados = {}) {
	await exigir(req, PERMISSOES.conferir);
	const c = await cabecalho(req, ordem);
	if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
	const sequencia = parseInt(dados.sequencia, 10) || 0;
	const itens = await itensDoPedido(ordem);
	const item = itens.find((i) => Number(i.sequencia) === sequencia);
	if (sequencia && !item) throw new ErroConferencia(422, `O item ${sequencia} não é um item conferível deste pedido.`);
	const fotos = (Array.isArray(dados.fotos) ? dados.fotos : [dados.imagem_base64]).filter(Boolean).slice(0, 5);
	const descricao = texto(dados.descricao).slice(0, 255);
	if (!fotos.length && !descricao) throw new ErroConferencia(422, 'Tire ao menos uma foto ou descreva a avaria.');
	const { salvarImagemNoSistema } = fotosArquivo();
	const gravadas = [];
	for (const [i, foto] of fotos.entries()) {
		const m = /^data:(image\/(?:jpeg|png|webp));base64,/.exec(String(foto));
		const tipo = m ? m[1] : 'image/jpeg';
		const tamanho = Math.floor((String(foto).length - (m ? m[0].length : 0)) * 0.75);
		if (tamanho > 8 * 1024 * 1024) throw new ErroConferencia(422, `A foto ${i + 1} passa de 8 MB.`);
		// Nome gerado aqui (nunca o enviado pelo aparelho): pedido, item e momento
		const nome = `conf_receb_${ordem}_${sequencia}_${Date.now()}_${i + 1}${EXTENSOES[tipo]}`;
		let caminho;
		try {
			caminho = await salvarImagemNoSistema(String(foto), nome);
		} catch (e) {
			throw new ErroConferencia(422, 'Não foi possível gravar a foto: confira a pasta de fotos em Parâmetros > Parâmetros do sistema (pasta das fotos) no MaestriaTech desktop.');
		}
		const [id] = await db_principal.query(`INSERT INTO ${PRI()}.fotos_separacao (MOVIMENTO_PRO_ORCA_ID, ORCAMENTO_ID, TIPO_PEDIDO, SEQUENCIA, NOME_ARQUIVO, CAMINHO_ARQUIVO)
			VALUES (0, :ordem, 'C', :sequencia, :nome, :caminho)`, { replacements: { ordem, sequencia, nome, caminho }, type: QueryTypes.INSERT });
		gravadas.push({ codigo: helper.verificarCodificarPk(id), nome_arquivo: nome });
	}
	const sessao = await sessaoDoPedido(ordem, dados.sessao_id);
	await gravarOcorrencias(req, ordem, c.filial, sessao, [{
		tipo: 'AVARIA', produto: item ? item.produto : 0, sequencia,
		quantidade_pedido: item ? Math.max(0, n(item.quantidade) - n(item.qtde_mov)) : 0, quantidade_conferida: item ? n(item.qtde_separada) : 0,
		mensagem: `${descricao || 'Avaria registrada'}${gravadas.length ? ` (${gravadas.length} foto${gravadas.length > 1 ? 's' : ''})` : ''}`,
	}]);
	return { fotos: gravadas };
}

/** DELETE /conferencia_recebimento/:id/fotos/:foto — exclui uma foto da conferência (a ocorrência fica). */
async function excluirFoto(req, ordem, fotoId) {
	await exigir(req, PERMISSOES.conferir);
	const c = await cabecalho(req, ordem);
	if (!c) throw new ErroConferencia(404, 'Pedido de compra não encontrado.');
	const codigo = parseInt(helper.verificarDecodificarPk(fotoId), 10) || 0;
	const [f] = await consultar(`SELECT CODIGO codigo, CAMINHO_ARQUIVO caminho FROM ${PRI()}.fotos_separacao
		WHERE CODIGO = :codigo AND TIPO_PEDIDO = 'C' AND ORCAMENTO_ID = :ordem`, { codigo, ordem });
	if (!f) throw new ErroConferencia(404, 'Foto não encontrada.');
	if (f.caminho) await require('fs').promises.unlink(f.caminho).catch(() => null);
	await executar(`DELETE FROM ${PRI()}.fotos_separacao WHERE CODIGO = :codigo`, { codigo });
	return { excluida: true };
}

module.exports = {
	listar, obter, iniciar, registrarOcorrencias, gravar, cancelarSessao, listarFotos, enviarFotos, excluirFoto,
	// regras puras e constantes (testes)
	quantidadeDaLeitura, situacaoConferencia, diferencas, conferirQuantidades, ErroConferencia, PERMISSOES, TIPOS_OCORRENCIA, NOMES_CONFERENCIA,
};
