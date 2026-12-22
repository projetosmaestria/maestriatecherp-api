const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const base = require('../../services/compras/solicitacao_compra');
const regras = require('../../services/compras/solicitacao_servico');
const servicosCadastro = require('../../services/compras/servico');
const c = require('./solicitacao_compra');

/*
 * Compras > Solicitações de compra, tipo do item "Serviço" (SAX Web): leitura, inclusão (junto com os produtos, pelo
 * POST /solicitacoes_compra), alteração, anexos, associação ao cadastro de serviços e prévia, na tabela só da web
 * principal.solic_servico (scripts_banco/script_solicitacao_servico.sql). Mudança de situação, exclusão e passagem para
 * a cotação são as mesmas da de produto (solicitacao_compra_acoes.js, com as chaves tipadas "S-12").
 * Permissões: as mesmas 343 (associar = 343.03; cadastrar o serviço na hora = 343.03 + 013.02).
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements, transaction) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction });
const inserir = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction, type: QueryTypes.INSERT });
const numero = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const pad2 = (n) => String(n).padStart(2, '0');
function agora() {
	const d = new Date();
	return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

const LOG = { tabela: 'solic_servico', entidade: 'Solicitação de serviço', rotulos: regras.ROTULOS_LOG };

const visibilidade = (req, alias = 'ss') => filiais.condicao(req, `${alias}.FILIAL`);

/**
 * A solicitação continua na cotação: ligada a uma cotação não cancelada que ainda tem o serviço (o desktop pode tirar)
 * ou, sem cadastro (SERVICO = 0), um item sem cadastro aberto com ela (cotacao_item_sem_cadastro, desde 18/11/2026).
 */
const SQL_EM_COTACAO = (a = 'ss') => `(${a}.LIG_ID_COTACAO > 0 AND (EXISTS (SELECT 1 FROM ${P()}_principal.ser_cota scx
	JOIN ${P()}_principal.cad_cota ccx ON ccx.CODIGO = scx.COTACAO AND ccx.SITUACAO <> 'RE'
	WHERE scx.COTACAO = ${a}.LIG_ID_COTACAO AND scx.SERVICO = ${a}.SERVICO)
	OR (${a}.SERVICO = 0 AND EXISTS (SELECT 1 FROM ${P()}_principal.cotacao_item_sem_cadastro ixs
	JOIN ${P()}_principal.cad_cota cxs ON cxs.CODIGO = ixs.COTACAO AND cxs.SITUACAO <> 'RE'
	WHERE ixs.COTACAO = ${a}.LIG_ID_COTACAO AND ixs.TIPO = 'S' AND ixs.SITUACAO = 'A' AND FIND_IN_SET(${a}.CODIGO, ixs.SOLICITACOES)))))`;

const CAMPOS = () => `
	ss.CODIGO AS codigo, DATE_FORMAT(ss.DATA, '%Y-%m-%d') AS data, ss.FILIAL AS filial, ${c.nomeEmpresa('e')} AS empresa,
	ss.SOLICITANTE AS solicitante, ${c.nomeColaborador('v')} AS solicitante_nome,
	ss.SERVICO AS servico, TRIM(sv.APLICACAO) AS servico_descricao, sv.ATIVO AS servico_ativo, sv.GRUPO AS grupo_codigo, TRIM(g.NOME) AS grupo,
	ss.DESCRICAO_LIVRE AS descricao_livre, ss.QUANTIDADE AS quantidade, ss.UNIDADE AS unidade, ss.ESCOPO AS escopo,
	ss.LOCAL_EXECUCAO AS local_execucao, ss.SETOR AS setor, TRIM(se.NOME) AS setor_nome, ss.CENTRO_CUSTO AS centro_custo, TRIM(cc.NOME) AS centro_custo_nome,
	IF(ss.DATA_DESEJADA > '1900-01-01', DATE_FORMAT(ss.DATA_DESEJADA, '%Y-%m-%d'), NULL) AS data_desejada, ss.OBSERVACAO AS observacao,
	ss.RETRABALHO_ID AS retrabalho_id, ${require('../../services/ppcp/retrabalho_vinculos').SQL.texto('ss')} AS retrabalho_texto,
	ss.SITUACAO AS situacao, NULLIF(TRIM(ss.MOTIVO_REJEICAO), '') AS motivo_rejeicao, ss.LIG_ID_COTACAO AS cotacao_ligada,
	IF(${SQL_EM_COTACAO('ss')}, ss.LIG_ID_COTACAO, 0) AS cotacao_ativa, ss.LIG_ID_ORCAMENTO AS orcamento,
	(SELECT k.SITUACAO FROM ${P()}_principal.cad_cota k WHERE k.CODIGO = ss.LIG_ID_COTACAO AND ss.LIG_ID_COTACAO > 0) AS cotacao_situacao,
	ss.ASSOCIADO_POR AS associado_por, ${c.nomeColaborador('ap')} AS associado_por_nome, DATE_FORMAT(ss.ASSOCIADO_EM, '%Y-%m-%d %H:%i') AS associado_em,
	(SELECT COUNT(*) FROM ${P()}_principal.solic_servico_anexo an WHERE an.SOLICITACAO = ss.CODIGO) AS qtd_anexos`;

