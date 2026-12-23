const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const base = require('../../services/compras/solicitacao_compra');
const regras = require('../../services/compras/item_sem_cadastro');
const tempo = require('../../services/compras/tempo_compra');
const { previsoes } = require('./solicitacao_previsao');
const c = require('./solicitacao_compra');

/*
 * Compras > Solicitações de compra, item "Produto sem cadastro" (SAX Web, decisões de 18/11/2026 — contrato em
 * docs/compras/item_sem_cadastro.md): o solicitante (qualquer um com 343.02, sem permissão nova) pede um produto que
 * ainda não existe no cadastro, com descrição, quantidade e unidade obrigatórias e grupo, especificação, link de
 * referência e anexos opcionais. Tabela só da web principal.solic_compra_sem_cadastro (chave "N-12"); o desktop não a vê.
 *
 * O comprador leva a solicitação para a cotação como item sem cadastro (cotacao_sem_cadastro.js) e, ao cadastrar ou
 * associar o produto lá, a API cria a solic_compra normal (que o desktop vê) e grava aqui PRODUTO e SOLIC_COMPRA: a
 * original sai da listagem (a nova aparece no lugar) e a leitura dela devolve `solicitacao_compra`. Também dá para
 * associar direto aqui a um produto que já existe (o solicitante não o achou), sem cotação (343.03).
 *
 * Inclusão pelo POST /solicitacoes_compra (item com `sem_cadastro` ou tipo 'N'); situação e exclusão pelas ações em lote
 * (solicitacao_compra_acoes.js, chave "N-12"). Permissões: as mesmas 343.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const PUB = () => `${P()}_publico`;
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const inserir = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction, type: QueryTypes.INSERT });
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pad2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

const LOG = { tabela: 'solic_compra_sem_cadastro', entidade: 'Solicitação de produto sem cadastro', rotulos: regras.ROTULOS_SOLICITACAO };

const visibilidade = (req, alias = 'n') => filiais.condicao(req, `${alias}.FILIAL`);

/** Ainda na cotação: ligada a uma cotação não cancelada que tem o item sem cadastro aberto com esta solicitação. */
const SQL_EM_COTACAO = (a = 'n') => `(${a}.LIG_ID_COTACAO > 0 AND EXISTS (SELECT 1 FROM ${PRI()}.cotacao_item_sem_cadastro ix
	JOIN ${PRI()}.cad_cota cx ON cx.CODIGO = ix.COTACAO AND cx.SITUACAO <> 'RE'
	WHERE ix.COTACAO = ${a}.LIG_ID_COTACAO AND ix.TIPO = 'P' AND ix.SITUACAO = 'A' AND FIND_IN_SET(${a}.CODIGO, ix.SOLICITACOES)))`;

