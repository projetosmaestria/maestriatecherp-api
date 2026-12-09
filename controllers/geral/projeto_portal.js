const nodemailer = require('nodemailer');
const { QueryTypes } = require('sequelize');
const db = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const regras = require('../../utils/projeto_portal');
const linkCalc = require('../../services/compras/cotacao_link');
const xkeychat = require('../../services/integracao/xkeychat');
const fila = require('../../services/integracao/xkeychat_fila');
const { smtpDaEmpresa } = require('../financeiro/faturamento_acoes');

/*
 * Portal do cliente do projeto — lado da equipe (gestão de projetos, etapa 7a; decisões em
 * docs/projetos/gestao_projetos_decisoes.md). Card "Portal do cliente" do Painel do projeto.
 *
 *   GET  /projeto/:id/portal                         links (pessoa, validade, situação, último acesso, nº de acessos),
 *                                                    sugestão de pessoa (cliente do projeto) e os comentários do portal
 *   GET  /projeto/:id/portal/acessos?link=           acessos de um link (data, IP, navegador, ação)
 *   POST /projeto/:id/portal/links                   { nome, email, telefone, validade_dias, empresa } gera o link de uma pessoa
 *   POST /projeto/:id/portal/links/:link/novo_codigo  código novo (o anterior deixa de funcionar)
 *   POST /projeto/:id/portal/links/:link/renovar     { validade_dias } nova validade a partir de hoje
 *   POST /projeto/:id/portal/links/:link/revogar     encerra o link
 *   POST /projeto/:id/portal/links/:link/envio       { canal C|W|E, para } registra o envio (copiado, WhatsApp Web, mailto:)
 *   POST /projeto/:id/portal/links/:link/whatsapp    { link, para } pelo XKEYchat da empresa do link (409 sem_xkeychat sem ele)
 *   POST /projeto/:id/portal/links/:link/email       { link, para } pelo SMTP da empresa do link (422 sem_smtp sem ele)
 *   POST /projeto/:id/portal/comentarios             { texto, tarefa? } resposta da equipe, visível ao cliente
 *
 * Consultar: 1023.01; gerar, enviar, renovar, revogar e responder: 1023.08 (403 com o caminho). O código do link só
 * sai na geração (em `link.codigo`): o banco guarda o SHA-256. O front (ProjectPanel::portal) cifra o código com o CNPJ
 * (LinkPublico, contexto "portal") e monta a URL <front>/portal/<código>. Tudo vai para o log do projeto.
 */

const PUB = () => bancoEmpresa.banco('publico');
const PRI = () => bancoEmpresa.banco('principal');
const consultar = (sql, replacements, transaction) => db.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction, type) => db.query(sql, { replacements, transaction, ...(type ? { type } : {}) });

const PERMISSAO = { consultar: '1023.01', portal: '1023.08' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras)';
const CANAIS = { W: 'WhatsApp', X: 'WhatsApp pelo MaestriaTech Chat', C: 'link copiado', E: 'e-mail' };
const ACOES = { V: 'Abriu o portal', C: 'Comentou', A: 'Aprovou uma tarefa', J: 'Pediu ajuste', D: 'Baixou um arquivo' };
const LINK_FORMATO = /^https?:\/\/[^\s"'<>]{1,400}\/portal\/[A-Za-z0-9_-]{60,200}$/;
const LOG = { tabela: 'projeto', entidade: 'Projeto', rotulos: { portal: 'Portal do cliente' } };

const projetoPk = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const linkPk = (req) => Number(req.params.link) || 0;
const escaparHtml = (t) => String(t ?? '').replace(/[&<>"']/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[x]));
const dataHoraBr = (v) => {
	const s = String(v || '');
	return /^\d{4}-\d{2}-\d{2}/.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}${s.length > 10 ? ` ${s.slice(11, 16)}` : ''}` : '';
};

function semPermissao(res, acao, funcao) {
	return res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>`,
	});
}

function erro500(res, erro, acao) {
	console.error(`Portal do cliente: erro ao ${acao}:`, erro);
	if (!res.headersSent) res.status(500).json({ message: `Erro ao ${acao}.` });
}

/* ---------- Projeto e links ---------- */