const JUNCOES = () => `
	LEFT JOIN ${P()}_publico.cad_serv sv ON sv.CODIGO = ss.SERVICO AND ss.SERVICO > 0
	LEFT JOIN ${P()}_publico.cad_sgru g ON g.CODIGO = sv.GRUPO AND sv.GRUPO > 0
	LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = ss.SOLICITANTE AND ss.SOLICITANTE > 0
	LEFT JOIN ${P()}_publico.cad_vend ap ON ap.CODIGO = ss.ASSOCIADO_POR AND ss.ASSOCIADO_POR > 0
	LEFT JOIN ${P()}_principal.empresas e ON e.FILIAL = ss.FILIAL
	LEFT JOIN ${P()}_principal.setores se ON se.CODIGO = ss.SETOR AND ss.SETOR > 0
	LEFT JOIN ${P()}_principal.centro_custo cc ON cc.CODIGO = ss.CENTRO_CUSTO AND ss.CENTRO_CUSTO > 0`;

/** Linha do banco -> objeto da API (mesmos nomes da solicitação de produto, mais os do serviço). */
function formatar(l) {
	const hoje = c.hoje();
	const cotacao = Number(l.cotacao_ativa) || 0;
	const descricao = l.servico_descricao || l.descricao_livre || `Serviço ${l.servico}`;
	return {
		...l,
		tipo: 'S', chave: regras.chave('S', l.codigo), numero: regras.numeroExibido('S', l.codigo),
		codigo: Number(l.codigo), servico: Number(l.servico) || 0, produto: null, descricao,
		nao_cadastrado: !Number(l.servico),
		quantidade: numero(l.quantidade), unidade: l.unidade || '',
		escopo: String(l.escopo || ''), observacao: String(l.observacao || ''),
		cotacao: cotacao || null,
		cotacao_ligada: Number(l.cotacao_ligada) || 0,
		// Ligada a uma cotação que já não tem o serviço (o desktop tirou) ou foi cancelada: fica livre
		cotacao_perdida: !!(Number(l.cotacao_ligada) && !cotacao && l.situacao === 'W'),
		cotacao_ativa: undefined,
		em_cotacao: cotacao > 0,
		orcamento: Number(l.orcamento) || null,
		situacao_nome: base.SITUACOES[l.situacao] || l.situacao,
		geracao: 'M', geracao_nome: base.GERACOES.M,
		data_expec_receb: l.data_desejada || null,
		data_vencida: !!(l.situacao === 'W' && l.data_desejada && l.data_desejada < hoje),
		qtd_anexos: Number(l.qtd_anexos) || 0,
	};
}

/** Solicitações de serviço pelos códigos, só das empresas visíveis. */
async function carregarVarias(codigos, { visivel = '', transaction, travar = false } = {}) {
	const lista = [...new Set((codigos || []).map((x) => base.inteiro(x)).filter(Boolean))];
	if (!lista.length) return [];
	const linhas = await consultar(`SELECT ${CAMPOS()} FROM ${P()}_principal.solic_servico ss ${JUNCOES()}
		WHERE ss.CODIGO IN (:lista)${visivel}${travar ? ' FOR UPDATE' : ''}`, { lista }, transaction);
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
	const linhas = await consultar(`SELECT a.ID id, a.SOLICITACAO solicitacao, a.NOME_ORIGINAL nome, a.TIPO tipo, a.TAMANHO tamanho, a.ENVIAR_FORNECEDOR enviar_fornecedor,
		DATE_FORMAT(a.CRIADO_EM, '%Y-%m-%d %H:%i') criado_em, ${c.nomeColaborador('v')} criado_por_nome
		FROM ${P()}_principal.solic_servico_anexo a LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = a.CRIADO_POR AND a.CRIADO_POR > 0
		WHERE a.SOLICITACAO IN (:lista) ORDER BY a.ID`, { lista }, transaction);
	const mapa = new Map();
	for (const a of linhas) {
		const k = Number(a.solicitacao);
		if (!mapa.has(k)) mapa.set(k, []);
		mapa.get(k).push({ ...a, id: Number(a.id), tamanho: Number(a.tamanho) || 0, enviar_fornecedor: a.enviar_fornecedor === 'S' ? 'S' : 'N' });
	}
	return mapa;
}