const nomeUtf = (expr) => `CONVERT(${expr} USING utf8mb4)`;
const CAMPOS = () => `
	n.CODIGO AS codigo, DATE_FORMAT(n.DATA, '%Y-%m-%d') AS data, n.FILIAL AS filial, ${nomeUtf(c.nomeEmpresa('e'))} AS empresa,
	n.SOLICITANTE AS solicitante, ${nomeUtf(c.nomeColaborador('v'))} AS solicitante_nome,
	n.DESCRICAO AS descricao, n.UNIDADE AS unidade, n.GRUPO AS grupo, ${nomeUtf('TRIM(g.NOME)')} AS grupo_nome, n.ESPECIFICACAO AS especificacao,
	n.LINK_REFERENCIA AS link_referencia, n.QUANTIDADE AS quantidade,
	IF(n.DATA_EXPEC_RECEB > '1900-01-01', DATE_FORMAT(n.DATA_EXPEC_RECEB, '%Y-%m-%d'), NULL) AS data_expec_receb, n.OBSERVACAO AS observacao,
	DATE_FORMAT(n.DATA_PREVISTA, '%Y-%m-%d') AS data_prevista, n.JUSTIFICATIVA_URGENCIA AS justificativa_urgencia,
	n.RETRABALHO_ID AS retrabalho_id, ${nomeUtf(require('../../services/ppcp/retrabalho_vinculos').SQL.texto('n'))} AS retrabalho_texto,
	n.SITUACAO AS situacao, NULLIF(TRIM(n.MOTIVO_REJEICAO), '') AS motivo_rejeicao, n.LIG_ID_COTACAO AS cotacao_ligada,
	IF(${SQL_EM_COTACAO('n')}, n.LIG_ID_COTACAO, 0) AS cotacao_ativa,
	(SELECT k.SITUACAO FROM ${PRI()}.cad_cota k WHERE k.CODIGO = n.LIG_ID_COTACAO AND n.LIG_ID_COTACAO > 0) AS cotacao_situacao,
	n.PRODUTO AS produto_cadastrado, ${nomeUtf('TRIM(pc.DESCRICAO)')} AS produto_cadastrado_descricao, n.SOLIC_COMPRA AS solic_compra,
	${nomeUtf(c.nomeColaborador('ap'))} AS associado_por_nome, DATE_FORMAT(n.ASSOCIADO_EM, '%Y-%m-%d %H:%i') AS associado_em,
	(SELECT COUNT(*) FROM ${PRI()}.compra_sem_cadastro_anexo an WHERE an.ORIGEM = 'S' AND an.ORIGEM_ID = n.CODIGO) AS qtd_anexos`;

const JUNCOES = () => `
	LEFT JOIN ${PUB()}.cad_pgru g ON g.CODIGO = n.GRUPO AND n.GRUPO > 0
	LEFT JOIN ${PUB()}.cad_prod pc ON pc.CODIGO = n.PRODUTO AND n.PRODUTO > 0
	LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = n.SOLICITANTE AND n.SOLICITANTE > 0
	LEFT JOIN ${PUB()}.cad_vend ap ON ap.CODIGO = n.ASSOCIADO_POR AND n.ASSOCIADO_POR > 0
	LEFT JOIN ${PRI()}.empresas e ON e.FILIAL = n.FILIAL`;

/** Linha do banco -> objeto da API (mesmos nomes das solicitações de produto e de serviço, mais os do item sem cadastro). */
function formatar(l) {
	const cotacao = Number(l.cotacao_ativa) || 0;
	const convertida = Number(l.solic_compra) > 0;
	return {
		...l,
		tipo: 'N', chave: regras.chaveSolicitacao(l.codigo), numero: regras.chaveSolicitacao(l.codigo),
		codigo: Number(l.codigo), produto: null, servico: null, sem_cadastro: true, nao_cadastrado: !convertida,
		grupo: Number(l.grupo) || 0, grupo_nome: l.grupo_nome || '', especificacao: l.especificacao || '', link_referencia: l.link_referencia || '',
		quantidade: numero(l.quantidade), unidade: l.unidade || '', observacao: String(l.observacao || ''),
		cotacao: cotacao || null, cotacao_ligada: Number(l.cotacao_ligada) || 0, cotacao_ativa: undefined, em_cotacao: cotacao > 0,
		cotacao_perdida: !!(Number(l.cotacao_ligada) && !cotacao && l.situacao === 'W' && !convertida),
		convertida, solicitacao_compra: convertida ? Number(l.solic_compra) : null,
		produto_cadastrado: Number(l.produto_cadastrado) ? { codigo: Number(l.produto_cadastrado), descricao: l.produto_cadastrado_descricao || '' } : null,
		produto_cadastrado_descricao: undefined, solic_compra: undefined,
		situacao_nome: base.SITUACOES[l.situacao] || l.situacao,
		geracao: 'M', geracao_nome: base.GERACOES.M,
		urgente: tempo.urgente(l.data_expec_receb, l.data_prevista), justificativa_urgencia: l.justificativa_urgencia || '',
		data_vencida: !!(l.situacao === 'W' && l.data_expec_receb && l.data_expec_receb < c.hoje()),
		qtd_anexos: Number(l.qtd_anexos) || 0,
	};
}

