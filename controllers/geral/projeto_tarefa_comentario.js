const fs = require('fs');
const formidable = require('formidable');
const { QueryTypes } = require('sequelize');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const anexosDisco = require('../../services/geral/projeto_anexos');
const T = require('./projeto_tarefa')._interno;
const CRM = require('../crm/oportunidade_tarefas');
const portal = require('../../utils/projeto_portal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Linha do tempo das tarefas de projeto — etapa 2 da gestão de projetos (docs/projetos/gestao_projetos_decisoes.md,
 * decisões 9, 10 e 19). Comentários com @menções, imagens e arquivos em publico.projeto_registro (TIPO = 'C'),
 * projeto_registro_mencao e projeto_anexo (scripts_banco/script_projetos_linha_tempo.sql).
 *
 *   GET    /projeto_tarefa/:id/mencionaveis                 quem pode ser mencionado (participantes do projeto)
 *   POST   /projeto_tarefa/:id/comentarios                  inclui { texto, mencoes } — JSON ou multipart com "arquivos"
 *   PUT    /projeto_tarefa/:id/comentarios/:registro        altera o texto e as menções { texto, mencoes }
 *   DELETE /projeto_tarefa/:id/comentarios/:registro        apaga o comentário e os arquivos dele
 *   GET    /projeto_tarefa/:id/anexos/:anexo                o arquivo (?miniatura=1 a miniatura da imagem, ?baixar=1 como download)
 *
 * Regras:
 *  - Comentar exige 1045.01 (Consultar) e ver a tarefa: quem participa do projeto colabora na linha do tempo, inclusive
 *    o interessado, que não altera a tarefa. Sem ver a tarefa, 404.
 *  - Texto até 5.000 caracteres; texto ou arquivo obrigatório; até 10 arquivos de até 20 MB (services/geral/projeto_anexos.js).
 *  - Menção: só participantes do projeto (gerente, interessados do projeto e pessoas de alguma tarefa dele) com 1045.01;
 *    422 para os demais, com o caminho de incluí-los como interessados.
 *  - O autor edita e apaga por 24 h; depois, só o gerente do projeto ou o supervisor apaga; a edição marca "editado" (decisão 10).
 *  - Avisos no sino: quem foi mencionado ("mencionou você") e o responsável, os auxiliares e os interessados da tarefa
 *    ("comentou"), sem avisar o autor nem duas vezes a mesma pessoa.
 *  - Inclusão, edição e exclusão vão para o log de auditoria da tarefa (campo "Comentário").
 *  - Portal do cliente (etapa 7a): "visivel_cliente" (S/N, desmarcado por padrão) mostra o comentário e os arquivos dele no
 *    portal do projeto; marcar ou desmarcar exige o direito de alterar a tarefa (1045.03 e participação), senão 403.
 */

const MAX_TEXTO = 5000;
const ROTULOS = { ...T.ROTULOS, comentario: 'Comentário' };
const { PUB, consultar, executar, agora } = T;

const simNao = (v) => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' || v === 'true' ? 'S' : 'N');

/** "Visível ao cliente" pedido: 'S'/'N', ou null quando não veio. Sem o direito de alterar a tarefa, 403 (e devolve false). */
async function visivelPedido(res, campos, tarefa, ac, atual = 'N') {
	if (!Object.prototype.hasOwnProperty.call(campos || {}, 'visivel_cliente')) return null;
	const v = simNao(campos.visivel_cliente);
	if (v === atual) return v;
	if (!(await portal.disponivel())) return null;
	if (!T.direitos(tarefa, ac).alterar) {
		res.status(403).json({ message: `Para mostrar um comentário no portal do cliente é preciso poder alterar a tarefa.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${T.CAMINHO_PERMISSAO} &gt; Marcar Alterar (1045.03)</small>` });
		return false;
	}
	return v;
}

const registroPk = (req) => Number(helper.verificarDecodificarPk(req.params.registro)) || 0;
const tarefaPk = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;

function erro500(res, erro, acao) {
	console.error(`Tarefas de projeto: erro ao ${acao}:`, erro);
	if (!res.headersSent) res.status(500).json({ message: `Erro ao ${acao}. Nada foi gravado.` });
}

