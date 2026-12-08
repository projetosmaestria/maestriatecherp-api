const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const limiteTaxa = require('../../utils/limite_taxa');
const linkPublico = require('../../utils/link_publico');
const regras = require('../../utils/projeto_portal');
const saude = require('../../utils/projeto_saude');
const linkCalc = require('../../services/compras/cotacao_link');
const anexosDisco = require('../../services/geral/projeto_anexos');
const interno = require('./projeto_portal')._interno;
const F = require('./projeto_tarefa_filtros');

/*
 * Portal do cliente do projeto — página do cliente, SEM login (gestão de projetos, etapa 7a; decisões em
 * docs/projetos/gestao_projetos_decisoes.md). /projeto_portal_publico, fora do verificarjwt (endpoints.js).
 *
 * Como na cotação pública (controllers/compra/cotacao_publica.js): quem chama é só o front do SAX Web
 * (App\Controllers\PortalCliente), pelo servidor, com x-chave-front, x-ip-visitante e x-navegador-visitante
 * (utils/link_publico.js); o token do link (43 caracteres) vai no corpo JSON, nunca na URL.
 *
 *   POST /projeto_portal_publico/conferir       { token }                         204 se o link vale (sem registrar acesso)
 *   POST /projeto_portal_publico/abrir          { token }                         dados da página; registra o acesso
 *   POST /projeto_portal_publico/arquivo        { token, anexo, miniatura }       o arquivo (binário) de um comentário visível
 *   POST /projeto_portal_publico/arquivo_parte  { token, envio, nome, tamanho, posicao, conteudo (base64) }
 *                                                                                 envio de um arquivo em partes (até 1 MB cada:
 *                                                                                 o front em PHP não recebe 20 MB de uma vez)
 *   POST /projeto_portal_publico/comentar       { token, tarefa, texto, arquivos: [envio] }  comentário (tarefa visível ou o projeto)
 *   POST /projeto_portal_publico/aprovar        { token, tarefa, texto }          aprova a tarefa em revisão que pede aprovação
 *   POST /projeto_portal_publico/ajuste         { token, tarefa, motivo }         pede ajuste: a tarefa volta para "Em andamento"
 *
 * O que o cliente vê: o projeto (nome, datas previstas e reais, % concluído — o mesmo físico do Painel, de
 * utils/projeto_saude.js), o responsável do projeto, os marcos e as tarefas marcados "Visível ao cliente" (sem as
 * canceladas; "impedida" aparece como "Em andamento"), a linha do tempo dessas tarefas e os comentários marcados
 * "Visível ao cliente" com os arquivos. Nunca: valores, custos, horas, saúde, outras tarefas, comentários internos,
 * descrição da tarefa nem a equipe além do responsável do projeto (os demais aparecem como "Equipe <empresa>").
 * Tarefas e arquivos têm chave opaca (regras.chave, pelo hash do link). Link inexistente, alterado, revogado, vencido,
 * de projeto encerrado há mais de 30 dias ou de outra empresa: sempre o mesmo 404.
 */

const PUB = () => bancoEmpresa.banco('publico');
const consultar = (sql, replacements, transaction) => db.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction, type) => db.query(sql, { replacements, transaction, ...(type ? { type } : {}) });
const T = () => require('./projeto_tarefa')._interno;

const MENSAGEM_INVALIDO = 'Link inválido ou expirado. Peça um novo link à empresa responsável pelo projeto.';
const MAX_CORPO = 64 * 1024;
const PARTE_MAX = 1024 * 1024; // bytes de arquivo por parte
const MAX_CORPO_PARTE = Math.ceil((PARTE_MAX * 4) / 3) + 16 * 1024;
const ENVIO_VALIDADE_MS = 2 * 60 * 60000;
const ENVIO_FORMATO = /^[a-f0-9]{32}$/;

const limites = {
	porIp: limiteTaxa.criar({ limite: 600, janelaMs: 10 * 60000 }),
	invalidosPorIp: limiteTaxa.criar({ limite: 20, janelaMs: 60 * 60000, bloqueioMs: 60 * 60000 }),
	gravacoesPorLink: limiteTaxa.criar({ limite: 60, janelaMs: 60 * 60000 }),
	partesPorLink: limiteTaxa.criar({ limite: 600, janelaMs: 60 * 60000 }),
	arquivosPorLink: limiteTaxa.criar({ limite: 600, janelaMs: 60 * 60000 }),
};