/** Projeto (o que o portal usa): { id, descricao, ativo, fim_real, ... } ou null. */
async function carregarProjeto(codigo, transaction) {
	const [p] = await consultar(`SELECT p.ID_PROJETO id, TRIM(p.DESCRICAO) descricao, IF(p.ATIVO = 'N', 'N', 'S') ativo,
			p.LIG_ID_CLIENTE cliente_id, p.LIG_ID_RESPONSAVEL responsavel_id,
			IF(p.DATA_INICIO_ESTIMADO > '1900-01-01', DATE_FORMAT(p.DATA_INICIO_ESTIMADO, '%Y-%m-%d'), NULL) inicio_previsto,
			IF(p.DATA_FIM_ESTIMADO > '1900-01-01', DATE_FORMAT(p.DATA_FIM_ESTIMADO, '%Y-%m-%d'), NULL) fim_previsto,
			IF(p.DATA_INICIO_REAL > '1900-01-01', DATE_FORMAT(p.DATA_INICIO_REAL, '%Y-%m-%d'), NULL) inicio_real,
			IF(p.DATA_FIM_REAL > '1900-01-01', DATE_FORMAT(p.DATA_FIM_REAL, '%Y-%m-%d'), NULL) fim_real,
			(SELECT TRIM(c.NOME) FROM ${PUB()}.cad_clie c WHERE c.CODIGO = p.LIG_ID_CLIENTE AND p.LIG_ID_CLIENTE > 0) nome_cliente,
			(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.LIG_ID_RESPONSAVEL AND p.LIG_ID_RESPONSAVEL > 0) nome_responsavel
		FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = :codigo AND IFNULL(p.MODELO, 'N') <> 'S'`, { codigo }, transaction).catch(async (erro) => {
		// Base sem a coluna MODELO (script_projetos_modelos.sql não aplicado)
		if (!/MODELO/.test(String(erro && erro.message))) throw erro;
		return consultar(`SELECT p.ID_PROJETO id, TRIM(p.DESCRICAO) descricao, IF(p.ATIVO = 'N', 'N', 'S') ativo, p.LIG_ID_CLIENTE cliente_id,
			p.LIG_ID_RESPONSAVEL responsavel_id, NULL inicio_previsto, NULL fim_previsto, NULL inicio_real,
			IF(p.DATA_FIM_REAL > '1900-01-01', DATE_FORMAT(p.DATA_FIM_REAL, '%Y-%m-%d'), NULL) fim_real, NULL nome_cliente, NULL nome_responsavel
			FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = :codigo`, { codigo }, transaction);
	});
	if (!p) return null;
	return { ...p, id: Number(p.id), cliente_id: Number(p.cliente_id) || 0, responsavel_id: Number(p.responsavel_id) || 0 };
}

/**
 * Projeto inativo (cancelado): grava quando a API viu isso pela primeira vez (o link vale mais 30 dias); projeto
 * reativado volta a não ter a data.
 */
async function acompanharInativo(projeto) {
	if (projeto.ativo === 'N') {
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET PROJETO_INATIVO_EM = :agora WHERE PROJETO_ID = :p AND PROJETO_INATIVO_EM IS NULL`, { agora: regras.agora(), p: projeto.id });
	} else {
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET PROJETO_INATIVO_EM = NULL WHERE PROJETO_ID = :p AND PROJETO_INATIVO_EM IS NOT NULL`, { p: projeto.id });
	}
}

const SELECT_LINK = `SELECT l.ID id, l.PROJETO_ID projeto_id, l.FILIAL filial, l.NOME nome, l.EMAIL email, l.TELEFONE telefone,
	DATE_FORMAT(l.CRIADO_EM, '%Y-%m-%d %H:%i:%s') criado_em, l.CRIADO_POR criado_por,
	DATE_FORMAT(l.CODIGO_GERADO_EM, '%Y-%m-%d %H:%i:%s') codigo_gerado_em,
	DATE_FORMAT(l.EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira_em, DATE_FORMAT(l.REVOGADO_EM, '%Y-%m-%d %H:%i:%s') revogado_em, l.REVOGADO_POR revogado_por,
	DATE_FORMAT(l.PROJETO_INATIVO_EM, '%Y-%m-%d %H:%i:%s') projeto_inativo_em,
	DATE_FORMAT(l.ENVIADO_EM, '%Y-%m-%d %H:%i:%s') enviado_em, l.ENVIADO_CANAL enviado_canal, l.ENVIADO_PARA enviado_para,
	DATE_FORMAT(l.PRIMEIRO_ACESSO, '%Y-%m-%d %H:%i:%s') primeiro_acesso, DATE_FORMAT(l.ULTIMO_ACESSO, '%Y-%m-%d %H:%i:%s') ultimo_acesso, l.ACESSOS acessos`;