/** Cadastro dos serviços, setores e centros de custo usados no corpo. */
async function cadastros(itens) {
	const nomes = async (sql, codigos) => {
		const lista = [...new Set(codigos.map(Number).filter((x) => x > 0))];
		if (!lista.length) return new Map();
		const linhas = await consultar(sql, { codigos: lista });
		return new Map(linhas.map((l) => [Number(l.codigo), l]));
	};
	const [servicos, setores, centros] = await Promise.all([
		nomes(`SELECT CODIGO codigo, TRIM(APLICACAO) descricao, ATIVO ativo FROM ${P()}_publico.cad_serv WHERE CODIGO IN (:codigos)`, itens.map((i) => base.inteiro(i && i.servico))),
		nomes(`SELECT CODIGO codigo, TRIM(NOME) nome, FILIAL filial, ATIVO ativo FROM ${P()}_principal.setores WHERE CODIGO IN (:codigos)`, itens.map((i) => base.inteiro(i && i.setor))),
		nomes(`SELECT CODIGO codigo, TRIM(NOME) nome FROM ${P()}_principal.centro_custo WHERE CODIGO IN (:codigos)`, itens.map((i) => base.inteiro(i && i.centro_custo))),
	]);
	return { servicos, setores, centros };
}

/**
 * Valida os serviços do corpo (inclusão ou alteração). `atual` = solicitação gravada (alteração). Devolve
 * { erros, itens } com os nomes para o log.
 */
async function validarServicos(brutos, { filial, atual = null, rotuloUnico = false } = {}) {
	const erros = [];
	const lista = Array.isArray(brutos) ? brutos : [];
	const cad = await cadastros(lista);
	const itens = lista.map((b, n) => {
		const rotulo = rotuloUnico ? 'Serviço' : `Serviço ${n + 1}`;
		const sv = cad.servicos.get(base.inteiro(b && b.servico)) || null;
		const r = regras.validarServico(b, sv, {
			rotulo, hoje: c.hoje(), servicoAtual: atual ? atual.servico : 0, dataAtual: atual ? atual.data_desejada || '' : '',
		});
		erros.push(...r.erros);
		const i = r.item;
		if (i.setor) {
			const s = cad.setores.get(i.setor);
			if (!s) erros.push(`${rotulo}: setor ${i.setor} não encontrado.`);
			else if (filial && Number(s.filial) > 0 && Number(s.filial) !== Number(filial)) erros.push(`${rotulo}: o setor ${i.setor} - ${s.nome} é de outra empresa.`);
			else if (s.ativo === 'N' && !(atual && Number(atual.setor) === i.setor)) erros.push(`${rotulo}: o setor ${i.setor} - ${s.nome} está inativo.`);
		}
		if (i.centro_custo && !cad.centros.has(i.centro_custo)) erros.push(`${rotulo}: centro de custo ${i.centro_custo} não encontrado.`);
		return {
			...i,
			servico_descricao: sv ? sv.descricao : '',
			setor_nome: i.setor && cad.setores.get(i.setor) ? cad.setores.get(i.setor).nome : '',
			centro_custo_nome: i.centro_custo && cad.centros.get(i.centro_custo) ? cad.centros.get(i.centro_custo).nome : '',
			anexos_novos: b && b.anexos_novos,
		};
	});
	return { erros, itens };
}

/** Grava os anexos novos (já validados) de uma solicitação. */
async function gravarAnexos(solicitacao, anexos, usuario, transaction) {
	for (const a of anexos) {
		await inserir(`INSERT INTO ${P()}_principal.solic_servico_anexo (SOLICITACAO, NOME_ORIGINAL, TIPO, TAMANHO, CONTEUDO, ENVIAR_FORNECEDOR, CRIADO_POR, CRIADO_EM)
			VALUES (:solicitacao, :nome, :tipo, :tamanho, :conteudo, :enviar, :usuario, :agora)`,
		{ solicitacao, nome: a.nome, tipo: a.tipo, tamanho: a.tamanho, conteudo: a.conteudo, enviar: a.enviar, usuario, agora: agora() }, transaction);
	}
}

/**
 * Inclusão dos serviços do POST /solicitacoes_compra (chamada por solicitacao_compra.criar, na transação dela).
 * `itens` = saída de validarServicos com `anexos` já lidos. Devolve as criadas.
 */
