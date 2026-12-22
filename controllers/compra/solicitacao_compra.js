const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosSolicitacao = require('./solicitacao_compra_filtros');
const regras = require('../../services/compras/solicitacao_compra');
const situacaoCalc = require('../../services/compras/solicitacao_situacao');
const estrutura = require('../../services/compras/solicitacao_estrutura');
const tempo = require('../../services/compras/tempo_compra');
const { previsoes } = require('./solicitacao_previsao');

/*
 * Compras > Solicitações de compra (SAX Web): listagem, leitura e cadastro, na tabela do SAX desktop
 * principal.solic_compra (VENDAS/SolicCompra.pas e CadSolicCompra.pas). Um produto por registro; a inclusão aceita
 * vários produtos de uma vez (cada linha vira uma solicitação, como a grade do desktop). Mudança de situação,
 * exclusão, prévia e a passagem para a cotação ficam em solicitacao_compra_acoes.js; as regras em
 * services/compras/solicitacao_compra.js.
 *
 * Permissão 343 - Solicitações de compra: .01 Consultar, .02 Nova, .03 Alterar, .04 Excluir, .05 Relatórios,
 * .06 Alterar situação, .07 Fazer solicitação em nome de outro usuário. (O desktop confere a exclusão com .03 e o
 * relatório com .04; a web usa as funções pelo nome: .04 e .05.)
 *
 * Visibilidade: só as empresas liberadas ao usuário (Liberação de filial).
 *
 * Produto sem cadastro (decisões de 18/11/2026, docs/compras/item_sem_cadastro.md): a linha do POST com `sem_cadastro`
 * (ou tipo 'N') vai para a tabela só da web solic_compra_sem_cadastro (chave "N-12", solicitacao_sem_cadastro.js) e
 * aparece na listagem, nas "minhas" e nas ações em lote junto com as outras.
 *
 * Data esperada e urgência (decisões de 22/12/2026, services/compras/tempo_compra.js e solicitacao_previsao.js): a data
 * prevista (produto → grupo → parâmetro da empresa) é gravada em DATA_PREVISTA na inclusão; data esperada anterior a ela é
 * urgência e exige a justificativa.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const inserir = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction, type: QueryTypes.INSERT });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Compra > 343 - Solicitações de compra
const PERMISSAO = {
	consultar: { codigo: '343.01', nome: 'Consultar' },
	novo: { codigo: '343.02', nome: 'Nova' },
	alterar: { codigo: '343.03', nome: 'Alterar' },
	excluir: { codigo: '343.04', nome: 'Excluir' },
	relatorios: { codigo: '343.05', nome: 'Relatórios' },
	situacao: { codigo: '343.06', nome: 'Alterar situação' },
	outro: { codigo: '343.07', nome: 'Fazer solicitação em nome de outro usuário' },
	cotacao: { codigo: '029.02', nome: 'Novo', item: '029 - Cotação' },
	custos: { codigo: '009.11', nome: 'Visualizar custos', item: '009 - Cadastro', caminho: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Produtos' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra';

function mensagemPermissao(acao, permissao) {
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${permissao.caminho || CAMINHO_PERMISSAO} &gt; ${permissao.item || '343 - Solicitações de compra'} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`;
}

/** Confere a permissão; sem ela responde 403 com o caminho e devolve false. */
async function exigir(req, res, chave, acao) {
	if (await helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId)) return true;
	res.status(403).json({ message: mensagemPermissao(acao, PERMISSAO[chave]) });
	return false;
}
const pode = (req, chave) => helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId);

const retrabalhoVinculos = require('../../services/ppcp/retrabalho_vinculos');
const LOG = { tabela: 'solic_compra', entidade: 'Solicitação de compra', rotulos: regras.ROTULOS_LOG };

const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pad2 = (n) => String(n).padStart(2, '0');
function hoje() {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
const nomeColaborador = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), ${a}.APELIDO)`;
const nomeEmpresa = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME_FANTASIA), ''), ${a}.NOME_REDUZ, ${a}.RAZAO_SOCIAL)`;

// Tabela do desktop em latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

// Unidade em que a quantidade é gravada: a unidade básica do produto (fator 1), como o desktop
const SQL_UNIDADE = (coluna) => `(SELECT TRIM(u.SIGLA) FROM ${P()}_publico.unid_prod u WHERE u.PRODUTO = ${coluna}
	ORDER BY (ROUND(u.FATOR_QTDE, 6) = 1 AND ROUND(u.FATOR_VAL, 6) = 1) DESC, u.ITEM LIMIT 1)`;

/** Condição de visibilidade (empresas liberadas). */
const visibilidade = (req, alias = 's') => filiais.condicao(req, `${alias}.FILIAL`);

async function permissoesDoUsuario(req) {
	const chaves = ['novo', 'alterar', 'excluir', 'relatorios', 'situacao', 'outro', 'cotacao', 'custos'];
	const valores = await Promise.all(chaves.map((k) => pode(req, k)));
	return Object.fromEntries(chaves.map((k, i) => [k, valores[i]]));
}

