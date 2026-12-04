const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const estoqueUnidades = require('../../services/estoque/unidades');
const filiais = require('../../utils/filiais_usuario');
const fornecedorColaborador = require('../../utils/fornecedor_colaborador');
const { empresaDoLogin } = require('../../utils/parametros_cliente');
const { compilar, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosCotacao = require('./cotacao_compra_filtros');
const regrasOrcamento = require('./orcamento_compra_regras');
const calculo = require('../../services/compras/cotacao_compra');
const semCadastroRegras = require('../../services/compras/item_sem_cadastro');
const semCadastro = require('./cotacao_sem_cadastro');

/*
 * Compras > Cotações (SAX Web): listagem, leitura e cadastro da cotação de compra, nas tabelas do SAX desktop
 * (VENDAS/Cotacao.pas e CadCotacao.pas): cad_cota (cabeçalho), pro_cota (produtos), ser_cota (serviços), for_cota
 * (fornecedores, com o orçamento gerado) e valor_cota (preço de cada produto/serviço × fornecedor, PROD_SERV 'P'/'S',
 * MARCADO = escolhido). O que é só da web fica em cotacao_complemento, cotacao_fornecedor_resposta, cotacao_resposta_item
 * (scripts_banco/script_cotacao_compra.sql) e cotacao_servico_complemento (escopo, unidade, local, data desejada e as
 * solicitações de serviço juntadas em cada serviço — scripts_banco/script_solicitacao_servico.sql). Um serviço por
 * cotação, como o desktop (CadCotacao.pas, linha 608). Respostas, mapa, geração de orçamentos e demais ações ficam em
 * cotacao_compra_acoes.js. Permissão 029 - Cotação (gerar orçamentos exige também 027.02).
 *
 * Itens sem cadastro (produto ou serviço que ainda não existe no cadastro, decisões de 18/11/2026): só nas tabelas da
 * web (cotacao_item_sem_cadastro*, ver cotacao_sem_cadastro.js e docs/compras/item_sem_cadastro.md), no corpo
 * `itens_sem_cadastro` e na leitura; entram no mapa com a chave 'N:<id>' e precisam ser cadastrados ou associados antes
 * de gerar o orçamento.
 *
 * Visibilidade: empresas liberadas ao usuário (Liberação de filial); as cotações antigas sem empresa (FILIAL 0)
 * aparecem para todos que consultam cotações, como no desktop.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });

// Cadastros > Colaboradores > Configurar Permissões > Venda e Faturamento > Compra > 029 - Cotação
const PERMISSAO = {
	consultar: { codigo: '029.01', nome: 'Consultar' },
	novo: { codigo: '029.02', nome: 'Novo' },
	alterar: { codigo: '029.03', nome: 'Alterar' },
	excluir: { codigo: '029.04', nome: 'Excluir' },
	relatorios: { codigo: '029.05', nome: 'Relatórios' },
	orcamento: { codigo: '027.02', nome: 'Novo', item: '027 - Orçamentos' },
};
const CAMINHO_PERMISSAO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Compra';

function semPermissao(res, acao, permissao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_PERMISSAO} &gt; ${permissao.item || '029 - Cotação'} &gt; Marcar ${permissao.nome} (${permissao.codigo})</small>`,
	});
}

/** Confere a permissão; sem ela responde 403 com o caminho e devolve false. */
async function exigir(req, res, chave, acao) {
	if (await helper.verificarPermissao(PERMISSAO[chave].codigo, req.userId)) return true;
	semPermissao(res, acao, PERMISSAO[chave]);
	return false;
}

const LIMITE_ITENS = 500;
const LIMITE_FORNECEDORES = 30;
const MAX_DIAS_PRAZO = 365;
const PRAZO_RESPOSTA_PADRAO = 3;
const VALIDADE_LINK_PADRAO = 30;
const VALIDADE_LINK_MAXIMA = 60;
const MENSAGEM_ENVIO_PADRAO = 'Olá, {fornecedor}! A {empresa} está cotando os itens da cotação nº {cotacao}. Por favor, informe preço, prazo de entrega e condição de pagamento até {prazo}: {link}';

const LOG = {
	tabela: 'cad_cota',
	entidade: 'Cotação de compra',
	rotulos: {
		empresa: 'Empresa', comprador: 'Comprador', setor: 'Setor de estoque', centro_custo: 'Centro de custo',
		prazo_resposta: 'Prazo para resposta', mensagem: 'Mensagem ao fornecedor', observacoes: 'Observação interna',
		itens: 'Produtos', servicos: 'Serviços', itens_sem_cadastro: 'Itens sem cadastro', fornecedores: 'Fornecedores', situacao: 'Situação', orcamentos: 'Orçamentos gerados',
		motivo_cancelamento: 'Motivo do cancelamento', vencedores: 'Itens escolhidos',
	},
};

const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pad2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	const data = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
	return { data, dataHora: `${data} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}` };
}
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01' && !Number.isNaN(Date.parse(v)) ? String(v) : '');
const dataBr = (d) => (dataValida(String(d || '').slice(0, 10)) ? String(d).slice(0, 10).split('-').reverse().join('/') : '');
const dataHoraBr = (d) => (dataBr(d) ? `${dataBr(d)} ${String(d).slice(11, 16)}`.trim() : '');
const moedaBr = (v) => `R$ ${numero(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const qtdBr = (v) => numero(v).toLocaleString('pt-BR', { maximumFractionDigits: 6 });
const SQL_NOME_FORNECEDOR = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;
const nomeColaborador = (a) => `COALESCE(NULLIF(TRIM(${a}.NOME), ''), ${a}.APELIDO)`;

// As tabelas do desktop são latin1: troca a pontuação tipográfica comum e o que não couber vira "?"
const TROCAS_LATIN1 = { '—': '-', '–': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...', '•': '-', ' ': ' ' };
const paraLatin1 = (t) => String(t ?? '').replace(/[^\x00-\xff]/gu, (c) => TROCAS_LATIN1[c] ?? '?');

/** "16/05/2026" (também com aspas, como o desktop gravou em algumas linhas) -> "2026-05-16"; lixo -> "". */
function previsaoIso(texto) {
	const m = String(texto || '').replace(/['"\s]/g, '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
	return m ? dataValida(`${m[3]}-${m[2]}-${m[1]}`) : '';
}

/** Data e hora "AAAA-MM-DDTHH:MM" ou "AAAA-MM-DD HH:MM[:SS]" -> "AAAA-MM-DD HH:MM:00"; inválida -> "". */
function dataHoraValida(v) {
	const m = String(v || '').trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/);
	if (!m || !dataValida(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59) return '';
	return `${m[1]} ${m[2]}:${m[3]}:00`;
}

/** Condição de visibilidade: empresas liberadas (as antigas sem empresa aparecem para todos). */
async function visibilidade(req, alias = 'c') {
	const cond = await filiais.condicao(req, `${alias}.FILIAL`);
	return cond ? ` AND (${alias}.FILIAL = 0 OR (1 = 1${cond}))` : '';
}

/** Casas decimais de compras da empresa (Empresa > Parâmetros do desktop) e parâmetros da tela (empresa_parametros). */
async function regrasDaEmpresa(filial) {
	let codigo = Number(filial) || 0;
	if (!codigo) {
		const e = await empresaDoLogin().catch(() => null);
		codigo = e ? Number(e.filial) || 0 : 0;
	}
	const [e] = codigo ? await consultar(`SELECT FILIAL filial, DECIMAL_PROD_QTDE_COMPRAS qtde, DECIMAL_PROD_UNIT_COMPRAS unit, REC_PADRAO rec_padrao
		FROM ${P()}_principal.empresas WHERE FILIAL = :codigo`, { codigo }).catch(() => []) : [];
	const [w] = codigo ? await consultar(`SELECT cotacao_prazo_resposta_dias prazo, cotacao_validade_link_dias validade, cotacao_mensagem_padrao mensagem
		FROM ${P()}_principal.empresa_parametros WHERE empresa_id = :codigo`, { codigo }).catch(() => []) : [];
	const casas = (v, padrao) => (v === null || v === undefined || v === '' ? padrao : Math.min(Math.max(parseInt(v, 10) || 0, 0), 7));
	return {
		filial: codigo || null,
		decimais_quantidade: casas(e && e.qtde, 3),
		decimais_unitario: casas(e && e.unit, 4),
		tipo_recebimento_padrao: e ? Number(e.rec_padrao) || 0 : 0,
		prazo_resposta_dias: w && Number(w.prazo) > 0 ? Math.min(Number(w.prazo), MAX_DIAS_PRAZO) : PRAZO_RESPOSTA_PADRAO,
		validade_link_dias: Math.min(w && Number(w.validade) > 0 ? Number(w.validade) : VALIDADE_LINK_PADRAO, VALIDADE_LINK_MAXIMA),
		mensagem_envio: w && String(w.mensagem || '').trim() ? String(w.mensagem).trim() : MENSAGEM_ENVIO_PADRAO,
	};
}

async function permissoesDoUsuario(req) {
	const [novo, alterar, excluir, relatorios, orcamento] = await Promise.all(
		['novo', 'alterar', 'excluir', 'relatorios', 'orcamento'].map((k) => helper.verificarPermissao(PERMISSAO[k].codigo, req.userId)));
	return { novo, alterar, excluir, relatorios, gerar: alterar && orcamento };
}

/* ---------- Listagem ---------- */

const ORDENACOES = {
	codigo: 'c.CODIGO', data_cadastro: 'c.DATA_CADASTRO', comprador: 'comprador_nome', empresa: 'c.FILIAL', situacao: 'c.SITUACAO',
	prazo_resposta: 'cp.PRAZO_RESPOSTA',
};

function ordenacao(param, catalogo = {}, colunas = []) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		const dir = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (campo) return `${campo} ${dir}, c.CODIGO ${dir}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 'c.CODIGO DESC';
}

/**
 * GET /cotacoes_compra?situacao=EA&etapa=&filial=&comprador=&fornecedor=&produto=&texto=&data_inicio=&data_fim=&ordem=&offset=&limit=
 * &avancado=&colunas=&somente_total=1 — `situacao` aceita lista (EA,AP) ou "todas" (padrão: todas);
 * `etapa` (com EA): "aguardando" (algum fornecedor sem resposta) ou "respondidas" (todos responderam). limit=-1 = todas.
 */
