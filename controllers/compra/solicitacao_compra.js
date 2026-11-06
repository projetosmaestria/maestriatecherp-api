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

/* ---------- Listagem ---------- */

const ORDENACOES = {
	codigo: 's.CODIGO', data: 's.DATA', produto: 'p.DESCRICAO', produto_codigo: 's.PRODUTO', quantidade: 's.QUANTIDADE',
	solicitante: 'solicitante_nome', data_expec_receb: 's.DATA_EXPEC_RECEB', empresa: 's.FILIAL', cotacao: 'cotacao',
	situacao: 's.SITUACAO', geracao: 's.GERACAO',
};

function ordenacao(param, catalogo = {}, colunas = []) {
	try {
		const [o] = JSON.parse(param || '[]');
		const campo = o && (ORDENACOES[o.campo] || colunasGrid.ordemDa(catalogo, colunas, o.campo));
		const dir = o && String(o.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (campo) return `${campo} ${dir}, s.CODIGO ${dir}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return 's.CODIGO DESC';
}

const JUNCOES = () => `
	LEFT JOIN ${P()}_publico.cad_prod p ON p.CODIGO = s.PRODUTO
	LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = s.SOLICITANTE AND s.SOLICITANTE > 0`;

/** Campos de uma solicitação (listagem, leitura e prévia). */
const CAMPOS = () => `
	s.CODIGO AS codigo, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS data, s.FILIAL AS filial, ${nomeEmpresa('e')} AS empresa,
	s.SOLICITANTE AS solicitante, ${nomeColaborador('v')} AS solicitante_nome,
	s.PRODUTO AS produto, TRIM(p.DESCRICAO) AS descricao, NULLIF(TRIM(p.NUM_ORIGINAL), '') AS referencia,
	NULLIF(TRIM(p.NUM_FABRICANTE), '') AS num_fabricante, p.ATIVO AS produto_ativo, ${SQL_UNIDADE('s.PRODUTO')} AS unidade,
	s.QUANTIDADE AS quantidade, IF(s.DATA_EXPEC_RECEB > '1900-01-01', DATE_FORMAT(s.DATA_EXPEC_RECEB, '%Y-%m-%d'), NULL) AS data_expec_receb,
	TRIM(CONVERT(s.OBSERVACAO USING latin1)) AS observacao, s.SITUACAO AS situacao, s.GERACAO AS geracao,
	NULLIF(TRIM(s.MOTIVO_REJEICAO), '') AS motivo_rejeicao, COALESCE(s.LIG_ID_COTACAO, 0) AS cotacao_ligada,
	COALESCE(${filtrosSolicitacao.SQL.cotacaoItem()}, 0) AS cotacao_item,
	(SELECT c.SITUACAO FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = COALESCE(NULLIF(s.LIG_ID_COTACAO, 0), ${filtrosSolicitacao.SQL.cotacaoItem()})) AS cotacao_situacao`;

/** Linha do banco -> objeto da API. */
function formatar(l) {
	const cotacao = Number(l.cotacao_ligada) || Number(l.cotacao_item) || 0;
	return {
		...l,
		quantidade: numero(l.quantidade),
		cotacao: cotacao || null,
		cotacao_ligada: undefined,
		cotacao_item: undefined,
		em_cotacao: regras.emCotacao({ cotacao: l.cotacao_ligada, cotacao_item: l.cotacao_item }),
		situacao_nome: regras.SITUACOES[l.situacao] || l.situacao,
		geracao_nome: regras.GERACOES[l.geracao] || l.geracao,
		unidade: l.unidade || 'UND',
		data_vencida: !!(l.situacao === 'W' && l.data_expec_receb && l.data_expec_receb < hoje()),
	};
}

/**
 * GET /solicitacoes_compra?situacao=W&filial=&solicitante=&produto=&em_cotacao=S|N&data_inicio=&data_fim=&texto=
 * &avancado=&colunas=&somente_total=1&ordem=&offset=&limit= — `situacao` aceita lista (W,A) ou "todas" (padrão: W);
 * limit=-1 = todas (até 50.000, para a exportação).
 */
async function index(req, res) {
	try {
		if (!(await exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const filtros = [`(1 = 1${await visibilidade(req)})`];
		const valores = {};
		const situacao = String(req.query.situacao || 'W');
		if (situacao.toLowerCase() !== 'todas') {
			const pedidas = situacao.toUpperCase().split(',').map((s) => s.trim()).filter((s) => regras.SITUACOES[s]);
			filtros.push('s.SITUACAO IN (:situacoes)');
			valores.situacoes = pedidas.length ? pedidas : ['W'];
		}
		for (const [param, coluna] of [['filial', 's.FILIAL'], ['solicitante', 's.SOLICITANTE'], ['produto', 's.PRODUTO']]) {
			const v = parseInt(req.query[param], 10);
			if (v > 0) { filtros.push(`${coluna} = :${param}`); valores[param] = v; }
		}
		if (req.query.em_cotacao === 'S') filtros.push(filtrosSolicitacao.SQL.emCotacao());
		if (req.query.em_cotacao === 'N') filtros.push(`NOT ${filtrosSolicitacao.SQL.emCotacao()}`);
		if (regras.dataValida(req.query.data_inicio)) { filtros.push('s.DATA >= :dataInicio'); valores.dataInicio = req.query.data_inicio; }
		if (regras.dataValida(req.query.data_fim)) { filtros.push('s.DATA <= :dataFim'); valores.dataFim = req.query.data_fim; }
		const texto = String(req.query.texto || '').trim();
		if (texto) {
			valores.texto = `%${texto}%`;
			const porCodigo = /^\d+$/.test(texto) ? ' OR s.CODIGO = :codigoTexto OR s.PRODUTO = :codigoTexto OR s.LIG_ID_COTACAO = :codigoTexto' : '';
			if (porCodigo) valores.codigoTexto = Number(texto);
			filtros.push(`(p.DESCRICAO LIKE :texto OR p.NUM_ORIGINAL LIKE :texto OR p.NUM_FABRICANTE LIKE :texto OR v.NOME LIKE :texto OR v.APELIDO LIKE :texto
				OR CONVERT(s.OBSERVACAO USING latin1) LIKE :texto${porCodigo})`);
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

		const [{ total }] = await consultar(`SELECT COUNT(*) AS total FROM ${P()}_principal.solic_compra s ${JUNCOES()} WHERE ${onde}`, valores);
		if (req.query.somente_total === '1') return res.json({ total: Number(total) });
		const linhas = await consultar(`
			SELECT ${CAMPOS()} ${colunasGrid.selectExtra(catalogoColunas, colunas)}
			  FROM ${P()}_principal.solic_compra s ${JUNCOES()}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = s.FILIAL
			 WHERE ${onde}
			 ORDER BY ${ordenacao(req.query.ordem, catalogoColunas, colunas)}
			 LIMIT :limit OFFSET :offset`, { ...valores, limit, offset });

		res.json({ total: Number(total), data: linhas.map(formatar), permissoes: await permissoesDoUsuario(req) });
	} catch (erro) {
		console.error('Erro ao listar solicitações de compra:', erro);
		res.status(500).json({ message: 'Erro ao listar as solicitações de compra.' });
	}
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
		const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de compra não encontrada.' });
		const [permissoes, decimais] = await Promise.all([permissoesDoUsuario(req), decimaisDaEmpresa(s.filial)]);
		res.json({
			...s,
			bloqueio_alteracao: regras.bloqueioAlteracao({ ...s, cotacao: s.cotacao }) || null,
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
		if (!(await exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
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
		if (!(await exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const produtos = String(req.query.produtos || '').split(',').map((p) => regras.inteiro(p)).filter(Boolean).slice(0, 200);
		if (!produtos.length) return res.json({ data: [] });
		const excluir = regras.inteiro(req.query.excluir);
		const linhas = await consultar(`
			SELECT s.CODIGO AS codigo, s.PRODUTO AS produto, TRIM(p.DESCRICAO) AS descricao, s.FILIAL AS filial, ${nomeEmpresa('e')} AS empresa,
			       s.QUANTIDADE AS quantidade, ${SQL_UNIDADE('s.PRODUTO')} AS unidade, DATE_FORMAT(s.DATA, '%Y-%m-%d') AS data,
			       ${nomeColaborador('v')} AS solicitante_nome, COALESCE(s.LIG_ID_COTACAO, 0) AS cotacao
			  FROM ${P()}_principal.solic_compra s ${JUNCOES()}
			  LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = s.FILIAL
			 WHERE s.SITUACAO = 'W' AND s.PRODUTO IN (:produtos) AND s.CODIGO <> :excluir${await visibilidade(req)}
			 ORDER BY s.PRODUTO, s.CODIGO LIMIT 500`, { produtos, excluir });
		res.json({ data: linhas.map((l) => ({ ...l, quantidade: numero(l.quantidade), cotacao: Number(l.cotacao) || null })) });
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
async function validarCabecalho(req, corpo, { solicitanteAtual = 0 } = {}) {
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
	return { erros, filial, solicitante, empresa, colaborador, semPermissaoOutro };
}

/**
 * POST /solicitacoes_compra — { filial, solicitante, itens: [{ produto, quantidade, data_expec_receb, observacao }] }:
 * cada item vira uma solicitação aguardando (GERACAO M), com a data de hoje. Tudo ou nada (422 com a lista).
 */
async function criar(req, res) {
	try {
		if (!(await exigir(req, res, 'novo', 'incluir solicitações de compra'))) return;
		const corpo = req.body || {};
		const cab = await validarCabecalho(req, corpo);
		if (cab.semPermissaoOutro) return res.status(403).json({ message: mensagemPermissao('fazer solicitações de compra em nome de outro colaborador', PERMISSAO.outro) });
		const brutos = Array.isArray(corpo.itens) ? corpo.itens : [];
		const erros = [...cab.erros];
		if (!brutos.length) erros.push('Inclua pelo menos um produto.');
		if (brutos.length > regras.LIMITE_ITENS) erros.push(`No máximo ${regras.LIMITE_ITENS} produtos por vez.`);
		erros.push(...regras.repetidos(brutos));
		const produtos = await produtosPorCodigo(brutos.map((b) => regras.inteiro(b && b.produto)));
		const itens = brutos.slice(0, regras.LIMITE_ITENS).map((b, n) => {
			const r = regras.validarItem(b, produtos.get(regras.inteiro(b && b.produto)) || null, { rotulo: brutos.length > 1 ? `Produto ${n + 1}` : 'Produto', hoje: hoje() });
			erros.push(...r.erros);
			return r.item;
		});
		if (erros.length) return res.status(422).json({ message: 'Revise os dados da solicitação.', erros });

		const data = hoje();
		const criadas = [];
		await db_principal.transaction(async (transaction) => {
			for (const i of itens) {
				const [id] = await inserir(`INSERT INTO ${P()}_principal.solic_compra
					(DATA, FILIAL, SOLICITANTE, PRODUTO, QUANTIDADE, OBSERVACAO, SITUACAO, GERACAO, DATA_EXPEC_RECEB, LIG_ID_COTACAO)
					VALUES (:data, :filial, :solicitante, :produto, :quantidade, CONVERT(:observacao USING latin1), 'W', 'M', :dataEsperada, 0)`,
				{ data, filial: cab.filial, solicitante: cab.solicitante, produto: i.produto, quantidade: i.quantidade, observacao: paraLatin1(i.observacao), dataEsperada: i.data_expec_receb }, transaction);
				criadas.push({ ...i, codigo: Number(id) });
			}
		});
		for (const c of criadas) {
			const p = produtos.get(c.produto) || {};
			await auditoria.registrar(req, {
				...LOG, registroId: c.codigo, acao: 'I',
				depois: regras.paraLog({ ...c, filial: cab.filial, empresa: cab.empresa.nome, solicitante: cab.solicitante, solicitante_nome: cab.colaborador.nome, descricao: p.descricao, situacao: 'W' }),
			});
		}
		res.status(201).json({
			message: criadas.length === 1 ? `Solicitação de compra ${criadas[0].codigo} incluída.` : `${criadas.length} solicitações de compra incluídas.`,
			codigos: criadas.map((c) => c.codigo),
			codigo: criadas[0].codigo,
		});
	} catch (erro) {
		console.error('Erro ao incluir solicitação de compra:', erro);
		res.status(500).json({ message: 'Erro ao incluir a solicitação de compra. Nada foi gravado.' });
	}
}

/**
 * PUT /solicitacoes_compra/:id — { filial, solicitante, produto, quantidade, data_expec_receb, observacao }.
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
		const cab = await validarCabecalho(req, corpo, { solicitanteAtual: Number(antes.solicitante) || 0 });
		if (cab.semPermissaoOutro) return res.status(403).json({ message: mensagemPermissao('fazer solicitações de compra em nome de outro colaborador', PERMISSAO.outro) });
		const produtos = await produtosPorCodigo([regras.inteiro(corpo.produto)]);
		const produto = produtos.get(regras.inteiro(corpo.produto)) || null;
		// Produto inativo que já estava na solicitação continua aceito
		const r = regras.validarItem(corpo, produto && Number(produto.codigo) === Number(antes.produto) ? { ...produto, ativo: 'S' } : produto, { hoje: hoje() });
		const erros = [...cab.erros, ...r.erros];
		// Data esperada que já estava gravada (mesmo passada) pode continuar
		const idxData = erros.indexOf('Produto: a data esperada não pode ser anterior a hoje.');
		if (idxData >= 0 && r.item.data_expec_receb === antes.data_expec_receb) erros.splice(idxData, 1);
		if (erros.length) return res.status(422).json({ message: 'Revise os dados da solicitação.', erros });

		const i = r.item;
		let mudou = true;
		await db_principal.transaction(async (transaction) => {
			const [atual] = await consultar(`SELECT SITUACAO s, COALESCE(LIG_ID_COTACAO, 0) c FROM ${P()}_principal.solic_compra WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (!atual || atual.s !== 'W' || Number(atual.c) > 0) throw Object.assign(new Error('mudou'), { status: 409 });
			await executar(`UPDATE ${P()}_principal.solic_compra SET FILIAL = :filial, SOLICITANTE = :solicitante, PRODUTO = :produto, QUANTIDADE = :quantidade,
				OBSERVACAO = CONVERT(:observacao USING latin1), DATA_EXPEC_RECEB = :dataEsperada, GERACAO = 'M' WHERE CODIGO = :codigo`,
			{ codigo, filial: cab.filial, solicitante: cab.solicitante, produto: i.produto, quantidade: i.quantidade, observacao: paraLatin1(i.observacao), dataEsperada: i.data_expec_receb }, transaction);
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

module.exports = {
	index, read, padroes, aguardando, criar, alterar,
	carregar, carregarVarias, exigir, pode, mensagemPermissao, visibilidade, permissoesDoUsuario, decimaisDaEmpresa,
	PERMISSAO, LOG, hoje, paraLatin1, nomeColaborador, nomeEmpresa, SQL_UNIDADE,
};