const naoEncontrado = (res) => res.status(404).json({ message: MENSAGEM_INVALIDO });
function muitasTentativas(res, segundos) {
	if (segundos > 0) res.set('Retry-After', String(segundos));
	return res.status(429).json({ message: 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.' });
}

/* ---------- Middlewares ---------- */

const chaveFront = linkPublico.chaveFront({
	rotulo: 'Portal do cliente',
	maxCorpo: (req) => (/\/arquivo_parte\/?$/.test(String(req.path || '')) ? MAX_CORPO_PARTE : MAX_CORPO),
	mensagem413: (maximo) => (maximo === MAX_CORPO ? 'Texto grande demais.' : 'Parte do arquivo grande demais.'),
});

function limitePorIp(req, res, next) {
	const ip = req.ipVisitante;
	if (limites.invalidosPorIp.bloqueado(ip)) return muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	if (!limites.porIp.consumir(ip)) return muitasTentativas(res, limites.porIp.segundosRestantes(ip));
	next();
}

/* ---------- Link ---------- */

/** Link válido com o projeto: { id, hash, nome, filial, projeto } ou null. */
async function localizar(token) {
	if (!linkCalc.tokenComFormato(token)) return null;
	if (!(await regras.disponivel())) return null;
	const hash = linkCalc.hashToken(token);
	const [l] = await consultar(`SELECT l.ID id, l.PROJETO_ID projeto_id, l.FILIAL filial, l.NOME nome, l.TOKEN_HASH hash,
			DATE_FORMAT(l.EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira_em, DATE_FORMAT(l.REVOGADO_EM, '%Y-%m-%d %H:%i:%s') revogado_em,
			DATE_FORMAT(l.PROJETO_INATIVO_EM, '%Y-%m-%d %H:%i:%s') projeto_inativo_em
		FROM ${PUB()}.projeto_portal_link l WHERE l.TOKEN_HASH = :hash`, { hash });
	if (!l || !linkCalc.mesmoHash(l.hash, hash)) return null;
	const projeto = await interno.carregarProjeto(Number(l.projeto_id));
	if (!projeto) return null;
	if (projeto.ativo === 'N' && !l.projeto_inativo_em) {
		await interno.acompanharInativo(projeto);
		l.projeto_inativo_em = regras.agora();
	}
	if (!regras.situacaoLink(l, projeto).ativo) return null;
	return { id: Number(l.id), hash: l.hash, nome: l.nome, filial: Number(l.filial) || null, projeto };
}

async function linkDaRequisicao(req, res) {
	const link = await localizar(req.body && req.body.token);
	if (link) {
		// Ações do cliente: auditoria com o nome da pessoa do link (sem usuário do sistema)
		req.userId = 0;
		req.origemAuditoria = 'PORTAL_CLIENTE';
		req._usuarioAuditoria = { apelido: 'PORTAL', nome: `${link.nome} (cliente, pelo portal)` };
		return link;
	}
	const ip = req.ipVisitante;
	limites.invalidosPorIp.consumir(ip);
	if (limites.invalidosPorIp.bloqueado(ip)) muitasTentativas(res, limites.invalidosPorIp.segundosRestantes(ip));
	else naoEncontrado(res);
	return null;
}

async function registrarAcesso(req, link, acao) {
	const t = regras.agora();
	await executar(`INSERT INTO ${PUB()}.projeto_portal_acesso (LINK_ID, DATA_HORA, IP, NAVEGADOR, ACAO) VALUES (:id, :t, :ip, :nav, :acao)`,
		{ id: link.id, t, ip: String(req.ipVisitante || '').slice(0, 45), nav: req.navegadorVisitante || null, acao });
	if (acao === 'V') {
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET PRIMEIRO_ACESSO = COALESCE(PRIMEIRO_ACESSO, :t), ULTIMO_ACESSO = :t, ACESSOS = ACESSOS + 1 WHERE ID = :id`, { id: link.id, t });
	} else {
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET ULTIMO_ACESSO = :t WHERE ID = :id`, { id: link.id, t });
	}
}

function erroServidor(res, erro, onde) {
	if (erro instanceof bancoEmpresa.ErroSemEmpresa) return naoEncontrado(res);
	console.error(`[Portal do cliente] ${onde}:`, erro && erro.message ? erro.message : erro);
	if (!res.headersSent) res.status(503).json({ message: 'Não foi possível atender agora. Tente de novo em alguns minutos.' });
}

function limiteDoLink(res, limite, link) {
	if (limite.consumir(`L${link.id}`)) return true;
	muitasTentativas(res, limite.segundosRestantes(`L${link.id}`));
	return false;
}

/* ---------- Dados da página ---------- */

/** Tarefas e marcos visíveis ao cliente (sem as canceladas), na ordem da estrutura. */
async function tarefasVisiveis(projeto) {
	const linhas = await consultar(`SELECT t.ID id, t.PAI_ID pai_id, t.TIPO tipo, TRIM(t.TITULO) titulo, t.SITUACAO situacao, t.PERCENTUAL percentual,
			DATE_FORMAT(NULLIF(t.INICIO_PREVISTO, '0000-00-00'), '%Y-%m-%d') inicio_previsto, DATE_FORMAT(NULLIF(t.FIM_PREVISTO, '0000-00-00'), '%Y-%m-%d') fim_previsto,
			DATE_FORMAT(NULLIF(t.INICIO_REAL, '0000-00-00'), '%Y-%m-%d') inicio_real, DATE_FORMAT(NULLIF(t.FIM_REAL, '0000-00-00'), '%Y-%m-%d') fim_real,
			t.PEDE_APROVACAO pede_aprovacao, t.APROVACAO_SITUACAO aprovacao_situacao, DATE_FORMAT(t.APROVACAO_EM, '%Y-%m-%d %H:%i:%s') aprovacao_em,
			t.APROVACAO_PESSOA aprovacao_pessoa, t.RESPONSAVEL_ID responsavel_id, t.ATIVIDADE_ID atividade_id, t.VERSAO versao
		FROM ${PUB()}.projeto_tarefa t ${F.JUNCAO_ESTRUTURA()}
		WHERE t.PROJETO_ID = :p AND t.VISIVEL_CLIENTE = 'S' AND t.SITUACAO <> 'X'
		ORDER BY ${F.ESTRUTURA}`, { p: projeto.id });
	return linhas.map((t) => ({ ...t, id: Number(t.id), pai_id: Number(t.pai_id) || null, percentual: Number(t.percentual) || 0 }));
}

/** Uma tarefa visível do link pela chave opaca (null se não for do link). */
async function tarefaDaChave(link, chave) {
	const c = String(chave || '');
	if (!/^t[a-f0-9]{20}$/.test(c)) return null;
	return (await tarefasVisiveis(link.projeto)).find((t) => regras.chave(link.hash, 'T', t.id) === c) || null;
}

/** Registros visíveis (comentários e respostas do cliente) do projeto: do projeto todo ou de tarefas visíveis. */
async function registrosVisiveis(projeto, idsTarefas) {
	return consultar(`SELECT r.ID id, r.TAREFA_ID tarefa_id, r.TIPO tipo, r.EVENTO evento, r.TEXTO texto, r.USUARIO_ID usuario_id,
			r.PORTAL_LINK_ID link_id, r.AUTOR_EXTERNO autor_externo, DATE_FORMAT(r.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora,
			DATE_FORMAT(r.EDITADO_EM, '%Y-%m-%d %H:%i:%s') editado_em
		FROM ${PUB()}.projeto_registro r
		WHERE r.PROJETO_ID = :p AND r.APAGADO = 'N' AND r.VISIVEL_CLIENTE = 'S' AND (r.TIPO = 'C' OR r.PORTAL_LINK_ID IS NOT NULL)
			AND (r.TAREFA_ID IS NULL${idsTarefas.length ? ' OR r.TAREFA_ID IN (:ids)' : ''})
		ORDER BY r.DATA_HORA DESC, r.ID DESC LIMIT 300`, { p: projeto.id, ids: idsTarefas.length ? idsTarefas : [0] });
}

async function anexosDosRegistros(ids) {
	if (!ids.length) return [];
	return consultar(`SELECT a.ID id, a.REGISTRO_ID registro_id, a.NOME nome, a.MIME mime, a.TAMANHO tamanho, IF(a.MINIATURA IS NULL, 'N', 'S') miniatura
		FROM ${PUB()}.projeto_anexo a WHERE a.REGISTRO_ID IN (:ids) ORDER BY a.ID`, { ids });
}

async function empresaDoPortal(filial) {
	const [e] = await consultar(`SELECT FILIAL filial, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome,
		TRIM(CIDADE) cidade, TRIM(ESTADO) uf, TRIM(TELEFONE) telefone, LOGOMARCA logomarca, LOGONFE logonfe
		FROM ${bancoEmpresa.banco('principal')}.empresas WHERE ${Number(filial) > 0 ? 'FILIAL = :filial' : "COALESCE(ATIVO, 'S') <> 'N'"} ORDER BY FILIAL LIMIT 1`, { filial: Number(filial) || 0 });
	if (!e) return { nome: '', cidade: '', uf: '', telefone: '', logo: null };
	const tipo = (b) => {
		const hex = b.subarray(0, 4).toString('hex').toUpperCase();
		if (hex.startsWith('FFD8')) return 'image/jpeg';
		if (hex.startsWith('89504E47')) return 'image/png';
		if (hex.startsWith('47494638')) return 'image/gif';
		return null;
	};
	const imagem = [e.logomarca, e.logonfe].map((b) => (b ? Buffer.from(b) : null)).find((b) => b && b.length > 0 && b.length <= 400 * 1024 && tipo(b));
	const valido = (t) => (/[\p{L}\p{N}]/u.test(String(t ?? '')) ? String(t).trim() : '');
	const telefone = String(e.telefone || '').replace(/\D/g, '').length >= 10 ? String(e.telefone).trim() : '';
	return {
		nome: e.nome || '', cidade: valido(e.cidade), uf: valido(e.uf), telefone,
		logo: imagem ? `data:${tipo(imagem)};base64,${imagem.toString('base64')}` : null,
	};
}

/** Quem escreveu, como o cliente vê: o cliente (nome), o responsável do projeto (nome) ou "Equipe <empresa>". */
function autorParaCliente(r, projeto, empresa) {
	if (Number(r.link_id) > 0) return { nome: String(r.autor_externo || 'Cliente').trim(), cliente: true };
	if (projeto.responsavel_id && Number(r.usuario_id) === projeto.responsavel_id && projeto.nome_responsavel) {
		return { nome: projeto.nome_responsavel, cliente: false, responsavel: true };
	}
	return { nome: empresa.nome ? `Equipe ${empresa.nome}` : 'Equipe do projeto', cliente: false };
}

const datasDaTarefa = (t) => ({
	inicio_previsto: t.inicio_previsto || null, fim_previsto: t.fim_previsto || null, inicio_real: t.situacao === 'A' ? null : (t.inicio_real || null),
	fim_real: t.situacao === 'C' ? (t.fim_real || null) : null,
});

/** Tudo o que a página mostra (e nada além disso). */
async function dadosDoPortal(link) {
	const { projeto } = link;
	const [tarefas, empresa, fisico] = await Promise.all([
		tarefasVisiveis(projeto),
		empresaDoPortal(link.filial),
		saude.disponivel().then((ok) => (ok ? saude.fisicoDoProjeto(projeto.id) : { fisico: null })),
	]);
	const chaveT = new Map(tarefas.map((t) => [t.id, regras.chave(link.hash, 'T', t.id)]));
	const registros = await registrosVisiveis(projeto, tarefas.map((t) => t.id));
	const anexos = await anexosDosRegistros(registros.filter((r) => r.tipo === 'C').map((r) => r.id));
	const visiveis = new Set(tarefas.map((t) => t.id));

	const paraTarefa = (t) => ({
		chave: chaveT.get(t.id), titulo: t.titulo, situacao: regras.situacaoCliente(t.situacao), concluida: t.situacao === 'C',
		percentual: t.situacao === 'C' ? 100 : Math.round(t.percentual), ...datasDaTarefa(t),
		mae: t.pai_id && visiveis.has(t.pai_id) ? chaveT.get(t.pai_id) : null,
		pede_aprovacao: t.pede_aprovacao === 'S',
		aprovacao: regras.aprovacao(t) || null,
		aprovacao_nome: regras.APROVACAO_NOME[regras.aprovacao(t)] || '',
		aprovacao_em: ['A', 'J'].includes(t.aprovacao_situacao) ? t.aprovacao_em : null,
		aprovacao_pessoa: ['A', 'J'].includes(t.aprovacao_situacao) ? (t.aprovacao_pessoa || '') : '',
		pode_responder: regras.podeResponder(t),
	});
	const comentarios = registros.map((r) => {
		const autor = autorParaCliente(r, projeto, empresa);
		return {
			chave: regras.chave(link.hash, 'C', r.id),
			tipo: r.tipo === 'C' ? 'comentario' : ({ aprovacao: 'aprovacao', ajuste: 'ajuste' }[r.evento] || 'evento'),
			tarefa: r.tarefa_id ? (chaveT.get(Number(r.tarefa_id)) || null) : null,
			autor: autor.nome, do_cliente: autor.cliente, responsavel: !!autor.responsavel,
			texto: r.texto || '', data_hora: r.data_hora, editado: !!r.editado_em,
			arquivos: anexos.filter((a) => a.registro_id === r.id).map((a) => ({
				chave: regras.chave(link.hash, 'A', a.id), nome: a.nome, tamanho: Number(a.tamanho) || 0,
				imagem: /^image\//.test(String(a.mime || '')), miniatura: a.miniatura === 'S',
			})),
		};
	});
	const lista = tarefas.map(paraTarefa);
	const valeAte = regras.situacaoLink(await linkCompleto(link.id), projeto).vale_ate;
	return {
		empresa: { nome: empresa.nome, cidade: empresa.cidade, uf: empresa.uf, telefone: empresa.telefone, logo: empresa.logo },
		pessoa: { nome: link.nome },
		link: { vale_ate: valeAte },
		projeto: {
			nome: projeto.descricao || '', cliente: projeto.nome_cliente || '', responsavel: projeto.nome_responsavel || '',
			inicio_previsto: projeto.inicio_previsto, fim_previsto: projeto.fim_previsto, inicio_real: projeto.inicio_real, fim_real: projeto.fim_real,
			situacao: projeto.fim_real ? 'Concluído' : (projeto.ativo === 'N' ? 'Encerrado' : (projeto.inicio_real ? 'Em andamento' : 'Planejado')),
			percentual: fisico && fisico.fisico !== null && fisico.fisico !== undefined ? Math.round(Number(fisico.fisico)) : null,
		},
		marcos: lista.filter((t, i) => tarefas[i].tipo === 'M'),
		tarefas: lista.filter((t, i) => tarefas[i].tipo !== 'M'),
		comentarios,
		limites: {
			texto: regras.MAX_TEXTO, motivo: regras.MAX_MOTIVO, arquivos: regras.MAX_ARQUIVOS, tamanho_arquivo: anexosDisco.TAMANHO_MAX,
			parte: PARTE_MAX, extensoes: Object.keys(anexosDisco.LISTA),
		},
	};
}

async function linkCompleto(id) {
	const [l] = await consultar(`SELECT DATE_FORMAT(EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira_em, DATE_FORMAT(REVOGADO_EM, '%Y-%m-%d %H:%i:%s') revogado_em,
		DATE_FORMAT(PROJETO_INATIVO_EM, '%Y-%m-%d %H:%i:%s') projeto_inativo_em FROM ${PUB()}.projeto_portal_link WHERE ID = :id`, { id });
	return l || {};
}

/* ---------- Rotas ---------- */

/** POST /projeto_portal_publico/conferir */
async function conferir(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (link) res.status(204).send();
	} catch (erro) {
		erroServidor(res, erro, 'conferir');
	}
}