async function inserirServicos(cab, itens, usuario, transaction) {
	const criadas = [];
	for (const i of itens) {
		const [id] = await inserir(`INSERT INTO ${P()}_principal.solic_servico (DATA, FILIAL, SOLICITANTE, SERVICO, DESCRICAO_LIVRE, QUANTIDADE, UNIDADE, ESCOPO,
				LOCAL_EXECUCAO, SETOR, CENTRO_CUSTO, DATA_DESEJADA, OBSERVACAO, SITUACAO, RETRABALHO_ID, CRIADO_POR, CRIADO_EM)
			VALUES (:data, :filial, :solicitante, :servico, :livre, :quantidade, :unidade, :escopo, :local, :setor, :centro, :dataDesejada, :observacao, 'W', :retrabalho, :usuario, :agora)`, {
			retrabalho: cab.retrabalho_id,
			data: c.hoje(), filial: cab.filial, solicitante: cab.solicitante, servico: i.servico, livre: i.descricao_livre, quantidade: i.quantidade,
			unidade: i.unidade, escopo: i.escopo, local: i.local_execucao, setor: i.setor, centro: i.centro_custo, dataDesejada: i.data_desejada,
			observacao: i.observacao, usuario, agora: agora(),
		}, transaction);
		await gravarAnexos(Number(id), i.anexos || [], usuario, transaction);
		criadas.push({ ...i, codigo: Number(id) });
	}
	return criadas;
}

/** Log de inclusão das criadas (depois da transação). */
async function registrarInclusao(req, cab, criadas) {
	for (const s of criadas) {
		await auditoria.registrar(req, {
			...LOG, registroId: s.codigo, acao: 'I',
			depois: regras.paraLog({
				...s, filial: cab.filial, empresa: cab.empresa.nome, solicitante: cab.solicitante, solicitante_nome: cab.colaborador.nome, situacao: 'W', retrabalho_texto: cab.retrabalho_texto,
				anexos: (s.anexos || []).map((a) => ({ nome: a.nome, enviar_fornecedor: a.enviar })),
			}),
		});
	}
}

/* ---------- Leitura ---------- */

/** GET /solicitacoes_compra/servico/:id — 404 se não existir ou for de empresa não liberada. */
async function read(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const lida = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!lida) return res.status(404).json({ message: 'Solicitação de serviço não encontrada.' });
		const [s] = await c.comCalculo([lida]);
		const [anexos, permissoes, faturamento] = await Promise.all([anexosDe([s.codigo]), c.permissoesDoUsuario(req), c.faturamentoDe(req, s)]);
		res.json({
			...s, anexos: anexos.get(s.codigo) || [], faturamento,
			bloqueio_voltar_aguardando: require('../../services/compras/solicitacao_situacao').bloqueioVoltarAguardando(s) || null,
			bloqueio_alteracao: base.bloqueioAlteracao({ ...s, codigo: s.numero }) || null,
			permissoes: { ...permissoes, cadastrar_servico: await helper.verificarPermissao('013.02', req.userId) },
			unidades: regras.UNIDADES, escopo_minimo: regras.MIN_ESCOPO,
		});
	} catch (erro) {
		console.error('Erro ao ler solicitação de serviço:', erro);
		res.status(500).json({ message: 'Erro ao carregar a solicitação de serviço.' });
	}
}