async function carregarVarias(codigos, { visivel = '', transaction, travar = false } = {}) {
	const lista = [...new Set((codigos || []).map((x) => base.inteiro(x)).filter(Boolean))];
	if (!lista.length) return [];
	const linhas = await consultar(`SELECT ${CAMPOS()} FROM ${PRI()}.solic_compra_sem_cadastro n ${JUNCOES()}
		WHERE n.CODIGO IN (:lista)${visivel}${travar ? ' FOR UPDATE' : ''}`, { lista }, transaction);
	return linhas.map(formatar);
}

async function carregar(codigo, opcoes) {
	const [s] = await carregarVarias([codigo], opcoes);
	return s || null;
}

/** Anexos (sem o conteúdo) das solicitações. */
async function anexosDe(codigos, transaction) {
	const lista = [...new Set((codigos || []).map(Number).filter(Boolean))];
	if (!lista.length) return new Map();
	const linhas = await consultar(`SELECT a.ID id, a.ORIGEM_ID solicitacao, a.NOME_ORIGINAL nome, a.TIPO tipo, a.TAMANHO tamanho, a.ENVIAR_FORNECEDOR enviar_fornecedor,
		DATE_FORMAT(a.CRIADO_EM, '%Y-%m-%d %H:%i') criado_em, CONVERT(${c.nomeColaborador('v')} USING utf8mb4) criado_por_nome
		FROM ${PRI()}.compra_sem_cadastro_anexo a LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = a.CRIADO_POR AND a.CRIADO_POR > 0
		WHERE a.ORIGEM = 'S' AND a.ORIGEM_ID IN (:lista) ORDER BY a.ID`, { lista }, transaction);
	const mapa = new Map();
	for (const a of linhas) {
		const k = Number(a.solicitacao);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({ ...a, id: Number(a.id), tamanho: Number(a.tamanho) || 0, enviar_fornecedor: a.enviar_fornecedor === 'S' ? 'S' : 'N' });
	}
	return mapa;
}

/** Bloqueio da alteração: só aguardando, fora de cotação e ainda sem produto. */
function bloqueioAlteracao(s) {
	if (s && s.convertida) return `A solicitação ${s.numero} já virou a solicitação ${s.solicitacao_compra} (produto ${s.produto_cadastrado ? s.produto_cadastrado.codigo : ''}) e não muda mais aqui.`;
	return base.bloqueioAlteracao({ ...s, codigo: s && s.numero });
}

/* ---------- Inclusão (pelo POST /solicitacoes_compra) ---------- */

/**
 * Valida as linhas de produto sem cadastro do corpo do POST /solicitacoes_compra. Devolve { erros, itens } com os anexos
 * lidos (anexos_novos: [{ nome, conteudo, enviar_fornecedor }]). A data prevista é a do grupo ou a do parâmetro da empresa.
 */
async function validarSemCadastro(brutos, { varios = false, filial = 0 } = {}) {
	const erros = [];
	const lista = Array.isArray(brutos) ? brutos : [];
	const grupos = [...new Set(lista.map((b) => base.inteiro(((b && b.sem_cadastro) || b || {}).grupo)).filter(Boolean))];
	const existentes = grupos.length ? new Set((await consultar(`SELECT CODIGO c FROM ${PUB()}.cad_pgru WHERE CODIGO IN (:g)`, { g: grupos })).map((x) => Number(x.c))) : new Set();
	const prever = lista.length ? await previsoes({ filial, grupos, hoje: c.hoje() }) : null;
	const itens = lista.map((b, n) => {
		const rotulo = varios ? `Produto sem cadastro ${n + 1}` : 'Produto sem cadastro';
		const r = regras.validarSolicitacao(b, { rotulo, hoje: c.hoje() });
		erros.push(...r.erros);
		if (r.item.grupo && !existentes.has(r.item.grupo)) erros.push(`${rotulo}: grupo ${r.item.grupo} não encontrado.`);
		const anexos = regras.lerAnexos(b && b.anexos_novos, { rotulo: `Anexos (${rotulo.toLowerCase()})` });
		erros.push(...anexos.erros);
		const prevista = prever.grupo(r.item.grupo).data;
		const u = tempo.validarUrgencia({ dataEsperada: r.item.data_expec_receb, dataPrevista: prevista, informada: b ? b.justificativa_urgencia : undefined, rotulo });
		if (u.erro) erros.push(u.erro);
		return { ...r.item, data_prevista: prevista, justificativa_urgencia: u.justificativa, anexos: anexos.anexos };
	});
	return { erros, itens };
}