/** POST /projeto_portal_publico/abrir */
async function abrir(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		await registrarAcesso(req, link, 'V');
		res.set('Cache-Control', 'no-store');
		res.json(await dadosDoPortal(link));
	} catch (erro) {
		erroServidor(res, erro, 'abrir');
	}
}

/** POST /projeto_portal_publico/arquivo — { token, anexo, miniatura } o arquivo (binário). */
async function arquivo(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		if (!limiteDoLink(res, limites.arquivosPorLink, link)) return;
		const chave = String((req.body || {}).anexo || '');
		if (!/^a[a-f0-9]{20}$/.test(chave)) return naoEncontrado(res);
		const tarefas = await tarefasVisiveis(link.projeto);
		const registros = (await registrosVisiveis(link.projeto, tarefas.map((t) => t.id))).filter((r) => r.tipo === 'C');
		const lista = registros.length ? await consultar(`SELECT a.ID id, a.NOME nome, a.MIME mime, a.ARQUIVO arquivo, a.MINIATURA miniatura
			FROM ${PUB()}.projeto_anexo a WHERE a.REGISTRO_ID IN (:ids)`, { ids: registros.map((r) => r.id) }) : [];
		const a = lista.find((x) => regras.chave(link.hash, 'A', x.id) === chave);
		if (!a) return res.status(404).json({ message: 'Arquivo não encontrado (o comentário pode ter sido retirado do portal).' });
		const miniatura = !!(req.body || {}).miniatura && !!a.miniatura;
		const caminho = anexosDisco.absoluto(miniatura ? a.miniatura : a.arquivo);
		if (!fs.existsSync(caminho)) return res.status(410).json({ message: `O arquivo "${a.nome}" não está mais no servidor.` });
		if (!miniatura) await registrarAcesso(req, link, 'D');
		const nome = encodeURIComponent(a.nome).replace(/['()]/g, escape);
		res.set({
			'Content-Type': miniatura ? 'image/jpeg' : (a.mime || 'application/octet-stream'),
			'Content-Disposition': `attachment; filename*=UTF-8''${nome}`,
			'Cache-Control': 'private, no-store',
			'X-Content-Type-Options': 'nosniff',
		});
		fs.createReadStream(caminho).on('error', (e) => erroServidor(res, e, 'arquivo')).pipe(res);
	} catch (erro) {
		erroServidor(res, erro, 'arquivo');
	}
}

/* ---------- Envio de arquivos em partes ---------- */

const pastaEnvios = () => path.join(anexosDisco.base(), '_portal_envios');
const caminhoEnvio = (id) => path.join(pastaEnvios(), `${id}.part`);
const caminhoMeta = (id) => path.join(pastaEnvios(), `${id}.json`);

function limparEnviosVencidos() {
	try {
		const pasta = pastaEnvios();
		if (!fs.existsSync(pasta)) return;
		const limite = Date.now() - ENVIO_VALIDADE_MS;
		for (const f of fs.readdirSync(pasta)) {
			const c = path.join(pasta, f);
			try { if (fs.statSync(c).mtimeMs < limite) fs.unlinkSync(c); } catch (e) { /* já apagado */ }
		}
	} catch (e) { /* limpeza não atrapalha o envio */ }
}

function lerMeta(id) {
	if (!ENVIO_FORMATO.test(String(id || ''))) return null;
	try { return JSON.parse(fs.readFileSync(caminhoMeta(id), 'utf8')); } catch (e) { return null; }
}

/** POST /projeto_portal_publico/arquivo_parte — { token, envio, nome, tamanho, posicao, conteudo } */
async function arquivoParte(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		if (!limiteDoLink(res, limites.partesPorLink, link)) return;
		const corpo = req.body || {};
		const conteudo = Buffer.from(String(corpo.conteudo || ''), 'base64');
		const posicao = Number(corpo.posicao) || 0;
		if (!conteudo.length || conteudo.length > PARTE_MAX) return res.status(422).json({ message: 'Parte do arquivo inválida.' });
		let id = String(corpo.envio || '');
		let meta;
		if (!id) {
			// Primeira parte: confere nome, tipo e tamanho antes de gravar
			const nome = anexosDisco.nomeLimpo(corpo.nome);
			const tamanho = Number(corpo.tamanho) || 0;
			const problemas = anexosDisco.conferir([{ originalFilename: nome, size: tamanho }]);
			if (problemas.length) return res.status(422).json({ message: problemas.join(' '), erros: problemas });
			if (posicao !== 0) return res.status(422).json({ message: 'O envio do arquivo deve começar do início.' });
			limparEnviosVencidos();
			fs.mkdirSync(pastaEnvios(), { recursive: true });
			id = crypto.randomBytes(16).toString('hex');
			meta = { link: link.id, empresa: bancoEmpresa.prefixo() || '', nome, tamanho, recebido: 0, criado: Date.now() };
		} else {
			meta = lerMeta(id);
			if (!meta || meta.link !== link.id || meta.empresa !== (bancoEmpresa.prefixo() || '') || Date.now() - meta.criado > ENVIO_VALIDADE_MS) {
				return res.status(404).json({ message: 'Envio do arquivo não encontrado ou vencido. Anexe o arquivo de novo.' });
			}
		}
		if (posicao !== meta.recebido) return res.status(409).json({ message: 'Parte fora de ordem. Anexe o arquivo de novo.', recebido: meta.recebido });
		if (meta.recebido + conteudo.length > meta.tamanho) return res.status(422).json({ message: 'O arquivo ficou maior que o informado. Anexe de novo.' });
		fs.appendFileSync(caminhoEnvio(id), conteudo);
		meta.recebido += conteudo.length;
		fs.writeFileSync(caminhoMeta(id), JSON.stringify(meta));
		res.json({ envio: id, recebido: meta.recebido, completo: meta.recebido === meta.tamanho });
	} catch (erro) {
		erroServidor(res, erro, 'arquivo_parte');
	}
}