/** GET /solicitacoes_compra/servico/:id/anexo/:anexo — o arquivo (inline; ?baixar=1 para download). */
async function anexo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!s) return res.status(404).json({ message: 'Solicitação de serviço não encontrada.' });
		const [a] = await consultar(`SELECT NOME_ORIGINAL nome, TIPO tipo, CONTEUDO conteudo FROM ${P()}_principal.solic_servico_anexo WHERE ID = :id AND SOLICITACAO = :s`,
			{ id: base.inteiro(req.params.anexo), s: s.codigo });
		if (!a) return res.status(404).json({ message: 'Anexo não encontrado.' });
		const nome = String(a.nome || 'anexo').replace(/["\\\r\n]/g, '_');
		res.set('Content-Type', a.tipo || 'application/octet-stream');
		res.set('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.set('X-Content-Type-Options', 'nosniff');
		res.send(Buffer.from(a.conteudo || []));
	} catch (erro) {
		console.error('Erro ao abrir anexo da solicitação de serviço:', erro);
		res.status(500).json({ message: 'Erro ao abrir o anexo.' });
	}
}

/* ---------- Alteração ---------- */

/**
 * PUT /solicitacoes_compra/servico/:id — { filial, solicitante, servico, descricao_livre, quantidade, unidade, escopo,
 * local_execucao, setor, centro_custo, data_desejada, observacao, anexos_novos: [{ nome, conteudo, enviar_fornecedor }],
 * anexos_remover: [ids], anexos_enviar: { id: 'S'|'N' } }. Só aguardando e sem cotação (409); outro solicitante, 343.07.
 */
async function alterar(req, res) {
	try {
		if (!(await c.exigir(req, res, 'alterar', 'alterar solicitações de compra'))) return;
		const codigo = base.inteiro(req.params.id);
		const antes = await carregar(codigo, { visivel: await visibilidade(req) });
		if (!antes) return res.status(404).json({ message: 'Solicitação de serviço não encontrada.' });
		const bloqueio = base.bloqueioAlteracao({ ...antes, codigo: antes.numero });
		if (bloqueio) return res.status(409).json({ message: bloqueio });
		const corpo = req.body || {};
		const cab = await c.validarCabecalho(req, corpo, { solicitanteAtual: Number(antes.solicitante) || 0, retrabalhoAtual: antes.retrabalho_id });
		if (cab.semPermissaoOutro) return res.status(403).json({ message: c.mensagemPermissao('fazer solicitações de compra em nome de outro colaborador', c.PERMISSAO.outro) });
		const { erros: errosItem, itens: [item] } = await validarServicos([corpo], { filial: cab.filial, atual: antes, rotuloUnico: true });
		const anexosAntes = (await anexosDe([codigo])).get(codigo) || [];
		const remover = (Array.isArray(corpo.anexos_remover) ? corpo.anexos_remover : []).map(Number).filter((id) => anexosAntes.some((a) => a.id === id));
		const lidos = regras.lerAnexos(corpo.anexos_novos, { existentes: anexosAntes.length - remover.length });
		const erros = [...cab.erros, ...errosItem, ...lidos.erros];
		if (erros.length) return res.status(422).json({ message: 'Revise os dados da solicitação.', erros });
		const enviar = corpo.anexos_enviar && typeof corpo.anexos_enviar === 'object' ? corpo.anexos_enviar : {};
		const usuario = Number(req.userId) || 0;
		let mudou = true;
		await db_principal.transaction(async (transaction) => {
			const [atual] = await consultar(`SELECT SITUACAO s, LIG_ID_COTACAO c, SERVICO sv FROM ${P()}_principal.solic_servico WHERE CODIGO = :codigo FOR UPDATE`, { codigo }, transaction);
			if (!atual || atual.s !== 'W' || (antes.em_cotacao && Number(atual.c) > 0)) throw Object.assign(new Error('mudou'), { status: 409 });
			// Mudou o serviço de uma solicitação livre: a ligação perdida com a cotação some
			await executar(`UPDATE ${P()}_principal.solic_servico SET FILIAL = :filial, SOLICITANTE = :solicitante, SERVICO = :servico, DESCRICAO_LIVRE = :livre,
				QUANTIDADE = :quantidade, UNIDADE = :unidade, ESCOPO = :escopo, LOCAL_EXECUCAO = :local, SETOR = :setor, CENTRO_CUSTO = :centro,
				DATA_DESEJADA = :dataDesejada, OBSERVACAO = :observacao, RETRABALHO_ID = :retrabalho, LIG_ID_COTACAO = IF(:emCotacao, LIG_ID_COTACAO, 0),
				ASSOCIADO_POR = IF(SERVICO = 0 AND :servico > 0, :usuario, ASSOCIADO_POR), ASSOCIADO_EM = IF(SERVICO = 0 AND :servico > 0, :agora, ASSOCIADO_EM),
				ALTERADO_POR = :usuario, ALTERADO_EM = :agora WHERE CODIGO = :codigo`, {
				retrabalho: cab.retrabalho_id, codigo, filial: cab.filial, solicitante: cab.solicitante, servico: item.servico, livre: item.descricao_livre, quantidade: item.quantidade,
				unidade: item.unidade, escopo: item.escopo, local: item.local_execucao, setor: item.setor, centro: item.centro_custo,
				dataDesejada: item.data_desejada, observacao: item.observacao, emCotacao: antes.em_cotacao ? 1 : 0, usuario, agora: agora(),
			}, transaction);
			if (remover.length) await executar(`DELETE FROM ${P()}_principal.solic_servico_anexo WHERE SOLICITACAO = :codigo AND ID IN (:remover)`, { codigo, remover }, transaction);
			for (const a of anexosAntes) {
				const v = enviar[a.id] ?? enviar[String(a.id)];
				if (v === undefined || remover.includes(a.id)) continue;
				await executar(`UPDATE ${P()}_principal.solic_servico_anexo SET ENVIAR_FORNECEDOR = :v WHERE ID = :id AND SOLICITACAO = :codigo`,
					{ v: v === true || v === 'S' ? 'S' : 'N', id: a.id, codigo }, transaction);
			}
			await gravarAnexos(codigo, lidos.anexos, usuario, transaction);
		}).catch((erro) => {
			if (erro.status === 409) { mudou = false; return; }
			throw erro;
		});
		if (!mudou) return res.status(409).json({ message: `A solicitação ${antes.numero} acabou de mudar (entrou numa cotação ou teve a situação alterada). Atualize a tela.` });
		const depois = await carregar(codigo);
		const anexosDepois = (await anexosDe([codigo])).get(codigo) || [];
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A', antes: regras.paraLog({ ...antes, anexos: anexosAntes }), depois: regras.paraLog({ ...depois, anexos: anexosDepois }),
		});
		res.json({ message: `Solicitação de serviço ${antes.numero} alterada.`, codigo, chave: antes.chave });
	} catch (erro) {
		console.error('Erro ao alterar solicitação de serviço:', erro);
		res.status(500).json({ message: 'Erro ao alterar a solicitação de serviço. Nada foi gravado.' });
	}
}