async function gravarAnexos(codigo, anexos, usuario, transaction) {
	for (const a of anexos || []) {
		await inserir(`INSERT INTO ${PRI()}.compra_sem_cadastro_anexo (ORIGEM, ORIGEM_ID, ENVIADO_POR, FORNECEDOR, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO, ENVIAR_FORNECEDOR, CRIADO_POR, CRIADO_EM)
			VALUES ('S', :codigo, 'U', 0, :nome, :tipo, :tamanho, :conteudo, :enviar, :usuario, :agora)`,
		{ codigo, nome: a.nome, tipo: a.tipo, tamanho: a.tamanho, conteudo: a.conteudo, enviar: a.enviar, usuario, agora: agora() }, transaction);
	}
}

/** Grava as solicitações (na transação do POST /solicitacoes_compra). Devolve as criadas. */
async function inserirSemCadastro(cab, itens, usuario, transaction) {
	const criadas = [];
	for (const i of itens) {
		const [id] = await inserir(`INSERT INTO ${PRI()}.solic_compra_sem_cadastro (DATA, FILIAL, SOLICITANTE, DESCRICAO, UNIDADE, GRUPO, ESPECIFICACAO, LINK_REFERENCIA,
				QUANTIDADE, OBSERVACAO, DATA_EXPEC_RECEB, DATA_PREVISTA, JUSTIFICATIVA_URGENCIA, SITUACAO, RETRABALHO_ID, CRIADO_POR, CRIADO_EM)
			VALUES (:data, :filial, :solicitante, :descricao, :unidade, :grupo, :especificacao, :link, :quantidade, :observacao, :dataEsperada, :dataPrevista, :justificativa, 'W', :retrabalho, :usuario, :agora)`, {
			dataPrevista: i.data_prevista, justificativa: i.justificativa_urgencia,
			retrabalho: cab.retrabalho_id,
			data: c.hoje(), filial: cab.filial, solicitante: cab.solicitante, descricao: i.descricao, unidade: i.unidade, grupo: i.grupo, especificacao: i.especificacao,
			link: i.link_referencia, quantidade: i.quantidade, observacao: i.observacao, dataEsperada: i.data_expec_receb, usuario, agora: agora(),
		}, transaction);
		await gravarAnexos(Number(id), i.anexos, usuario, transaction);
		criadas.push({ ...i, codigo: Number(id) });
	}
	return criadas;
}

async function registrarInclusao(req, cab, criadas) {
	for (const s of criadas) {
		await auditoria.registrar(req, {
			...LOG, registroId: s.codigo, acao: 'I',
			depois: regras.paraLogSolicitacao({
				...s, filial: cab.filial, empresa: cab.empresa.nome, solicitante: cab.solicitante, solicitante_nome: cab.colaborador.nome, situacao: 'W', retrabalho_texto: cab.retrabalho_texto,
				anexos: (s.anexos || []).map((a) => ({ nome: a.nome, enviar_fornecedor: a.enviar })),
			}),
		});
	}
}

/* ---------- Leitura ---------- */

/** GET /solicitacoes_compra/sem_cadastro/:id — 404 se não existir ou for de empresa não liberada. */
async function read(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de produto sem cadastro não encontrada.' });
		const [anexos, permissoes] = await Promise.all([anexosDe([s.codigo]), c.permissoesDoUsuario(req)]);
		res.json({
			...s, anexos: anexos.get(s.codigo) || [], ...comCalculoSimples(s),
			bloqueio_alteracao: bloqueioAlteracao(s) || null,
			permissoes, decimais_quantidade: await c.decimaisDaEmpresa(s.filial),
		});
	} catch (erro) {
		console.error('Erro ao ler solicitação sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao carregar a solicitação.' });
	}
}