const nomeVend = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = ${coluna})`;

function linkParaTela(l, projeto) {
	const s = regras.situacaoLink(l, projeto);
	return {
		id: Number(l.id), nome: l.nome, email: l.email || '', telefone: l.telefone || '', filial: Number(l.filial) || null,
		criado_em: l.criado_em, criado_por: l.nome_criado_por || '', expira_em: l.expira_em, vale_ate: s.vale_ate,
		ativo: s.ativo, situacao: s.ativo ? 'ativo' : s.motivo,
		situacao_nome: s.ativo ? 'Ativo' : { revogado: 'Revogado', vencido: 'Vencido', encerrado: 'Encerrado (projeto concluído ou cancelado)' }[s.motivo],
		revogado_em: l.revogado_em, revogado_por: l.nome_revogado_por || '',
		enviado_em: l.enviado_em, enviado_canal: l.enviado_canal || '', enviado_canal_nome: CANAIS[l.enviado_canal] || '', enviado_para: l.enviado_para || '',
		primeiro_acesso: l.primeiro_acesso, ultimo_acesso: l.ultimo_acesso, acessos: Number(l.acessos) || 0,
		whatsapp: linkCalc.celularWhatsapp(l.telefone),
	};
}

async function linksDoProjeto(projeto) {
	const linhas = await consultar(`${SELECT_LINK}, ${nomeVend('l.CRIADO_POR')} nome_criado_por, ${nomeVend('l.REVOGADO_POR')} nome_revogado_por
		FROM ${PUB()}.projeto_portal_link l WHERE l.PROJETO_ID = :p ORDER BY l.REVOGADO_EM IS NOT NULL, l.ID DESC`, { p: projeto.id });
	return linhas.map((l) => linkParaTela(l, projeto));
}

/** Empresa do link: a pedida (se liberada ao usuário) ou a primeira ativa. */
async function empresaDoLink(req, pedida) {
	const n = Number(pedida) || 0;
	if (n > 0 && (await filiais.liberada(req, n))) return n;
	const [e] = await consultar(`SELECT FILIAL filial FROM ${PRI()}.empresas WHERE COALESCE(ATIVO, 'S') <> 'N' ORDER BY FILIAL LIMIT 1`);
	return e ? Number(e.filial) : null;
}

async function nomeEmpresa(filial) {
	const [e] = filial ? await consultar(`SELECT COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), NULLIF(TRIM(NOME_REDUZ), ''), TRIM(RAZAO_SOCIAL)) nome
		FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial }) : [];
	return (e && e.nome) || 'nossa empresa';
}

/**
 * Confere a permissão (consultar ou portal), as tabelas e o projeto da rota. Responde e devolve null se não puder;
 * senão { projeto }.
 */
async function projetoDaRota(req, res, { gerenciar = false, acao = 'usar o portal do cliente' } = {}) {
	if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) { semPermissao(res, 'consultar projetos', 'Consultar (1023.01)'); return null; }
	if (gerenciar && !(await helper.verificarPermissao(PERMISSAO.portal, req.userId))) { semPermissao(res, acao, 'Portal do cliente (1023.08)'); return null; }
	if (!(await regras.disponivel())) {
		res.status(409).json({ message: 'O portal do cliente ainda não foi instalado nesta base (script_projetos_portal.sql). Fale com o suporte.', sem_portal: true });
		return null;
	}
	const projeto = await carregarProjeto(projetoPk(req));
	if (!projeto) { res.status(404).json({ message: 'Projeto não encontrado.' }); return null; }
	await acompanharInativo(projeto);
	return { projeto };
}

/** Link da rota (do projeto da rota): o registro com a situação, ou responde 404 e devolve null. */
async function linkDaRota(req, res, projeto) {
	const [l] = await consultar(`${SELECT_LINK} FROM ${PUB()}.projeto_portal_link l WHERE l.ID = :id AND l.PROJETO_ID = :p`, { id: linkPk(req), p: projeto.id });
	if (!l) { res.status(404).json({ message: 'Link do portal não encontrado.' }); return null; }
	return { ...l, id: Number(l.id), filial: Number(l.filial) || null, situacao: regras.situacaoLink(l, projeto) };
}

function exigirAtivo(res, link) {
	if (link.situacao.ativo) return true;
	const motivo = { revogado: 'foi revogado', vencido: 'venceu', encerrado: 'encerrou (projeto concluído ou cancelado há mais de 30 dias)' }[link.situacao.motivo] || 'não está ativo';
	res.status(409).json({ message: `O link de ${link.nome} ${motivo}. ${link.situacao.motivo === 'revogado' ? 'Gere um link novo para a pessoa.' : 'Renove o link para enviá-lo de novo.'}` });
	return false;
}

async function registrarLog(req, projeto, descricao, antes, depois) {
	await auditoria.registrar(req, {
		...LOG, registroId: projeto.id, acao: 'A', descricao: `portal do cliente: ${descricao}`,
		antes: { portal: antes || '' }, depois: { portal: depois || '' },
	});
}

/* ---------- Leitura ---------- */