/** Arquivos completos do envio do link: [{ id, filepath, originalFilename, size }] ou { erro }. */
function arquivosDoEnvio(link, ids) {
	const lista = [];
	for (const id of [...new Set(ids)]) {
		const meta = lerMeta(id);
		if (!meta || meta.link !== link.id || meta.empresa !== (bancoEmpresa.prefixo() || '') || meta.recebido !== meta.tamanho) {
			return { erro: 'Um dos arquivos não terminou de enviar ou venceu. Anexe de novo.' };
		}
		lista.push({ id, filepath: caminhoEnvio(id), originalFilename: meta.nome, size: meta.tamanho });
	}
	return { lista };
}

/* ---------- Comentário, aprovação e ajuste ---------- */

/** Avisa (sino) o responsável da tarefa e o do projeto, sem repetir. */
async function avisar(link, tarefa, titulo, mensagem, registroId) {
	const destino = [...new Set([tarefa && Number(tarefa.responsavel_id), link.projeto.responsavel_id].map(Number).filter(Boolean))];
	for (const usuario of destino) {
		try {
			await notificacao.criar(usuario, {
				tipo: tarefa ? 'TAREFA' : 'PROJETO', titulo: titulo.slice(0, 150), mensagem: String(mensagem || '').slice(0, 500),
				link: tarefa ? `project/tasks/view/${tarefa.id}${registroId ? `?registro=${registroId}` : ''}` : `project/project_panel?projeto=${link.projeto.id}`,
				registroTabela: tarefa ? 'projeto_tarefa' : 'projeto', registroId: tarefa ? tarefa.id : link.projeto.id,
			});
		} catch (erro) {
			console.error('[Portal do cliente] aviso não enviado:', erro && erro.message ? erro.message : erro);
		}
	}
}