/** Situação "calculada": a sem cadastro nunca tem orçamento próprio (só depois de virar a solic_compra). */
const comCalculoSimples = (s) => require('../../services/compras/solicitacao_situacao').formatarCalculo({ situacao: s.situacao, sc: s.situacao });

/** GET /solicitacoes_compra/sem_cadastro/:id/resumo — prévia: dados, anexos, cotação ligada e outras parecidas aguardando. */
async function resumo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de produto sem cadastro não encontrada.' });
		const palavra = String(s.descricao || '').split(/\s+/).filter((x) => x.length >= 3).slice(0, 2).join('%');
		const [anexos, outras, [cotacao], permissoes] = await Promise.all([
			anexosDe([s.codigo]),
			palavra ? consultar(`SELECT n.CODIGO codigo, n.DESCRICAO descricao, DATE_FORMAT(n.DATA, '%Y-%m-%d') data, n.QUANTIDADE quantidade, n.UNIDADE unidade, n.LIG_ID_COTACAO cotacao
				FROM ${PRI()}.solic_compra_sem_cadastro n WHERE n.SITUACAO = 'W' AND n.SOLIC_COMPRA = 0 AND n.CODIGO <> :codigo AND n.DESCRICAO LIKE :texto${await visibilidade(req)}
				ORDER BY n.CODIGO DESC LIMIT 10`, { codigo: s.codigo, texto: `%${palavra}%` }) : [],
			s.cotacao_ligada ? consultar(`SELECT c.CODIGO codigo, c.SITUACAO situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data FROM ${PRI()}.cad_cota c WHERE c.CODIGO = :k`, { k: s.cotacao_ligada }) : [],
			c.permissoesDoUsuario(req),
		]);
		res.json({
			...s, ...comCalculoSimples(s), anexos: anexos.get(s.codigo) || [],
			outras_parecidas: outras.map((o) => ({ ...o, numero: regras.chaveSolicitacao(o.codigo), quantidade: numero(o.quantidade), cotacao: Number(o.cotacao) || null })),
			cotacao_info: cotacao ? { ...cotacao, situacao_nome: { EA: 'Em aberto', AP: 'Aprovada', RE: 'Cancelada' }[cotacao.situacao] || cotacao.situacao } : null,
			bloqueio_alteracao: bloqueioAlteracao(s) || null,
			bloqueio_exclusao: require('./solicitacao_compra_acoes').bloqueioDaExclusao(s) || null,
			permissoes,
		});
	} catch (erro) {
		console.error('Erro na prévia da solicitação sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao carregar a prévia da solicitação.' });
	}
}

/** GET /solicitacoes_compra/sem_cadastro/:id/anexo/:anexo — o arquivo (inline; ?baixar=1 para download). */
async function anexo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de produto sem cadastro não encontrada.' });
		await responderAnexo(res, s.codigo, req.params.anexo, req.query.baixar);
	} catch (erro) {
		console.error('Erro ao abrir anexo da solicitação sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao abrir o anexo.' });
	}
}