/**
 * Tarefa da rota visível ao usuário; senão responde (403/404) e devolve null. Projeto: 1045.01 e participar do
 * projeto; CRM: participante da tarefa, ou 190.01 e a oportunidade visível (projeto_tarefa.js, conferirAcesso).
 */
async function tarefaDaRota(req, res) {
	const ac = await T.acesso(req);
	const tarefa = await T.tarefaDaRota(req, res, ac);
	return tarefa ? { tarefa, ac } : null;
}

/**
 * Tarefa do CRM: os participantes da tarefa e das outras tarefas do mesmo registro, o colaborador e o responsável da
 * oportunidade (do lead: quem cadastrou, vendedor, operador e captador) — os que podem ver (participantes da tarefa ou
 * com a 190.01; do lead, 191.01). Do título: o vendedor do recebimento ou o comprador do pagamento.
 */
async function mencionaveisCrm(tarefa) {
	const pri = bancoEmpresa.banco('principal');
	const fin = bancoEmpresa.banco('financeiro');
	const linhas = await consultar(`SELECT v.CODIGO codigo, v.NOME nome, v.APELIDO apelido
		FROM ${PUB()}.cad_vend v
		WHERE IFNULL(v.ATIVO, 'S') <> 'N' AND v.CODIGO IN (
			SELECT x.RESPONSAVEL_ID FROM ${PUB()}.projeto_tarefa x WHERE x.CRM_TIPO = :tipo AND x.CRM_ID = :id
			UNION SELECT x.USUARIO_ID FROM ${PUB()}.projeto_tarefa x WHERE x.CRM_TIPO = :tipo AND x.CRM_ID = :id
			UNION SELECT pp.COLABORADOR_ID FROM ${PUB()}.projeto_tarefa x JOIN ${PUB()}.projeto_tarefa_pessoa pp ON pp.TAREFA_ID = x.ID WHERE x.CRM_TIPO = :tipo AND x.CRM_ID = :id
			UNION SELECT o.LIG_ID_COLABORADOR FROM ${pri}.crm_oportunidade o WHERE :tipo = 'O' AND o.ID_OPORTUNIDADE = :id
			UNION SELECT o.COLABORADOR_RESPONSAVEL_ID FROM ${pri}.crm_oportunidade o WHERE :tipo = 'O' AND o.ID_OPORTUNIDADE = :id
			UNION SELECT l.LIG_ID_COLABORADOR FROM ${pri}.crm_lead l WHERE :tipo = 'L' AND l.ID_LEAD = :id
			UNION SELECT l.lig_id_responsavel FROM ${pri}.crm_lead l WHERE :tipo = 'L' AND l.ID_LEAD = :id
			UNION SELECT l.lig_id_operador FROM ${pri}.crm_lead l WHERE :tipo = 'L' AND l.ID_LEAD = :id
			UNION SELECT l.LIG_ID_CAPTADOR FROM ${pri}.crm_lead l WHERE :tipo = 'L' AND l.ID_LEAD = :id
			UNION SELECT cr.VENDEDOR FROM ${fin}.ct_receb cr WHERE :tipo = 'R' AND cr.CODIGO = :id
			UNION SELECT cp.COMPRADOR FROM ${fin}.ct_pagar cp WHERE :tipo = 'G' AND cp.CODIGO = :id)
		ORDER BY v.NOME`, { tipo: tarefa.crm_tipo, id: Number(tarefa.crm_id) });
	const daTarefa = new Set([tarefa.responsavel_id, tarefa.usuario_id, ...(tarefa.auxiliares || []).map((p) => p.codigo), ...(tarefa.interessados || []).map((p) => p.codigo)].map(Number));
	const comAcesso = await Promise.all(linhas.map((l) => daTarefa.has(Number(l.codigo)) || helper.verificarPermissao(CRM.permissaoDo(tarefa.crm_tipo, 'consultar'), Number(l.codigo))));
	return linhas.filter((l, i) => comAcesso[i])
		.map((l) => ({ codigo: Number(l.codigo), nome: String(l.nome || '').trim(), apelido: String(l.apelido || '').trim() }));
}

/**
 * Quem pode ser mencionado: na tarefa de projeto (código do projeto ou a tarefa), os participantes ativos do projeto
 * com a permissão de consultar tarefas; na tarefa do CRM, mencionaveisCrm.
 */
