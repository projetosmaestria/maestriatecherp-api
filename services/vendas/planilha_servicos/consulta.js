const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const regras = require('./regras');
const { SITUACOES, COLUNAS, LIMITE_PAGINA, NFSE_LIBERA } = require('./tabelas');

/*
 * Leitura da Planilha de Serviços: opções (empresas e tipos de recebimento), lista (ExibirDados do desktop,
 * com a situação deduzida), detalhe com os pedidos gerados (qryPedidos) e os itens, e o estado usado pelas ações.
 */

const nfLiberadas = NFSE_LIBERA.map((s) => `'${s}'`).join(', ');
const MENSAGEM_INDISPONIVEL = 'A importação de planilha de serviços não está disponível neste banco: faltam as tabelas (ou colunas) dela. Fale com o suporte para atualizar o banco.';

/**
 * As tabelas da planilha (com as colunas que a tela usa) existem neste banco? Vários bancos nunca receberam a
 * atualização (no desktop a tela também falhava). Guardado por empresa.
 */
const cacheDisponivel = bancoEmpresa.porEmpresa(() => ({}));
async function disponivel() {
	const cache = cacheDisponivel();
	if (cache.valor !== undefined) return cache.valor;
	const [r] = await b.consultar(`SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :s AND
		((TABLE_NAME = 'importacao_planilha_servicos' AND COLUMN_NAME IN ('ID_LOTE_PED', 'ID_TIPRECE', 'VENCIMENTO'))
		OR (TABLE_NAME = 'importacao_planilha_servicos_itens' AND COLUMN_NAME IN ('CENTRO_CUSTO_ID', 'PROJETO_ID', 'CODIGO_BENEFICIO_MUNICIPIO', 'ESTADO')))`,
	{ s: String(b.PRI()).replace(/`/g, '') });
	cache.valor = Number(r.n) === 7;
	return cache.valor;
}
async function exigirDisponivel() {
	if (!(await disponivel())) throw new ErroBaixa(409, MENSAGEM_INDISPONIVEL);
}

/** Empresas liberadas ao usuário. ctx.filiais: condição sobre e.FILIAL. */
function empresas(ctx) {
	return b.consultar(`SELECT e.FILIAL codigo, e.NOME_FANTASIA nome, e.CNPJ cnpj FROM ${b.PRI()}.empresas e WHERE 1 = 1 ${ctx.filiaisEmpresa || ''} ORDER BY e.FILIAL`);
}

async function opcoes(ctx) {
	const ok = await disponivel();
	return { empresas: await empresas(ctx), situacoes: SITUACOES, colunas: COLUNAS, disponivel: ok, aviso: ok ? '' : MENSAGEM_INDISPONIVEL };
}

/** Tipos de recebimento da empresa (Cad.ConsultaTipoRecebimento do desktop). */
function tiposRecebimento(empresa) {
	return b.consultar(`SELECT CODIGO codigo, NOME nome FROM ${b.FIN()}.tip_rece WHERE FILIAL = :e AND IFNULL(ATIVO, 'S') <> 'N' ORDER BY NOME`, { e: Number(empresa) || 0 });
}

/** Totais e situação de cada planilha (pedidos, lote e NFS-e), para a lista. */
const RESUMO = () => `SELECT i.ID_PLANILHA id, COUNT(*) itens, SUM(i.VALOR) total, COUNT(DISTINCT NULLIF(i.ID_PEDIDO, 0)) pedidos,
		MAX(IFNULL(o.LOTE_PED, 0)) lote_pedido,
		MAX(EXISTS(SELECT 1 FROM ${b.PRI()}.cad_nf nf WHERE nf.PEDIDO = i.ID_PEDIDO AND i.ID_PEDIDO > 0 AND IFNULL(nf.SITUACAO_NFSE, '') NOT IN (${nfLiberadas}))) faturada
	FROM ${b.PRI()}.importacao_planilha_servicos_itens i LEFT JOIN ${b.PRI()}.cad_orca o ON o.CODIGO = i.ID_PEDIDO
	GROUP BY i.ID_PLANILHA`;

const SITUACAO_SQL = `CASE WHEN a.GEROU_PEDIDO <> 'P' THEN 'N' WHEN IFNULL(x.faturada, 0) = 1 THEN 'F'
	WHEN a.ID_LOTE_PED > 0 OR IFNULL(x.lote_pedido, 0) > 0 THEN 'L' ELSE 'P' END`;

/** Lista (texto: arquivo, contrato, nova filial, tipo de recebimento ou cliente; situacao: N, P, L ou F). */
async function listar(q, ctx) {
	if (!(await disponivel())) return { data: [], total: 0, indisponivel: true };
	const params = {};
	const filtros = [];
	const t = regras.texto(q.texto);
	if (t) {
		params.t = `%${t}%`;
		params.num = /^\d+$/.test(t) ? Number(t) : -1;
		filtros.push(`(a.ID_PLANILHA = :num OR a.NOME_ARQUIVO LIKE :t OR a.CONTRATO LIKE :t OR a.NOVA_FILIAL LIKE :t OR tr.NOME LIKE :t OR c.NOME LIKE :t)`);
	}
	const situacao = String(q.situacao || '').toUpperCase();
	if (SITUACOES[situacao]) { filtros.push(`${SITUACAO_SQL} = :sit`); params.sit = situacao; }
	const limit = Math.min(Math.max(Number(q.limit) || 50, 1), LIMITE_PAGINA);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const de = `FROM ${b.PRI()}.importacao_planilha_servicos a
		LEFT JOIN (${RESUMO()}) x ON x.id = a.ID_PLANILHA
		LEFT JOIN ${b.FIN()}.tip_rece tr ON tr.FILIAL = a.ID_FILIAL AND tr.CODIGO = a.ID_TIPRECE
		LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = a.ID_CLIENTE
		LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = a.ID_FILIAL
		LEFT JOIN ${b.PUB()}.cad_vend u ON u.CODIGO = a.ID_USUARIO
		WHERE a.ID_PLANILHA > 0 ${ctx.filiais || ''} ${filtros.length ? `AND ${filtros.join(' AND ')}` : ''}`;
	const [conta] = await b.consultar(`SELECT COUNT(*) n ${de}`, params);
	const linhas = await b.consultar(`SELECT a.ID_PLANILHA id, a.NOME_ARQUIVO arquivo, a.CONTRATO contrato, a.NOVA_FILIAL nova_filial, a.GEROU_PEDIDO gerou,
			DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d') cadastro, DATE_FORMAT(a.VENCIMENTO, '%Y-%m-%d') vencimento, a.ID_LOTE_PED lote,
			a.ID_FILIAL empresa, e.NOME_FANTASIA empresa_nome, a.ID_CLIENTE cliente, c.NOME cliente_nome, a.ID_TIPRECE tipo_recebimento, tr.NOME tipo_recebimento_nome,
			a.ID_USUARIO usuario, COALESCE(NULLIF(TRIM(u.APELIDO), ''), u.NOME) usuario_nome,
			IFNULL(x.itens, 0) itens, IFNULL(x.total, 0) total, IFNULL(x.pedidos, 0) pedidos, ${SITUACAO_SQL} situacao
		${de} ORDER BY a.ID_PLANILHA DESC LIMIT ${limit} OFFSET ${offset}`, params);
	return {
		data: linhas.map((l) => ({
			...l, id: Number(l.id), lote: Number(l.lote) || 0, empresa: Number(l.empresa), cliente: Number(l.cliente), tipo_recebimento: Number(l.tipo_recebimento),
			itens: Number(l.itens), pedidos: Number(l.pedidos), total: Number(l.total) || 0, situacao_nome: SITUACOES[l.situacao] || l.situacao,
			arquivo_nome: String(l.arquivo || '').split(/[\\/]/).pop(),
		})),
		total: Number(conta.n) || 0,
	};
}

/** Cabeçalho da planilha (com a trava na transação, quando pedida). */
async function lerPlanilha(id, ctx, tr = null, travar = false) {
	const [p] = await b.consultar(`SELECT a.ID_PLANILHA id, a.NOME_ARQUIVO arquivo, a.CONTRATO contrato, a.NOVA_FILIAL nova_filial, a.GEROU_PEDIDO gerou,
			DATE_FORMAT(a.DATA_CADASTRO, '%Y-%m-%d') cadastro, DATE_FORMAT(a.VENCIMENTO, '%Y-%m-%d') vencimento, a.ID_LOTE_PED lote,
			a.ID_FILIAL empresa, a.ID_CLIENTE cliente, a.ID_TIPRECE tipo_recebimento, a.ID_USUARIO usuario
		FROM ${b.PRI()}.importacao_planilha_servicos a WHERE a.ID_PLANILHA = :id ${ctx.filiais || ''} ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
	if (!p) throw new ErroBaixa(404, 'Planilha não encontrada (ou de uma empresa não liberada para você).');
	return { ...p, id: Number(p.id), lote: Number(p.lote) || 0, empresa: Number(p.empresa), cliente: Number(p.cliente), tipo_recebimento: Number(p.tipo_recebimento) };
}

/** Pedidos gerados pela planilha (qryPedidos do desktop) com as NFS-e de cada um. */
async function lerPedidos(id, tr = null) {
	const pedidos = await b.consultar(`SELECT o.CODIGO codigo, o.COD_EXTERNO pedido_cliente, o.SITUACAO situacao, o.LOTE_PED lote, o.ORDEM_FATUR ordem,
			o.TOTAL_SERVICOS total_servicos, o.TOTAL_GERAL total_geral, o.BASE_ISSQN base_iss, o.ISSQN iss, o.ISSQN_RETIDO iss_retido, o.INSS inss,
			o.CAMPO_EXTRA_1 cidade, o.DEPART centro_custo, cc.NOME centro_custo_nome, o.ID_PROJETO projeto, pj.DESCRICAO projeto_nome
		FROM ${b.PRI()}.cad_orca o
		LEFT JOIN ${b.PRI()}.centro_custo cc ON cc.CODIGO = o.DEPART
		LEFT JOIN ${b.PUB()}.projeto pj ON pj.ID_PROJETO = o.ID_PROJETO
		WHERE o.CODIGO IN (SELECT DISTINCT i.ID_PEDIDO FROM ${b.PRI()}.importacao_planilha_servicos_itens i WHERE i.ID_PLANILHA = :id AND i.ID_PEDIDO > 0)
		ORDER BY o.CODIGO`, { id }, tr);
	const notas = pedidos.length ? await b.consultar(`SELECT nf.PEDIDO pedido, nf.NUMERO_NF numero, nf.SITUACAO_NFSE situacao FROM ${b.PRI()}.cad_nf nf
		WHERE nf.PEDIDO IN (:p)`, { p: pedidos.map((x) => x.codigo) }, tr) : [];
	return pedidos.map((p) => {
		const nfs = notas.filter((n) => Number(n.pedido) === Number(p.codigo));
		return {
			...p, codigo: Number(p.codigo), lote: Number(p.lote) || 0, ordem: Number(p.ordem) || 0,
			total_servicos: Number(p.total_servicos) || 0, total_geral: Number(p.total_geral) || 0, base_iss: Number(p.base_iss) || 0,
			iss: Number(p.iss) || 0, iss_retido: Number(p.iss_retido) || 0, inss: Number(p.inss) || 0,
			nfse: nfs.map((n) => n.situacao || ''), notas: nfs.map((n) => ({ numero: n.numero, situacao: n.situacao || '' })),
		};
	});
}

async function lerItens(id, tr = null) {
	const itens = await b.consultar(`SELECT i.ID id, i.SEQ seq, i.SERVICO servico, i.ID_SERVICO_SAX servico_sax, s.APLICACAO servico_nome, i.CIDADE cidade, i.ESTADO uf,
			i.COD_CIDADE_IBGE ibge, i.PEDIDO pedido, i.ITEM_PEDIDO item_pedido, i.VALOR valor, i.BASE_ISSQN base_iss, i.ALIQ_ISSQN aliquota_iss,
			i.ALIQ_INSS aliquota_inss, i.ID_PEDIDO pedido_sax, i.ID_REGRA_ISS regra_iss, i.CENTRO_CUSTO_ID centro_custo, cc.NOME centro_custo_nome,
			i.PROJETO_ID projeto, pj.DESCRICAO projeto_nome
		FROM ${b.PRI()}.importacao_planilha_servicos_itens i
		LEFT JOIN ${b.PUB()}.cad_serv s ON s.CODIGO = i.ID_SERVICO_SAX
		LEFT JOIN ${b.PRI()}.centro_custo cc ON cc.CODIGO = i.CENTRO_CUSTO_ID
		LEFT JOIN ${b.PUB()}.projeto pj ON pj.ID_PROJETO = i.PROJETO_ID
		WHERE i.ID_PLANILHA = :id ORDER BY i.PEDIDO, i.ITEM_PEDIDO, i.SEQ`, { id }, tr);
	return itens.map((i) => ({ ...i, id: Number(i.id), valor: Number(i.valor) || 0, base_iss: Number(i.base_iss) || 0, aliquota_iss: Number(i.aliquota_iss) || 0, pedido_sax: Number(i.pedido_sax) || 0 }));
}

/** Estado para as ações (planilha + pedidos), na transação. */
async function estado(id, ctx, tr = null, travar = false) {
	await exigirDisponivel();
	const planilha = await lerPlanilha(id, ctx, tr, travar);
	const pedidos = await lerPedidos(planilha.id, tr);
	return { planilha, pedidos, estado: { gerou: planilha.gerou, lote: planilha.lote, pedidos } };
}

/** Detalhe: cabeçalho com os nomes, pedidos, itens, situação e o que impede cada ação. */
async function detalhe(id, ctx) {
	const { planilha, pedidos, estado: est } = await estado(id, ctx);
	const [nomes] = await b.consultar(`SELECT e.NOME_FANTASIA empresa_nome, e.CNPJ empresa_cnpj, c.NOME cliente_nome, tr.NOME tipo_recebimento_nome,
			COALESCE(NULLIF(TRIM(u.APELIDO), ''), u.NOME) usuario_nome
		FROM (SELECT 1) z
		LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = :e
		LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = :c
		LEFT JOIN ${b.FIN()}.tip_rece tr ON tr.FILIAL = :e AND tr.CODIGO = :t
		LEFT JOIN ${b.PUB()}.cad_vend u ON u.CODIGO = :u`, { e: planilha.empresa, c: planilha.cliente, t: planilha.tipo_recebimento, u: Number(planilha.usuario) || 0 });
	const itens = await lerItens(planilha.id);
	const sit = regras.situacao(planilha, pedidos);
	const acoes = ['alterar', 'excluir', 'gerar', 'recalcular', 'lote'];
	return {
		...planilha, ...nomes, arquivo_nome: String(planilha.arquivo || '').split(/[\\/]/).pop(),
		situacao: sit, situacao_nome: SITUACOES[sit], itens, pedidos,
		total: itens.reduce((s, i) => s + i.valor, 0),
		bloqueios: Object.fromEntries(acoes.map((a) => [a, regras.bloqueios(a, est)])),
	};
}

module.exports = { disponivel, exigirDisponivel, opcoes, empresas, tiposRecebimento, listar, lerPlanilha, lerPedidos, lerItens, estado, detalhe };