const trecho = (t, max = 180) => {
	const s = String(t || '').replace(/\s+/g, ' ').trim();
	return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** Registro do cliente na linha do tempo (visível no portal). */
async function inserirRegistro(link, tarefa, { tipo, evento, texto, dados }, transaction) {
	const [id] = await executar(`INSERT INTO ${PUB()}.projeto_registro (PROJETO_ID, TAREFA_ID, ATIVIDADE_ID, TIPO, EVENTO, TEXTO, DADOS, USUARIO_ID, DATA_HORA,
			VISIVEL_CLIENTE, PORTAL_LINK_ID, AUTOR_EXTERNO)
		VALUES (:p, :tarefa, :atividade, :tipo, :evento, :texto, :dados, 0, :agora, 'S', :link, :autor)`, {
		p: link.projeto.id, tarefa: tarefa ? tarefa.id : null, atividade: tarefa ? (Number(tarefa.atividade_id) || null) : null,
		tipo, evento, texto, dados: dados ? JSON.stringify(dados) : null, agora: regras.agora(), link: link.id, autor: String(link.nome).slice(0, 120),
	}, transaction, QueryTypes.INSERT);
	return Number(id);
}

async function registrarLogTarefa(req, tarefa, campo, rotulo, antes, depois) {
	await auditoria.registrar(req, {
		...T().LOG, rotulos: { ...T().ROTULOS, [campo]: rotulo }, registroId: tarefa.id, acao: 'A',
		antes: { [campo]: antes }, depois: { [campo]: depois }, descricao: `${tarefa.id} - ${tarefa.titulo}`,
	});
}

/** POST /projeto_portal_publico/comentar — { token, tarefa, texto, arquivos } */
async function comentar(req, res) {
	let arquivos = [];
	const gravados = [];
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		if (!limiteDoLink(res, limites.gravacoesPorLink, link)) return;
		const corpo = req.body || {};
		let tarefa = null;
		if (corpo.tarefa) {
			tarefa = await tarefaDaChave(link, corpo.tarefa);
			if (!tarefa) return res.status(404).json({ message: 'Tarefa não encontrada no portal (pode ter sido retirada).' });
		}
		const ids = Array.isArray(corpo.arquivos) ? corpo.arquivos.map(String) : [];
		const erros = [];
		if (ids.length > regras.MAX_ARQUIVOS) erros.push(`Envie no máximo ${regras.MAX_ARQUIVOS} arquivos por comentário.`);
		const envio = arquivosDoEnvio(link, ids.slice(0, regras.MAX_ARQUIVOS));
		if (envio.erro) erros.push(envio.erro);
		arquivos = envio.lista || [];
		const { texto, erros: errosTexto } = regras.lerTexto(corpo.texto, arquivos.length > 0);
		erros.push(...errosTexto);
		if (!envio.erro) erros.push(...anexosDisco.conferir(arquivos));
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });

		const anexos = [];
		for (const a of arquivos) {
			// gravar() apaga o temporário (.part); o .json sai logo depois
			const g = await anexosDisco.gravar(a);
			gravados.push(g.arquivo, g.miniatura);
			anexos.push(g);
			fs.unlink(caminhoMeta(a.id), () => {});
		}
		const quando = regras.agora();
		let registroId = 0;
		await db.transaction(async (transaction) => {
			registroId = await inserirRegistro(link, tarefa, { tipo: 'C', evento: 'comentario', texto }, transaction);
			for (const a of anexos) {
				await executar(`INSERT INTO ${PUB()}.projeto_anexo (REGISTRO_ID, PROJETO_ID, TAREFA_ID, NOME, MIME, TAMANHO, ARQUIVO, MINIATURA, LARGURA, ALTURA, USUARIO_ID, DATA_HORA)
					VALUES (:registro, :projeto, :tarefa, :nome, :mime, :tamanho, :arquivo, :miniatura, :largura, :altura, 0, :quando)`, {
					registro: registroId, projeto: link.projeto.id, tarefa: tarefa ? tarefa.id : null, nome: a.nome, mime: a.mime, tamanho: a.tamanho,
					arquivo: a.arquivo, miniatura: a.miniatura, largura: a.largura, altura: a.altura, quando,
				}, transaction, QueryTypes.INSERT);
			}
		});
		gravados.length = 0;
		await registrarAcesso(req, link, 'C');
		const descricao = [trecho(texto, 400), anexos.length ? `(${anexos.length} arquivo(s): ${anexos.map((a) => a.nome).join(', ')})` : ''].filter(Boolean).join(' ');
		if (tarefa) {
			await registrarLogTarefa(req, tarefa, 'comentario', 'Comentário do cliente', '', `Incluído pelo portal: ${descricao}`);
		} else {
			await auditoria.registrar(req, {
				...interno.LOG, registroId: link.projeto.id, acao: 'A', descricao: 'portal do cliente: comentário do cliente',
				antes: { portal: '' }, depois: { portal: `Comentário de ${link.nome} pelo portal: ${descricao}` },
			});
		}
		await avisar(link, tarefa, `${link.nome} (cliente) comentou: ${tarefa ? tarefa.titulo : link.projeto.descricao}`,
			trecho(texto) || 'Anexou arquivos pelo portal do cliente.', registroId);
		res.status(201).json({ message: 'Comentário enviado. A equipe do projeto foi avisada.', ...(await dadosDoPortal(link)) });
	} catch (erro) {
		anexosDisco.apagar(gravados);
		if (erro instanceof anexosDisco.ErroAnexo) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		erroServidor(res, erro, 'comentar');
	}
}