/** Comentários do portal (do cliente e respostas da equipe visíveis a ele), os mais recentes primeiro. */
async function comentariosDoPortal(projeto, limite = 30) {
	const linhas = await consultar(`SELECT r.ID id, r.TAREFA_ID tarefa_id, r.TIPO tipo, r.EVENTO evento, r.TEXTO texto, r.USUARIO_ID usuario_id,
			r.PORTAL_LINK_ID link_id, r.AUTOR_EXTERNO autor_externo, DATE_FORMAT(r.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora,
			${nomeVend('r.USUARIO_ID')} nome_usuario, (SELECT TRIM(t.TITULO) FROM ${PUB()}.projeto_tarefa t WHERE t.ID = r.TAREFA_ID) titulo_tarefa,
			(SELECT COUNT(*) FROM ${PUB()}.projeto_anexo a WHERE a.REGISTRO_ID = r.ID) arquivos
		FROM ${PUB()}.projeto_registro r
		WHERE r.PROJETO_ID = :p AND r.APAGADO = 'N' AND r.VISIVEL_CLIENTE = 'S' AND (r.TIPO = 'C' OR r.PORTAL_LINK_ID IS NOT NULL)
		ORDER BY r.DATA_HORA DESC, r.ID DESC LIMIT ${Number(limite) || 30}`, { p: projeto.id });
	return linhas.map((l) => ({
		id: Number(l.id), tarefa_id: Number(l.tarefa_id) || null, titulo_tarefa: l.titulo_tarefa || '',
		tipo: l.tipo === 'C' ? 'comentario' : l.evento, texto: l.texto || '', data_hora: l.data_hora,
		cliente: Number(l.link_id) > 0, autor: Number(l.link_id) > 0 ? String(l.autor_externo || 'Cliente').trim() : String(l.nome_usuario || '').trim(),
		arquivos: Number(l.arquivos) || 0,
	}));
}

/** GET /projeto/:id/portal */
async function painel(req, res) {
	try {
		const r = await projetoDaRota(req, res);
		if (!r) return;
		const { projeto } = r;
		const [links, comentarios, [cliente], [contagem], podeGerenciar] = await Promise.all([
			linksDoProjeto(projeto),
			comentariosDoPortal(projeto),
			projeto.cliente_id ? consultar(`SELECT TRIM(NOME) nome, TRIM(EMAIL) email, TRIM(CELULAR) celular, TRIM(TELEFONE_COM) telefone
				FROM ${PUB()}.cad_clie WHERE CODIGO = :c`, { c: projeto.cliente_id }) : Promise.resolve([]),
			consultar(`SELECT SUM(IF(t.VISIVEL_CLIENTE = 'S' AND t.SITUACAO <> 'X', 1, 0)) visiveis,
					SUM(IF(t.VISIVEL_CLIENTE = 'S' AND ${regras.aprovacaoSql('t')} = 'P', 1, 0)) aguardando
				FROM ${PUB()}.projeto_tarefa t WHERE t.PROJETO_ID = :p`, { p: projeto.id }),
			helper.verificarPermissao(PERMISSAO.portal, req.userId),
		]);
		const email = cliente ? String(cliente.email || '').split(/[;,\s]+/)[0] : '';
		res.json({
			pode_gerenciar: !!podeGerenciar,
			projeto: { id: projeto.id, descricao: projeto.descricao, ativo: projeto.ativo, fim_real: projeto.fim_real },
			links,
			sugestao: cliente ? {
				nome: String(cliente.nome || '').trim(), email: regras.EMAIL_VALIDO.test(email) ? email : '',
				telefone: linkCalc.celularWhatsapp(cliente.celular) ? String(cliente.celular).trim() : (linkCalc.celularWhatsapp(cliente.telefone) ? String(cliente.telefone).trim() : ''),
			} : null,
			tarefas_visiveis: Number(contagem && contagem.visiveis) || 0,
			aguardando_aprovacao: Number(contagem && contagem.aguardando) || 0,
			comentarios,
			validade: { padrao: regras.VALIDADE_PADRAO, maxima: regras.VALIDADE_MAX, dias_apos_fim: regras.DIAS_APOS_FIM },
		});
	} catch (erro) {
		erro500(res, erro, 'carregar o portal do cliente');
	}
}

/** GET /projeto/:id/portal/acessos?link= */
async function acessos(req, res) {
	try {
		const r = await projetoDaRota(req, res);
		if (!r) return;
		const id = Number((req.query || {}).link) || 0;
		const limite = Math.min(Math.max(Number((req.query || {}).limit) || 100, 1), 500);
		const linhas = await consultar(`SELECT a.ID id, a.LINK_ID link_id, l.NOME nome, DATE_FORMAT(a.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora,
				a.IP ip, a.NAVEGADOR navegador, a.ACAO acao
			FROM ${PUB()}.projeto_portal_acesso a JOIN ${PUB()}.projeto_portal_link l ON l.ID = a.LINK_ID
			WHERE l.PROJETO_ID = :p${id ? ' AND l.ID = :id' : ''} ORDER BY a.DATA_HORA DESC, a.ID DESC LIMIT ${limite}`, { p: r.projeto.id, id });
		res.json({
			data: linhas.map((a) => ({ ...a, id: Number(a.id), link_id: Number(a.link_id), acao_nome: ACOES[a.acao] || a.acao })),
		});
	} catch (erro) {
		erro500(res, erro, 'listar os acessos do portal');
	}
}