/* ---------- Associar ao cadastro ---------- */

async function associarServico(req, res, s, servico, { cadastrado = false } = {}) {
	const usuario = Number(req.userId) || 0;
	await executar(`UPDATE ${P()}_principal.solic_servico SET SERVICO = :servico, ASSOCIADO_POR = :usuario, ASSOCIADO_EM = :agora, ALTERADO_POR = :usuario, ALTERADO_EM = :agora
		WHERE CODIGO = :codigo AND SITUACAO = 'W'`, { servico: servico.codigo, usuario, agora: agora(), codigo: s.codigo });
	await auditoria.registrar(req, {
		...LOG, registroId: s.codigo, acao: 'A', descricao: `associada ao serviço ${servico.codigo} - ${servico.descricao}${cadastrado ? ' (cadastrado na hora)' : ''}`,
		antes: { servico: s.servico ? `${s.servico} - ${s.servico_descricao || ''}` : '' }, depois: { servico: `${servico.codigo} - ${servico.descricao}` },
	});
	for (const n of regras.notificacoes([{ ...s, servico: servico.codigo, descricao: servico.descricao }], 'ASSOCIADA', { usuario })) {
		await notificacao.criar(n.usuario, n.dados).catch((e) => console.error('Notificação da solicitação de serviço:', e.message));
	}
	return res.json({
		message: `Solicitação ${s.numero} associada ao serviço ${servico.codigo} - ${servico.descricao}${cadastrado ? ', cadastrado agora' : ''}. Ela já pode ir para a cotação.`,
		servico,
	});
}

/** Confere a solicitação para associar: aguardando e sem cotação. Responde e devolve null se não puder. */
async function solicitacaoParaAssociar(req, res) {
	if (!(await c.exigir(req, res, 'alterar', 'associar solicitações de serviço ao cadastro'))) return null;
	const s = await carregar(req.params.id, { visivel: await visibilidade(req) });
	if (!s) { res.status(404).json({ message: 'Solicitação de serviço não encontrada.' }); return null; }
	if (s.situacao !== 'W') { res.status(409).json({ message: `A solicitação ${s.numero} está ${s.situacao_nome.toLowerCase()} e não pode mais ser associada.` }); return null; }
	if (s.em_cotacao) { res.status(409).json({ message: `A solicitação ${s.numero} já está na cotação ${s.cotacao}.` }); return null; }
	return s;
}

/** POST /solicitacoes_compra/servico/:id/associar — { servico } escolhido pela busca (343.03). */
async function associar(req, res) {
	try {
		const s = await solicitacaoParaAssociar(req, res);
		if (!s) return;
		const codigo = base.inteiro(req.body && req.body.servico);
		const sv = codigo ? await servicosCadastro.ler(codigo) : null;
		if (!sv) return res.status(422).json({ message: 'Escolha um serviço do cadastro.', erros: ['Escolha um serviço do cadastro.'] });
		if (sv.ativo === 'N') return res.status(422).json({ message: `O serviço ${sv.codigo} - ${sv.descricao} está inativo.`, erros: [`O serviço ${sv.codigo} está inativo.`] });
		await associarServico(req, res, s, sv);
	} catch (erro) {
		console.error('Erro ao associar solicitação de serviço:', erro);
		res.status(500).json({ message: 'Erro ao associar a solicitação ao cadastro.' });
	}
}

/**
 * POST /solicitacoes_compra/servico/:id/cadastrar_servico — { descricao, grupo, marca, modelo }: cadastra o serviço
 * (013.02, com as regras e o log do cadastro) e associa a solicitação a ele (343.03).
 */