/** Tarefa da resposta (aprovar ou pedir ajuste): visível, pedindo aprovação e em revisão sem resposta. */
async function tarefaParaResponder(req, res, link) {
	const tarefa = await tarefaDaChave(link, (req.body || {}).tarefa);
	if (!tarefa) { res.status(404).json({ message: 'Tarefa não encontrada no portal (pode ter sido retirada).' }); return null; }
	if (!regras.podeResponder(tarefa)) {
		const a = regras.aprovacao(tarefa);
		res.status(409).json({
			message: a === 'A' ? 'Esta tarefa já foi aprovada.' : a === 'J' ? 'O ajuste desta tarefa já foi pedido: aguarde a equipe enviar de novo para revisão.'
				: 'Esta tarefa não está aguardando a sua aprovação agora.',
			...(await dadosDoPortal(link)),
		});
		return null;
	}
	return tarefa;
}

/** POST /projeto_portal_publico/aprovar — { token, tarefa, texto } (aprova; a equipe conclui a tarefa). */
async function aprovar(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		if (!limiteDoLink(res, limites.gravacoesPorLink, link)) return;
		const tarefa = await tarefaParaResponder(req, res, link);
		if (!tarefa) return;
		const { texto, erros } = regras.lerTexto((req.body || {}).texto, true, regras.MAX_MOTIVO);
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		const quando = regras.agora();
		let registroId = 0;
		let mudou = false;
		await db.transaction(async (transaction) => {
			const [r] = await executar(`UPDATE ${PUB()}.projeto_tarefa SET APROVACAO_SITUACAO = 'A', APROVACAO_EM = :quando, APROVACAO_LINK_ID = :link, APROVACAO_PESSOA = :pessoa
				WHERE ID = :id AND SITUACAO = 'R' AND PEDE_APROVACAO = 'S' AND APROVACAO_SITUACAO IS NULL AND VERSAO = :versao`,
			{ quando, link: link.id, pessoa: String(link.nome).slice(0, 120), id: tarefa.id, versao: tarefa.versao }, transaction);
			mudou = Number(r && (r.affectedRows ?? r.changedRows)) > 0;
			if (!mudou) return;
			registroId = await inserirRegistro(link, tarefa, {
				tipo: 'E', evento: 'aprovacao', texto: `Aprovada pelo cliente (${link.nome})${texto ? `: ${texto}` : ''}`,
				dados: { aprovacao: 'A', pessoa: link.nome },
			}, transaction);
		});
		if (!mudou) return res.status(409).json({ message: 'A tarefa mudou enquanto você respondia. Confira de novo.', ...(await dadosDoPortal(link)) });
		await registrarAcesso(req, link, 'A');
		await registrarLogTarefa(req, tarefa, 'aprovacao', 'Aprovação do cliente', regras.APROVACAO_NOME.P, `${regras.APROVACAO_NOME.A} (${link.nome})${texto ? `: ${trecho(texto, 300)}` : ''}`);
		await avisar(link, tarefa, `${link.nome} (cliente) aprovou: ${tarefa.titulo}`,
			`${texto ? `${trecho(texto)} — ` : ''}A tarefa continua em revisão: conclua-a quando estiver tudo certo.`, registroId);
		res.json({ message: 'Aprovação registrada. Obrigado! A equipe do projeto foi avisada.', ...(await dadosDoPortal(link)) });
	} catch (erro) {
		erroServidor(res, erro, 'aprovar');
	}
}