/* ---------- Gerar, renovar, revogar ---------- */

/** Mensagem do envio ({link} fica para depois). */
function mensagemDoEnvio(link, projeto, empresa) {
	return `Olá, ${link.nome}! Acompanhe o andamento do projeto "${projeto.descricao}" da ${empresa} pelo link abaixo: tarefas, prazos e comentários, `
		+ `e responda por lá quando pedirmos a sua aprovação.\n{link}\nO link é pessoal: não encaminhe a outras pessoas.`;
}

function respostaDoCodigo(link, projeto, token, empresa, extra = {}) {
	return {
		// Mostrado só agora (o banco guarda o hash). Dentro de um objeto: o filtro de credenciais (utils/credenciais.js)
		// tira das respostas os campos de texto com "token" no nome
		link: { codigo: token },
		dados: linkParaTela(link, projeto),
		mensagem: mensagemDoEnvio(link, projeto, empresa),
		empresa,
		whatsapp: linkCalc.celularWhatsapp(link.telefone),
		...extra,
	};
}

async function comXkeychat(filial) {
	try { return !!(filial && (await xkeychat.ativo(filial))); } catch (e) { return false; }
}

/** POST /projeto/:id/portal/links */
async function gerar(req, res) {
	try {
		const r = await projetoDaRota(req, res, { gerenciar: true, acao: 'gerar o link do portal do cliente' });
		if (!r) return;
		const { projeto } = r;
		const corpo = req.body || {};
		const pessoa = regras.lerPessoa(corpo);
		const dias = regras.diasValidade(corpo.validade_dias);
		if (dias === null) pessoa.erros.push(`Validade: de 1 a ${regras.VALIDADE_MAX} dias.`);
		if (pessoa.erros.length) return res.status(422).json({ message: pessoa.erros.join('<br>'), erros: pessoa.erros });
		const situacao = regras.situacaoLink({ expira_em: regras.somarDias(regras.agora(), dias) }, projeto);
		if (!situacao.ativo) {
			return res.status(409).json({ message: 'O projeto foi concluído ou cancelado há mais de 30 dias: o portal do cliente não pode mais ser aberto.' });
		}
		const filial = await empresaDoLink(req, corpo.empresa);
		const token = linkCalc.gerarToken();
		const criado = regras.agora();
		const [id] = await executar(`INSERT INTO ${PUB()}.projeto_portal_link (PROJETO_ID, FILIAL, NOME, EMAIL, TELEFONE, TOKEN_HASH, CRIADO_EM, CRIADO_POR, CODIGO_GERADO_EM, EXPIRA_EM, PROJETO_INATIVO_EM)
			VALUES (:p, :filial, :nome, :email, :telefone, :hash, :criado, :usuario, :criado, :expira, :inativo)`, {
			p: projeto.id, filial, nome: pessoa.nome, email: pessoa.email, telefone: pessoa.telefone, hash: linkCalc.hashToken(token),
			criado, usuario: Number(req.userId) || 0, expira: regras.somarDias(criado, dias), inativo: projeto.ativo === 'N' ? criado : null,
		}, null, QueryTypes.INSERT);
		const [l] = await consultar(`${SELECT_LINK} FROM ${PUB()}.projeto_portal_link l WHERE l.ID = :id`, { id: Number(id) });
		const vale = regras.situacaoLink(l, projeto).vale_ate;
		await registrarLog(req, projeto, `link gerado para ${pessoa.nome}`, '', `Link de ${pessoa.nome}${pessoa.email ? ` (${pessoa.email})` : ''} gerado, válido até ${dataHoraBr(vale)}`);
		const empresa = await nomeEmpresa(filial);
		res.status(201).json({
			message: `Link do portal gerado para ${pessoa.nome}.`,
			...respostaDoCodigo(l, projeto, token, empresa, { xkeychat: await comXkeychat(filial) }),
		});
	} catch (erro) {
		erro500(res, erro, 'gerar o link do portal');
	}
}