async function cadastrarServico(req, res) {
	try {
		const s = await solicitacaoParaAssociar(req, res);
		if (!s) return;
		const ctrl = require('./servico');
		if (!(await helper.verificarPermissao(ctrl.PERMISSAO.novo.codigo, req.userId))) {
			return res.status(403).json({ message: ctrl.mensagemPermissao(ctrl.PERMISSAO.novo), permissao: ctrl.PERMISSAO.novo.codigo });
		}
		let sv;
		try {
			sv = await servicosCadastro.incluir({ ...req.body, descricao: (req.body && req.body.descricao) || s.descricao_livre, ativo: 'S' });
		} catch (erro) {
			if (erro instanceof servicosCadastro.ErroServico) return res.status(erro.tipo === 'em_uso' ? 409 : 422).json({ message: erro.message, ...erro.detalhes });
			throw erro;
		}
		await auditoria.registrar(req, { tabela: 'cad_serv', entidade: 'Serviço', rotulos: servicosCadastro.ROTULOS, registroId: sv.codigo, acao: 'I',
			depois: servicosCadastro.paraLog(sv), descricao: `${sv.descricao} (cadastrado pela solicitação ${s.numero})` });
		await associarServico(req, res, s, sv, { cadastrado: true });
	} catch (erro) {
		console.error('Erro ao cadastrar o serviço da solicitação:', erro);
		res.status(500).json({ message: 'Erro ao cadastrar o serviço.' });
	}
}

/* ---------- Prévia ---------- */

/**
 * GET /solicitacoes_compra/servico/:id/resumo — prévia: dados, anexos, últimas contratações (ser_comp nas empresas
 * liberadas), fornecedores que já prestaram (for_serv; o último custo só com 009.11, como o produto), outras aguardando
 * do mesmo serviço e a cotação ligada.
 */
async function resumo(req, res) {
	try {
		if (!(await c.exigir(req, res, 'consultar', 'consultar solicitações de compra'))) return;
		const lida = await carregar(req.params.id, { visivel: await visibilidade(req) });
		if (!lida) return res.status(404).json({ message: 'Solicitação de serviço não encontrada.' });
		const [s] = await c.comCalculo([lida]);
		const faturamento = await c.faturamentoDe(req, s);
		const verCusto = await c.pode(req, 'custos');
		const servico = Number(s.servico) || 0;
		const nomeForn = (a) => `IF(${a}.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(${a}.NOME_FANTASIA), TRIM(${a}.RAZAO_SOCIAL))`;
		const [anexos, contratacoes, fornecedores, outras, cotacao, permissoes, podeCadastrar] = await Promise.all([
			anexosDe([s.codigo]),
			servico ? consultar(`SELECT o.CODIGO orcamento, DATE_FORMAT(o.DATA_CADASTRO, '%Y-%m-%d') data, o.SITUACAO situacao, sc.QUANTIDADE quantidade,
					sc.UNITARIO unitario, sc.DESCONTO desconto, ${nomeForn('f')} fornecedor, o.FILIAL filial
				FROM ${P()}_principal.ser_comp sc JOIN ${P()}_principal.cad_comp o ON o.CODIGO = sc.ORDEM
				LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = o.FORNECEDOR
				WHERE sc.SERVICO = :servico AND o.SITUACAO NOT IN ('RE', 'CA')${await filiais.condicao(req, 'o.FILIAL')}
				ORDER BY o.DATA_CADASTRO DESC, o.CODIGO DESC LIMIT 5`, { servico }).catch(() => []) : [],
			servico ? consultar(`SELECT fs.FORNECEDOR fornecedor_codigo, ${nomeForn('f')} fornecedor, IF(fs.ULT_COMPRA > '1900-01-01', DATE_FORMAT(fs.ULT_COMPRA, '%Y-%m-%d'), NULL) ultima_compra,
					fs.ULT_CUSTO ultimo_custo, TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) uf, TRIM(f.CELULAR) celular, TRIM(f.TELEFONE) telefone
				FROM ${P()}_principal.for_serv fs JOIN ${P()}_publico.cad_forn f ON f.CODIGO = fs.FORNECEDOR AND COALESCE(f.ATIVO, 'S') <> 'N'
				WHERE fs.SERVICO = :servico ORDER BY fs.ULT_COMPRA DESC, fs.CODIGO DESC LIMIT 5`, { servico }).catch(() => []) : [],
			servico ? consultar(`SELECT ss.CODIGO codigo, DATE_FORMAT(ss.DATA, '%Y-%m-%d') data, ss.QUANTIDADE quantidade, ss.UNIDADE unidade, ss.FILIAL filial,
					${c.nomeColaborador('v')} solicitante_nome, ss.LIG_ID_COTACAO cotacao
				FROM ${P()}_principal.solic_servico ss LEFT JOIN ${P()}_publico.cad_vend v ON v.CODIGO = ss.SOLICITANTE AND ss.SOLICITANTE > 0
				WHERE ss.SERVICO = :servico AND ss.SITUACAO = 'W' AND ss.CODIGO <> :codigo${await visibilidade(req)}
				ORDER BY ss.CODIGO DESC LIMIT 10`, { servico, codigo: s.codigo }) : [],
			s.cotacao_ligada ? cotacaoLigada(s) : null,
			c.permissoesDoUsuario(req),
			helper.verificarPermissao('013.02', req.userId),
		]);
		const aviso = c.mensagemPermissao('ver os custos dos serviços', c.PERMISSAO.custos);
		res.json({
			...s,
			anexos: anexos.get(s.codigo) || [],
			faturamento,
			ultimas_contratacoes: contratacoes.map((x) => ({ ...x, quantidade: numero(x.quantidade), unitario: verCusto ? numero(x.unitario) : null, desconto: verCusto ? numero(x.desconto) : null })),
			fornecedores_servico: fornecedores.map((x) => ({ ...x, ultimo_custo: verCusto ? numero(x.ultimo_custo) || null : null })),
			custos: verCusto ? { bloqueado: false } : { bloqueado: true, mensagem: aviso },
			outras_aguardando: outras.map((o) => ({ ...o, numero: regras.numeroExibido('S', o.codigo), quantidade: numero(o.quantidade), cotacao: Number(o.cotacao) || null })),
			cotacao_info: cotacao,
			bloqueio_alteracao: base.bloqueioAlteracao({ ...s, codigo: s.numero }) || null,
			bloqueio_exclusao: require('./solicitacao_compra_acoes').bloqueioDaExclusao(s) || null,
			bloqueio_cotacao: regras.bloqueioCotacao(s, { semCadastro: true }) || null,
			permissoes: { ...permissoes, cadastrar_servico: podeCadastrar },
		});
	} catch (erro) {
		console.error('Erro ao montar a prévia da solicitação de serviço:', erro);
		res.status(500).json({ message: 'Erro ao carregar a prévia da solicitação.' });
	}
}