async function index(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar cotações de compra'))) return;
		const filtros = [`(1 = 1${await visibilidade(req, 'c')})`];
		const valores = {};
		if (String(req.query.situacao || 'todas').toLowerCase() !== 'todas') {
			const pedidas = String(req.query.situacao).toUpperCase().split(',').map((s) => s.trim()).filter((s) => calculo.SITUACOES[s]);
			filtros.push('c.SITUACAO IN (:situacoes)');
			valores.situacoes = pedidas.length ? pedidas : ['EA'];
		}
		const etapa = String(req.query.etapa || '');
		if (etapa === 'aguardando') filtros.push(`${filtrosCotacao.SQL.respondidos()} < ${filtrosCotacao.SQL.fornecedores()}`);
		if (etapa === 'respondidas') filtros.push(`${filtrosCotacao.SQL.fornecedores()} > 0 AND ${filtrosCotacao.SQL.respondidos()} = ${filtrosCotacao.SQL.fornecedores()}`);
		for (const [param, coluna] of [['filial', 'c.FILIAL'], ['comprador', 'c.COMPRADOR']]) {
			const v = parseInt(req.query[param], 10);
			if (v > 0) { filtros.push(`${coluna} = :${param}`); valores[param] = v; }
		}
		const fornecedor = parseInt(req.query.fornecedor, 10);
		if (fornecedor > 0) { filtros.push(`EXISTS (SELECT 1 FROM ${P()}_principal.for_cota fx WHERE fx.COTACAO = c.CODIGO AND fx.FORNECEDOR = :fornecedor)`); valores.fornecedor = fornecedor; }
		const produto = parseInt(req.query.produto, 10);
		if (produto > 0) { filtros.push(`EXISTS (SELECT 1 FROM ${P()}_principal.pro_cota px WHERE px.COTACAO = c.CODIGO AND px.PRODUTO = :produto)`); valores.produto = produto; }
		if (dataValida(req.query.data_inicio)) { filtros.push('c.DATA_CADASTRO >= :dataInicio'); valores.dataInicio = req.query.data_inicio; }
		if (dataValida(req.query.data_fim)) { filtros.push('c.DATA_CADASTRO <= :dataFim'); valores.dataFim = req.query.data_fim; }
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			valores.texto = `%${texto}%`;
			const porCodigo = /^\d+$/.test(texto) ? ' OR c.CODIGO = :codigoTexto' : '';
			if (porCodigo) valores.codigoTexto = Number(texto);
			filtros.push(`(v.NOME LIKE :texto OR v.APELIDO LIKE :texto OR c.OBSERVACOES LIKE :texto OR cp.MENSAGEM_FORNECEDOR LIKE :texto${porCodigo}
				OR EXISTS (SELECT 1 FROM ${P()}_principal.for_cota ft JOIN ${P()}_publico.cad_forn f ON f.CODIGO = ft.FORNECEDOR
				           WHERE ft.COTACAO = c.CODIGO AND (f.NOME_FANTASIA LIKE :texto OR f.RAZAO_SOCIAL LIKE :texto))
				OR EXISTS (SELECT 1 FROM ${P()}_principal.pro_cota pt JOIN ${P()}_publico.cad_prod d ON d.CODIGO = pt.PRODUTO
				           WHERE pt.COTACAO = c.CODIGO AND d.DESCRICAO LIKE :texto)
				OR EXISTS (SELECT 1 FROM ${P()}_principal.cotacao_item_sem_cadastro it WHERE it.COTACAO = c.CODIGO AND it.DESCRICAO LIKE :texto))`);
		}
		if (req.query.avancado) {
			try {
				const avancado = compilar(req.query.avancado, filtrosCotacao.campos(), { permitido: await filtrosCotacao.permitido(req) });
				if (avancado.sql) { filtros.push(avancado.sql); Object.assign(valores, avancado.repl); }
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		const catalogoColunas = filtrosCotacao.colunas();
		const colunas = req.query.colunas ? colunasGrid.colunasValidas(catalogoColunas, req.query.colunas) : [];
		const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
		const todos = String(req.query.limit) === '-1';
		const limit = todos ? 50000 : Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const onde = filtros.join(' AND ');
		const juncoes = `
			  LEFT JOIN ${P()}_principal.cotacao_complemento cp ON cp.COTACAO = c.CODIGO
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR`;

		const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${P()}_principal.cad_cota c ${juncoes} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total) });
		const S = filtrosCotacao.SQL;
		const linhas = await consultar(`
			SELECT c.CODIGO AS codigo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa, c.SITUACAO AS situacao,
			       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro, DATE_FORMAT(cp.PRAZO_RESPOSTA, '%Y-%m-%d %H:%i') AS prazo_resposta,
			       c.COMPRADOR AS comprador_codigo, ${nomeColaborador('v')} AS comprador_nome, TRIM(c.OBSERVACOES) AS observacoes,
			       ${S.itens()} AS itens, ${S.semCadastro()} AS itens_sem_cadastro, ${S.fornecedores()} AS fornecedores, ${S.respondidos()} AS respondidos,
			       ROUND(COALESCE(${S.melhorTotal()}, 0), 2) AS melhor_total,
			       (SELECT GROUP_CONCAT(fo.ORCAMENTO ORDER BY fo.ORCAMENTO SEPARATOR ',') FROM ${P()}_principal.for_cota fo WHERE fo.COTACAO = c.CODIGO AND fo.ORCAMENTO > 0) AS orcamentos_lista,
			       (SELECT GROUP_CONCAT(${SQL_NOME_FORNECEDOR('fn')} ORDER BY fq.SEQUENCIA SEPARATOR ', ') FROM ${P()}_principal.for_cota fq
			         JOIN ${P()}_publico.cad_forn fn ON fn.CODIGO = fq.FORNECEDOR WHERE fq.COTACAO = c.CODIGO) AS fornecedores_nomes
			       ${colunasGrid.selectExtra(catalogoColunas, colunas)}
			  FROM ${P()}_principal.cad_cota c ${juncoes}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, catalogoColunas, colunas)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		const hoje = agora().dataHora;
		res.json({
			total: Number(total),
			data: linhas.map((l) => {
				const orcamentos = String(l.orcamentos_lista || '').split(',').filter(Boolean).map(Number);
				const fornecedores = Number(l.fornecedores);
				const respondidos = Number(l.respondidos);
				return {
					...l,
					itens: Number(l.itens), itens_sem_cadastro: Number(l.itens_sem_cadastro) || 0, fornecedores, respondidos, pendentes: Math.max(fornecedores - respondidos, 0),
					melhor_total: numero(l.melhor_total), orcamentos: orcamentos.length, orcamentos_lista: orcamentos,
					situacao_nome: calculo.SITUACOES[l.situacao] || l.situacao,
					prazo_vencido: !!(l.situacao === 'EA' && l.prazo_resposta && `${l.prazo_resposta}:00` < hoje && respondidos < fornecedores),
				};
			}),
			permissoes: await permissoesDoUsuario(req),
		});
	} catch (erro) {
		console.error('Erro ao listar cotações de compra:', erro);
		res.status(500).json({ message: 'Erro ao listar as cotações de compra.' });
	}
}

/* ---------- Leitura ---------- */

/**
 * Cotação completa (cabeçalho, itens, serviços, fornecedores com a resposta, ofertas e o mapa). `visivel` é a condição
 * de visibilidade do usuário; `travar` lê com FOR UPDATE (dentro da transação). Devolve null se não existir/não for visível.
 */
async function carregar(codigo, { visivel = '', transaction, travar = false } = {}) {
	const [c] = codigo ? await consultar(`
		SELECT c.CODIGO AS codigo, c.FILIAL AS filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) AS empresa, c.SITUACAO AS situacao,
		       DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') AS data_cadastro, TRIM(c.OBSERVACOES) AS observacoes,
		       c.COMPRADOR AS comprador_codigo, ${nomeColaborador('v')} AS comprador_nome,
		       c.SETOR AS setor_codigo, TRIM(se.NOME) AS setor_nome, c.CENTRO_CUSTO AS centro_custo_codigo, TRIM(cc.NOME) AS centro_custo_nome,
		       DATE_FORMAT(cp.PRAZO_RESPOSTA, '%Y-%m-%d %H:%i') AS prazo_resposta, cp.MENSAGEM_FORNECEDOR AS mensagem_fornecedor,
		       cp.CRIADO_POR AS criado_por, DATE_FORMAT(cp.CRIADO_EM, '%Y-%m-%d %H:%i') AS criado_em, ${nomeColaborador('cr')} AS criado_por_nome,
		       DATE_FORMAT(cp.CANCELADA_EM, '%Y-%m-%d %H:%i') AS cancelada_em, cp.MOTIVO_CANCELAMENTO AS motivo_cancelamento,
		       ${nomeColaborador('ca')} AS cancelada_por_nome, DATE_FORMAT(cp.ENCERRADA_EM, '%Y-%m-%d %H:%i') AS encerrada_em,
		       cp.ORIGEM_COTACAO AS origem_cotacao, (cp.COTACAO IS NOT NULL) AS tem_complemento
		  FROM ${P()}_principal.cad_cota c
		  LEFT JOIN ${P()}_principal.cotacao_complemento cp ON cp.COTACAO = c.CODIGO
		  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = c.FILIAL
		  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = c.COMPRADOR
		  LEFT JOIN ${P()}_publico.cad_vend cr ON cr.CODIGO = cp.CRIADO_POR AND cp.CRIADO_POR > 0
		  LEFT JOIN ${P()}_publico.cad_vend ca ON ca.CODIGO = cp.CANCELADA_POR AND cp.CANCELADA_POR > 0
		  LEFT JOIN ${P()}_principal.setores se ON se.CODIGO = c.SETOR AND c.SETOR > 0
		  LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = c.CENTRO_CUSTO AND c.CENTRO_CUSTO > 0
		 WHERE c.CODIGO = :codigo${visivel}${travar ? ' FOR UPDATE' : ''}`, { codigo }, transaction) : [];
	if (!c) return null;

	const [itensBrutos, servicos, fornecedoresBrutos, ofertasBrutas] = await Promise.all([
		consultar(`
			SELECT p.SEQUENCIA AS sequencia, p.PRODUTO AS produto, TRIM(d.DESCRICAO) AS descricao, p.QUANTIDADE AS quantidade,
			       p.DATA_PREVISAO AS data_previsao, COALESCE(p.LIG_ID_SOLICITACAO, 0) AS solicitacao,
			       NULLIF(TRIM(d.NUM_FABRICANTE), '') AS num_fabricante, NULLIF(TRIM(d.NUM_ORIGINAL), '') AS num_original,
			       d.ATIVO AS ativo, d.GRADE AS grade, d.ULT_CUSTO AS ult_custo,
			       (SELECT TRIM(u.SIGLA) FROM ${P()}_publico.unid_prod u WHERE u.PRODUTO = p.PRODUTO ORDER BY (u.PADR_ENT = 'S') DESC, u.ITEM LIMIT 1) AS unidade,
			       s.SITUACAO AS solicitacao_situacao, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS solicitacao_data, ${nomeColaborador('so')} AS solicitante_nome
			  FROM ${P()}_principal.pro_cota p
			  LEFT JOIN ${P()}_publico.cad_prod d ON d.CODIGO = p.PRODUTO
			  LEFT JOIN ${P()}_principal.solic_compra s ON s.CODIGO = p.LIG_ID_SOLICITACAO AND p.LIG_ID_SOLICITACAO > 0
			  LEFT JOIN ${P()}_publico.cad_vend so ON so.CODIGO = s.SOLICITANTE AND s.SOLICITANTE > 0
			 WHERE p.COTACAO = :codigo ORDER BY p.SEQUENCIA, p.CODIGO`, { codigo }, transaction),
		consultar(`
			SELECT s.SEQUENCIA AS sequencia, s.SERVICO AS servico, TRIM(cs.APLICACAO) AS descricao, s.QUANTIDADE AS quantidade, cs.ATIVO AS ativo,
			       TRIM(g.NOME) AS grupo, sc.ESCOPO AS escopo, sc.UNIDADE AS unidade, sc.LOCAL_EXECUCAO AS local_execucao,
			       DATE_FORMAT(sc.DATA_DESEJADA, '%Y-%m-%d') AS data_desejada, sc.SOLICITACOES AS solicitacoes_lista
			  FROM ${P()}_principal.ser_cota s
			  LEFT JOIN ${P()}_publico.cad_serv cs ON cs.CODIGO = s.SERVICO
			  LEFT JOIN ${P()}_publico.cad_sgru g ON g.CODIGO = cs.GRUPO AND cs.GRUPO > 0
			  LEFT JOIN ${P()}_principal.cotacao_servico_complemento sc ON sc.COTACAO = s.COTACAO AND sc.SERVICO = s.SERVICO
			 WHERE s.COTACAO = :codigo ORDER BY s.SEQUENCIA, s.CODIGO`, { codigo }, transaction),
		consultar(`
			SELECT fc.FORNECEDOR AS fornecedor, fc.SEQUENCIA AS sequencia, fc.ORCAMENTO AS orcamento, fc.TOTAL AS total_desktop,
			       ${SQL_NOME_FORNECEDOR('f')} AS nome, TRIM(f.RAZAO_SOCIAL) AS razao_social, TRIM(f.CNPJ) AS documento, TRIM(f.CIDADE) AS cidade,
			       TRIM(f.ESTADO) AS uf, TRIM(f.email) AS email, TRIM(f.EMAIL_COMPRA_AUTOMATICA) AS email_compras, TRIM(f.CELULAR) AS celular,
			       TRIM(f.TELEFONE) AS telefone, f.ATIVO AS ativo, f.PRAZO_PREVISAO_ENTREGA_DIAS AS prazo_cadastro,
			       oc.SITUACAO AS orcamento_situacao, oc.TOTAL_GERAL AS orcamento_total,
			       r.ID AS resposta_id, r.SITUACAO AS resposta_situacao, DATE_FORMAT(r.RESPONDIDO_EM, '%Y-%m-%d %H:%i') AS respondido_em,
			       r.RESPONDIDO_POR AS respondido_por, ${nomeColaborador('ru')} AS respondido_usuario_nome, r.CONTATO_NOME AS contato_nome,
			       r.CONTATO_TELEFONE AS contato_telefone, r.CONTATO_EMAIL AS contato_email, r.ENVIADO_PARA AS enviado_para,
			       DATE_FORMAT(r.LINK_CRIADO_EM, '%Y-%m-%d %H:%i') AS link_criado_em, DATE_FORMAT(r.LINK_REVOGADO_EM, '%Y-%m-%d %H:%i') AS link_revogado_em,
			       r.CONDICAO_PAGAMENTO AS condicao_pagamento, r.PRAZOS_DIAS AS prazos_dias, r.TIPO_FRETE AS tipo_frete, r.VALOR_FRETE AS valor_frete,
			       DATE_FORMAT(r.VALIDADE_PROPOSTA, '%Y-%m-%d') AS validade_proposta, r.PRAZO_ENTREGA_DIAS AS prazo_entrega_dias,
			       r.OBSERVACAO AS observacao, r.MOTIVO_RECUSA AS motivo_recusa, DATE_FORMAT(r.ENVIADO_EM, '%Y-%m-%d %H:%i') AS enviado_em,
			       r.ENVIADO_CANAL AS enviado_canal, DATE_FORMAT(r.PRIMEIRO_ACESSO, '%Y-%m-%d %H:%i') AS primeiro_acesso,
			       DATE_FORMAT(r.ULTIMO_ACESSO, '%Y-%m-%d %H:%i') AS ultimo_acesso, DATE_FORMAT(r.LINK_EXPIRA_EM, '%Y-%m-%d %H:%i') AS link_expira_em,
			       (r.TOKEN_HASH IS NOT NULL AND r.LINK_REVOGADO_EM IS NULL) AS link_ativo, DATE_FORMAT(r.ALTERADO_EM, '%Y-%m-%d %H:%i') AS alterado_em
			  FROM ${P()}_principal.for_cota fc
			  LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = fc.FORNECEDOR
			  LEFT JOIN ${P()}_principal.cad_comp oc ON oc.CODIGO = fc.ORCAMENTO AND fc.ORCAMENTO > 0
			  LEFT JOIN ${P()}_principal.cotacao_fornecedor_resposta r ON r.COTACAO = fc.COTACAO AND r.FORNECEDOR = fc.FORNECEDOR
			  LEFT JOIN ${P()}_publico.cad_vend ru ON ru.CODIGO = r.RESPONDIDO_USUARIO AND r.RESPONDIDO_USUARIO > 0
			 WHERE fc.COTACAO = :codigo ORDER BY fc.SEQUENCIA, fc.CODIGO`, { codigo }, transaction),
		consultar(`
			SELECT v.PROD_SERV AS tipo, v.COD_PROD_SERV AS codigo, v.FORNECEDOR AS fornecedor, v.VALOR AS preco, v.DESCONTO AS desconto, v.MARCADO AS marcado,
			       COALESCE(ri.PERC_IPI, 0) AS perc_ipi, COALESCE(ri.PRAZO_ENTREGA_DIAS, 0) AS prazo_entrega_dias, COALESCE(ri.MARCA, '') AS marca,
			       ri.CODIGO_FORNECEDOR AS codigo_fornecedor, COALESCE(ri.OBSERVACAO, '') AS observacao, COALESCE(ri.DISPONIVEL, 'S') AS disponivel,
			       (ri.ID IS NOT NULL) AS resposta_web
			  FROM ${P()}_principal.valor_cota v
			  LEFT JOIN ${P()}_principal.cotacao_resposta_item ri ON ri.COTACAO = v.COTACAO AND ri.FORNECEDOR = v.FORNECEDOR
			        AND ri.PROD_SERV = v.PROD_SERV AND ri.COD_PROD_SERV = v.COD_PROD_SERV
			 WHERE v.COTACAO = :codigo AND v.PROD_SERV IN ('P', 'S')`, { codigo }, transaction),
	]);

	// Código do produto no fornecedor (for_prod; repetido: o da compra mais recente)
	const produtos = [...new Set(itensBrutos.map((i) => Number(i.produto)))];
	const codigosFornecedores = [...new Set(fornecedoresBrutos.map((f) => Number(f.fornecedor)))];
	const codigosNoFornecedor = new Map();
	if (produtos.length && codigosFornecedores.length) {
		const linhas = await consultar(`SELECT FORNECEDOR f, PRODUTO p, TRIM(COD_PROD) cod FROM ${P()}_principal.for_prod
			WHERE PRODUTO IN (:produtos) AND FORNECEDOR IN (:fornecedores) AND TRIM(COD_PROD) <> '' ORDER BY ULT_COMPRA DESC, CODIGO DESC`,
		{ produtos, fornecedores: codigosFornecedores }, transaction);
		for (const l of linhas) if (!codigosNoFornecedor.has(`${l.p}|${l.f}`)) codigosNoFornecedor.set(`${l.p}|${l.f}`, l.cod);
	}

	const itens = itensBrutos.map((i) => ({
		sequencia: Number(i.sequencia), produto: Number(i.produto), descricao: i.descricao || `Produto ${i.produto}`, quantidade: numero(i.quantidade),
		unidade: i.unidade || 'UND', data_previsao: previsaoIso(i.data_previsao), solicitacao: Number(i.solicitacao) || 0,
		solicitacao_situacao: i.solicitacao_situacao || null, solicitacao_data: i.solicitacao_data || null, solicitante_nome: i.solicitante_nome || null,
		num_fabricante: i.num_fabricante, num_original: i.num_original, ativo: i.ativo !== 'N', com_grade: Number(i.grade) > 0,
	}));
	// Ofertas de produto ({ produto }) e de serviço ({ tipo: 'S', servico }), como valor_cota.PROD_SERV
	const ofertas = ofertasBrutas.map((o) => {
		const servico = o.tipo === 'S';
		return {
			...(servico ? { tipo: 'S', servico: Number(o.codigo) } : { produto: Number(o.codigo) }),
			fornecedor: Number(o.fornecedor), preco: numero(o.preco), desconto: numero(o.desconto), marcado: o.marcado === 'S' ? 'S' : 'N',
			perc_ipi: servico ? 0 : numero(o.perc_ipi), prazo_entrega_dias: numero(o.prazo_entrega_dias), marca: servico ? '' : o.marca || '',
			codigo_fornecedor: servico ? '' : o.codigo_fornecedor || codigosNoFornecedor.get(`${o.codigo}|${o.fornecedor}`) || '',
			observacao: o.observacao || '', disponivel: o.disponivel === 'N' ? 'N' : 'S', resposta_web: !!Number(o.resposta_web),
		};
	});
	// Serviços: escopo e solicitações juntadas (cotacao_servico_complemento); cotação do desktop não tem complemento
	const idsSolicServ = [...new Set(servicos.flatMap((x) => String(x.solicitacoes_lista || '').split(',').map(Number).filter(Boolean)))];
	const solicServ = idsSolicServ.length ? await consultar(`SELECT ss.CODIGO codigo, ss.SITUACAO situacao, ss.SERVICO servico, ss.LIG_ID_COTACAO cotacao,
		DATE_FORMAT(ss.DATA, '%Y-%m-%d') data, ${nomeColaborador('so')} solicitante_nome
		FROM ${P()}_principal.solic_servico ss LEFT JOIN ${P()}_publico.cad_vend so ON so.CODIGO = ss.SOLICITANTE AND ss.SOLICITANTE > 0
		WHERE ss.CODIGO IN (:ids)`, { ids: idsSolicServ }, transaction) : [];
	const solicPorCodigo = new Map(solicServ.map((x) => [Number(x.codigo), x]));
	const servicosLista = servicos.map((x) => {
		const ids = String(x.solicitacoes_lista || '').split(',').map(Number).filter(Boolean);
		return {
			tipo: 'S', sequencia: Number(x.sequencia), servico: Number(x.servico), descricao: x.descricao || `Serviço ${x.servico}`, grupo: x.grupo || '',
			ativo: x.ativo !== 'N', quantidade: numero(x.quantidade), unidade: x.unidade || '', escopo: x.escopo || '', local_execucao: x.local_execucao || '',
			data_desejada: dataValida(x.data_desejada) || '',
			solicitacoes: ids,
			solicitacoes_info: ids.map((id) => {
				const so = solicPorCodigo.get(id);
				return so ? { codigo: id, numero: `S-${id}`, situacao: so.situacao, data: so.data, solicitante_nome: so.solicitante_nome || '', ligada: Number(so.cotacao) === Number(c.codigo) }
					: { codigo: id, numero: `S-${id}`, situacao: null, excluida: true };
			}),
		};
	});
	// Itens sem cadastro (só da web): os abertos entram no mapa com a chave 'N:<id>'
	const semCad = await semCadastro.carregarItens(c.codigo, transaction);
	const abertosSemCadastro = semCad.itens.filter((i) => i.situacao === 'A');
	const comPreco = new Set([...ofertas, ...semCad.ofertas].filter((o) => o.preco > 0).map((o) => o.fornecedor));
	const fornecedores = fornecedoresBrutos.map((f) => {
		const situacaoResposta = f.resposta_situacao || (comPreco.has(Number(f.fornecedor)) ? 'C' : 'N');
		const respondeu = ['C', 'D'].includes(f.resposta_situacao) || comPreco.has(Number(f.fornecedor));
		return {
			fornecedor: Number(f.fornecedor), sequencia: Number(f.sequencia), nome: f.nome || `Fornecedor ${f.fornecedor}`, razao_social: f.razao_social || '',
			documento: f.documento || '', cidade: f.cidade || '', uf: f.uf || '', email: f.email || f.email_compras || '', celular: f.celular || '',
			telefone: f.telefone || '', ativo: f.ativo !== 'N', prazo_cadastro: Number(f.prazo_cadastro) || 0,
			orcamento: Number(f.orcamento) || 0, orcamento_situacao: f.orcamento_situacao || null, orcamento_total: f.orcamento_total === null ? null : numero(f.orcamento_total),
			respondeu,
			resposta: {
				situacao: situacaoResposta,
				situacao_nome: f.resposta_situacao ? calculo.SITUACOES_RESPOSTA[f.resposta_situacao] : (respondeu ? 'Preços digitados' : calculo.SITUACOES_RESPOSTA.N),
				respondido_em: f.respondido_em || null, respondido_por: f.respondido_por || null, respondido_usuario_nome: f.respondido_usuario_nome || null,
				contato_nome: f.contato_nome || '', contato_telefone: f.contato_telefone || '', contato_email: f.contato_email || '',
				condicao_pagamento: f.condicao_pagamento || '', prazos_dias: f.prazos_dias || '',
				tipo_frete: f.tipo_frete || '', valor_frete: numero(f.valor_frete), validade_proposta: f.validade_proposta || '',
				prazo_entrega_dias: numero(f.prazo_entrega_dias), observacao: f.observacao || '', motivo_recusa: f.motivo_recusa || '',
				alterado_em: f.alterado_em || null,
			},
			// Link do fornecedor (cotacao_compra_link.js e a página pública cotacao_publica.js). O código do link não fica
			// guardado (só o hash): `ativo` diz se há um link válido; vale até o menor entre expira_em e o prazo para resposta
			link: {
				ativo: !!Number(f.link_ativo), criado_em: f.link_criado_em || null, revogado_em: f.link_revogado_em || null,
				expira_em: f.link_ativo && f.link_expira_em && c.prazo_resposta && c.prazo_resposta < f.link_expira_em ? c.prazo_resposta : (f.link_expira_em || null),
				enviado_em: f.enviado_em || null, enviado_canal: f.enviado_canal || null, enviado_para: f.enviado_para || '',
				primeiro_acesso: f.primeiro_acesso || null, ultimo_acesso: f.ultimo_acesso || null,
			},
		};
	});
	const mapa = calculo.montarMapa({
		itens: [...itens, ...servicosLista.map(({ solicitacoes_info, ...x }) => x), ...abertosSemCadastro.map(semCadastro.paraMapa)],
		fornecedores: fornecedores.map((f) => ({ fornecedor: f.fornecedor, nome: f.nome })), ofertas: [...ofertas, ...semCad.ofertas],
	});
	return {
		...c,
		tem_complemento: !!Number(c.tem_complemento),
		situacao_nome: calculo.SITUACOES[c.situacao] || c.situacao,
		mensagem_fornecedor: c.mensagem_fornecedor || '',
		itens, servicos: servicosLista, fornecedores, ofertas: [...ofertas, ...semCad.ofertas], mapa,
		itens_sem_cadastro: semCad.itens, pendentes_cadastro: abertosSemCadastro.length,
		orcamentos: fornecedores.filter((f) => f.orcamento > 0).map((f) => ({
			codigo: f.orcamento, fornecedor: f.fornecedor, nome: f.nome, situacao: f.orcamento_situacao, total: f.orcamento_total,
		})),
	};
}

/** GET /cotacoes_compra/:id — cotação completa com o mapa comparativo. 404 se não existir ou for de empresa não liberada. */
async function read(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar cotações de compra'))) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const cotacao = await carregar(codigo, { visivel: await visibilidade(req, 'c') });
		if (!cotacao) return res.status(404).json({ message: 'Cotação de compra não encontrada.' });
		// Avaliação de fornecedores (etapa 4, decisão 12): selo de cada fornecedor e nota ponderada (preço × IQF) de cada oferta
		const avaliacao = await require('../../services/compras/avaliacao_fornecedor/selo').paraCotacao(cotacao).catch((e) => {
			console.error('[cotacao_compra] avaliação dos fornecedores:', e.message);
			return { ativa: false };
		});
		res.json({ ...cotacao, avaliacao, regras: await regrasDaEmpresa(cotacao.filial), permissoes: await permissoesDoUsuario(req) });
	} catch (erro) {
		console.error('Erro ao consultar cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao consultar a cotação de compra.' });
	}
}

/* ---------- Apoio do cadastro ---------- */

/** GET /cotacoes_compra/padroes?filial= — sugestões para uma cotação nova e os parâmetros da tela. */
async function padroes(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar cotações de compra'))) return;
		const usuario = Number(req.userId) || 0;
		const [ultima] = await consultar(`
			SELECT c.FILIAL AS filial, c.SETOR AS setor_codigo, TRIM(se.NOME) AS setor_nome, c.CENTRO_CUSTO AS centro_custo_codigo, TRIM(cc.NOME) AS centro_custo_nome
			  FROM ${P()}_principal.cad_cota c
			  LEFT JOIN ${P()}_principal.setores se ON se.CODIGO = c.SETOR AND c.SETOR > 0
			  LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = c.CENTRO_CUSTO AND c.CENTRO_CUSTO > 0
			 WHERE c.FILIAL > 0 ORDER BY (c.COMPRADOR = :usuario) DESC, c.CODIGO DESC LIMIT 1`, { usuario });
		const [comprador] = await consultar(`SELECT v.CODIGO AS codigo, ${nomeColaborador('v')} AS nome FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = :usuario`, { usuario });
		let filial = parseInt(req.query.filial, 10) || (ultima && (await filiais.liberada(req, ultima.filial)) ? ultima.filial : 0);
		if (!filial) { const e = await empresaDoLogin().catch(() => null); filial = e ? Number(e.filial) || 0 : 0; }
		const regras = await regrasDaEmpresa(filial);
		const prazo = new Date(Date.now() + regras.prazo_resposta_dias * 86400000);
		res.json({
			filial: filial || null,
			comprador_codigo: comprador ? comprador.codigo : null, comprador_nome: comprador ? comprador.nome : null,
			setor_codigo: ultima && ultima.setor_nome ? ultima.setor_codigo : null, setor_nome: ultima ? ultima.setor_nome : null,
			centro_custo_codigo: ultima && ultima.centro_custo_nome ? ultima.centro_custo_codigo : null, centro_custo_nome: ultima ? ultima.centro_custo_nome : null,
			prazo_resposta: `${prazo.getFullYear()}-${pad2(prazo.getMonth() + 1)}-${pad2(prazo.getDate())} 17:00`,
			regras,
		});
	} catch (erro) {
		console.error('Erro ao carregar padrões da cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao carregar os dados iniciais da cotação.' });
	}
}

/**
 * GET /cotacoes_compra/solicitacoes?filial=&cotacao= — solicitações de compra aguardando (W) da empresa, ainda sem
 * cotação (ou já desta cotação), como o "Adicionar produtos solicitados" do desktop.
 */
async function solicitacoes(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar cotações de compra'))) return;
		const filial = parseInt(req.query.filial, 10) || 0;
		const cotacao = parseInt(req.query.cotacao, 10) || 0;
		const linhas = await consultar(`
			SELECT s.CODIGO AS codigo, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS data, s.FILIAL AS filial, s.PRODUTO AS produto, TRIM(d.DESCRICAO) AS descricao,
			       s.QUANTIDADE AS quantidade, s.SOLICITANTE AS solicitante_codigo, ${nomeColaborador('v')} AS solicitante_nome,
			       TRIM(CONVERT(s.OBSERVACAO USING latin1)) AS observacao, DATE_FORMAT(s.DATA_EXPEC_RECEB, '%Y-%m-%d') AS data_expec_receb,
			       (SELECT TRIM(u.SIGLA) FROM ${P()}_publico.unid_prod u WHERE u.PRODUTO = s.PRODUTO ORDER BY (u.PADR_ENT = 'S') DESC, u.ITEM LIMIT 1) AS unidade,
			       (COALESCE(s.LIG_ID_COTACAO, 0) = :cotacao AND :cotacao > 0) AS desta_cotacao
			  FROM ${P()}_principal.solic_compra s
			  JOIN ${P()}_publico.cad_prod d ON d.CODIGO = s.PRODUTO AND COALESCE(d.GRADE, 0) = 0
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = s.SOLICITANTE AND s.SOLICITANTE > 0
			 WHERE s.SITUACAO = 'W' AND (COALESCE(s.LIG_ID_COTACAO, 0) = 0 OR s.LIG_ID_COTACAO = :cotacao)
			   ${filial ? 'AND s.FILIAL IN (0, :filial)' : ''}${await filiais.condicao(req, 's.FILIAL')}
			 ORDER BY s.DATA, s.CODIGO LIMIT 500`, { filial, cotacao });
		// Serviços aguardando (solic_servico): as não associadas ao cadastro vêm marcadas (não entram na cotação)
		const servicos = await consultar(`
			SELECT ss.CODIGO AS codigo, DATE_FORMAT(ss.DATA, '%Y-%m-%d') AS data, ss.FILIAL AS filial, ss.SERVICO AS servico,
			       COALESCE(NULLIF(TRIM(sv.APLICACAO), ''), ss.DESCRICAO_LIVRE) AS descricao, ss.DESCRICAO_LIVRE AS descricao_livre,
			       ss.QUANTIDADE AS quantidade, ss.UNIDADE AS unidade, ss.ESCOPO AS escopo, ss.LOCAL_EXECUCAO AS local_execucao,
			       DATE_FORMAT(ss.DATA_DESEJADA, '%Y-%m-%d') AS data_desejada, ss.SOLICITANTE AS solicitante_codigo, ${nomeColaborador('v')} AS solicitante_nome,
			       (ss.LIG_ID_COTACAO = :cotacao AND :cotacao > 0) AS desta_cotacao, (ss.SERVICO = 0) AS nao_cadastrado
			  FROM ${P()}_principal.solic_servico ss
			  LEFT JOIN ${P()}_publico.cad_serv sv ON sv.CODIGO = ss.SERVICO AND ss.SERVICO > 0
			  LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = ss.SOLICITANTE AND ss.SOLICITANTE > 0
			 WHERE ss.SITUACAO = 'W' AND (ss.LIG_ID_COTACAO = :cotacao OR NOT ${require('./solicitacao_servico').SQL_EM_COTACAO('ss')})
			   ${filial ? 'AND ss.FILIAL IN (0, :filial)' : ''}${await filiais.condicao(req, 'ss.FILIAL')}
			 ORDER BY ss.DATA, ss.CODIGO LIMIT 500`, { filial, cotacao });
		// Produtos sem cadastro aguardando (solic_compra_sem_cadastro): entram como item sem cadastro (decisões de 18/11/2026)
		const semCadastroLinhas = await consultar(`
			SELECT n.CODIGO AS codigo, DATE_FORMAT(n.DATA, '%Y-%m-%d') AS data, n.FILIAL AS filial, n.DESCRICAO AS descricao, n.UNIDADE AS unidade,
			       n.GRUPO AS grupo, n.ESPECIFICACAO AS especificacao, n.LINK_REFERENCIA AS link_referencia, n.QUANTIDADE AS quantidade,
			       DATE_FORMAT(n.DATA_EXPEC_RECEB, '%Y-%m-%d') AS data_expec_receb, n.OBSERVACAO AS observacao, n.SOLICITANTE AS solicitante_codigo,
			       (SELECT CONVERT(${nomeColaborador('v')} USING utf8mb4) FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = n.SOLICITANTE AND n.SOLICITANTE > 0) AS solicitante_nome,
			       (n.LIG_ID_COTACAO = :cotacao AND :cotacao > 0) AS desta_cotacao,
			       (SELECT COUNT(*) FROM ${P()}_principal.compra_sem_cadastro_anexo a WHERE a.ORIGEM = 'S' AND a.ORIGEM_ID = n.CODIGO) AS anexos
			  FROM ${P()}_principal.solic_compra_sem_cadastro n
			 WHERE n.SITUACAO = 'W' AND n.SOLIC_COMPRA = 0 AND n.PRODUTO = 0 AND (n.LIG_ID_COTACAO = 0 OR n.LIG_ID_COTACAO = :cotacao)
			   ${filial ? 'AND n.FILIAL IN (0, :filial)' : ''}${await filiais.condicao(req, 'n.FILIAL')}
			 ORDER BY n.DATA, n.CODIGO LIMIT 500`, { filial, cotacao });
		res.json({
			total: linhas.length + servicos.length + semCadastroLinhas.length,
			data: linhas.map((l) => ({ ...l, tipo: 'P', quantidade: numero(l.quantidade), desta_cotacao: !!Number(l.desta_cotacao) })),
			// Serviço não cadastrado (nao_cadastrado): entra na cotação como item sem cadastro de serviço (itens_sem_cadastro tipo S)
			servicos: servicos.map((l) => ({
				...l, tipo: 'S', numero: `S-${l.codigo}`, servico: Number(l.servico) || 0, quantidade: numero(l.quantidade),
				desta_cotacao: !!Number(l.desta_cotacao), nao_cadastrado: !!Number(l.nao_cadastrado),
			})),
			sem_cadastro: semCadastroLinhas.map((l) => ({
				...l, tipo: 'N', chave: `N-${l.codigo}`, numero: `N-${l.codigo}`, grupo: Number(l.grupo) || 0, quantidade: numero(l.quantidade),
				desta_cotacao: !!Number(l.desta_cotacao), anexos: Number(l.anexos) || 0,
			})),
		});
	} catch (erro) {
		console.error('Erro ao listar solicitações para a cotação:', erro);
		res.status(500).json({ message: 'Erro ao listar as solicitações de compra.' });
	}
}

const PERMISSAO_CUSTOS = { codigo: '009.11', nome: 'Visualizar custos' };
const AVISO_CUSTOS = 'Você não tem permissão para ver os custos dos produtos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br>'
	+ '<small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Cadastros &gt; 009 - Produtos &gt; Marcar Visualizar custos (009.11)</small>';

/**
 * Unitário líquido da nota de compra por unidade de estoque, como o desktop grava em for_prod.ULT_CUSTO
 * (FuncoesVendas.pas): VALOR_UNITARIO é gravado dividido por FATOR_QTDE; tira o desconto proporcional e divide por FATOR_VAL.
 */
function unitarioLiquido(m) {
	const total = numero(m.total);
	const desconto = total > 0 ? numero(m.valor_desconto) / total : 0;
	const fatorQtde = numero(m.fator_qtde) || 1;
	const fatorVal = numero(m.fator_val) > 0 ? numero(m.fator_val) : 1;
	return Math.round(((numero(m.valor_unitario) * fatorQtde * (1 - desconto)) / fatorVal) * 1e6) / 1e6;
}

/**
 * Última compra de cada produto por fornecedor: a última nota de entrada de compra válida (empresas liberadas ao usuário)
 * e, sem ela, o "fornecedores do produto" do cadastro (ULT_COMPRA/ULT_CUSTO, marcado origem 'cadastro').
 * Devolve Map(fornecedor => [{ produto, data, quantidade, unidade, unitario, nota, origem }]). unitario = null sem 009.11.
 * Quantidade (mvto_produtos.QUANTIDADE) e custo na unidade base do produto, com a sigla dela (a de fator 1).
 * A chave MAX(CONCAT(data, hora, nota, código do item)) escolhe a linha mais recente por par sem subconsulta correlacionada.
 */
async function ultimasCompras(req, fornecedoresLista, produtos, verCusto) {
	const mapa = new Map();
	const forns = [...new Set(fornecedoresLista.filter((f) => f > 0))];
	if (!forns.length || !produtos.length) return mapa;
	const [notas, cadastro] = await Promise.all([
		consultar(`
			SELECT u.fornecedor, u.produto, DATE_FORMAT(m.DATA_MVTO, '%Y-%m-%d') AS data, m.QUANTIDADE AS quantidade, m.VALOR_UNITARIO AS valor_unitario,
			       m.FATOR_QTDE AS fator_qtde, m.FATOR_VAL AS fator_val, m.VALOR_DESCONTO AS valor_desconto, m.TOTAL AS total, n.NUMERO_NF AS nota,
			       ${estoqueUnidades.sql.siglaBase('u.produto')} AS unidade
			  FROM (SELECT n.CODIGO_CLI_FOR AS fornecedor, m.PRODUTO AS produto,
			               MAX(CONCAT(DATE_FORMAT(m.DATA_MVTO, '%Y%m%d'), TIME_FORMAT(COALESCE(m.HORA_MVTO, '00:00:00'), '%H%i%s'), LPAD(m.CHAVE_MVTO, 12, '0'), LPAD(m.CODIGO, 12, '0'))) AS chave
			          FROM ${P()}_principal.mvto_produtos m
			          JOIN ${P()}_principal.cad_nf n ON n.CODIGO = m.CHAVE_MVTO
			          JOIN ${P()}_principal.transacoes t ON t.FILIAL = n.FILIAL AND t.CODIGO = n.TRANSACAO
			         WHERE m.PRODUTO IN (:produtos) AND n.CODIGO_CLI_FOR IN (:forns) AND n.CLI_FOR = 'F' AND t.TIPO = 'C' AND t.ENT_SAI = 'E'
			           AND m.TIPO = 'F' AND m.CANCELADA = 'N' AND n.CANCELADA = 'N'${await filiais.condicao(req, 'n.FILIAL')}
			         GROUP BY n.CODIGO_CLI_FOR, m.PRODUTO) u
			  JOIN ${P()}_principal.mvto_produtos m ON m.CODIGO = CAST(SUBSTRING(u.chave, 27, 12) AS UNSIGNED)
			  JOIN ${P()}_principal.cad_nf n ON n.CODIGO = m.CHAVE_MVTO`, { produtos, forns }),
		// for_prod tem pares repetidos: fica a data mais recente e o custo dela
		consultar(`
			SELECT fp.FORNECEDOR AS fornecedor, fp.PRODUTO AS produto, DATE_FORMAT(MAX(fp.ULT_COMPRA), '%Y-%m-%d') AS data,
			       SUBSTRING_INDEX(GROUP_CONCAT(fp.ULT_CUSTO ORDER BY fp.ULT_COMPRA DESC SEPARATOR '|'), '|', 1) AS custo,
			       ${estoqueUnidades.sql.siglaBase('fp.PRODUTO')} AS unidade
			  FROM ${P()}_principal.for_prod fp
			 WHERE fp.PRODUTO IN (:produtos) AND fp.FORNECEDOR IN (:forns)
			 GROUP BY fp.FORNECEDOR, fp.PRODUTO`, { produtos, forns }),
	]);
	const incluir = (fornecedor, item) => {
		if (!mapa.has(fornecedor)) mapa.set(fornecedor, []);
		mapa.get(fornecedor).push(item);
	};
	const vistos = new Set();
	notas.forEach((l) => {
		vistos.add(`${l.fornecedor}-${l.produto}`);
		incluir(Number(l.fornecedor), {
			produto: Number(l.produto), data: dataValida(l.data) || null, quantidade: numero(l.quantidade), unidade: l.unidade || '',
			unitario: verCusto ? unitarioLiquido(l) : null, nota: Number(l.nota) || null, origem: 'nota',
		});
	});
	cadastro.forEach((l) => {
		if (vistos.has(`${l.fornecedor}-${l.produto}`)) return;
		const data = dataValida(l.data) || null;
		if (!data && !numero(l.custo)) return;
		incluir(Number(l.fornecedor), {
			produto: Number(l.produto), data, quantidade: null, unidade: l.unidade || '',
			unitario: verCusto && numero(l.custo) ? numero(l.custo) : null, nota: null, origem: 'cadastro',
		});
	});
	// Na ordem dos produtos da cotação
	const ordem = new Map(produtos.map((p, i) => [p, i]));
	mapa.forEach((lista) => lista.sort((a, b) => (ordem.get(a.produto) ?? 0) - (ordem.get(b.produto) ?? 0)));
	return mapa;
}

/**
 * GET /cotacoes_compra/sugestao_fornecedores?produtos=1,2&excluir=3 — fornecedores ativos que já venderam os produtos
 * (cadastro "fornecedores do produto" e orçamentos/pedidos de compra dos últimos 2 anos), os que cobrem mais itens primeiro.
 * Cada fornecedor traz `ultimas_compras`: a última compra de cada produto da cotação (nota de entrada ou, sem nota, o
 * cadastro), com o preço só para quem tem 009.11 (`custo_bloqueado` = true sem ela).
 */
async function sugestaoFornecedores(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar cotações de compra'))) return;
		const lista = (v) => [...new Set(String(v || '').split(',').map((x) => parseInt(x, 10)).filter((x) => x > 0))].slice(0, LIMITE_ITENS);
		const produtos = lista(req.query.produtos);
		const excluir = lista(req.query.excluir);
		const servicos = lista(req.query.servicos);
		if (!produtos.length && servicos.length) return sugestaoPorServicos(req, res, servicos, excluir);
		if (!produtos.length) return res.json({ total: 0, data: [] });
		const desde = new Date(Date.now() - 730 * 86400000).toISOString().slice(0, 10);
		const linhas = await consultar(`
			SELECT x.FORNECEDOR AS fornecedor, COUNT(DISTINCT x.PRODUTO) AS produtos, MAX(x.DATA) AS ultima_compra,
			       ${SQL_NOME_FORNECEDOR('f')} AS nome, TRIM(f.RAZAO_SOCIAL) AS razao_social, TRIM(f.CIDADE) AS cidade, TRIM(f.ESTADO) AS uf,
			       TRIM(f.email) AS email, TRIM(f.CELULAR) AS celular, TRIM(f.TELEFONE) AS telefone
			  FROM (SELECT fp.FORNECEDOR, fp.PRODUTO, IF(fp.ULT_COMPRA > '1900-01-01', fp.ULT_COMPRA, NULL) AS DATA FROM ${P()}_principal.for_prod fp WHERE fp.PRODUTO IN (:produtos)
			        UNION ALL
			        SELECT oc.FORNECEDOR, pc.PRODUTO, oc.DATA_CADASTRO FROM ${P()}_principal.pro_comp pc
			          JOIN ${P()}_principal.cad_comp oc ON oc.CODIGO = pc.ORDEM
			         WHERE pc.PRODUTO IN (:produtos) AND oc.DATA_CADASTRO >= :desde AND oc.SITUACAO NOT IN ('RE', 'CA')) x
			  JOIN ${P()}_publico.cad_forn f ON f.CODIGO = x.FORNECEDOR AND COALESCE(f.ATIVO, 'S') <> 'N'
			 WHERE x.FORNECEDOR > 0 ${excluir.length ? 'AND x.FORNECEDOR NOT IN (:excluir)' : ''}${await fornecedorColaborador.condicao(req, 'x.FORNECEDOR')}
			 GROUP BY x.FORNECEDOR ORDER BY produtos DESC, ultima_compra DESC LIMIT 20`, { produtos, excluir: excluir.length ? excluir : [0], desde });
		// Preço da última compra de cada produto por fornecedor: só com 009.11 (Visualizar custos), como na prévia do produto
		const verCusto = await helper.verificarPermissao(PERMISSAO_CUSTOS.codigo, req.userId);
		const ultimas = await ultimasCompras(req, linhas.map((l) => Number(l.fornecedor)), produtos, verCusto);
		res.json({
			total: linhas.length,
			custo_bloqueado: !verCusto,
			aviso_custo: verCusto ? '' : AVISO_CUSTOS,
			data: linhas.map((l) => ({
				...l, produtos: Number(l.produtos), ultima_compra: l.ultima_compra ? String(l.ultima_compra instanceof Date ? l.ultima_compra.toISOString() : l.ultima_compra).slice(0, 10) : null,
				ultimas_compras: ultimas.get(Number(l.fornecedor)) || [],
			})),
		});
	} catch (erro) {
		console.error('Erro ao sugerir fornecedores para a cotação:', erro);
		res.status(500).json({ message: 'Erro ao sugerir fornecedores.' });
	}
}

/**
 * Sugestão de fornecedores dos serviços: os que já prestaram (for_serv, atualizado pela entrada da nota do desktop) e os
 * de orçamentos/pedidos de compra dos últimos 2 anos (ser_comp). O último custo de cada um aparece só como referência,
 * com 009.11 — não preenche o preço da cotação (o desktop preenche com for_serv.ULT_CUSTO; na web pareceria respondido).
 */
async function sugestaoPorServicos(req, res, servicos, excluir) {
	const desde = new Date(Date.now() - 730 * 86400000).toISOString().slice(0, 10);
	const linhas = await consultar(`
		SELECT x.FORNECEDOR AS fornecedor, COUNT(DISTINCT x.SERVICO) AS servicos, MAX(x.DATA) AS ultima_compra,
		       ${SQL_NOME_FORNECEDOR('f')} AS nome, TRIM(f.RAZAO_SOCIAL) AS razao_social, TRIM(f.CIDADE) AS cidade, TRIM(f.ESTADO) AS uf,
		       TRIM(f.email) AS email, TRIM(f.CELULAR) AS celular, TRIM(f.TELEFONE) AS telefone
		  FROM (SELECT fs.FORNECEDOR, fs.SERVICO, IF(fs.ULT_COMPRA > '1900-01-01', fs.ULT_COMPRA, NULL) AS DATA FROM ${P()}_principal.for_serv fs WHERE fs.SERVICO IN (:servicos)
		        UNION ALL
		        SELECT oc.FORNECEDOR, sc.SERVICO, oc.DATA_CADASTRO FROM ${P()}_principal.ser_comp sc
		          JOIN ${P()}_principal.cad_comp oc ON oc.CODIGO = sc.ORDEM
		         WHERE sc.SERVICO IN (:servicos) AND oc.DATA_CADASTRO >= :desde AND oc.SITUACAO NOT IN ('RE', 'CA')) x
		  JOIN ${P()}_publico.cad_forn f ON f.CODIGO = x.FORNECEDOR AND COALESCE(f.ATIVO, 'S') <> 'N'
		 WHERE x.FORNECEDOR > 0 ${excluir.length ? 'AND x.FORNECEDOR NOT IN (:excluir)' : ''}${await fornecedorColaborador.condicao(req, 'x.FORNECEDOR')}
		 GROUP BY x.FORNECEDOR ORDER BY servicos DESC, ultima_compra DESC LIMIT 20`, { servicos, excluir: excluir.length ? excluir : [0], desde });
	const verCusto = await helper.verificarPermissao(PERMISSAO_CUSTOS.codigo, req.userId);
	const forns = linhas.map((l) => Number(l.fornecedor));
	const custos = forns.length ? await consultar(`SELECT fs.FORNECEDOR fornecedor, fs.SERVICO servico, DATE_FORMAT(fs.ULT_COMPRA, '%Y-%m-%d') data, fs.ULT_CUSTO custo
		FROM ${P()}_principal.for_serv fs WHERE fs.SERVICO IN (:servicos) AND fs.FORNECEDOR IN (:forns)`, { servicos, forns }) : [];
	const porFornecedor = new Map();
	for (const x of custos) {
		if (!porFornecedor.has(Number(x.fornecedor))) porFornecedor.set(Number(x.fornecedor), []);
		porFornecedor.get(Number(x.fornecedor)).push({ servico: Number(x.servico), data: dataValida(x.data) || null, unitario: verCusto && numero(x.custo) ? numero(x.custo) : null, origem: 'cadastro' });
	}
	res.json({
		total: linhas.length, custo_bloqueado: !verCusto, aviso_custo: verCusto ? '' : AVISO_CUSTOS.replace('custos dos produtos', 'custos dos serviços'),
		data: linhas.map((l) => ({
			...l, produtos: 0, servicos: Number(l.servicos),
			ultima_compra: l.ultima_compra ? String(l.ultima_compra instanceof Date ? l.ultima_compra.toISOString() : l.ultima_compra).slice(0, 10) : null,
			ultimas_compras: [], ultimos_servicos: porFornecedor.get(Number(l.fornecedor)) || [],
		})),
	});
}

/* ---------- Cadastro (029.02 Novo, 029.03 Alterar) ---------- */

async function nomesPorCodigo(sql, codigos) {
	const lista = [...new Set(codigos.map(Number).filter((c) => c > 0))];
	if (!lista.length) return new Map();
	const linhas = await consultar(sql, { codigos: lista });
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

function descreverItens(itens) {
	return itens.map((i) => `${qtdBr(i.quantidade)} ${i.unidade || ''} ${i.produto} - ${i.nome || i.descricao || ''}${i.data_previsao ? ` (para ${dataBr(i.data_previsao)})` : ''}${i.solicitacao ? ` [solicitação ${i.solicitacao}]` : ''}`.replace(/\s+/g, ' ').trim()).join('; ');
}
const descreverFornecedores = (lista) => lista.map((f) => `${f.fornecedor} - ${f.nome || ''}`.trim()).join('; ');
function descreverServicos(servicos) {
	return (servicos || []).map((i) => `${qtdBr(i.quantidade)} ${i.unidade || ''} serviço ${i.servico} - ${i.nome || i.descricao || ''}${i.data_desejada ? ` (para ${dataBr(i.data_desejada)})` : ''}${(i.solicitacoes || []).length ? ` [solicitações ${i.solicitacoes.map((x) => `S-${x}`).join(', ')}]` : ''}`.replace(/\s+/g, ' ').trim()).join('; ');
}

/** Cotação gravada no formato do log (antes/depois). */
function paraLog(c) {
	const nome = (cod, texto) => (Number(cod) > 0 ? `${cod} - ${String(texto || '').trim()}` : '');
	return {
		empresa: nome(c.filial, c.empresa), comprador: nome(c.comprador_codigo, c.comprador_nome), setor: nome(c.setor_codigo, c.setor_nome),
		centro_custo: nome(c.centro_custo_codigo, c.centro_custo_nome), prazo_resposta: dataHoraBr(c.prazo_resposta), mensagem: c.mensagem_fornecedor || '',
		observacoes: c.observacoes || '', itens: descreverItens(c.itens), servicos: descreverServicos(c.servicos), fornecedores: descreverFornecedores(c.fornecedores),
		itens_sem_cadastro: semCadastroRegras.descreverItens((c.itens_sem_cadastro || []).filter((i) => i.situacao === 'A')),
		situacao: calculo.SITUACOES[c.situacao] || c.situacao,
	};
}

/**
 * Valida o corpo da tela e monta o que será gravado. `atual` = cotação gravada (alteração), para conferir as
 * solicitações já ligadas a ela e os fornecedores com orçamento gerado. Devolve { erros, dados, log }.
 */
async function montarCotacao(req, corpo, atual = null) {
	const erros = [];
	const b = corpo || {};
	const inteiro = (v) => parseInt(v, 10) || 0;
	const d = {
		filial: inteiro(b.filial), comprador: inteiro(b.comprador), setor: inteiro(b.setor), centro_custo: inteiro(b.centro_custo),
		prazo_resposta: dataHoraValida(b.prazo_resposta),
		mensagem: String(b.mensagem_fornecedor ?? '').trim(),
		observacoes: paraLatin1(b.observacoes).trim(),
	};
	if (d.mensagem.length > 2000) erros.push('Mensagem ao fornecedor: até 2.000 caracteres.');
	if (d.observacoes.length > 255) erros.push('Observação interna: até 255 caracteres.');
	if (!b.prazo_resposta) erros.push('Informe o prazo para resposta dos fornecedores.');
	else if (!d.prazo_resposta) erros.push('Prazo para resposta: data e hora inválidas.');
	else {
		const limite = new Date(Date.now() + MAX_DIAS_PRAZO * 86400000).toISOString().slice(0, 10);
		if (d.prazo_resposta.slice(0, 10) > limite) erros.push(`Prazo para resposta: no máximo ${MAX_DIAS_PRAZO} dias a partir de hoje.`);
		const mudou = !atual || (atual.prazo_resposta || '') !== d.prazo_resposta.slice(0, 16);
		if (mudou && d.prazo_resposta < agora().dataHora) erros.push('Prazo para resposta: informe uma data e hora futura.');
	}

	const [empresas, colaboradores, setores, centros] = await Promise.all([
		nomesPorCodigo(`SELECT FILIAL AS codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NOME_REDUZ) AS nome FROM ${P()}_principal.empresas WHERE FILIAL IN (:codigos)`, [d.filial]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, ${nomeColaborador('v')} AS nome FROM ${P()}_publico.cad_vend v WHERE CODIGO IN (:codigos)`, [d.comprador]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, ATIVO AS ativo FROM ${P()}_principal.setores WHERE CODIGO IN (:codigos)`, [d.setor]),
		nomesPorCodigo(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome FROM ${P()}_principal.centro_custo WHERE CODIGO IN (:codigos)`, [d.centro_custo]),
	]);
	if (!d.filial) erros.push('Informe a empresa (os orçamentos gerados ficam nela).');
	else if (!empresas.has(d.filial)) erros.push(`Empresa ${d.filial} não encontrada.`);
	else if (!(await filiais.liberada(req, d.filial))) erros.push(`A empresa ${d.filial} não está liberada para você (Colaboradores > Liberação de filial).`);
	if (!d.comprador) erros.push('Informe o comprador.');
	else if (!colaboradores.has(d.comprador)) erros.push(`Comprador ${d.comprador} não encontrado.`);
	if (!d.setor) erros.push('Informe o setor de estoque que vai receber os produtos.');
	else if (!setores.has(d.setor)) erros.push(`Setor de estoque ${d.setor} não encontrado.`);
	else if (setores.get(d.setor).ativo === 'N' && (!atual || Number(atual.setor_codigo) !== d.setor)) erros.push(`O setor de estoque ${d.setor} - ${setores.get(d.setor).nome} está inativo.`);
	if (d.centro_custo && !centros.has(d.centro_custo)) erros.push(`Centro de custo ${d.centro_custo} não encontrado.`);

	// Produtos
	const param = await regrasOrcamento.parametros(d.filial);
	const brutos = Array.isArray(b.itens) ? b.itens : [];
	// Serviços: sem `servicos` no corpo (tela antiga), os gravados continuam como estão
	const brutosServicos = Array.isArray(b.servicos) ? b.servicos
		: ((atual && atual.servicos) || []).map((x) => ({ ...x, solicitacoes: x.solicitacoes }));
	// Itens sem cadastro: sem `itens_sem_cadastro` no corpo (tela antiga), os abertos gravados continuam como estão
	const brutosSemCadastro = Array.isArray(b.itens_sem_cadastro) ? b.itens_sem_cadastro
		: ((atual && atual.itens_sem_cadastro) || []).filter((i) => i.situacao === 'A');
	if (!brutos.length && !brutosServicos.length && !brutosSemCadastro.length) erros.push('Inclua ao menos um produto ou um serviço.');
	if (brutos.length > LIMITE_ITENS) erros.push(`A cotação pode ter até ${LIMITE_ITENS} produtos.`);
	const codigosProdutos = brutos.map((i) => inteiro(i && i.produto));
	const produtos = await nomesPorCodigo(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS nome, p.GRADE AS grade, p.ATIVO AS ativo,
		(SELECT TRIM(u.SIGLA) FROM ${P()}_publico.unid_prod u WHERE u.PRODUTO = p.CODIGO ORDER BY (u.PADR_ENT = 'S') DESC, u.ITEM LIMIT 1) AS unidade
		FROM ${P()}_publico.cad_prod p WHERE p.CODIGO IN (:codigos)`, codigosProdutos);
	const idsSolic = brutos.map((i) => inteiro(i && i.solicitacao)).filter(Boolean);
	const solics = await nomesPorCodigo(`SELECT CODIGO AS codigo, PRODUTO AS produto, FILIAL AS filial, SITUACAO AS situacao, COALESCE(LIG_ID_COTACAO, 0) AS cotacao
		FROM ${P()}_principal.solic_compra WHERE CODIGO IN (:codigos)`, idsSolic);
	const vistos = new Set();
	const itensAtuais = new Map(((atual && atual.itens) || []).map((i) => [i.produto, i]));
	const itens = brutos.slice(0, LIMITE_ITENS).map((i, n) => {
		const rotulo = `Produto da linha ${n + 1}`;
		const produto = inteiro(i && i.produto);
		const p = produtos.get(produto);
		if (!produto) { erros.push(`${rotulo}: escolha o produto.`); return null; }
		if (!p) { erros.push(`${rotulo}: produto ${produto} não encontrado.`); return null; }
		if (vistos.has(produto)) { erros.push(`O produto ${produto} - ${p.nome} está repetido: deixe uma linha só e some as quantidades.`); return null; }
		vistos.add(produto);
		if (Number(p.grade) > 0) erros.push(`${rotulo}: ${produto} - ${p.nome} tem grade; cote este produto pelo MaestriaTech desktop.`);
		if (param.bloquear_inativo && p.ativo === 'N' && !itensAtuais.has(produto)) erros.push(`${rotulo}: o produto ${produto} - ${p.nome} está inativo.`);
		const quantidade = Number(String(i.quantidade ?? '').replace(',', '.'));
		if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > 999999999) erros.push(`${rotulo}: a quantidade de ${produto} - ${p.nome} deve ser maior que zero.`);
		const previsao = dataValida(i.data_previsao);
		if (i.data_previsao && !previsao) erros.push(`${rotulo}: data desejada inválida.`);
		let solicitacao = inteiro(i.solicitacao);
		if (solicitacao) {
			const s = solics.get(solicitacao);
			const minha = atual && Number(s && s.cotacao) === Number(atual.codigo);
			if (!s) erros.push(`${rotulo}: solicitação de compra ${solicitacao} não encontrada.`);
			else if (Number(s.produto) !== produto) erros.push(`${rotulo}: a solicitação ${solicitacao} é de outro produto.`);
			else if (!minha && s.situacao !== 'W') erros.push(`${rotulo}: a solicitação ${solicitacao} não está mais aguardando (já foi atendida ou rejeitada).`);
			else if (!minha && Number(s.cotacao) > 0) erros.push(`${rotulo}: a solicitação ${solicitacao} já está na cotação ${s.cotacao}.`);
			else if (Number(s.filial) > 0 && d.filial && Number(s.filial) !== d.filial) erros.push(`${rotulo}: a solicitação ${solicitacao} é da empresa ${s.filial}.`);
			if (!s) solicitacao = 0;
		}
		return { produto, nome: p.nome, unidade: p.unidade || 'UND', quantidade: Math.round((quantidade || 0) * 1e6) / 1e6, data_previsao: previsao, solicitacao };
	}).filter(Boolean);

	const servicos = await validarServicosCotacao(brutosServicos, { filial: d.filial, atual, erros });
	const itensSemCadastro = await semCadastro.validar(brutosSemCadastro, { filial: d.filial, atual, erros });

	// Fornecedores
	const brutosF = Array.isArray(b.fornecedores) ? b.fornecedores : [];
	if (brutosF.length > LIMITE_FORNECEDORES) erros.push(`A cotação pode ter até ${LIMITE_FORNECEDORES} fornecedores.`);
	const codigosF = brutosF.map((f) => inteiro(f && (f.fornecedor ?? f)));
	const cadastro = await nomesPorCodigo(`SELECT CODIGO AS codigo, ${SQL_NOME_FORNECEDOR('f')} AS nome, ATIVO AS ativo FROM ${P()}_publico.cad_forn f WHERE CODIGO IN (:codigos)`, codigosF);
	const atuaisF = new Map(((atual && atual.fornecedores) || []).map((f) => [f.fornecedor, f]));
	const vistosF = new Set();
	const fornecedores = [];
	for (const [n, cod] of codigosF.slice(0, LIMITE_FORNECEDORES).entries()) {
		const f = cadastro.get(cod);
		if (!cod) { erros.push(`Fornecedor da linha ${n + 1}: escolha o fornecedor.`); continue; }
		if (!f) { erros.push(`Fornecedor ${cod} não encontrado.`); continue; }
		if (vistosF.has(cod)) continue;
		vistosF.add(cod);
		if (f.ativo === 'N' && !atuaisF.has(cod)) erros.push(`O fornecedor ${cod} - ${f.nome} está inativo.`);
		if (!atuaisF.has(cod) && !(await fornecedorColaborador.liberado(req, cod))) erros.push(`${fornecedorColaborador.MENSAGEM} (${cod} - ${f.nome})`);
		fornecedores.push({ fornecedor: cod, nome: f.nome });
	}
	// Fornecedor com orçamento gerado não sai da cotação
	for (const f of (atual && atual.fornecedores) || []) {
		if (f.orcamento > 0 && !vistosF.has(f.fornecedor)) erros.push(`O fornecedor ${f.fornecedor} - ${f.nome} já tem o orçamento ${f.orcamento} gerado por esta cotação e não pode sair dela.`);
	}

	const nome = (mapa, codigo) => (codigo && mapa.has(codigo) ? `${codigo} - ${String(mapa.get(codigo).nome || '').trim()}` : '');
	const log = {
		empresa: nome(empresas, d.filial), comprador: nome(colaboradores, d.comprador), setor: nome(setores, d.setor), centro_custo: nome(centros, d.centro_custo),
		prazo_resposta: dataHoraBr(d.prazo_resposta), mensagem: d.mensagem, observacoes: d.observacoes, itens: descreverItens(itens),
		servicos: descreverServicos(servicos), fornecedores: descreverFornecedores(fornecedores), situacao: calculo.SITUACOES[(atual && atual.situacao) || 'EA'],
		itens_sem_cadastro: semCadastroRegras.descreverItens(itensSemCadastro),
	};
	return { erros, dados: { ...d, itens, servicos, fornecedores, itens_sem_cadastro: itensSemCadastro }, log };
}

/**
 * Serviços da cotação: { servico, quantidade, unidade, escopo, local_execucao, data_desejada, solicitacoes: [códigos de
 * solic_servico] }. Um serviço por cotação (como o desktop); quantidade com 2 casas (vai para ser_comp); as solicitações
 * precisam ser do mesmo serviço, aguardando, da mesma empresa e livres (ou já desta cotação).
 */
async function validarServicosCotacao(brutos, { filial, atual, erros }) {
	const inteiro = (v) => parseInt(v, 10) || 0;
	if (brutos.length > LIMITE_ITENS) erros.push(`A cotação pode ter até ${LIMITE_ITENS} serviços.`);
	const cadastro = await nomesPorCodigo(`SELECT CODIGO AS codigo, TRIM(APLICACAO) AS nome, ATIVO AS ativo FROM ${P()}_publico.cad_serv WHERE CODIGO IN (:codigos)`,
		brutos.map((i) => inteiro(i && i.servico)));
	const idsSolic = brutos.flatMap((i) => (Array.isArray(i && i.solicitacoes) ? i.solicitacoes : [])).map(inteiro).filter(Boolean);
	const solics = await nomesPorCodigo(`SELECT ss.CODIGO AS codigo, ss.SERVICO AS servico, ss.FILIAL AS filial, ss.SITUACAO AS situacao, ss.LIG_ID_COTACAO AS cotacao,
		IF(${require('./solicitacao_servico').SQL_EM_COTACAO('ss')}, 1, 0) AS em_cotacao
		FROM ${P()}_principal.solic_servico ss WHERE ss.CODIGO IN (:codigos)`, idsSolic);
	const atuais = new Map(((atual && atual.servicos) || []).map((x) => [x.servico, x]));
	const vistos = new Set();
	const usadas = new Set();
	return brutos.slice(0, LIMITE_ITENS).map((i, n) => {
		const rotulo = `Serviço da linha ${n + 1}`;
		const servico = inteiro(i && i.servico);
		const sv = cadastro.get(servico);
		if (!servico) { erros.push(`${rotulo}: escolha o serviço.`); return null; }
		if (!sv) { erros.push(`${rotulo}: serviço ${servico} não encontrado.`); return null; }
		if (vistos.has(servico)) { erros.push(`O serviço ${servico} - ${sv.nome} está repetido: a cotação tem uma linha por serviço (some as quantidades e junte os escopos).`); return null; }
		vistos.add(servico);
		if (sv.ativo === 'N' && !atuais.has(servico)) erros.push(`${rotulo}: o serviço ${servico} - ${sv.nome} está inativo.`);
		const quantidade = Number(String(i.quantidade ?? '').replace(',', '.'));
		if (!Number.isFinite(quantidade) || quantidade <= 0 || quantidade > 99999999.99) erros.push(`${rotulo}: a quantidade de ${servico} - ${sv.nome} deve ser maior que zero.`);
		else if (Math.abs(quantidade * 100 - Math.round(quantidade * 100)) > 1e-6) erros.push(`${rotulo}: a quantidade de serviço aceita até 2 casas decimais.`);
		const unidade = String(i.unidade ?? '').trim();
		if (unidade.length > 10) erros.push(`${rotulo}: unidade com até 10 caracteres.`);
		const escopo = String(i.escopo ?? '').replace(/\r\n/g, '\n').trim();
		if (escopo.length > 20000) erros.push(`${rotulo}: escopo com até 20.000 caracteres.`);
		const local = String(i.local_execucao ?? '').trim();
		if (local.length > 255) erros.push(`${rotulo}: local de execução com até 255 caracteres.`);
		const dataDesejada = dataValida(i.data_desejada);
		if (i.data_desejada && !dataDesejada) erros.push(`${rotulo}: data desejada inválida.`);
		const solicitacoes = [...new Set((Array.isArray(i.solicitacoes) ? i.solicitacoes : []).map(inteiro).filter(Boolean))];
		for (const id of solicitacoes) {
			const so = solics.get(id);
			const minha = atual && Number(so && so.cotacao) === Number(atual.codigo);
			if (usadas.has(id)) { erros.push(`${rotulo}: a solicitação S-${id} está em mais de uma linha.`); continue; }
			usadas.add(id);
			if (!so) erros.push(`${rotulo}: solicitação de serviço S-${id} não encontrada.`);
			else if (!Number(so.servico)) erros.push(`${rotulo}: a solicitação S-${id} ainda não foi associada ao cadastro de serviços.`);
			else if (Number(so.servico) !== servico) erros.push(`${rotulo}: a solicitação S-${id} é de outro serviço.`);
			else if (!minha && so.situacao !== 'W') erros.push(`${rotulo}: a solicitação S-${id} não está mais aguardando (já foi atendida ou rejeitada).`);
			else if (!minha && Number(so.em_cotacao)) erros.push(`${rotulo}: a solicitação S-${id} já está na cotação ${so.cotacao}.`);
			else if (Number(so.filial) > 0 && filial && Number(so.filial) !== filial) erros.push(`${rotulo}: a solicitação S-${id} é da empresa ${so.filial}.`);
		}
		return {
			servico, nome: sv.nome, quantidade: Math.round((quantidade || 0) * 100) / 100, unidade: unidade.slice(0, 10), escopo,
			local_execucao: local.slice(0, 255), data_desejada: dataDesejada, solicitacoes: solicitacoes.filter((id) => solics.has(id)),
		};
	}).filter(Boolean);
}

/**
 * Grava itens, fornecedores, valores (valor_cota) e o complemento da cotação, mantendo os preços e as respostas dos
 * pares produto × fornecedor que continuam. Ligações com as solicitações de compra como o desktop (LIG_ID_SOLICITACAO
 * no item e LIG_ID_COTACAO na solicitação).
 */
async function gravarEstrutura(codigo, d, usuario, transaction, { nova }) {
	const p = `${P()}_principal`;
	const produtos = d.itens.map((i) => i.produto);
	const fornecedores = d.fornecedores.map((f) => f.fornecedor);
	const lista = (l) => (l.length ? l : [0]);

	// Complemento (prazo e mensagem)
	await executar(`INSERT INTO ${p}.cotacao_complemento (COTACAO, PRAZO_RESPOSTA, MENSAGEM_FORNECEDOR, CRIADO_POR, CRIADO_EM, ALTERADO_POR, ALTERADO_EM, ORIGEM_COTACAO)
		VALUES (:codigo, :prazo, :mensagem, :criadoPor, :criadoEm, :usuario, :agora, :origem)
		ON DUPLICATE KEY UPDATE PRAZO_RESPOSTA = VALUES(PRAZO_RESPOSTA), MENSAGEM_FORNECEDOR = VALUES(MENSAGEM_FORNECEDOR), ALTERADO_POR = VALUES(ALTERADO_POR), ALTERADO_EM = VALUES(ALTERADO_EM)`,
	{ codigo, prazo: d.prazo_resposta, mensagem: d.mensagem, criadoPor: nova ? usuario : 0, criadoEm: nova ? agora().dataHora : null, usuario, agora: agora().dataHora, origem: d.origem || 0 }, transaction);

	// Produtos: regravados na ordem da tela (nada referencia pro_cota.CODIGO)
	await executar(`DELETE FROM ${p}.pro_cota WHERE COTACAO = :codigo`, { codigo }, transaction);
	let sequencia = 0;
	for (const i of d.itens) {
		await executar(`INSERT INTO ${p}.pro_cota (COTACAO, PRODUTO, SEQUENCIA, QUANTIDADE, DATA_PREVISAO, LIG_ID_SOLICITACAO, PERC_ICMS)
			VALUES (:codigo, :produto, :sequencia, :quantidade, :previsao, :solicitacao, 0)`,
		{ codigo, produto: i.produto, sequencia: ++sequencia, quantidade: i.quantidade, previsao: i.data_previsao ? dataBr(i.data_previsao) : '', solicitacao: i.solicitacao || 0 }, transaction);
	}
	// Solicitações: solta as que saíram (só as que ainda aguardam) e liga as da tela
	await executar(`UPDATE ${p}.solic_compra SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO = :codigo AND SITUACAO = 'W'`, { codigo }, transaction);
	const ligadas = d.itens.filter((i) => i.solicitacao).map((i) => i.solicitacao);
	if (ligadas.length) await executar(`UPDATE ${p}.solic_compra SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN (:ligadas)`, { codigo, ligadas }, transaction);
	// Item que veio de um sem cadastro com várias solicitações juntadas: as solic_compra criadas no cadastro continuam ligadas
	await semCadastro.religarConvertidas(codigo, produtos, transaction);
	// Itens sem cadastro (tabelas só da web); devolve as solicitações de serviço sem cadastro juntadas, ligadas abaixo
	const ligadasServicoSemCadastro = await semCadastro.gravar(codigo, d.itens_sem_cadastro, d.fornecedores, usuario, transaction);

	// Serviços: ser_cota regravada na ordem da tela, como o desktop (a ligação web é COTACAO + SERVICO, nunca ser_cota.CODIGO);
	// o escopo e as solicitações juntadas ficam em cotacao_servico_complemento
	const servicos = (d.servicos || []).map((x) => x.servico);
	await executar(`DELETE FROM ${p}.ser_cota WHERE COTACAO = :codigo`, { codigo }, transaction);
	let seqServico = 0;
	for (const sv of d.servicos || []) {
		await executar(`INSERT INTO ${p}.ser_cota (COTACAO, SERVICO, SEQUENCIA, QUANTIDADE) VALUES (:codigo, :servico, :sequencia, :quantidade)`,
			{ codigo, servico: sv.servico, sequencia: ++seqServico, quantidade: sv.quantidade }, transaction);
		await executar(`INSERT INTO ${p}.cotacao_servico_complemento (COTACAO, SERVICO, ESCOPO, UNIDADE, LOCAL_EXECUCAO, DATA_DESEJADA, SOLICITACOES)
			VALUES (:codigo, :servico, :escopo, :unidade, :local, :data, :solicitacoes)
			ON DUPLICATE KEY UPDATE ESCOPO = VALUES(ESCOPO), UNIDADE = VALUES(UNIDADE), LOCAL_EXECUCAO = VALUES(LOCAL_EXECUCAO), DATA_DESEJADA = VALUES(DATA_DESEJADA),
				SOLICITACOES = VALUES(SOLICITACOES)`, {
			codigo, servico: sv.servico, escopo: sv.escopo || '', unidade: sv.unidade || '', local: sv.local_execucao || '', data: sv.data_desejada || null,
			solicitacoes: (sv.solicitacoes || []).join(',').slice(0, 500),
		}, transaction);
	}
	await executar(`DELETE FROM ${p}.cotacao_servico_complemento WHERE COTACAO = :codigo AND SERVICO NOT IN (:servicos)`, { codigo, servicos: lista(servicos) }, transaction);
	await executar(`UPDATE ${p}.solic_servico SET LIG_ID_COTACAO = 0 WHERE LIG_ID_COTACAO = :codigo AND SITUACAO = 'W'`, { codigo }, transaction);
	const ligadasServico = [...(d.servicos || []).flatMap((x) => x.solicitacoes || []), ...(ligadasServicoSemCadastro || [])];
	if (ligadasServico.length) await executar(`UPDATE ${p}.solic_servico SET LIG_ID_COTACAO = :codigo WHERE CODIGO IN (:ligadas)`, { codigo, ligadas: ligadasServico }, transaction);

	// Fornecedores que saíram: leva valores, respostas e acessos ao link
	const saiu = `COTACAO = :codigo AND FORNECEDOR NOT IN (:fornecedores)`;
	const rf = { codigo, fornecedores: lista(fornecedores) };
	await executar(`DELETE a FROM ${p}.cotacao_link_acesso a JOIN ${p}.cotacao_fornecedor_resposta r ON r.ID = a.RESPOSTA_ID
		WHERE r.COTACAO = :codigo AND r.FORNECEDOR NOT IN (:fornecedores)`, rf, transaction);
	for (const t of ['cotacao_fornecedor_resposta', 'cotacao_resposta_item', 'valor_cota', 'for_cota']) await executar(`DELETE FROM ${p}.${t} WHERE ${saiu}`, rf, transaction);
	// Produtos que saíram: leva os valores e as respostas do item
	const rp = { codigo, produtos: lista(produtos) };
	await executar(`DELETE FROM ${p}.valor_cota WHERE COTACAO = :codigo AND PROD_SERV = 'P' AND COD_PROD_SERV NOT IN (:produtos)`, rp, transaction);
	await executar(`DELETE FROM ${p}.cotacao_resposta_item WHERE COTACAO = :codigo AND PROD_SERV = 'P' AND COD_PROD_SERV NOT IN (:produtos)`, rp, transaction);
	const rs = { codigo, servicos: lista(servicos) };
	await executar(`DELETE FROM ${p}.valor_cota WHERE COTACAO = :codigo AND PROD_SERV = 'S' AND COD_PROD_SERV NOT IN (:servicos)`, rs, transaction);
	await executar(`DELETE FROM ${p}.cotacao_resposta_item WHERE COTACAO = :codigo AND PROD_SERV = 'S' AND COD_PROD_SERV NOT IN (:servicos)`, rs, transaction);

	// Fornecedores na ordem da tela; valor_cota para cada produto × fornecedor (preço zerado = ainda não cotado)
	for (const [n, f] of d.fornecedores.entries()) {
		await executar(`INSERT INTO ${p}.for_cota (COTACAO, FORNECEDOR, SEQUENCIA, ORCAMENTO, TOTAL, PERC_ICMS) VALUES (:codigo, :fornecedor, :seq, 0, 0, 0)
			ON DUPLICATE KEY UPDATE SEQUENCIA = VALUES(SEQUENCIA)`, { codigo, fornecedor: f.fornecedor, seq: n + 1 }, transaction);
		for (const produto of produtos) {
			await executar(`INSERT INTO ${p}.valor_cota (COTACAO, PROD_SERV, COD_PROD_SERV, FORNECEDOR, SEQ_FORN, VALOR, DESCONTO, MARCADO)
				VALUES (:codigo, 'P', :produto, :fornecedor, :seq, 0, 0, 'N') ON DUPLICATE KEY UPDATE SEQ_FORN = VALUES(SEQ_FORN)`,
			{ codigo, produto, fornecedor: f.fornecedor, seq: n + 1 }, transaction);
		}
		// Serviço × fornecedor (PROD_SERV 'S', como CadCotacao.pas linha 1406); preço zerado = ainda não cotado
		for (const servico of servicos) {
			await executar(`INSERT INTO ${p}.valor_cota (COTACAO, PROD_SERV, COD_PROD_SERV, FORNECEDOR, SEQ_FORN, VALOR, DESCONTO, MARCADO)
				VALUES (:codigo, 'S', :servico, :fornecedor, :seq, 0, 0, 'N') ON DUPLICATE KEY UPDATE SEQ_FORN = VALUES(SEQ_FORN)`,
			{ codigo, servico, fornecedor: f.fornecedor, seq: n + 1 }, transaction);
		}
	}
}

function responderErros(res, erros, titulo = 'Revise a cotação') {
	const esc = (e) => String(e).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
	return res.status(422).json({ message: `${titulo}:<ul class="text-left mb-0">${erros.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`, erros });
}

/** POST /cotacoes_compra — nova cotação em aberto (029.02). */
async function criar(req, res) {
	try {
		if (!(await exigir(req, res, 'novo', 'incluir cotações de compra'))) return;
		const { erros, dados, log } = await montarCotacao(req, req.body);
		if (erros.length) return responderErros(res, erros);
		const usuario = Number(req.userId) || 0;
		const codigo = await db_principal.transaction(async (transaction) => {
			const [id] = await db_principal.query(`INSERT INTO ${P()}_principal.cad_cota (DATA_CADASTRO, COMPRADOR, CENTRO_CUSTO, FILIAL, SETOR, OBSERVACOES, SITUACAO)
				VALUES (:data, :comprador, :centro, :filial, :setor, :observacoes, 'EA')`,
			{ replacements: { data: agora().data, comprador: dados.comprador, centro: dados.centro_custo, filial: dados.filial, setor: dados.setor, observacoes: dados.observacoes }, transaction, type: QueryTypes.INSERT });
			await gravarEstrutura(id, dados, usuario, transaction, { nova: true });
			return id;
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: log });
		res.status(201).json({ message: `Cotação de compra ${codigo} incluída.`, codigo });
	} catch (erro) {
		console.error('Erro ao incluir cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao incluir a cotação de compra. Nada foi gravado.' });
	}
}

/** PUT /cotacoes_compra/:id — altera uma cotação em aberto (029.03), mantendo preços e respostas dos pares que continuam. */
async function alterar(req, res) {
	try {
		if (!(await exigir(req, res, 'alterar', 'alterar cotações de compra'))) return;
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const visivel = await visibilidade(req, 'c');
		const atual = await carregar(codigo, { visivel });
		if (!atual) return res.status(404).json({ message: 'Cotação de compra não encontrada.' });
		if (atual.situacao !== 'EA') return res.status(409).json({ message: `A cotação ${codigo} não está em aberto (${atual.situacao_nome}) e não pode ser alterada. Use "Reabrir" antes.` });
		const { erros, dados, log } = await montarCotacao(req, req.body, atual);
		if (erros.length) return responderErros(res, erros);
		const usuario = Number(req.userId) || 0;
		const resultado = await db_principal.transaction(async (transaction) => {
			const [trava] = await consultar(`SELECT SITUACAO s FROM ${P()}_principal.cad_cota WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (!trava || trava.s !== 'EA') return { status: 409, message: `A cotação ${codigo} não está mais em aberto.` };
			await executar(`UPDATE ${P()}_principal.cad_cota SET COMPRADOR = :comprador, CENTRO_CUSTO = :centro, FILIAL = :filial, SETOR = :setor, OBSERVACOES = :observacoes
				WHERE CODIGO = :codigo`, { codigo, comprador: dados.comprador, centro: dados.centro_custo, filial: dados.filial, setor: dados.setor, observacoes: dados.observacoes }, transaction);
			await gravarEstrutura(codigo, dados, usuario, transaction, { nova: false });
			return { status: 200 };
		});
		if (resultado.status !== 200) return res.status(resultado.status).json({ message: resultado.message });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: paraLog(atual), depois: log });
		res.json({ message: `Cotação de compra ${codigo} alterada.`, codigo });
	} catch (erro) {
		console.error('Erro ao alterar cotação de compra:', erro);
		res.status(500).json({ message: 'Erro ao alterar a cotação de compra. Nada foi gravado.' });
	}
}

module.exports = {
	index, read, padroes, solicitacoes, sugestaoFornecedores, criar, alterar,
	filtros: (req, res) => filtrosCotacao.catalogo(req, res),
	// Usados por cotacao_compra_acoes.js
	interno: {
		PERMISSAO, LOG, exigir, semPermissao, visibilidade, carregar, regrasDaEmpresa, permissoesDoUsuario, paraLog, gravarEstrutura,
		responderErros, agora, dataBr, dataHoraBr, moedaBr, qtdBr, paraLatin1, consultar, executar, numero, SQL_NOME_FORNECEDOR,
		unitarioLiquido, ultimasCompras, descreverServicos,
	},
};