/** Confere uma das permissões (ex.: 343.01 ou 343.02, decisão 11); sem nenhuma responde 403 com o caminho das duas. */
async function exigirAlguma(req, res, chaves, acao) {
	for (const chave of chaves) if (await pode(req, chave)) return true;
	const marcar = chaves.map((k) => `${PERMISSAO[k].nome} (${PERMISSAO[k].codigo})`).join(' ou ');
	res.status(403).json({ message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; 343 - Solicitações de compra &gt; Marcar ${marcar}</small>` });
	return false;
}

/* ---------- Situação calculada (W/C/A/R) ---------- */

// Colunas da subconsulta calculada (filtros.SQL.calculada) lidas por situacaoCalc.formatarCalculo
const CAMPOS_CALCULO = `u.orc AS orc, u.origem_vinculo AS origem_vinculo, u.sc AS sc, u.compra_sit AS compra_sit, u.compra_existe AS compra_existe,
	u.compra_filial AS compra_filial, u.compra_fornecedor AS compra_fornecedor, u.compra_fornecedor_nome AS compra_fornecedor_nome,
	u.compra_comprador AS compra_comprador, u.compra_comprador_nome AS compra_comprador_nome,
	DATE_FORMAT(u.compra_data_pedido, '%Y-%m-%d') AS compra_data_pedido, DATE_FORMAT(u.compra_data, '%Y-%m-%d') AS compra_data,
	DATE_FORMAT(u.previsao, '%Y-%m-%d') AS previsao, u.previsao_hora AS previsao_hora, u.notas AS notas,
	DATE_FORMAT(u.data_nota, '%Y-%m-%d') AS data_nota, u.nota AS nota, u.qtd_pedida AS qtd_pedida, u.qtd_faturada AS qtd_faturada,
	u.compra_unidade AS compra_unidade`;

/**
 * Situação calculada de várias solicitações do mesmo tipo ('P' produto, 'S' serviço): Map código → campos de
 * situacaoCalc.formatarCalculo (situacao_calculada, compra, atendimento, textos).
 */
async function calculoDe(tipo, codigos, transaction) {
	const lista = [...new Set((codigos || []).map((x) => regras.inteiro(x)).filter(Boolean))];
	if (!lista.length) return new Map();
	await estrutura.garantir();
	const de = filtrosSolicitacao.SQL.calculada({ ondeP: ' AND s.CODIGO IN (:lista)', ondeS: ' AND ss.CODIGO IN (:lista)', tipos: [tipo === 'S' ? 'S' : 'P'] });
	const linhas = await consultar(`SELECT u.codigo AS codigo, u.situacao AS situacao, ${CAMPOS_CALCULO} FROM ${de} u`, { lista }, transaction);
	return new Map(linhas.map((l) => [Number(l.codigo), situacaoCalc.formatarCalculo(l)]));
}

/** Acrescenta a situação calculada a uma lista de solicitações já formatadas (produtos e serviços). */
async function comCalculo(lista, transaction) {
	const itens = lista || [];
	const [p, sv] = await Promise.all([
		calculoDe('P', itens.filter((x) => x.tipo === 'P').map((x) => x.codigo), transaction),
		calculoDe('S', itens.filter((x) => x.tipo === 'S').map((x) => x.codigo), transaction),
	]);
	// Produto sem cadastro ("N") nunca tem orçamento próprio: a situação é a gravada
	return itens.map((x) => ({ ...x, ...((x.tipo === 'N' ? null : (x.tipo === 'S' ? sv : p).get(Number(x.codigo))) || situacaoCalc.formatarCalculo({ situacao: x.situacao, sc: x.situacao })) }));
}

/**
 * Notas de entrada do orçamento/pedido da solicitação (bloco "Faturamento"): série-número, emissão, entrada, fornecedor,
 * quantidade do produto/serviço na nota e cancelada. Só as notas das empresas liberadas.
 */
async function faturamentoDe(req, s) {
	const orc = s && s.compra ? Number(s.compra.numero) : 0;
	if (!orc) return [];
	const servico = s.tipo === 'S';
	const item = Number(servico ? s.servico : s.produto) || 0;
	const linhas = await consultar(`
		SELECT nf.CODIGO codigo, nf.SERIE serie, nf.NUMERO_NF numero, nf.FILIAL filial,
		       IF(nf.DATA_EMISSAO > '1900-01-01', DATE_FORMAT(nf.DATA_EMISSAO, '%Y-%m-%d'), NULL) emissao,
		       IF(nf.DATA_SAIDA_ENTRADA > '1900-01-01', DATE_FORMAT(nf.DATA_SAIDA_ENTRADA, '%Y-%m-%d'), NULL) entrada,
		       IF(COALESCE(nf.CANCELADA, 'N') = 'S', 1, 0) cancelada,
		       IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor,
		       ${servico
		? `(SELECT SUM(ms.QUANTIDADE) FROM ${P()}_principal.mvto_servicos ms WHERE ms.CHAVE_MVTO = nf.CODIGO AND ms.SERVICO = :item)`
		: `(SELECT SUM(m.QUANTIDADE) FROM ${P()}_principal.mvto_produtos m WHERE m.CHAVE_MVTO = nf.CODIGO AND m.TIPO = 'F' AND m.PRODUTO = :item)`} quantidade
		  FROM ${P()}_principal.pedidos_nf pn
		  JOIN ${P()}_principal.cad_nf nf ON nf.CODIGO = pn.NF
		  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = nf.CODIGO_CLI_FOR AND nf.CLI_FOR = 'F'
		 WHERE pn.PEDIDO = :orc AND pn.COMP_VEND = 'C'${await filiais.condicao(req, 'nf.FILIAL')}
		 ORDER BY IF(nf.DATA_SAIDA_ENTRADA > '1900-01-01', nf.DATA_SAIDA_ENTRADA, nf.DATA_EMISSAO), nf.CODIGO`, { orc, item }).catch((e) => {
		console.error('Faturamento da solicitação de compra:', e.message);
		return [];
	});
	return linhas.map((l) => ({
		...l, codigo: Number(l.codigo), cancelada: !!Number(l.cancelada), quantidade: l.quantidade === null ? null : numero(l.quantidade),
		nota: `${l.serie}-${l.numero}`, data_atendimento: l.entrada || l.emissao,
	}));
}

/* ---------- Listagem ---------- */

// Nº: produtos e serviços têm numerações próprias; a ordem pelo número segue a data e depois o número
const ORDENACOES = {
	codigo: 'u.data', data: 'u.data', produto: 'u.descricao', produto_codigo: 'u.item', quantidade: 'u.quantidade',
	solicitante: 'solicitante_nome', data_expec_receb: 'u.data_esperada', data_prevista: 'u.data_prevista', empresa: 'u.filial', cotacao: 'cotacao_num',
	situacao: 'u.sc', geracao: 'u.geracao', tipo: 'u.tipo',
	compra_numero: 'u.orc', compra_tipo: 'u.compra_data_pedido', compra_situacao: 'u.compra_sit', compra_fornecedor: 'u.compra_fornecedor_nome',
	compra_comprador: 'u.compra_comprador_nome',
	previsao_entrega: "IF(u.sc = 'C', u.previsao, NULL)", nota_entrada: 'u.nota', data_atendimento: 'u.data_atendimento', qtde_recebida: 'u.qtd_faturada',
};

function ordenacao(param, catalogo = {}, colunas = []) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		const dir = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (campo) return `${campo} ${dir}, u.codigo ${dir}, u.tipo ${dir}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'u.data DESC, u.codigo DESC, u.tipo DESC';
}

const JUNCOES = () => `
	LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = s.PRODUTO
	LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = s.SOLICITANTE AND s.SOLICITANTE > 0`;

/** Campos de uma solicitação de produto (leitura, prévia e ações). */
const CAMPOS = () => `
	s.CODIGO AS codigo, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS data, s.FILIAL AS filial, ${nomeEmpresa('e')} AS empresa,
	s.SOLICITANTE AS solicitante, ${nomeColaborador('v')} AS solicitante_nome,
	s.PRODUTO AS produto, TRIM(p.DESCRICAO) AS descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') AS referencia,
	NULLIF(TRIM(p.NUM_FABRICANTE), '') AS num_fabricante, p.ATIVO AS produto_ativo, ${SQL_UNIDADE('s.PRODUTO')} AS unidade,
	s.QUANTIDADE AS quantidade, IF(s.DATA_EXPEC_RECEB > '1900-01-01', DATE_FORMAT(s.DATA_EXPEC_RECEB, '%Y-%m-%d'), NULL) AS data_expec_receb,
	DATE_FORMAT(s.DATA_PREVISTA, '%Y-%m-%d') AS data_prevista, s.JUSTIFICATIVA_URGENCIA AS justificativa_urgencia,
	TRIM(CONVERT(s.OBSERVACAO USING latin1)) AS observacao, s.SITUACAO AS situacao, s.GERACAO AS geracao,
	s.RETRABALHO_ID AS retrabalho_id, ${retrabalhoVinculos.SQL.texto('s')} AS retrabalho_texto,
	NULLIF(TRIM(s.MOTIVO_REJEICAO), '') AS motivo_rejeicao, COALESCE(s.LIG_ID_COTACAO, 0) AS cotacao_ligada,
	COALESCE(${filtrosSolicitacao.SQL.cotacaoItem()}, 0) AS cotacao_item,
	(SELECT c.SITUACAO FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = COALESCE(NULLIF(s.LIG_ID_COTACAO, 0), ${filtrosSolicitacao.SQL.cotacaoItem()})) AS cotacao_situacao`;

/** Linha do banco -> objeto da API. */
function formatar(l) {
	const cotacao = Number(l.cotacao_ligada) || Number(l.cotacao_item) || 0;
	return {
		...l,
		tipo: 'P', chave: `P-${l.codigo}`, numero: String(l.codigo), servico: null,
		quantidade: numero(l.quantidade),
		cotacao: cotacao || null,
		cotacao_ligada: undefined,
		cotacao_item: undefined,
		em_cotacao: regras.emCotacao({ cotacao: l.cotacao_ligada, cotacao_item: l.cotacao_item }),
		situacao_nome: regras.SITUACOES[l.situacao] || l.situacao,
		geracao_nome: regras.GERACOES[l.geracao] || l.geracao,
		unidade: l.unidade || 'UND',
		urgente: tempo.urgente(l.data_expec_receb, l.data_prevista), justificativa_urgencia: l.justificativa_urgencia || '',
		data_vencida: !!(l.situacao === 'W' && l.data_expec_receb && l.data_expec_receb < hoje()),
	};
}

/* Listagem unificada (produtos e serviços): colunas da subconsulta "u" (solicitacao_compra_filtros.SQL.unificada) */
const CAMPOS_LISTAGEM = () => {
	const S = filtrosSolicitacao.SQL;
	return `
	u.tipo AS tipo, u.codigo AS codigo, DATE_FORMAT(u.data, '%Y-%m-%d') AS data, u.filial AS filial, ${nomeEmpresa('e')} AS empresa,
	u.solicitante AS solicitante, ${nomeColaborador('v')} AS solicitante_nome,
	IF(u.tipo = 'P', u.item, NULL) AS produto, IF(u.tipo = 'S', u.item, NULL) AS servico, u.descricao AS descricao,
	NULLIF(TRIM(u.referencia), '') AS referencia, NULLIF(TRIM(u.num_fabricante), '') AS num_fabricante, u.item_ativo AS produto_ativo,
	${S.unidade()} AS unidade, u.quantidade AS quantidade,
	IF(u.data_esperada > '1900-01-01', DATE_FORMAT(u.data_esperada, '%Y-%m-%d'), NULL) AS data_expec_receb,
	DATE_FORMAT(u.data_prevista, '%Y-%m-%d') AS data_prevista, u.justificativa_urgencia AS justificativa_urgencia,
	u.retrabalho_id AS retrabalho_id, TRIM(u.observacao) AS observacao, u.situacao AS situacao, u.geracao AS geracao, NULLIF(TRIM(u.motivo_rejeicao), '') AS motivo_rejeicao,
	${S.cotacaoU()} AS cotacao_num, IF(${S.emCotacaoU()}, 1, 0) AS em_cotacao_sql, u.lig_cotacao AS cotacao_ligada,
	(SELECT c.SITUACAO FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = ${S.cotacaoU()}) AS cotacao_situacao,
	IF(u.tipo = 'S', u.escopo, NULL) AS escopo, IF(u.tipo = 'S', u.local_execucao, NULL) AS local_execucao,
	IF(u.tipo IN ('S', 'N'), u.nao_cadastrado = 'S', 0) AS nao_cadastrado, IF(u.tipo = 'S', u.descricao_livre, NULL) AS descricao_livre,
	IF(u.tipo = 'N', u.escopo, NULL) AS especificacao, IF(u.tipo = 'N', u.grupo_produto, NULL) AS grupo_sem_cadastro,
	NULLIF(u.orcamento, 0) AS orcamento, ${CAMPOS_CALCULO}`;
};

function formatarListagem(l) {
	const tipo = l.tipo === 'S' || l.tipo === 'N' ? l.tipo : 'P';
	const cotacao = Number(l.cotacao_num) || 0;
	const { cotacao_num, em_cotacao_sql, orc, origem_vinculo, sc, compra_sit, compra_existe, compra_filial, compra_fornecedor, compra_fornecedor_nome,
		compra_comprador, compra_comprador_nome, compra_data_pedido, compra_data, previsao, previsao_hora, notas, data_nota, nota, qtd_pedida, qtd_faturada, compra_unidade, ...resto } = l;
	return {
		...resto,
		...situacaoCalc.formatarCalculo(l),
		tipo, chave: `${tipo}-${l.codigo}`, numero: tipo === 'P' ? String(l.codigo) : `${tipo}-${l.codigo}`,
		sem_cadastro: tipo === 'N' || (tipo === 'S' && !!Number(l.nao_cadastrado)),
		codigo: Number(l.codigo), produto: l.produto === null ? null : Number(l.produto), servico: l.servico === null ? null : Number(l.servico),
		quantidade: numero(l.quantidade),
		cotacao: cotacao || null,
		cotacao_ligada: undefined,
		em_cotacao: !!Number(em_cotacao_sql),
		cotacao_perdida: !!(tipo !== 'P' && Number(l.cotacao_ligada) && !cotacao && l.situacao === 'W'),
		nao_cadastrado: !!Number(l.nao_cadastrado),
		geracao_nome: regras.GERACOES[l.geracao] || l.geracao,
		unidade: l.unidade || (tipo === 'P' ? 'UND' : ''),
		especificacao: tipo === 'N' ? l.especificacao || '' : undefined,
		grupo_sem_cadastro: tipo === 'N' ? Number(l.grupo_sem_cadastro) || null : undefined,
		orcamento: Number(l.orcamento) || null,
		urgente: tempo.urgente(l.data_expec_receb, l.data_prevista), justificativa_urgencia: l.justificativa_urgencia || '',
		data_vencida: !!(l.sc === 'W' && l.data_expec_receb && l.data_expec_receb < hoje()),
	};
}

/**
 * GET /solicitacoes_compra?tipo=P|S|todos&situacao=W,C&filial=&solicitante=&produto=&servico=&em_cotacao=S|N&data_inicio=&data_fim=
 * &texto=&urgente=S&avancado=&colunas=&somente_total=1&ordem=&offset=&limit= — produtos e serviços juntos (chave tipada "P-1"/"S-1");
 * `situacao` é a situação CALCULADA (W aguardando, C em compra, A atendida, R rejeitada), em lista, "pendentes" (W,C) ou
 * "todas" (padrão: pendentes); limit=-1 = todas (até 50.000, para a exportação).
 */
async function index(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		await listar(req, res);
	} catch (erro) {
		console.error('Erro ao listar solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao listar as solicitações de compra.' });
	}
}