async function mencionaveis(projetoOuTarefa) {
	if (projetoOuTarefa && typeof projetoOuTarefa === 'object') {
		if (projetoOuTarefa.crm_tipo) return mencionaveisCrm(projetoOuTarefa);
		return mencionaveis(projetoOuTarefa.projeto_id);
	}
	const projetoId = projetoOuTarefa;
	const linhas = await consultar(`SELECT v.CODIGO codigo, v.NOME nome, v.APELIDO apelido
		FROM ${PUB()}.cad_vend v
		WHERE IFNULL(v.ATIVO, 'S') <> 'N' AND v.CODIGO IN (
			SELECT p.LIG_ID_RESPONSAVEL FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = :projeto
			UNION SELECT i.LIG_ID_COLABORADOR FROM ${PUB()}.projeto_interessado i WHERE i.LIG_ID_PROJETO = :projeto
			UNION SELECT x.RESPONSAVEL_ID FROM ${PUB()}.projeto_tarefa x WHERE x.PROJETO_ID = :projeto
			UNION SELECT x.USUARIO_ID FROM ${PUB()}.projeto_tarefa x WHERE x.PROJETO_ID = :projeto
			UNION SELECT pp.COLABORADOR_ID FROM ${PUB()}.projeto_tarefa x JOIN ${PUB()}.projeto_tarefa_pessoa pp ON pp.TAREFA_ID = x.ID WHERE x.PROJETO_ID = :projeto)
		ORDER BY v.NOME`, { projeto: projetoId });
	// Só quem consegue abrir a tarefa (1045.01): o aviso da menção leva para ela
	const comAcesso = await Promise.all(linhas.map((l) => helper.verificarPermissao(T.PERMISSAO.consultar, Number(l.codigo))));
	return linhas.filter((l, i) => comAcesso[i])
		.map((l) => ({ codigo: Number(l.codigo), nome: String(l.nome || '').trim(), apelido: String(l.apelido || '').trim() }));
}

/** Lista de códigos de colaborador vinda da tela (array, JSON ou "1,2,3"). */
function codigos(valor) {
	let lista = valor;
	if (typeof lista === 'string') {
		try { lista = JSON.parse(lista); } catch (e) { lista = lista.split(','); }
	}
	if (!Array.isArray(lista)) lista = lista === undefined || lista === null || lista === '' ? [] : [lista];
	return [...new Set(lista.map((v) => Number(typeof v === 'object' && v ? v.codigo : v) || 0).filter((c) => c > 0))];
}

/** Confere texto e menções: { texto, mencoes, problemas }. */
async function conferirTexto(campos, tarefa, exigeTexto) {
	const problemas = [];
	const texto = String(campos.texto === undefined || campos.texto === null ? '' : campos.texto).replace(/\r\n/g, '\n').trim();
	if (texto.length > MAX_TEXTO) problemas.push(`O comentário passa de ${MAX_TEXTO.toLocaleString('pt-BR')} caracteres (tem ${texto.length.toLocaleString('pt-BR')}).`);
	if (exigeTexto && !texto) problemas.push('Escreva o comentário ou anexe um arquivo.');
	const pedidas = codigos(campos.mencoes);
	let mencoes = [];
	if (pedidas.length) {
		const podem = new Map((await mencionaveis(tarefa)).map((p) => [p.codigo, p]));
		const fora = pedidas.filter((c) => !podem.has(c));
		if (fora.length) {
			problemas.push(tarefa.crm_tipo
				? `Só é possível mencionar quem participa das tarefas ${CRM.frases(tarefa.crm_tipo).da} e pode consultar o cadastro (código ${fora.join(', ')}). Inclua a pessoa como interessada na tarefa antes de mencioná-la.`
				: `Só é possível mencionar quem participa do projeto e pode consultar as tarefas (código ${fora.join(', ')}). Inclua a pessoa como interessada na tarefa ou no projeto, com a permissão 1045.01, antes de mencioná-la.`);
		}
		mencoes = pedidas.filter((c) => podem.has(c)).map((c) => podem.get(c));
	}
	return { texto, mencoes, problemas };
}