/** POST /projeto/:id/portal/links/:link/novo_codigo — código novo (o anterior deixa de funcionar). */
async function novoCodigo(req, res) {
	try {
		const r = await projetoDaRota(req, res, { gerenciar: true, acao: 'gerar o link do portal do cliente' });
		if (!r) return;
		const { projeto } = r;
		const l = await linkDaRota(req, res, projeto);
		if (!l || !exigirAtivo(res, l)) return;
		const token = linkCalc.gerarToken();
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET TOKEN_HASH = :hash, CODIGO_GERADO_EM = :agora WHERE ID = :id`,
			{ hash: linkCalc.hashToken(token), agora: regras.agora(), id: l.id });
		await registrarLog(req, projeto, `código novo do link de ${l.nome}`, `Link de ${l.nome}: código anterior`, `Link de ${l.nome}: código novo (o anterior deixou de funcionar)`);
		res.json({
			message: `Código novo gerado para ${l.nome}. O link anterior deixou de funcionar.`,
			...respostaDoCodigo(l, projeto, token, await nomeEmpresa(l.filial), { xkeychat: await comXkeychat(l.filial) }),
		});
	} catch (erro) {
		erro500(res, erro, 'gerar o código novo do link');
	}
}

/** POST /projeto/:id/portal/links/:link/renovar — { validade_dias } a partir de hoje. */
async function renovar(req, res) {
	try {
		const r = await projetoDaRota(req, res, { gerenciar: true, acao: 'renovar o link do portal do cliente' });
		if (!r) return;
		const { projeto } = r;
		const l = await linkDaRota(req, res, projeto);
		if (!l) return;
		if (l.situacao.motivo === 'revogado') return res.status(409).json({ message: `O link de ${l.nome} foi revogado: gere um link novo para a pessoa.` });
		const dias = regras.diasValidade((req.body || {}).validade_dias);
		if (dias === null) return res.status(422).json({ message: `Validade: de 1 a ${regras.VALIDADE_MAX} dias.`, erros: ['Validade inválida.'] });
		const expira = regras.somarDias(regras.agora(), dias);
		const nova = regras.situacaoLink({ ...l, expira_em: expira }, projeto);
		if (!nova.ativo) return res.status(409).json({ message: 'O projeto foi concluído ou cancelado há mais de 30 dias: o link não pode ser renovado.' });
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET EXPIRA_EM = :expira WHERE ID = :id`, { expira, id: l.id });
		await registrarLog(req, projeto, `link de ${l.nome} renovado`, `Link de ${l.nome} válido até ${dataHoraBr(l.situacao.vale_ate)}`, `Link de ${l.nome} válido até ${dataHoraBr(nova.vale_ate)}`);
		res.json({ message: `Link de ${l.nome} válido até ${dataHoraBr(nova.vale_ate)}.`, vale_ate: nova.vale_ate });
	} catch (erro) {
		erro500(res, erro, 'renovar o link');
	}
}

/** POST /projeto/:id/portal/links/:link/revogar */
async function revogar(req, res) {
	try {
		const r = await projetoDaRota(req, res, { gerenciar: true, acao: 'revogar o link do portal do cliente' });
		if (!r) return;
		const { projeto } = r;
		const l = await linkDaRota(req, res, projeto);
		if (!l) return;
		if (l.situacao.motivo === 'revogado') return res.status(409).json({ message: `O link de ${l.nome} já foi revogado.` });
		await executar(`UPDATE ${PUB()}.projeto_portal_link SET REVOGADO_EM = :agora, REVOGADO_POR = :usuario WHERE ID = :id AND REVOGADO_EM IS NULL`,
			{ agora: regras.agora(), usuario: Number(req.userId) || 0, id: l.id });
		await registrarLog(req, projeto, `link de ${l.nome} revogado`, `Link de ${l.nome} ${l.situacao.ativo ? 'ativo' : 'inativo'}`, `Link de ${l.nome} revogado`);
		res.json({ message: `Link de ${l.nome} revogado: a página deixou de abrir. Para a pessoa voltar a acompanhar, gere um link novo.` });
	} catch (erro) {
		erro500(res, erro, 'revogar o link');
	}
}

/* ---------- Envio ---------- */

async function gravarEnvio(req, projeto, l, canal, para) {
	await executar(`UPDATE ${PUB()}.projeto_portal_link SET ENVIADO_EM = :agora, ENVIADO_POR = :usuario, ENVIADO_CANAL = :canal, ENVIADO_PARA = :para WHERE ID = :id`,
		{ agora: regras.agora(), usuario: Number(req.userId) || 0, canal, para: String(para || '').slice(0, 255), id: l.id });
	await registrarLog(req, projeto, `link de ${l.nome} enviado`,
		l.enviado_em ? `Envio do link de ${l.nome}: ${dataHoraBr(l.enviado_em)} (${CANAIS[l.enviado_canal] || ''})` : '',
		`Envio do link de ${l.nome}: ${dataHoraBr(regras.agora())} (${CANAIS[canal]}${para ? ` para ${para}` : ''})`);
}