/**
 * GET /solicitacoes_compra/minhas?situacao=W,C&tipo=&texto=&offset=&limit= — só as do usuário (SOLICITANTE = usuário),
 * para o aplicativo: 343.01 ou 343.02 (decisão 11). Mesma situação calculada e mesmos campos da listagem.
 */
async function minhas(req, res) {
	try {
		if (!(await exigirAlguma(req, res, ['consultar', 'novo'], 'consultar as suas solicitações de compra'))) return;
		await listar(req, res, { solicitante: Number(req.userId) || -1, permissoesNaResposta: false });
	} catch (erro) {
		console.error('Erro ao listar as solicitações do usuário:', erro);
		res.status(500).json({ message: 'Erro ao listar as suas solicitações de compra.' });
	}
}

async function listar(req, res, { solicitante = 0, permissoesNaResposta = true } = {}) {
	{
		await estrutura.garantir();
		const S = filtrosSolicitacao.SQL;
		const valores = {};
		// Situação gravada (pré-filtro) e empresas liberadas entram em cada lado da subconsulta (menos linhas para juntar);
		// a situação calculada é filtrada depois
		let ondeP = await visibilidade(req, 's');
		let ondeS = await visibilidade(req, 'ss');
		let ondeN = await visibilidade(req, 'n');
		const calculadas = situacaoCalc.situacoesPedidas(req.query.situacao);
		const gravadas = situacaoCalc.gravadasPara(calculadas);
		if (gravadas) {
			valores.gravadas = gravadas;
			ondeP += ' AND s.SITUACAO IN (:gravadas)';
			ondeS += ' AND ss.SITUACAO IN (:gravadas)';
			ondeN += ' AND n.SITUACAO IN (:gravadas)';
		}
		if (solicitante) {
			valores.dono = solicitante;
			ondeP += ' AND s.SOLICITANTE = :dono';
			ondeS += ' AND ss.SOLICITANTE = :dono';
			ondeN += ' AND n.SOLICITANTE = :dono';
		}
		// tipo P = produtos (do cadastro e sem cadastro); N = só os sem cadastro; S = serviços
		const tipoPedido = String(req.query.tipo || '').toUpperCase();
		let tipos = { P: ['P', 'N'], S: ['S'], N: ['N'] }[tipoPedido] || ['P', 'S', 'N'];
		const filtros = ['1 = 1'];
		if (calculadas.length) { filtros.push('u.sc IN (:calculadas)'); valores.calculadas = calculadas; }
		for (const [param, coluna] of [['filial', 'u.filial'], ['solicitante', 'u.solicitante']]) {
			const v = parseInt(req.query[param], 10);
			if (v > 0) { filtros.push(`${coluna} = :${param}`); valores[param] = v; }
		}
		const produto = parseInt(req.query.produto, 10);
		if (produto > 0) { tipos = tipos.filter((t) => t === 'P'); filtros.push('u.item = :produto'); valores.produto = produto; }
		const servico = parseInt(req.query.servico, 10);
		if (servico > 0) { tipos = tipos.filter((t) => t === 'S'); filtros.push('u.item = :servico'); valores.servico = servico; }
		if (!tipos.length) tipos = ['P'];
		if (req.query.sem_cadastro === 'S') filtros.push("(u.tipo = 'N' OR (u.tipo = 'S' AND u.nao_cadastrado = 'S'))");
		if (req.query.urgente === 'S') filtros.push(S.urgenteU());
		// Visão por grupo: só as solicitações de um grupo ("P:12" grupo de produto, "P:0" sem grupo, "S:3" grupo de serviço)
		const grupoPedido = String(req.query.grupo || '').toUpperCase().match(/^([PS]):(\d+)$/);
		if (grupoPedido) {
			valores.grupoFiltro = Number(grupoPedido[2]);
			filtros.push(grupoPedido[1] === 'P' ? "(u.tipo IN ('P', 'N') AND COALESCE(u.grupo_produto, 0) = :grupoFiltro)" : "(u.tipo = 'S' AND COALESCE(u.grupo_servico, 0) = :grupoFiltro)");
		}
		if (req.query.em_cotacao === 'S') filtros.push(S.emCotacaoU());
		if (req.query.em_cotacao === 'N') filtros.push(`NOT ${S.emCotacaoU()}`);
		if (regras.dataValida(req.query.data_inicio)) { filtros.push('u.data >= :dataInicio'); valores.dataInicio = req.query.data_inicio; }
		if (regras.dataValida(req.query.data_fim)) { filtros.push('u.data <= :dataFim'); valores.dataFim = req.query.data_fim; }
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			valores.texto = `%${texto}%`;
			const m = texto.toUpperCase().match(/^([PS])-?(\d+)$/);
			let porCodigo = '';
			if (m) { porCodigo = ' OR (u.tipo = :tipoTexto AND u.codigo = :codigoTexto)'; valores.tipoTexto = m[1]; valores.codigoTexto = Number(m[2]); }
			else if (/^\d+$/.test(texto)) { porCodigo = ' OR u.codigo = :codigoTexto OR u.item = :codigoTexto OR u.lig_cotacao = :codigoTexto OR u.orc = :codigoTexto'; valores.codigoTexto = Number(texto); }
			filtros.push(`(u.descricao LIKE :texto OR u.referencia LIKE :texto OR u.num_fabricante LIKE :texto OR v.NOME LIKE :texto OR v.APELIDO LIKE :texto
				OR u.observacao LIKE :texto OR u.escopo LIKE :texto OR u.descricao_livre LIKE :texto OR u.local_execucao LIKE :texto${porCodigo})`);
		}
		if (req.query.avancado) {
			try {
				const avancado = compilar(req.query.avancado, filtrosSolicitacao.campos(), { permitido: () => true });
				if (avancado.sql) { filtros.push(avancado.sql); Object.assign(valores, avancado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const catalogoColunas = filtrosSolicitacao.colunas();
		const colunas = req.query.colunas ? colunasGrid.colunasValidas(catalogoColunas, req.query.colunas, await filtrosSolicitacao.permitido(req)) : [];
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const onde = filtros.join(' AND ');
		const de = `${S.calculada({ ondeP, ondeS, ondeN, tipos })} u
			LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = u.solicitante AND u.solicitante > 0
			LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = u.filial`;

		if (req.query.agrupar === 'grupo') return res.json(await agruparPorGrupo(de, onde, valores));
		const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${de} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total) });
		const linhas = await consultar(`
			SELECT ${CAMPOS_LISTAGEM()} ${colunasGrid.selectExtra(catalogoColunas, colunas)}
			  FROM ${de}
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, catalogoColunas, colunas)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		const dados = { total: Number(total), data: linhas.map(formatarListagem) };
		if (permissoesNaResposta) dados.permissoes = await permissoesDoUsuario(req);
		res.json(dados);
	}
}

/**
 * Visão por grupo da listagem (agrupar=grupo): os mesmos filtros, somados por grupo do produto (produtos do cadastro e sem
 * cadastro; "Sem grupo" quando o produto não tem) ou do serviço. Cada grupo: chave (para o filtro grupo=), nome, quantidade
 * de solicitações e de itens diferentes, contagem por situação calculada, data mais antiga e previsões vencidas.
 */
async function agruparPorGrupo(de, onde, valores) {
	const tipoG = "IF(u.tipo = 'S', 'S', 'P')";
	const codigoG = "IF(u.tipo = 'S', COALESCE(u.grupo_servico, 0), COALESCE(u.grupo_produto, 0))";
	const linhas = await consultar(`
		SELECT g.tipo, g.grupo, g.solicitacoes, g.itens, g.aguardando, g.em_compra, g.atendidas, g.rejeitadas, g.vencidas, g.urgentes,
		       DATE_FORMAT(g.mais_antiga, '%Y-%m-%d') AS mais_antiga,
		       IF(g.tipo = 'S', (SELECT TRIM(gs.NOME) FROM ${P()}_publico.cad_sgru gs WHERE gs.CODIGO = g.grupo AND g.grupo > 0),
		          (SELECT TRIM(gp.NOME) FROM ${P()}_publico.cad_pgru gp WHERE gp.CODIGO = g.grupo AND g.grupo > 0)) AS nome
		  FROM (SELECT ${tipoG} AS tipo, ${codigoG} AS grupo, COUNT(*) AS solicitacoes,
		               COUNT(DISTINCT CONCAT(u.tipo, '-', IF(u.item > 0, u.item, CONCAT('n', u.codigo)))) AS itens,
		               SUM(u.sc = 'W') AS aguardando, SUM(u.sc = 'C') AS em_compra, SUM(u.sc = 'A') AS atendidas, SUM(u.sc = 'R') AS rejeitadas,
		               SUM(u.sc IN ('W', 'C') AND u.data_esperada > '1900-01-01' AND u.data_esperada < CURDATE()) AS vencidas,
		               SUM(u.sc IN ('W', 'C') AND ${filtrosSolicitacao.SQL.urgenteU()}) AS urgentes,
		               MIN(u.data) AS mais_antiga
		          FROM ${de}
		         WHERE ${onde}
		         GROUP BY tipo, grupo) g
		 ORDER BY g.tipo = 'S', g.grupo = 0, nome, g.grupo`, valores);
	const n = (v) => Number(v) || 0;
	const data = linhas.map((l) => ({
		chave: `${l.tipo}:${n(l.grupo)}`,
		tipo: l.tipo === 'S' ? 'servico' : 'produto',
		grupo: n(l.grupo),
		nome: l.nome || (n(l.grupo) ? `Grupo ${n(l.grupo)}` : (l.tipo === 'S' ? 'Serviços sem grupo' : 'Produtos sem grupo')),
		solicitacoes: n(l.solicitacoes),
		itens: n(l.itens),
		situacoes: { W: n(l.aguardando), C: n(l.em_compra), A: n(l.atendidas), R: n(l.rejeitadas) },
		vencidas: n(l.vencidas),
		urgentes: n(l.urgentes),
		mais_antiga: l.mais_antiga || null,
	}));
	return { total: data.length, solicitacoes: data.reduce((s, g) => s + g.solicitacoes, 0), data };
}

/* ---------- Leitura ---------- */

/** Solicitações pelos códigos, só das empresas visíveis (`visivel` = condição de filiais). */
async function carregarVarias(codigos, { visivel = '', transaction, travar = false } = {}) {
	const lista = [...new Set((codigos || []).map((c) => regras.inteiro(c)).filter(Boolean))];
	if (!lista.length) return [];
	const linhas = await consultar(`
		SELECT ${CAMPOS()}
		  FROM ${P()}_principal.solic_compra s ${JUNCOES()}
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = s.FILIAL
		 WHERE s.CODIGO IN (:lista)${visivel}${travar ? ' FOR UPDATE' : ''}`, { lista }, transaction);
	return linhas.map(formatar);
}

async function carregar(codigo, opcoes) {
	const [s] = await carregarVarias([codigo], opcoes);
	return s || null;
}

/** GET /solicitacoes_compra/:id — 404 se não existir ou for de empresa não liberada. */
async function read(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const lida = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!lida) return res.status(404).json({ message: 'Solicitação de compra não encontrada.' });
		const [s] = await comCalculo([lida]);
		const [permissoes, decimais, faturamento] = await Promise.all([permissoesDoUsuario(req), decimaisDaEmpresa(s.filial), faturamentoDe(req, s)]);
		res.json({
			...s,
			faturamento,
			bloqueio_alteracao: regras.bloqueioAlteracao({ ...s, cotacao: s.cotacao }) || null,
			bloqueio_voltar_aguardando: situacaoCalc.bloqueioVoltarAguardando(s) || null,
			permissoes, decimais_quantidade: decimais,
		});
	} catch (erro) {
		console.error('Erro ao ler solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar a solicitação de compra.' });
	}
}

/** Casas decimais da quantidade nas compras (Empresa > Parâmetros do desktop: DECIMAL_PROD_QTDE_COMPRAS). */
async function decimaisDaEmpresa(filial) {
	const [e] = filial ? await consultar(`SELECT DECIMAL_PROD_QTDE_COMPRAS q FROM ${P()}_principal.empresas WHERE FILIAL = :filial`, { filial }).catch(() => []) : [];
	const v = e ? e.q : null;
	return v === null || v === undefined || v === '' ? 3 : Math.min(Math.max(parseInt(v, 10) || 0, 0), 5);
}

/**
 * GET /solicitacoes_compra/padroes — empresa do login (se liberada), empresas liberadas, o usuário como solicitante,
 * se pode solicitar em nome de outro (343.07), casas decimais e as permissões da tela.
 */
async function padroes(req, res) {
	try {
		// 343.01 ou 343.02: quem só inclui também abre o formulário (decisão 11; web e aplicativo)
		if (!(await exigirAlguma(req, res, ['consultar', 'novo'], 'incluir ou consultar solicitações de compra'))) return;
		const liberadas = await filiais.condicao(req, 'FILIAL');
		const empresas = await consultar(`SELECT FILIAL codigo, ${nomeEmpresa('e')} nome, DECIMAL_PROD_QTDE_COMPRAS decimais
			FROM ${P()}_principal.empresas e WHERE COALESCE(ATIVO, 'S') <> 'N'${liberadas} ORDER BY FILIAL`);
		const login = await empresaDoLogin().catch(() => null);
		const filial = login && empresas.some((e) => Number(e.codigo) === Number(login.filial)) ? Number(login.filial) : (empresas[0] ? Number(empresas[0].codigo) : null);
		const usuario = Number(req.userId) || 0;
		const [u] = usuario ? await consultar(`SELECT CODIGO codigo, ${nomeColaborador('v')} nome FROM ${P()}_publico.cad_vend v WHERE CODIGO = :usuario`, { usuario }) : [];
		const casas = (v) => (v === null || v === undefined || v === '' ? 3 : Math.min(Math.max(parseInt(v, 10) || 0, 0), 5));
		res.json({
			filial,
			empresas: empresas.map((e) => ({ codigo: Number(e.codigo), nome: e.nome, decimais_quantidade: casas(e.decimais) })),
			solicitante: u ? { codigo: Number(u.codigo), nome: u.nome } : null,
			hoje: hoje(),
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro ao carregar padrões da solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os dados iniciais da solicitação.' });
	}
}

/**
 * GET /solicitacoes_compra/aguardando?produtos=1,2&excluir=10 — outras solicitações aguardando dos produtos, para o
 * aviso (sem bloqueio) "já existe solicitação deste produto aguardando atendimento", como o desktop.
 */
async function aguardando(req, res) {
	try {
		if (!(await exigirAlguma(req, res, ['consultar', 'novo'], 'incluir ou consultar solicitações de compra'))) return;
		const produtos = String(req.query.produtos || '').split(',').map((p) => regras.inteiro(p)).filter(Boolean).slice(0, 200);
		const servicos = String(req.query.servicos || '').split(',').map((p) => regras.inteiro(p)).filter(Boolean).slice(0, 200);
		const excluirServico = regras.inteiro(req.query.excluir_servico);
		// Serviços: o mesmo serviço já aguardando na empresa é só aviso (dois serviços iguais podem ser legítimos)
		const doServico = servicos.length ? (await consultar(`
			SELECT ss.CODIGO AS codigo, ss.SERVICO AS servico, TRIM(sv.APLICACAO) AS descricao, ss.FILIAL AS filial, ${nomeEmpresa('e')} AS empresa,
			       ss.QUANTIDADE AS quantidade, ss.UNIDADE AS unidade, DATE_FORMAT(ss.DATA, '%Y-%m-%d') AS data, ${nomeColaborador('v')} AS solicitante_nome,
			       ss.LIG_ID_COTACAO AS cotacao, LEFT(ss.ESCOPO, 200) AS escopo
			  FROM ${P()}_principal.solic_servico ss
			  LEFT JOIN ${P()}_publico.cad_serv sv ON sv.CODIGO = ss.SERVICO
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = ss.SOLICITANTE AND ss.SOLICITANTE > 0
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = ss.FILIAL
			 WHERE ss.SITUACAO = 'W' AND ss.SERVICO IN (:servicos) AND ss.CODIGO <> :excluirServico${await visibilidade(req, 'ss')}
			 ORDER BY ss.SERVICO, ss.CODIGO LIMIT 500`, { servicos, excluirServico }))
			.map((l) => ({ ...l, tipo: 'S', numero: `S-${l.codigo}`, quantidade: numero(l.quantidade), cotacao: Number(l.cotacao) || null })) : [];
		if (!produtos.length) return res.json({ data: [], servicos: doServico });
		const excluir = regras.inteiro(req.query.excluir);
		const linhas = await consultar(`
			SELECT s.CODIGO AS codigo, s.PRODUTO AS produto, TRIM(p.DESCRICAO) AS descricao, s.FILIAL AS filial, ${nomeEmpresa('e')} AS empresa,
			       s.QUANTIDADE AS quantidade, ${SQL_UNIDADE('s.PRODUTO')} AS unidade, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS data,
			       ${nomeColaborador('v')} AS solicitante_nome, COALESCE(s.LIG_ID_COTACAO, 0) AS cotacao
			  FROM ${P()}_principal.solic_compra s ${JUNCOES()}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = s.FILIAL
			 WHERE s.SITUACAO = 'W' AND s.PRODUTO IN (:produtos) AND s.CODIGO <> :excluir${await visibilidade(req)}
			 ORDER BY s.PRODUTO, s.CODIGO LIMIT 500`, { produtos, excluir });
		res.json({ data: linhas.map((l) => ({ ...l, quantidade: numero(l.quantidade), cotacao: Number(l.cotacao) || null })), servicos: doServico });
	} catch (erro) {
		console.error('Erro ao consultar solicitações aguardando:', erro);
		res.status(500).json({ message: 'Erro ao consultar as solicitações aguardando.' });
	}
}

/* ---------- Cadastro ---------- */

/** Produtos (cadastro + unidade básica) por código. */
async function produtosPorCodigo(codigos) {
	const lista = [...new Set(codigos.filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`
		SELECT p.CODIGO codigo, TRIM(p.DESCRICAO) descricao, p.ATIVO ativo, COALESCE(p.GRADE, 0) grade,
		       (SELECT u.FRACIONAVEL FROM ${P()}_publico.unid_prod u WHERE u.PRODUTO = p.CODIGO
		         ORDER BY (ROUND(u.FATOR_QTDE, 6) = 1 AND ROUND(u.FATOR_VAL, 6) = 1) DESC, u.ITEM LIMIT 1) fracionavel
		  FROM ${P()}_publico.cad_prod p WHERE p.CODIGO IN (:lista)`, { lista });
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

/**
 * Empresa e solicitante do cadastro. Empresa: obrigatória, ativa e liberada. Solicitante: obrigatório e existente;
 * outro que não o usuário exige 343.07 (o "solicitanteAtual" de uma alteração pode continuar sem a permissão).
 */
async function validarCabecalho(req, corpo, { solicitanteAtual = 0, retrabalhoAtual = 0 } = {}) {
	const erros = [];
	const filial = regras.inteiro(corpo.filial);
	const solicitante = regras.inteiro(corpo.solicitante);
	let empresa = null;
	if (!filial) erros.push('Escolha a empresa.');
	else {
		[empresa] = await consultar(`SELECT FILIAL filial, ${nomeEmpresa('e')} nome, COALESCE(ATIVO, 'S') ativo FROM ${P()}_principal.empresas e WHERE FILIAL = :filial`, { filial });
		if (!empresa) erros.push(`Empresa ${filial} não encontrada.`);
		else if (!(await filiais.liberada(req, filial))) erros.push(`A empresa ${filial} não está liberada para você (Colaboradores > Liberação de filial).`);
		else if (empresa.ativo === 'N') erros.push(`A empresa ${filial} está inativa.`);
	}
	let colaborador = null;
	if (!solicitante) erros.push('Escolha o solicitante.');
	else {
		[colaborador] = await consultar(`SELECT CODIGO codigo, ${nomeColaborador('v')} nome, ATIVO ativo FROM ${P()}_publico.cad_vend v WHERE CODIGO = :solicitante`, { solicitante });
		if (!colaborador) erros.push(`Solicitante ${solicitante} não encontrado.`);
		else if (solicitante !== solicitanteAtual && colaborador.ativo === 'N') erros.push(`O colaborador ${colaborador.nome} está inativo.`);
	}
	let semPermissaoOutro = false;
	if (colaborador && solicitante !== Number(req.userId) && solicitante !== solicitanteAtual && !(await pode(req, 'outro'))) semPermissaoOutro = true;
	// Retrabalho (opcional, vale para todos os itens da inclusão): fora do corpo (aplicativo), a alteração mantém o gravado
	const retrabalho = await retrabalhoVinculos.validar(req, corpo.retrabalho_id, { atual: retrabalhoAtual });
	if (retrabalho.erro) erros.push(retrabalho.erro);
	const retrabalhoId = retrabalho.valor === undefined ? retrabalhoVinculos.inteiro(retrabalhoAtual) || null : retrabalho.valor;
	const retrabalhoTexto = ((await retrabalhoVinculos.resumo(retrabalhoId)) || {}).texto || '';
	return { erros, filial, solicitante, empresa, colaborador, semPermissaoOutro, retrabalho_id: retrabalhoId, retrabalho_texto: retrabalhoTexto };
}

/**
 * POST /solicitacoes_compra — { filial, solicitante, itens: [{ produto, quantidade, data_expec_receb, justificativa_urgencia, observacao }] }:
 * cada item vira uma solicitação aguardando (GERACAO M), com a data de hoje. Tudo ou nada (422 com a lista).
 * `data_automatica: true` no item: sem data esperada, grava a prevista (Necessidade de compra). Sem isso, a data em branco
 * continua em branco (o usuário apagou a sugerida).
 */
async function criar(req, res) {
	try {
		if (!(await exigir(req, res, 'novo', 'incluir solicitações de compra'))) return;
		const corpo = req.body || {};
		const cab = await validarCabecalho(req, corpo);
		if (cab.semPermissaoOutro) return res.status(403).json({ message: mensagemPermissao('fazer solicitações de compra em nome de outro colaborador', PERMISSAO.outro) });
		// Cada linha é um produto (tipo P, o padrão) ou um serviço (tipo S, tabela solic_servico)
		const todas = Array.isArray(corpo.itens) ? corpo.itens : [];
		const semCadastroCtrl = require('./solicitacao_sem_cadastro');
		const ehSemCadastro = require('../../services/compras/item_sem_cadastro').ehLinhaSemCadastro;
		// Produto sem cadastro: { sem_cadastro: { descricao, unidade, grupo, especificacao, link_referencia }, quantidade, ... } ou tipo 'N'
		const brutosSemCadastro = todas.filter((b) => ehSemCadastro(b));
		const brutos = todas.filter((b) => !ehSemCadastro(b) && String((b && b.tipo) || 'P').toUpperCase() !== 'S');
		const brutosServicos = todas.filter((b) => !ehSemCadastro(b) && String((b && b.tipo) || 'P').toUpperCase() === 'S');
		const erros = [...cab.erros];
		if (!todas.length) erros.push('Inclua pelo menos um produto ou serviço.');
		if (todas.length > regras.LIMITE_ITENS) erros.push(`No máximo ${regras.LIMITE_ITENS} itens por vez.`);
		erros.push(...regras.repetidos(brutos));
		const servicosCtrl = require('./solicitacao_servico');
		const regrasServico = require('../../services/compras/solicitacao_servico');
		const vs = await servicosCtrl.validarServicos(brutosServicos, { filial: cab.filial, rotuloUnico: brutosServicos.length === 1 && !brutos.length });
		erros.push(...vs.erros);
		vs.itens.forEach((i, n) => {
			const lidos = regrasServico.lerAnexos(i.anexos_novos, { rotulo: brutosServicos.length > 1 ? `Anexos do serviço ${n + 1}` : 'Anexos' });
			erros.push(...lidos.erros);
			i.anexos = lidos.anexos;
		});
		const vn = await semCadastroCtrl.validarSemCadastro(brutosSemCadastro, { varios: brutosSemCadastro.length > 1, filial: cab.filial });
		erros.push(...vn.erros);
		const produtos = await produtosPorCodigo(brutos.map((b) => regras.inteiro(b && b.produto)));
		const prever = await previsoes({ filial: cab.filial, produtos: [...produtos.keys()], hoje: hoje() });
		const itens = brutos.slice(0, regras.LIMITE_ITENS).map((b, n) => {
			const rotulo = brutos.length > 1 ? `Produto ${n + 1}` : 'Produto';
			const r = regras.validarItem(b, produtos.get(regras.inteiro(b && b.produto)) || null, { rotulo, hoje: hoje() });
			erros.push(...r.erros);
			const prevista = prever.produto(r.item.produto).data;
			if (!r.item.data_expec_receb && !String((b && b.data_expec_receb) || '').trim() && b && b.data_automatica === true) r.item.data_expec_receb = prevista;
			const u = tempo.validarUrgencia({ dataEsperada: r.item.data_expec_receb, dataPrevista: prevista, informada: b ? b.justificativa_urgencia : undefined, rotulo });
			if (u.erro) erros.push(u.erro);
			return { ...r.item, data_prevista: prevista, justificativa_urgencia: u.justificativa };
		});
		if (erros.length) return res.status(422).json({ message: 'Revise os dados da solicitação.', erros });

		const data = hoje();
		const criadas = [];
		let servicosCriados = [];
		let semCadastroCriados = [];
		await db_principal.transaction(async (transaction) => {
			servicosCriados = await servicosCtrl.inserirServicos(cab, vs.itens, Number(req.userId) || 0, transaction);
			semCadastroCriados = await semCadastroCtrl.inserirSemCadastro(cab, vn.itens, Number(req.userId) || 0, transaction);
			for (const i of itens) {
				const [id] = await inserir(`INSERT INTO ${P()}_principal.solic_compra
					(DATA, FILIAL, SOLICITANTE, PRODUTO, QUANTIDADE, OBSERVACAO, SITUACAO, GERACAO, DATA_EXPEC_RECEB, DATA_PREVISTA, JUSTIFICATIVA_URGENCIA, LIG_ID_COTACAO, RETRABALHO_ID)
					VALUES (:data, :filial, :solicitante, :produto, :quantidade, CONVERT(:observacao USING latin1), 'W', 'M', :dataEsperada, :dataPrevista, :justificativa, 0, :retrabalho)`,
				{ dataPrevista: i.data_prevista, justificativa: i.justificativa_urgencia, retrabalho: cab.retrabalho_id, data, filial: cab.filial, solicitante: cab.solicitante, produto: i.produto, quantidade: i.quantidade, observacao: paraLatin1(i.observacao), dataEsperada: i.data_expec_receb }, transaction);
				criadas.push({ ...i, codigo: Number(id) });
			}
		});
		for (const c of criadas) {
			const p = produtos.get(c.produto) || {};
			await auditoria.registrar(req, {
				...LOG, registroId: c.codigo, acao: 'I',
				depois: regras.paraLog({ ...c, filial: cab.filial, empresa: cab.empresa.nome, solicitante: cab.solicitante, solicitante_nome: cab.colaborador.nome, descricao: p.descricao, situacao: 'W', retrabalho_texto: cab.retrabalho_texto }),
			});
		}
		await servicosCtrl.registrarInclusao(req, cab, servicosCriados);
		await semCadastroCtrl.registrarInclusao(req, cab, semCadastroCriados);
		const chaves = [...criadas.map((x) => `P-${x.codigo}`), ...servicosCriados.map((x) => `S-${x.codigo}`), ...semCadastroCriados.map((x) => `N-${x.codigo}`)];
		const numeros = [...criadas.map((x) => String(x.codigo)), ...servicosCriados.map((x) => `S-${x.codigo}`), ...semCadastroCriados.map((x) => `N-${x.codigo}`)];
		const tipoUnico = criadas.length ? 'de compra' : (servicosCriados.length ? 'de serviço' : 'de produto sem cadastro');
		res.status(201).json({
			message: chaves.length === 1 ? `Solicitação ${tipoUnico} ${numeros[0]} incluída.` : `${chaves.length} solicitações incluídas (${numeros.join(', ')}).`,
			codigos: criadas.map((c) => c.codigo),
			servicos: servicosCriados.map((c) => c.codigo),
			sem_cadastro: semCadastroCriados.map((c) => c.codigo),
			chaves,
			codigo: criadas.length ? criadas[0].codigo : null,
			chave: chaves[0],
		});
	} catch (erro) {
		console.error('Erro ao incluir solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao incluir a solicitação de compra. Nada foi gravado.' });
	}
}

/**
 * PUT /solicitacoes_compra/:id — { filial, solicitante, produto, quantidade, data_expec_receb, justificativa_urgencia, observacao }.
 * A data prevista é a gravada na inclusão; só trocar o produto a recalcula.
 * Só aguardando e sem cotação (409); trocar o solicitante por outro colaborador exige 343.07.
 */
async function alterar(req, res) {
	try {
		if (!(await exigir(req, res, 'alterar', 'alterar solicitações de compra'))) return;
		const codigo = regras.inteiro(req.params.id);
		const antes = await carregar(codigo, { visivel: await visibilidade(req) });
		if (!antes) return res.status(404).json({ message: 'Solicitação de compra não encontrada.' });
		const bloqueio = regras.bloqueioAlteracao(antes);
		if (bloqueio) return res.status(409).json({ message: bloqueio });

		const corpo = req.body || {};
		const cab = await validarCabecalho(req, corpo, { solicitanteAtual: Number(antes.solicitante) || 0, retrabalhoAtual: antes.retrabalho_id });
		if (cab.semPermissaoOutro) return res.status(403).json({ message: mensagemPermissao('fazer solicitações de compra em nome de outro colaborador', PERMISSAO.outro) });
		const produtos = await produtosPorCodigo([regras.inteiro(corpo.produto)]);
		const produto = produtos.get(regras.inteiro(corpo.produto)) || null;
		// Produto inativo que já estava na solicitação continua aceito
		const r = regras.validarItem(corpo, produto && Number(produto.codigo) === Number(antes.produto) ? { ...produto, ativo: 'S' } : produto, { hoje: hoje() });
		const erros = [...cab.erros, ...r.erros];
		// Data esperada que já estava gravada (mesmo passada) pode continuar
		const idxData = erros.indexOf('Produto: a data esperada não pode ser anterior a hoje.');
		if (idxData >= 0 && r.item.data_expec_receb === antes.data_expec_receb) erros.splice(idxData, 1);
		const mesmoProduto = r.item.produto === Number(antes.produto);
		const prevista = mesmoProduto ? antes.data_prevista || null
			: (await previsoes({ filial: cab.filial, produtos: [r.item.produto], hoje: hoje() })).produto(r.item.produto).data;
		const u = tempo.validarUrgencia({ dataEsperada: r.item.data_expec_receb, dataPrevista: prevista, informada: corpo.justificativa_urgencia, atual: antes.justificativa_urgencia });
		if (u.erro) erros.push(u.erro);
		if (erros.length) return res.status(422).json({ message: 'Revise os dados da solicitação.', erros });

		const i = r.item;
		let mudou = true;
		await db_principal.transaction(async (transaction) => {
			const [atual] = await consultar(`SELECT SITUACAO s, COALESCE(LIG_ID_COTACAO, 0) c FROM ${P()}_principal.solic_compra WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (!atual || atual.s !== 'W' || Number(atual.c) > 0) throw Object.assign(new Error('mudou'), { status: 409 });
			await executar(`UPDATE ${P()}_principal.solic_compra SET FILIAL = :filial, SOLICITANTE = :solicitante, PRODUTO = :produto, QUANTIDADE = :quantidade,
				OBSERVACAO = CONVERT(:observacao USING latin1), DATA_EXPEC_RECEB = :dataEsperada, DATA_PREVISTA = :dataPrevista,
				JUSTIFICATIVA_URGENCIA = :justificativa, RETRABALHO_ID = :retrabalho, GERACAO = 'M' WHERE CODIGO = :codigo`,
			{ dataPrevista: prevista, justificativa: u.justificativa, codigo, retrabalho: cab.retrabalho_id, filial: cab.filial, solicitante: cab.solicitante, produto: i.produto, quantidade: i.quantidade, observacao: paraLatin1(i.observacao), dataEsperada: i.data_expec_receb }, transaction);
		}).catch((erro) => {
			if (erro.status === 409) { mudou = false; return; }
			throw erro;
		});
		if (!mudou) return res.status(409).json({ message: `A solicitação ${codigo} acabou de mudar (entrou numa cotação ou teve a situação alterada). Atualize a tela.` });
		const depois = await carregar(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: regras.paraLog(antes), depois: regras.paraLog(depois) });
		res.json({ message: `Solicitação de compra ${codigo} alterada.`, codigo });
	} catch (erro) {
		console.error('Erro ao alterar solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao alterar a solicitação de compra. Nada foi gravado.' });
	}
}