async function responderAnexo(res, codigo, anexoId, baixar) {
	const [a] = await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${PRI()}.compra_sem_cadastro_anexo WHERE ID = :id AND ORIGEM = 'S' AND ORIGEM_ID = :s`,
		{ id: base.inteiro(anexoId), s: codigo });
	if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
	return require('./cotacao_sem_cadastro').enviarArquivo(res, a, baixar);
}

/* ---------- Alteração ---------- */

/**
 * PUT /solicitacoes_compra/sem_cadastro/:id — { filial, solicitante, sem_cadastro: { descricao, unidade, grupo,
 * especificacao, link_referencia }, quantidade, data_expec_receb, justificativa_urgencia, observacao, anexos_novos, anexos_remover: [ids],
 * anexos_enviar: { id: 'S'|'N' } }. Só aguardando, fora de cotação e sem produto (409); outro solicitante, 343.07.
 */
async function alterar(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'alterar solicitações de compra'))) return;
		const codigo = base.inteiro(req.params.id);
		const antes = await carregar(codigo, { visivel: await visibilidade(req) });
		if (!antes) return res.status(404).json({ message: 'Solicitação de produto sem cadastro não encontrada.' });
		const bloqueio = bloqueioAlteracao(antes);
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		const corpo = req.body || {};
		const cab = await c.validarCabecalho(req, corpo, { solicitanteAtual: Number(antes.solicitante) || 0, retrabalhoAtual: antes.retrabalho_id });
		if (cab.semPermissaoOutro) return res.status(403).json({ message: c.mensagemPermissao('fazer solicitações de compra em nome de outro colaborador', c.PERMISSAO.outro) });
		const r = regras.validarSolicitacao(corpo, { hoje: c.hoje(), dataAtual: antes.data_expec_receb || '' });
		const erros = [...cab.erros, ...r.erros];
		if (r.item.grupo) {
			const [g] = await consultar(`SELECT 1 x FROM ${PUB()}.cad_pgru WHERE CODIGO = :g`, { g: r.item.grupo });
			if (!g) erros.push(`Produto sem cadastro: grupo ${r.item.grupo} não encontrado.`);
		}
		// A data prevista é a gravada na inclusão; só trocar o grupo a recalcula
		const prevista = r.item.grupo === antes.grupo ? antes.data_prevista || null
			: (await previsoes({ filial: cab.filial, grupos: [r.item.grupo], hoje: c.hoje() })).grupo(r.item.grupo).data;
		const u = tempo.validarUrgencia({ dataEsperada: r.item.data_expec_receb, dataPrevista: prevista, informada: corpo.justificativa_urgencia, atual: antes.justificativa_urgencia, rotulo: 'Produto sem cadastro' });
		if (u.erro) erros.push(u.erro);
		const anexosAntes = (await anexosDe([codigo])).get(codigo) || [];
		const remover = (Array.isArray(corpo.anexos_remover) ? corpo.anexos_remover : []).map(Number).filter((id) => anexosAntes.some((a) => a.id === id));
		const lidos = regras.lerAnexos(corpo.anexos_novos, { existentes: anexosAntes.length - remover.length });
		erros.push(...lidos.erros);
		if (erros.length) return res.status(422).json({ message: 'Revise os dados da solicitação.', erros });
		const enviar = corpo.anexos_enviar && typeof corpo.anexos_enviar === 'object' ? corpo.anexos_enviar : {};
		const usuario = Number(req.userId) || 0;
		const i = r.item;
		let mudou = true;
		await db_principal.transaction(async (transaction) => {
			const [atual] = await consultar(`SELECT SITUACAO s, LIG_ID_COTACAO k, SOLIC_COMPRA sc FROM ${PRI()}.solic_compra_sem_cadastro WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (!atual || atual.s !== 'W' || Number(atual.sc) > 0 || (antes.em_cotacao && Number(atual.k) > 0)) throw Object.assign(new Error('mudou'), { status: 409 });
			await executar(`UPDATE ${PRI()}.solic_compra_sem_cadastro SET FILIAL = :filial, SOLICITANTE = :solicitante, DESCRICAO = :descricao, UNIDADE = :unidade, GRUPO = :grupo,
				ESPECIFICACAO = :especificacao, LINK_REFERENCIA = :link, QUANTIDADE = :quantidade, OBSERVACAO = :observacao, DATA_EXPEC_RECEB = :dataEsperada,
				DATA_PREVISTA = :dataPrevista, JUSTIFICATIVA_URGENCIA = :justificativa, RETRABALHO_ID = :retrabalho, LIG_ID_COTACAO = IF(:emCotacao, LIG_ID_COTACAO, 0), ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE CODIGO = :codigo`, {
				dataPrevista: prevista, justificativa: u.justificativa, retrabalho: cab.retrabalho_id, codigo, filial: cab.filial, solicitante: cab.solicitante, descricao: i.descricao, unidade: i.unidade, grupo: i.grupo, especificacao: i.especificacao,
				link: i.link_referencia, quantidade: i.quantidade, observacao: i.observacao, dataEsperada: i.data_expec_receb, emCotacao: antes.em_cotacao ? 1 : 0, usuario, agora: agora(),
			}, transaction);
			if (remover.length) await executar(`DELETE FROM ${PRI()}.compra_sem_cadastro_anexo WHERE ORIGEM = 'S' AND ORIGEM_ID = :codigo AND ID IN (:remover)`, { codigo, remover }, transaction);
			for (const a of anexosAntes) {
				const v = enviar[a.id] ?? enviar[String(a.id)];
				if (v === undefined || remover.includes(a.id)) continue;
				await executar(`UPDATE ${PRI()}.compra_sem_cadastro_anexo SET ENVIAR_FORNECEDOR = :v WHERE ID = :id AND ORIGEM = 'S' AND ORIGEM_ID = :codigo`,
					{ v: v === true || v === 'S' ? 'S' : 'N', id: a.id, codigo }, transaction);
			}
			await gravarAnexos(codigo, lidos.anexos, usuario, transaction);
		}).catch((erro) => {
			if (erro.status === 409) { mudou = false; return; }
			throw erro;
		});
		if (!mudou) return res.status(409).json({ message: `A solicitação ${antes.numero} acabou de mudar (entrou numa cotação, foi cadastrada ou teve a situação alterada). Atualize a tela.` });
		const depois = await carregar(codigo);
		const anexosDepois = (await anexosDe([codigo])).get(codigo) || [];
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A', antes: regras.paraLogSolicitacao({ ...antes, anexos: anexosAntes }), depois: regras.paraLogSolicitacao({ ...depois, anexos: anexosDepois }),
		});
		res.json({ message: `Solicitação ${antes.numero} alterada.`, codigo, chave: antes.chave });
	} catch (erro) {
		console.error('Erro ao alterar solicitação sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao alterar a solicitação. Nada foi gravado.' });
	}
}