/** Campos e arquivos da requisição: multipart (formidable) ou JSON. */
function lerCorpo(req) {
	if (!req.is('multipart/form-data')) return Promise.resolve({ campos: req.body || {}, arquivos: [] });
	return new Promise((ok, falha) => {
		const form = new formidable.IncomingForm({ multiples: true, maxFileSize: anexosDisco.TAMANHO_MAX, maxTotalFileSize: anexosDisco.TAMANHO_MAX * anexosDisco.MAX_ARQUIVOS, maxFiles: anexosDisco.MAX_ARQUIVOS + 1 });
		form.parse(req, (erro, campos, arquivos) => {
			if (erro) {
				const e = new anexosDisco.ErroAnexo(/maxFiles/i.test(erro.message || '')
					? `Envie no máximo ${anexosDisco.MAX_ARQUIVOS} arquivos por comentário.`
					: 'Cada arquivo deve ter até 20 MB.');
				return falha(e);
			}
			const simples = {};
			for (const [k, v] of Object.entries(campos || {})) simples[k] = Array.isArray(v) ? v[0] : v;
			const lista = Object.values(arquivos || {}).flatMap((a) => (Array.isArray(a) ? a : [a])).filter(Boolean);
			ok({ campos: simples, arquivos: lista });
		});
	});
}