/* ---------- Aplicativo: as minhas (343.01 ou 343.02) ---------- */

/** Solicitação do próprio usuário pela chave ("P-123" / "S-12" / 123); null se não existir, não for dele ou de empresa não liberada. */
async function minhaPelaChave(req, valor) {
	const regrasServico = require('../../services/compras/solicitacao_servico');
	const chave = regrasServico.lerChave(valor);
	if (!chave) return null;
	const sv = require('./solicitacao_servico');
	const sn = require('./solicitacao_sem_cadastro');
	let lida;
	if (chave.tipo === 'S') lida = await sv.carregar(chave.codigo, { visivel: await sv.visibilidade(req) });
	else if (chave.tipo === 'N') lida = await sn.carregar(chave.codigo, { visivel: await sn.visibilidade(req) });
	else lida = await carregar(chave.codigo, { visivel: await visibilidade(req) });
	if (!lida || Number(lida.solicitante) !== Number(req.userId)) return null;
	const [s] = await comCalculo([lida]);
	return s;
}

/**
 * GET /solicitacoes_compra/minhas/:chave — uma solicitação do usuário (produto "P-123" ou "123", serviço "S-12") com a
 * situação calculada e os blocos Compra (compra) e Faturamento (faturamento); serviço com os anexos. 404 se não for dele.
 */