/* ---------- Associar a um produto que já existe (sem cotação) ---------- */

/**
 * POST /solicitacoes_compra/sem_cadastro/:id/associar — { produto }: o produto já existe no cadastro (o solicitante não o
 * achou). Cria a solic_compra normal aguardando (o desktop passa a vê-la) e guarda aqui o produto e o número dela.
 * Só aguardando e fora de cotação (na cotação, associe pelo item da cotação). Exige 343.03.
 */
async function associar(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'associar solicitações sem cadastro a um produto'))) return;
		const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de produto sem cadastro não encontrada.' });
		if (s.convertida) return res.status(409).json({ message: bloqueioAlteracao(s) });
		if (s.situacao !== 'W') return res.status(409).json({ message: `A solicitação ${s.numero} está ${s.situacao_nome.toLowerCase()} e não pode mais ser associada.` });
		if (s.em_cotacao) return res.status(409).json({ message: `A solicitação ${s.numero} está na cotação ${s.cotacao}: associe o produto pelo item sem cadastro da cotação.` });
		const codigo = base.inteiro(req.body && req.body.produto);
		const [p] = codigo ? await consultar(`SELECT CODIGO codigo, TRIM(DESCRICAO) descricao, ATIVO ativo, COALESCE(GRADE, 0) grade FROM ${PUB()}.cad_prod WHERE CODIGO = :codigo`, { codigo }) : [];
		const erro = !codigo ? 'Escolha o produto do cadastro.' : (!p ? `Produto ${codigo} não encontrado.` : (p.ativo === 'N' ? `O produto ${codigo} - ${p.descricao} está inativo.`
			: (Number(p.grade) > 0 ? `O produto ${codigo} - ${p.descricao} tem grade (solicitado pelo MaestriaTech desktop).` : '')));
		if (erro) return res.status(422).json({ message: erro, erros: [erro] });
		const usuario = Number(req.userId) || 0;
		let nova = 0;
		await db_principal.transaction(async (transaction) => {
			const [atual] = await consultar(`SELECT SITUACAO s, SOLIC_COMPRA sc, LIG_ID_COTACAO k FROM ${PRI()}.solic_compra_sem_cadastro WHERE CODIGO = :codigo FOR UPDATE`, { codigo: s.codigo }, transaction);
			if (!atual || atual.s !== 'W' || Number(atual.sc) > 0 || (s.em_cotacao && Number(atual.k) > 0)) throw Object.assign(new Error('mudou'), { status: 409 });
			[nova] = await inserir(`INSERT INTO ${PRI()}.solic_compra (DATA, FILIAL, SOLICITANTE, PRODUTO, QUANTIDADE, OBSERVACAO, SITUACAO, GERACAO, DATA_EXPEC_RECEB, DATA_PREVISTA, JUSTIFICATIVA_URGENCIA, LIG_ID_COTACAO, RETRABALHO_ID)
				VALUES (:data, :filial, :solicitante, :produto, :quantidade, CONVERT(:observacao USING latin1), 'W', 'M', :dataEsperada, :dataPrevista, :justificativa, 0, :retrabalho)`, {
				dataPrevista: s.data_prevista || null, justificativa: s.justificativa_urgencia || null,
				retrabalho: s.retrabalho_id || null,
				data: s.data, filial: s.filial, solicitante: s.solicitante, produto: codigo, quantidade: s.quantidade, dataEsperada: s.data_expec_receb || null,
				observacao: c.paraLatin1(`${regras.texto(s.observacao)} (solicitação sem cadastro ${s.numero}: ${regras.linha(s.descricao)})`).slice(0, 2000),
			}, transaction);
			await executar(`UPDATE ${PRI()}.solic_compra_sem_cadastro SET PRODUTO = :produto, SOLIC_COMPRA = :nova, LIG_ID_COTACAO = 0, ASSOCIADO_POR = :usuario, ASSOCIADO_EM = :agora,
				ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE CODIGO = :codigo`, { produto: codigo, nova, usuario, agora: agora(), codigo: s.codigo }, transaction);
		}).catch((e) => {
			if (e.status === 409) { nova = -1; return; }
			throw e;
		});
		if (nova === -1) return res.status(409).json({ message: `A solicitação ${s.numero} acabou de mudar. Atualize a tela.` });
		await auditoria.registrar(req, { ...LOG, registroId: s.codigo, acao: 'A', descricao: `associada ao produto ${codigo} - ${p.descricao} (agora é a solicitação ${nova})`,
			antes: { produto: '' }, depois: { produto: `${codigo} - ${p.descricao}` } });
		await auditoria.registrar(req, { ...c.LOG, registroId: Number(nova), acao: 'I', descricao: `criada pela associação da solicitação sem cadastro ${s.numero}`,
			depois: base.paraLog({ ...s, codigo: nova, produto: codigo, descricao: p.descricao, situacao: 'W' }) });
		for (const n of regras.notificacoes([{ codigo: s.codigo, tipo: 'N', solicitante: s.solicitante, descricao: s.descricao, solic_compra: nova }],
			{ cadastro: { tipo: 'P', codigo, descricao: p.descricao }, usuario })) {
			await notificacao.criar(n.usuario, n.dados).catch((e) => console.error('Aviso da solicitação sem cadastro:', e.message));
		}
		res.json({ message: `Solicitação ${s.numero} associada ao produto ${codigo} - ${p.descricao}: agora é a solicitação ${nova}.`, solicitacao_compra: Number(nova), chave: `P-${nova}` });
	} catch (erro) {
		console.error('Erro ao associar solicitação sem cadastro:', erro);
		res.status(500).json({ message: 'Erro ao associar a solicitação. Nada foi gravado.' });
	}
}

module.exports = {
	read, resumo, anexo, alterar, associar,
	carregar, carregarVarias, anexosDe, validarSemCadastro, inserirSemCadastro, registrarInclusao, visibilidade, responderAnexo, bloqueioAlteracao,
	SQL_EM_COTACAO, LOG,
};