/** Cotação ligada: situação, quantidade cotada (já somada às outras solicitações do serviço) e o orçamento gerado. */
async function cotacaoLigada(s) {
	const [k] = await consultar(`SELECT c.CODIGO codigo, c.SITUACAO situacao, DATE_FORMAT(c.DATA_CADASTRO, '%Y-%m-%d') data,
		(SELECT sc.QUANTIDADE FROM ${P()}_principal.ser_cota sc WHERE sc.COTACAO = c.CODIGO AND sc.SERVICO = :servico LIMIT 1) quantidade
		FROM ${P()}_principal.cad_cota c WHERE c.CODIGO = :cotacao`, { cotacao: s.cotacao_ligada, servico: s.servico });
	if (!k) return null;
	const orcamentos = await consultar(`SELECT fc.ORCAMENTO orcamento, IF(f.NOME_FANTASIA REGEXP '[0-9A-Za-z]', TRIM(f.NOME_FANTASIA), TRIM(f.RAZAO_SOCIAL)) fornecedor
		FROM ${P()}_principal.valor_cota v
		JOIN ${P()}_principal.for_cota fc ON fc.COTACAO = v.COTACAO AND fc.FORNECEDOR = v.FORNECEDOR AND fc.ORCAMENTO > 0
		LEFT JOIN ${P()}_publico.cad_forn f ON f.CODIGO = v.FORNECEDOR
		WHERE v.COTACAO = :cotacao AND v.PROD_SERV = 'S' AND v.COD_PROD_SERV = :servico AND v.MARCADO = 'S'`, { cotacao: s.cotacao_ligada, servico: s.servico }).catch(() => []);
	const nomes = { EA: 'Em aberto', AP: 'Aprovada', RE: 'Cancelada' };
	return {
		...k, quantidade: k.quantidade === null ? null : numero(k.quantidade), situacao_nome: nomes[k.situacao] || k.situacao, orcamentos,
		servico_saiu: k.quantidade === null,
	};
}

module.exports = {
	read, alterar, anexo, associar, cadastrarServico, resumo,
	carregar, carregarVarias, anexosDe, validarServicos, inserirServicos, registrarInclusao, visibilidade,
	SQL_EM_COTACAO, LOG,
};