async function minha(req, res) {
	try {
		if (!(await exigirAlguma(req, res, ['consultar', 'novo'], 'consultar as suas solicitações de compra'))) return;
		const s = await minhaPelaChave(req, req.params.chave);
		if (!s) return res.status(404).json({ message: 'Solicitação não encontrada entre as suas.' });
		let anexos = [];
		if (s.tipo === 'S') {
			const sv = require('./solicitacao_servico');
			anexos = (await sv.anexosDe([s.codigo])).get(s.codigo) || [];
		} else if (s.tipo === 'N') {
			anexos = (await require('./solicitacao_sem_cadastro').anexosDe([s.codigo])).get(s.codigo) || [];
		}
		const [faturamento, decimais] = await Promise.all([s.tipo === 'N' ? [] : faturamentoDe(req, s), s.tipo === 'S' ? 2 : decimaisDaEmpresa(s.filial)]);
		res.json({ ...s, anexos, faturamento, decimais_quantidade: decimais });
	} catch (erro) {
		console.error('Erro ao ler a solicitação do usuário:', erro);
		res.status(500).json({ message: 'Erro ao carregar a solicitação.' });
	}
}

/** GET /solicitacoes_compra/minhas/:chave/anexo/:anexo — anexo (foto, PDF...) de uma solicitação de serviço do usuário. */
async function minhaAnexo(req, res) {
	try {
		if (!(await exigirAlguma(req, res, ['consultar', 'novo'], 'consultar as suas solicitações de compra'))) return;
		const s = await minhaPelaChave(req, req.params.chave);
		if (s && s.tipo === 'N') return require('./solicitacao_sem_cadastro').responderAnexo(res, s.codigo, req.params.anexo, false);
		if (!s || s.tipo !== 'S') return res.status(404).json({ message: 'Solicitação não encontrada entre as suas.' });
		const [a] = await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${P()}_principal.solic_servico_anexo WHERE ID = :id AND SOLICITACAO = :s`,
			{ id: regras.inteiro(req.params.anexo), s: s.codigo });
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		const nome = String(a.nome || 'anexo').replace(/["\\\r\n]/g, '_');
		res.set('Content-Type', a.tipo || 'application/octet-stream');
		res.set('Content-Disposition', `inline; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.set('X-Content-Type-Options', 'nosniff');
		res.send(Buffer.from(a.conteudo || []));
	} catch (erro) {
		console.error('Erro ao abrir anexo da solicitação do usuário:', erro);
		res.status(500).json({ message: 'Erro ao abrir o anexo.' });
	}
}

module.exports = {
	index, read, padroes, aguardando, criar, alterar, minhas, minha, minhaAnexo,
	carregar, carregarVarias, exigir, exigirAlguma, pode, mensagemPermissao, visibilidade, permissoesDoUsuario, decimaisDaEmpresa, validarCabecalho,
	calculoDe, comCalculo, faturamentoDe,
	PERMISSAO, LOG, hoje, paraLatin1, nomeColaborador, nomeEmpresa, SQL_UNIDADE,
};