/** POST /projeto_portal_publico/ajuste — { token, tarefa, motivo } (a tarefa volta para "Em andamento"). */
async function ajuste(req, res) {
	try {
		const link = await linkDaRequisicao(req, res);
		if (!link) return;
		if (!limiteDoLink(res, limites.gravacoesPorLink, link)) return;
		const tarefa = await tarefaParaResponder(req, res, link);
		if (!tarefa) return;
		const { texto: motivo, erros } = regras.lerTexto((req.body || {}).motivo, false, regras.MAX_MOTIVO);
		if (!motivo) erros.splice(0, erros.length, 'Conte o que precisa ser ajustado.');
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		const quando = regras.agora();
		let registroId = 0;
		let mudou = false;
		await db.transaction(async (transaction) => {
			// "Em revisão" → "Em andamento", como a troca de situação da tela de tarefas (VERSAO contra alteração simultânea)
			const [r] = await executar(`UPDATE ${PUB()}.projeto_tarefa SET SITUACAO = 'E', INICIO_REAL = COALESCE(NULLIF(INICIO_REAL, '0000-00-00'), :hoje),
					APROVACAO_SITUACAO = 'J', APROVACAO_EM = :quando, APROVACAO_LINK_ID = :link, APROVACAO_PESSOA = :pessoa,
					VERSAO = VERSAO + 1, DATA_ALTERACAO = :quando, ALTERADO_POR = 0
				WHERE ID = :id AND SITUACAO = 'R' AND PEDE_APROVACAO = 'S' AND APROVACAO_SITUACAO IS NULL AND VERSAO = :versao`,
			{ hoje: quando.slice(0, 10), quando, link: link.id, pessoa: String(link.nome).slice(0, 120), id: tarefa.id, versao: tarefa.versao }, transaction);
			mudou = Number(r && (r.affectedRows ?? r.changedRows)) > 0;
			if (!mudou) return;
			registroId = await inserirRegistro(link, tarefa, {
				tipo: 'E', evento: 'ajuste', texto: `Ajuste pedido pelo cliente (${link.nome}): ${motivo}`,
				dados: { aprovacao: 'J', pessoa: link.nome, situacao: { antes: 'R', depois: 'E' } },
			}, transaction);
			if (tarefa.pai_id) await T().recalcularMae(tarefa.pai_id, transaction);
		});
		if (!mudou) return res.status(409).json({ message: 'A tarefa mudou enquanto você respondia. Confira de novo.', ...(await dadosDoPortal(link)) });
		await registrarAcesso(req, link, 'J');
		await registrarLogTarefa(req, tarefa, 'situacao', 'Situação', T().SITUACAO_NOME.R, `${T().SITUACAO_NOME.E} (ajuste pedido pelo cliente ${link.nome}: ${trecho(motivo, 300)})`);
		await avisar(link, tarefa, `${link.nome} (cliente) pediu ajuste: ${tarefa.titulo}`, `${trecho(motivo)} — a tarefa voltou para "Em andamento".`, registroId);
		res.json({ message: 'Pedido de ajuste enviado. A equipe do projeto foi avisada.', ...(await dadosDoPortal(link)) });
	} catch (erro) {
		erroServidor(res, erro, 'ajuste');
	}
}

module.exports = {
	chaveFront, limitePorIp, conferir, abrir, arquivo, arquivoParte, comentar, aprovar, ajuste,
	_interno: { localizar, dadosDoPortal, autorParaCliente, limites, PARTE_MAX, MENSAGEM_INVALIDO },
};