async function linkParaEnvio(req, res, acao) {
	const r = await projetoDaRota(req, res, { gerenciar: true, acao });
	if (!r) return null;
	const l = await linkDaRota(req, res, r.projeto);
	if (!l || !exigirAtivo(res, l)) return null;
	return { projeto: r.projeto, l };
}

/** POST /projeto/:id/portal/links/:link/envio — { canal: C|W|E, para } */
async function envio(req, res) {
	try {
		const ok = await linkParaEnvio(req, res, 'enviar o link do portal do cliente');
		if (!ok) return;
		const canal = String((req.body || {}).canal || '').toUpperCase();
		if (!['C', 'W', 'E'].includes(canal)) return res.status(422).json({ message: 'Canal de envio inválido.' });
		const para = String((req.body || {}).para || '').replace(/[^\d\s()+@._a-zA-Z-]/g, '').trim().slice(0, 255);
		await gravarEnvio(req, ok.projeto, ok.l, canal, para);
		res.json({ message: 'Envio registrado.' });
	} catch (erro) {
		erro500(res, erro, 'registrar o envio do link');
	}
}

/** POST /projeto/:id/portal/links/:link/whatsapp — { link, para } pelo XKEYchat da empresa do link. */
async function whatsapp(req, res) {
	try {
		const ok = await linkParaEnvio(req, res, 'enviar o link do portal do cliente');
		if (!ok) return;
		const { projeto, l } = ok;
		if (!(await comXkeychat(l.filial))) {
			return res.status(409).json({ message: `O MaestriaTech Chat não está ativo para a empresa ${l.filial || 'do link'}: o envio abre o WhatsApp Web.`, sem_xkeychat: true });
		}
		const url = String((req.body || {}).link || '').trim();
		if (!LINK_FORMATO.test(url)) return res.status(422).json({ message: 'Link do portal inválido. Gere o código de novo.' });
		const telefone = xkeychat.telefone((req.body || {}).para || l.telefone);
		if (!telefone) return res.status(422).json({ message: `Informe o celular de ${l.nome} (DDD + número) ou envie por e-mail.`, erros: ['Celular inválido ou vazio.'] });
		const texto = mensagemDoEnvio(l, projeto, await nomeEmpresa(l.filial)).replace('{link}', url);
		const [r] = await fila.enfileirar([{
			empresaId: l.filial, origem: 'projeto_portal', registroTabela: 'projeto', registroId: projeto.id, clienteId: projeto.cliente_id || null,
			destinatario: l.nome, telefone, texto, opcoes: { vendedor: Number(req.userId) || 0, ocultar_links: true },
		}], { usuarioId: req.userId });
		if (!r || r.situacao !== 'PENDENTE') return res.status(422).json({ message: (r && r.motivo) || 'O MaestriaTech Chat não aceitou o envio.' });
		fila.processarAgora(r.ids || [r.id]);
		await gravarEnvio(req, projeto, l, 'X', telefone);
		res.json({ message: `Link na fila de envio do MaestriaTech Chat para ${l.nome} (${telefone}). Acompanhe em Integrações > Envios do MaestriaTech Chat.`, para: telefone, xkeychat: true });
	} catch (erro) {
		erro500(res, erro, 'enviar o link pelo MaestriaTech Chat');
	}
}