const nomeTarefa = (t) => `${t.tipo === 'M' ? 'Marco' : 'Tarefa'} ${t.id} - ${String(t.titulo || '').trim()}`;
const trecho = (texto, max = 180) => {
	const t = String(texto || '').replace(/\s+/g, ' ').trim();
	return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const descricaoComentario = (texto, anexos) => [trecho(texto, 400), anexos && anexos.length ? `(${anexos.length} arquivo(s): ${anexos.map((a) => a.nome).join(', ')})` : '']
	.filter(Boolean).join(' ');

/** Avisos de um comentário novo (ou das menções novas de uma edição). */
async function avisarComentario(req, tarefa, texto, mencionados, { soMencoes = false, registro = 0 } = {}) {
	const autor = Number(req.userId) || 0;
	const [eu] = await consultar(`SELECT NOME nome FROM ${PUB()}.cad_vend WHERE CODIGO = :autor`, { autor });
	const quem = String((eu && eu.nome) || 'Alguém').trim();
	const ja = new Set([autor]);
	for (const m of mencionados) {
		if (ja.has(m.codigo)) continue;
		ja.add(m.codigo);
		await T.avisar(m.codigo, req, tarefa, `${quem} mencionou você: ${nomeTarefa(tarefa)}`, trecho(texto) || 'Anexou arquivos na linha do tempo.', registro);
	}
	if (soMencoes) return;
	const acompanham = [tarefa.responsavel_id, ...(tarefa.auxiliares || []).map((p) => p.codigo), ...(tarefa.interessados || []).map((p) => p.codigo)]
		.map(Number).filter(Boolean);
	for (const c of acompanham) {
		if (ja.has(c)) continue;
		ja.add(c);
		await T.avisar(c, req, tarefa, `${quem} comentou: ${nomeTarefa(tarefa)}`, trecho(texto) || 'Anexou arquivos na linha do tempo.', registro);
	}
}

async function registrarLog(req, tarefa, antes, depois) {
	await auditoria.registrar(req, {
		...T.LOG, rotulos: ROTULOS, registroId: tarefa.id, acao: 'A',
		antes: { comentario: antes }, depois: { comentario: depois }, descricao: T.rotulo(tarefa),
	});
}

/** Um item da linha do tempo, como a GET /linha_do_tempo devolve. */
async function itemDaLinha(tarefa, ac, registroId) {
	const lista = await T.linhaDoTempo(tarefa.id, 300, tarefa, ac);
	return lista.find((l) => l.id === registroId) || null;
}

/** GET /projeto_tarefa/:id/mencionaveis */
module.exports.mencionaveis = async function (req, res) {
	try {
		const r = await tarefaDaRota(req, res);
		if (!r) return;
		// Quem escreve não aparece na lista (mencionar a si mesmo não avisa ninguém)
		res.json({ data: (await mencionaveis(r.tarefa)).filter((p) => p.codigo !== Number(req.userId)) });
	} catch (erro) {
		erro500(res, erro, 'listar quem pode ser mencionado');
	}
};

/** POST /projeto_tarefa/:id/comentarios */
module.exports.criar = async function (req, res) {
	let corpo = { campos: {}, arquivos: [] };
	const gravados = [];
	try {
		const r = await tarefaDaRota(req, res);
		if (!r) {
			req.resume();
			return;
		}
		const { tarefa, ac } = r;
		corpo = await lerCorpo(req);
		const { texto, mencoes, problemas } = await conferirTexto(corpo.campos, tarefa, !corpo.arquivos.length);
		problemas.push(...anexosDisco.conferir(corpo.arquivos));
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
		const visivel = await visivelPedido(res, corpo.campos, tarefa, ac);
		if (visivel === false) return;

		// Arquivos primeiro (fora da transação); se o banco falhar, os arquivos gravados são apagados
		const anexos = [];
		for (const a of corpo.arquivos) {
			const g = await anexosDisco.gravar(a);
			gravados.push(g.arquivo, g.miniatura);
			anexos.push(g);
		}
		const quando = agora();
		let registroId = 0;
		await T.db.transaction(async (transaction) => {
			const [id] = await executar(`INSERT INTO ${PUB()}.projeto_registro (PROJETO_ID, TAREFA_ID, ATIVIDADE_ID, TIPO, EVENTO, TEXTO, USUARIO_ID, DATA_HORA)
				VALUES (:projeto, :tarefa, :atividade, 'C', 'comentario', :texto, :usuario, :quando)`, {
				projeto: tarefa.projeto_id, tarefa: tarefa.id, atividade: tarefa.atividade_id || null, texto, usuario: ac.eu, quando,
			}, transaction, QueryTypes.INSERT);
			registroId = Number(id);
			if (visivel === 'S') await executar(`UPDATE ${PUB()}.projeto_registro SET VISIVEL_CLIENTE = 'S' WHERE ID = :id`, { id: registroId }, transaction);
			for (const m of mencoes) {
				await executar(`INSERT INTO ${PUB()}.projeto_registro_mencao (REGISTRO_ID, COLABORADOR_ID) VALUES (:registro, :colaborador)`,
					{ registro: registroId, colaborador: m.codigo }, transaction, QueryTypes.INSERT);
			}
			for (const a of anexos) {
				await executar(`INSERT INTO ${PUB()}.projeto_anexo (REGISTRO_ID, PROJETO_ID, TAREFA_ID, NOME, MIME, TAMANHO, ARQUIVO, MINIATURA, LARGURA, ALTURA, USUARIO_ID, DATA_HORA)
					VALUES (:registro, :projeto, :tarefa, :nome, :mime, :tamanho, :arquivo, :miniatura, :largura, :altura, :usuario, :quando)`, {
					registro: registroId, projeto: tarefa.projeto_id, tarefa: tarefa.id, nome: a.nome, mime: a.mime, tamanho: a.tamanho,
					arquivo: a.arquivo, miniatura: a.miniatura, largura: a.largura, altura: a.altura, usuario: ac.eu, quando,
				}, transaction, QueryTypes.INSERT);
			}
		});
		gravados.length = 0;
		await registrarLog(req, tarefa, '', `Incluído${visivel === 'S' ? ' (visível ao cliente)' : ''}: ${descricaoComentario(texto, anexos)}`);
		await avisarComentario(req, tarefa, texto, mencoes, { registro: registroId });
		res.status(201).json({ message: 'Comentário incluído.', data: await itemDaLinha(tarefa, ac, registroId) });
	} catch (erro) {
		anexosDisco.apagar(gravados);
		if (erro instanceof anexosDisco.ErroAnexo) return res.status(erro.status).json({ message: erro.message, erros: [erro.message] });
		erro500(res, erro, 'incluir o comentário');
	} finally {
		for (const a of corpo.arquivos) if (a && a.filepath) fs.unlink(a.filepath, () => {});
	}
};

/** Comentário da rota (da tarefa da rota, não apagado); senão responde 404 e devolve null. */
async function comentarioDaRota(req, res, tarefa) {
	const comPortal = await portal.disponivel();
	const [c] = await consultar(`SELECT r.ID id, r.TEXTO texto, r.USUARIO_ID usuario_id, DATE_FORMAT(r.DATA_HORA, '%Y-%m-%d %H:%i:%s') data_hora
			${comPortal ? ", r.VISIVEL_CLIENTE visivel_cliente, IFNULL(r.PORTAL_LINK_ID, 0) portal_link_id" : ''}
		FROM ${PUB()}.projeto_registro r WHERE r.ID = :id AND r.TAREFA_ID = :tarefa AND r.TIPO = 'C' AND r.APAGADO = 'N'`, { id: registroPk(req), tarefa: tarefa.id });
	if (!c) res.status(404).json({ message: 'Comentário não encontrado (pode ter sido apagado).' });
	return c || null;
}

/** PUT /projeto_tarefa/:id/comentarios/:registro */
module.exports.alterar = async function (req, res) {
	try {
		const r = await tarefaDaRota(req, res);
		if (!r) return;
		const { tarefa, ac } = r;
		const c = await comentarioDaRota(req, res, tarefa);
		if (!c) return;
		const corpo = req.body || {};
		const atualVisivel = c.visivel_cliente === 'S' ? 'S' : 'N';
		const visivel = Number(c.portal_link_id) > 0 ? null : await visivelPedido(res, corpo, tarefa, ac, atualVisivel);
		if (visivel === false) return;
		// Só a visibilidade (sem texto): quem altera a tarefa marca ou desmarca, mesmo sem ser o autor
		if (!Object.prototype.hasOwnProperty.call(corpo, 'texto') && visivel !== null) {
			if (visivel !== atualVisivel) {
				await executar(`UPDATE ${PUB()}.projeto_registro SET VISIVEL_CLIENTE = :v WHERE ID = :id`, { v: visivel, id: c.id });
				await registrarLog(req, tarefa, `${trecho(c.texto, 300)} (${atualVisivel === 'S' ? 'visível' : 'não visível'} ao cliente)`,
					`${trecho(c.texto, 300)} (${visivel === 'S' ? 'visível' : 'não visível'} ao cliente)`);
			}
			return res.json({ message: visivel === 'S' ? 'O comentário aparece no portal do cliente.' : 'O comentário não aparece mais no portal do cliente.', data: await itemDaLinha(tarefa, ac, c.id) });
		}
		if (Number(c.portal_link_id) > 0) return res.status(403).json({ message: 'O comentário foi escrito pelo cliente no portal e não pode ser editado.' });
		if (!T.direitosComentario(c, tarefa, ac).editar) {
			return res.status(403).json({ message: `Só quem escreveu o comentário pode editá-lo, e só nas primeiras ${T.HORAS_EDICAO} horas.` });
		}
		const [{ qtd }] = await consultar(`SELECT COUNT(*) qtd FROM ${PUB()}.projeto_anexo WHERE REGISTRO_ID = :id`, { id: c.id });
		const { texto, mencoes, problemas } = await conferirTexto(corpo, tarefa, !Number(qtd));
		if (problemas.length) return res.status(422).json({ message: problemas.join('<br>'), erros: problemas });
		const antes = new Set((await consultar(`SELECT COLABORADOR_ID codigo FROM ${PUB()}.projeto_registro_mencao WHERE REGISTRO_ID = :id`, { id: c.id })).map((m) => Number(m.codigo)));
		await T.db.transaction(async (transaction) => {
			await executar(`UPDATE ${PUB()}.projeto_registro SET TEXTO = :texto, EDITADO_EM = :quando WHERE ID = :id`, { texto, quando: agora(), id: c.id }, transaction);
			if (visivel !== null && visivel !== atualVisivel) await executar(`UPDATE ${PUB()}.projeto_registro SET VISIVEL_CLIENTE = :v WHERE ID = :id`, { v: visivel, id: c.id }, transaction);
			await executar(`DELETE FROM ${PUB()}.projeto_registro_mencao WHERE REGISTRO_ID = :id`, { id: c.id }, transaction, QueryTypes.DELETE);
			for (const m of mencoes) {
				await executar(`INSERT INTO ${PUB()}.projeto_registro_mencao (REGISTRO_ID, COLABORADOR_ID) VALUES (:registro, :colaborador)`,
					{ registro: c.id, colaborador: m.codigo }, transaction, QueryTypes.INSERT);
			}
		});
		const mudouVisivel = visivel !== null && visivel !== atualVisivel;
		if (String(c.texto || '') !== texto || mudouVisivel) {
			const sufixo = (v) => (mudouVisivel ? ` (${v === 'S' ? 'visível' : 'não visível'} ao cliente)` : '');
			await registrarLog(req, tarefa, `${trecho(c.texto, 400)}${sufixo(atualVisivel)}`, `Editado: ${trecho(texto, 400)}${sufixo(visivel)}`);
		}
		const novas = mencoes.filter((m) => !antes.has(m.codigo));
		if (novas.length) await avisarComentario(req, tarefa, texto, novas, { soMencoes: true, registro: c.id });
		res.json({ message: 'Comentário alterado.', data: await itemDaLinha(tarefa, ac, c.id) });
	} catch (erro) {
		erro500(res, erro, 'alterar o comentário');
	}
};

/** DELETE /projeto_tarefa/:id/comentarios/:registro */
module.exports.apagar = async function (req, res) {
	try {
		const r = await tarefaDaRota(req, res);
		if (!r) return;
		const { tarefa, ac } = r;
		const c = await comentarioDaRota(req, res, tarefa);
		if (!c) return;
		if (!T.direitosComentario(c, tarefa, ac).apagar) {
			return res.status(403).json({ message: `Quem escreveu o comentário pode apagá-lo nas primeiras ${T.HORAS_EDICAO} horas. Depois disso, só o responsável do projeto ou um supervisor apaga.` });
		}
		const anexos = await consultar(`SELECT NOME nome, ARQUIVO arquivo, MINIATURA miniatura FROM ${PUB()}.projeto_anexo WHERE REGISTRO_ID = :id`, { id: c.id });
		await T.db.transaction(async (transaction) => {
			await executar(`UPDATE ${PUB()}.projeto_registro SET APAGADO = 'S' WHERE ID = :id`, { id: c.id }, transaction);
			await executar(`DELETE FROM ${PUB()}.projeto_anexo WHERE REGISTRO_ID = :id`, { id: c.id }, transaction, QueryTypes.DELETE);
			await executar(`DELETE FROM ${PUB()}.projeto_registro_mencao WHERE REGISTRO_ID = :id`, { id: c.id }, transaction, QueryTypes.DELETE);
		});
		anexosDisco.apagar(anexos.flatMap((a) => [a.arquivo, a.miniatura]));
		await registrarLog(req, tarefa, descricaoComentario(c.texto, anexos), 'Apagado');
		res.json({ message: 'Comentário apagado.' });
	} catch (erro) {
		erro500(res, erro, 'apagar o comentário');
	}
};

/** GET /projeto_tarefa/:id/anexos/:anexo */
module.exports.anexo = async function (req, res) {
	try {
		const r = await tarefaDaRota(req, res);
		if (!r) return;
		const [a] = await consultar(`SELECT a.NOME nome, a.MIME mime, a.ARQUIVO arquivo, a.MINIATURA miniatura
			FROM ${PUB()}.projeto_anexo a JOIN ${PUB()}.projeto_registro g ON g.ID = a.REGISTRO_ID AND g.APAGADO = 'N'
			WHERE a.ID = :anexo AND a.TAREFA_ID = :tarefa`, { anexo: Number(helper.verificarDecodificarPk(req.params.anexo)) || 0, tarefa: r.tarefa.id });
		if (!a) return res.status(404).json({ message: 'Arquivo não encontrado (o comentário pode ter sido apagado).' });
		const miniatura = String(req.query.miniatura || '') === '1' && a.miniatura;
		const caminho = anexosDisco.absoluto(miniatura ? a.miniatura : a.arquivo);
		if (!fs.existsSync(caminho)) return res.status(410).json({ message: `O arquivo "${a.nome}" não está mais no servidor.` });
		const nome = encodeURIComponent(a.nome).replace(/['()]/g, escape);
		const disposicao = String(req.query.baixar || '') === '1' ? 'attachment' : 'inline';
		res.set({
			'Content-Type': miniatura ? 'image/jpeg' : (a.mime || 'application/octet-stream'),
			'Content-Disposition': `${disposicao}; filename*=UTF-8''${nome}`,
			'Cache-Control': 'private, max-age=86400',
			'X-Content-Type-Options': 'nosniff',
		});
		fs.createReadStream(caminho).on('error', (e) => erro500(res, e, 'abrir o arquivo')).pipe(res);
	} catch (erro) {
		if (erro instanceof anexosDisco.ErroAnexo) return res.status(erro.status).json({ message: erro.message });
		erro500(res, erro, 'abrir o arquivo');
	}
};

module.exports._interno = { codigos, conferirTexto, mencionaveis, MAX_TEXTO };