/** POST /projeto/:id/portal/links/:link/email — { link, para } pelo SMTP da empresa do link, com cópia para quem envia. */
async function email(req, res) {
	try {
		const ok = await linkParaEnvio(req, res, 'enviar o link do portal do cliente');
		if (!ok) return;
		const { projeto, l } = ok;
		const url = String((req.body || {}).link || '').trim();
		if (!LINK_FORMATO.test(url)) return res.status(422).json({ message: 'Link do portal inválido. Gere o código de novo.' });
		const para = [...new Set(String((req.body || {}).para || l.email || '').split(/[;,\s]+/).map((t) => t.trim()).filter(Boolean))];
		const erros = [];
		if (!para.length) erros.push(`Informe o e-mail de ${l.nome}.`);
		const invalidos = para.filter((e) => !regras.EMAIL_VALIDO.test(e));
		if (invalidos.length) erros.push(`E-mail inválido: ${invalidos.join(', ')}.`);
		if (para.length > 5) erros.push('Informe no máximo 5 destinatários.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const empresa = await nomeEmpresa(l.filial);
		const texto = mensagemDoEnvio(l, projeto, empresa).replace('{link}', url);
		const assunto = `Acompanhe o projeto ${projeto.descricao} - ${empresa}`;
		const smtp = l.filial ? await smtpDaEmpresa(l.filial) : { erro: 'sem empresa' };
		if (smtp.erro) {
			return res.status(422).json({
				message: 'A empresa não tem o envio de e-mail configurado no MaestriaTech desktop (Empresa > E-mail: servidor, porta, usuário e senha).',
				sem_smtp: true, assunto, corpo: texto, para: para.join(','),
			});
		}
		const [eu] = await consultar(`SELECT TRIM(EMAIL) email FROM ${PUB()}.cad_vend WHERE CODIGO = :c`, { c: Number(req.userId) || 0 });
		const copia = eu && regras.EMAIL_VALIDO.test(String(eu.email || '').split(/[;,\s]+/)[0]) ? String(eu.email).split(/[;,\s]+/)[0] : '';
		const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2a37;line-height:1.5">
			${escaparHtml(texto).replace(escaparHtml(url), '').split(/\n+/).filter((x) => x.trim()).map((x) => `<p style="margin:0 0 10px">${x}</p>`).join('')}
			<p style="margin:16px 0"><a href="${escaparHtml(url)}" style="background:#375265;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;display:inline-block">Acompanhar o projeto</a></p>
			<p style="margin:0;color:#5b6b7c;font-size:12px">Se o botão não abrir, copie este endereço no navegador:<br>${escaparHtml(url)}</p></div>`;
		try {
			await nodemailer.createTransport(smtp.transporte).sendMail({
				from: smtp.de, to: para.join(', '), cc: copia && !para.includes(copia) ? copia : undefined, replyTo: copia || undefined,
				subject: assunto, text: texto, html,
			});
		} catch (erroEnvio) {
			console.error('E-mail do link do portal:', erroEnvio.message);
			return res.status(502).json({ message: `O servidor de e-mail da empresa não aceitou o envio: ${erroEnvio.message}. Confira a configuração em Empresa > E-mail no MaestriaTech desktop.` });
		}
		await gravarEnvio(req, projeto, l, 'E', para.join(', '));
		res.json({ message: `Link enviado por e-mail para ${para.join(', ')}${copia && !para.includes(copia) ? ` (cópia para ${copia})` : ''}.` });
	} catch (erro) {
		erro500(res, erro, 'enviar o link por e-mail');
	}
}

/* ---------- Resposta da equipe ---------- */

/** POST /projeto/:id/portal/comentarios — { texto, tarefa? } comentário da equipe visível ao cliente. */
async function comentar(req, res) {
	try {
		const r = await projetoDaRota(req, res, { gerenciar: true, acao: 'responder no portal do cliente' });
		if (!r) return;
		const { projeto } = r;
		const corpo = req.body || {};
		const { texto, erros } = regras.lerTexto(corpo.texto, false);
		let tarefa = null;
		const tarefaId = Number(helper.verificarDecodificarPk(corpo.tarefa)) || 0;
		if (tarefaId) {
			[tarefa] = await consultar(`SELECT ID id, TITULO titulo, ATIVIDADE_ID atividade_id, VISIVEL_CLIENTE v, SITUACAO s FROM ${PUB()}.projeto_tarefa WHERE ID = :id AND PROJETO_ID = :p`, { id: tarefaId, p: projeto.id });
			if (!tarefa) erros.push('Tarefa não encontrada neste projeto.');
			else if (tarefa.v !== 'S' || tarefa.s === 'X') erros.push('A tarefa não aparece no portal do cliente: marque "Visível ao cliente" nela antes.');
		}
		if (erros.length) return res.status(422).json({ message: erros.join('<br>'), erros });
		const [id] = await executar(`INSERT INTO ${PUB()}.projeto_registro (PROJETO_ID, TAREFA_ID, ATIVIDADE_ID, TIPO, EVENTO, TEXTO, USUARIO_ID, DATA_HORA, VISIVEL_CLIENTE)
			VALUES (:p, :tarefa, :atividade, 'C', 'comentario', :texto, :usuario, :agora, 'S')`, {
			p: projeto.id, tarefa: tarefa ? Number(tarefa.id) : null, atividade: tarefa ? (Number(tarefa.atividade_id) || null) : null,
			texto, usuario: Number(req.userId) || 0, agora: regras.agora(),
		}, null, QueryTypes.INSERT);
		await registrarLog(req, projeto, 'resposta da equipe', '', `Resposta visível ao cliente${tarefa ? ` na tarefa ${tarefa.id} - ${tarefa.titulo}` : ''}: ${texto.slice(0, 400)}`);
		res.status(201).json({ message: 'Resposta publicada no portal do cliente.', id: Number(id) });
	} catch (erro) {
		erro500(res, erro, 'responder no portal');
	}
}

module.exports = {
	painel, acessos, gerar, novoCodigo, renovar, revogar, envio, whatsapp, email, comentar,
	_interno: { carregarProjeto, acompanharInativo, linkParaTela, PERMISSAO, ACOES, CANAIS, LINK_FORMATO, LOG, dataHoraBr },
};
