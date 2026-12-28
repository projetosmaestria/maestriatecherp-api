const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const auditoria = require('../../../utils/auditoria');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametrosWeb = require('../../../utils/parametros_web');
const { DEFINICOES, definicao } = require('./impostos');
const regras = require('./regras');
const simulacao = require('./simulacao');
const empresas = require('./empresas');
const avisos = require('./avisos');

/*
 * Alteração das regras de imposto com segurança (docs/contador/01_decisoes.md, etapa 4):
 *   - o contador só grava a regra que simulou (comprovante assinado, regras.js);
 *   - com data futura, a alteração espera em principal.regra_imposto_alteracao e a rotina (cron.js) a grava no dia: as
 *     tabelas de regra não têm vigência e o SAX desktop lê as mesmas, então a regra só pode entrar nelas na data;
 *   - com o parâmetro regra_imposto_aprovacao, espera a aprovação de um supervisor;
 *   - uma alteração pendente por regra (PENDENTE_CHAVE, chave única);
 *   - se a regra mudou depois de programada (outro usuário ou o desktop), não grava por cima: vira ERRO e avisa.
 * Base sem a tabela (script_regra_imposto_alteracao.sql): gravar na hora funciona; programar e aprovar são recusados.
 */

const T = () => `${b.PRI()}.regra_imposto_alteracao`;
const CATALOGO = {
	regra_imposto_aviso: { tabela: parametrosWeb.TABELA, padrao: 'CONTADOR' },
	regra_imposto_aprovacao: { tabela: parametrosWeb.TABELA, padrao: 'NAO_EXIGIR' },
};
const SEM_TABELA = 'Este banco ainda não permite programar nem aprovar alterações de regra de imposto. Peça ao suporte da MaestriaTech para atualizar o banco de dados.';

const erro = (status, mensagem, detalhes) => new ErroBaixa(status, mensagem, detalhes);
const errno = (e) => (e && (e.original || e.parent || e).errno) || 0;
const semTabela = (e) => errno(e) === 1146 && /regra_imposto_alteracao/.test(String(e.message));
const repetido = (e) => errno(e) === 1062;
// Só ASCII no JSON: a coluna é latin1 e nada do que o usuário digitou se perde
const paraJson = (v) => JSON.stringify(v).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const deJson = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
const chavePendente = (imposto, codigo) => (codigo ? `${imposto}:${codigo}` : null);
const agora = () => { const { data, hora } = b.agora(); return `${data} ${hora}`; };

const lerParametros = () => parametrosWeb.ler(CATALOGO);

function exigir(imposto) {
	const def = definicao(imposto);
	if (!def) throw erro(404, 'Regra de imposto não encontrada.');
	return def;
}

async function disponivel() {
	try {
		await b.consultar(`SELECT 1 FROM ${T()} LIMIT 1`);
		return true;
	} catch (e) {
		if (semTabela(e)) return false;
		throw e;
	}
}

const COLUNAS = `ID id, IMPOSTO imposto, REGRA_ID regra_id, DESCRICAO descricao, DADOS dados, DADOS_ANTES dados_antes, DATE_FORMAT(VIGENCIA_INICIO, '%Y-%m-%d') inicio,
	SITUACAO situacao, USUARIO_ID usuario_id, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i') data, APROVADOR_ID aprovador_id, DATE_FORMAT(DATA_APROVACAO, '%Y-%m-%d %H:%i') data_aprovacao,
	DATE_FORMAT(DATA_APLICACAO, '%Y-%m-%d %H:%i') data_aplicacao, MOTIVO motivo`;

/** A regra tem alteração esperando? Recusa a segunda (409). */
async function conferirPendentes(def, codigos) {
	const chaves = codigos.filter(Boolean).map((c) => chavePendente(def.chave, c));
	if (!chaves.length) return;
	let linhas;
	try {
		linhas = await b.consultar(`SELECT ${COLUNAS} FROM ${T()} WHERE PENDENTE_CHAVE IN (:chaves)`, { chaves });
	} catch (e) {
		if (semTabela(e)) return;
		throw e;
	}
	if (linhas.length) throw jaPendente(linhas[0], def);
}
function jaPendente(l, def) {
	const quando = !l ? 'uma alteração pendente' : l.situacao === 'PROGRAMADA' ? `uma alteração programada para ${regras.dataBr(l.inicio)}` : 'uma alteração aguardando aprovação';
	return erro(409, `${l ? `A regra ${codigoTela(def, l.regra_id)}` : 'A regra'} já tem ${quando}. Cancele aquela em "Alterações programadas" antes de mudar a regra de novo.`, { pendente: l ? Number(l.id) : 0 });
}

const diferencas = (def, antes, depois) => auditoria.diferencas(antes, depois, { rotulos: def.log.rotulos });
// Código como a tela o mostra e recebe (algumas telas usam o código codificado)
const codigoTela = (def, codigo) => (codigo && def.codificar ? def.codificar(codigo) : codigo);
const nomeRegra = (def, codigo, descricao) => `${codigo ? `${codigoTela(def, codigo)} - ` : ''}${descricao}`;
const descricaoDe = (def, regra) => (def.nome ? def.nome(regra) : regra.descricao);
const linkRegra = (def, codigo) => (codigo ? `${def.tela}/view/${codigoTela(def, codigo)}` : def.tela);
const linkPendentes = (def) => `${def.tela}?alteracoes=1`;

/** Avisa os supervisores da alteração que já vale, conforme o parâmetro. */
async function avisarAlteracao(def, { quem, usuario, acao, codigo, descricao, lista = [], origem = '', aprovador = 0 }) {
	try {
		const p = await lerParametros();
		if (!regras.deveAvisar(p.regra_imposto_aviso, quem)) return;
		const para = (await avisos.supervisores(usuario)).filter((c) => c !== Number(aprovador));
		if (!para.length) return;
		const nome = await avisos.nomeUsuario(usuario);
		const verbo = { I: 'incluída', A: 'alterada', E: 'excluída' }[acao];
		await avisos.enviar(para, {
			titulo: `${def.titulo} ${verbo}: ${nomeRegra(def, codigo, descricao)}`,
			mensagem: [`${nome}${quem === 'CONTADOR' ? ' (contador)' : ''} ${{ I: 'incluiu', A: 'alterou', E: 'excluiu' }[acao]} esta regra. Vale desde ${regras.dataBr(regras.hoje())}, também no MaestriaTech desktop.${origem ? ` ${origem}` : ''}`,
				acao === 'A' ? avisos.textoDiferencas(lista) : ''].filter(Boolean).join('\n'),
			link: acao === 'E' ? def.tela : linkRegra(def, codigo), registroTabela: def.log.tabela, registroId: codigoTela(def, codigo),
		});
	} catch (e) {
		console.error('[Regras de imposto] aviso:', e.message || e);
	}
}

/** Log da regra gravada (na hora ou pela rotina). */
async function registrarLog(req, def, { antes, depois }) {
	const a = def.paraLog(antes);
	const d = def.paraLog(depois);
	const descricao = descricaoDe(def, depois);
	await auditoria.registrar(req, { ...def.log, registroId: codigoTela(def, depois.codigo), acao: antes ? 'A' : 'I', antes: a, depois: d, descricao: nomeRegra(def, depois.codigo, descricao) });
	return { acao: antes ? 'A' : 'I', codigo: depois.codigo, descricao, lista: antes ? diferencas(def, a, d) : [] };
}

/**
 * Grava a regra (nova sem `codigo`), programa ou manda para aprovação. `corpo` = a regra mais
 * `vigencia_inicio` (AAAA-MM-DD, vazio = hoje) e `simulacao` (comprovante da simulação).
 */
async function gravar(req, imposto, codigo, corpo) {
	const def = exigir(imposto);
	const { vigencia_inicio: inicio, simulacao: comprovante, ...dados } = corpo;
	const v = regras.vigencia(inicio);
	if (v.erro) throw erro(422, v.erro);
	const quem = regras.perfil(req);
	const filiais = await empresas.doUsuario(req, def);
	await empresas.exigirVisivel(def, [codigo], filiais, erro);
	const normalizada = await def.normalizar(dados, { codigo, filiais });
	if (quem === 'CONTADOR' && def.simula
		&& !regras.comprovanteValido(comprovante, { usuario: req.userId, banco: bancoEmpresa.prefixo(), imposto: def.chave, codigo, dados: normalizada })) {
		throw erro(422, 'Simule a regra antes de salvar. Se você mudou algum campo depois de simular, simule de novo.', { simulacao_necessaria: true });
	}
	await conferirPendentes(def, [codigo]);
	const p = await lerParametros();
	const aprovacao = regras.exigeAprovacao(p.regra_imposto_aprovacao, quem);
	if (aprovacao || v.futura) return programar(req, def, codigo, dados, { inicio: v.inicio, aprovacao, quem, filiais });

	const log = await registrarLog(req, def, await def.gravar(codigo, dados, { req, filiais }));
	await avisarAlteracao(def, { quem, usuario: req.userId, ...log });
	return { situacao: 'APLICADA', codigo: log.codigo, message: `Regra ${nomeRegra(def, log.codigo, log.descricao)} gravada.` };
}

/** Guarda a alteração para depois. Ensaia a gravação antes: o que não gravaria hoje já é recusado agora. */
async function programar(req, def, codigo, dados, { inicio, aprovacao, quem, filiais }) {
	if (!(await disponivel())) throw erro(422, SEM_TABELA);
	const bruta = codigo ? await def.bruta(codigo) : null;
	const { antes, depois } = await simulacao.ensaiar(def, codigo, dados, { req, filiais });
	const logAntes = def.paraLog(antes);
	const logDepois = def.paraLog(depois);
	const lista = antes ? diferencas(def, logAntes, logDepois) : [];
	if (antes && !lista.length) throw erro(422, 'Nada mudou nesta regra: não há o que programar.');
	const situacao = aprovacao ? 'AGUARDANDO_APROVACAO' : 'PROGRAMADA';
	let id;
	try {
		id = await b.inserir(`INSERT INTO ${T()} (IMPOSTO, REGRA_ID, PENDENTE_CHAVE, DESCRICAO, DADOS, DADOS_ANTES, VIGENCIA_INICIO, SITUACAO, USUARIO_ID, DATA_CADASTRO)
			VALUES (:imposto, :regra, :chave, :descricao, :dados, :antes, :inicio, :situacao, :usuario, :agora)`, {
			imposto: def.chave, regra: codigo || null, chave: chavePendente(def.chave, codigo), descricao: String(descricaoDe(def, depois) || '').slice(0, 150),
			dados: paraJson({ regra: dados, log: logDepois, perfil: quem, filiais, empresas: empresas.resumo(def, depois) }),
			antes: bruta ? paraJson({ bruta, log: logAntes, empresas: empresas.resumo(def, antes) }) : null,
			inicio, situacao, usuario: Number(req.userId) || 0, agora: agora(),
		});
	} catch (e) {
		if (repetido(e)) throw jaPendente(null);
		throw e;
	}
	const nome = nomeRegra(def, codigo, descricaoDe(def, depois));
	const quando = inicio > regras.hoje() ? `a partir de ${regras.dataBr(inicio)}` : 'assim que for aprovada';
	const p = await lerParametros();
	if (aprovacao || regras.deveAvisar(p.regra_imposto_aviso, quem)) {
		const autor = await avisos.nomeUsuario(req.userId);
		await avisos.enviar(await avisos.supervisores(req.userId), {
			titulo: `${def.titulo} ${aprovacao ? 'aguardando a sua aprovação' : `programada para ${regras.dataBr(inicio)}`}: ${nome}`,
			mensagem: [`${autor}${quem === 'CONTADOR' ? ' (contador)' : ''} ${codigo ? 'alterou' : 'incluiu'} esta regra, para valer ${quando}.`, avisos.textoDiferencas(lista)].filter(Boolean).join('\n'),
			link: linkPendentes(def), registroTabela: 'regra_imposto_alteracao', registroId: id,
		});
	}
	return {
		situacao, id: Number(id), codigo: codigo || null, vigencia_inicio: inicio,
		message: aprovacao ? `Regra enviada para aprovação de um supervisor. Vai valer ${quando}; até lá, continua a regra atual.` : `Regra programada para valer ${quando}. Até lá, continua a regra atual.`,
	};
}

/** Exclui as regras pela rotina delas, sem deixar alteração programada órfã; registra e avisa. */
async function excluir(req, imposto, codigos, rotina) {
	const def = exigir(imposto);
	const filiais = await empresas.doUsuario(req, def);
	await empresas.exigirVisivel(def, codigos, filiais, erro);
	await conferirPendentes(def, codigos);
	const excluidas = await rotina(codigos, { filiais });
	for (const r of excluidas) {
		const descricao = descricaoDe(def, r);
		await auditoria.registrar(req, { ...def.log, registroId: codigoTela(def, r.codigo), acao: 'E', antes: def.paraLog(r), descricao: nomeRegra(def, r.codigo, descricao) });
		await avisarAlteracao(def, { quem: regras.perfil(req), usuario: req.userId, acao: 'E', codigo: r.codigo, descricao });
	}
	return excluidas;
}

/* ------------------------------------------------------------------ aplicar na data */

async function marcarErro(id, motivo) {
	return b.executar(`UPDATE ${T()} SET SITUACAO = 'ERRO', PENDENTE_CHAVE = NULL, MOTIVO = :motivo WHERE ID = :id AND SITUACAO = 'PROGRAMADA'`, { id, motivo: String(motivo).slice(0, 500) });
}

/**
 * Grava nas tabelas da regra a alteração PROGRAMADA que chegou na data. A linha fica travada até o fim: duas instâncias
 * da API não aplicam duas vezes. Devolve 'APLICADA', 'ERRO' (não aplicada, com aviso) ou null (já tratada por outra).
 * Falha do banco é lançada e a alteração continua programada para a próxima passada.
 */
async function aplicar(id) {
	let linha = null;
	let feito = null;
	let def = null;
	let dados = null;
	try {
		await b.emTransacao(null, async (tr) => {
			[linha] = await b.consultar(`SELECT ${COLUNAS} FROM ${T()} WHERE ID = :id AND SITUACAO = 'PROGRAMADA' AND VIGENCIA_INICIO <= :hoje FOR UPDATE`, { id, hoje: regras.hoje() }, tr);
			if (!linha) return;
			def = definicao(linha.imposto);
			dados = deJson(linha.dados);
			if (!def || !dados || !dados.regra) throw erro(422, 'A alteração guardada não pôde ser lida.');
			if (linha.regra_id) {
				const atual = await def.bruta(linha.regra_id, tr, { travar: true });
				if (!atual) throw erro(409, 'A regra foi excluída depois que esta alteração foi programada.');
				const antes = deJson(linha.dados_antes);
				if (!antes || !regras.mesmaRegra(antes.bruta, JSON.parse(JSON.stringify(atual)))) {
					throw erro(409, 'A regra foi alterada por outra pessoa (no MaestriaTech ou no MaestriaTech desktop) depois que esta alteração foi programada. Confira a regra atual e programe de novo.');
				}
			}
			const r = await def.gravar(Number(linha.regra_id) || 0, dados.regra, { transaction: tr, filiais: dados.filiais });
			await b.executar(`UPDATE ${T()} SET SITUACAO = 'APLICADA', PENDENTE_CHAVE = NULL, REGRA_ID = :regra, DATA_APLICACAO = :agora WHERE ID = :id`, { id, regra: r.depois.codigo, agora: agora() }, tr);
			feito = r;
		});
	} catch (e) {
		if (!(e instanceof ErroBaixa)) throw e;
		if (!(await marcarErro(id, e.message))) return null;
		const nome = nomeRegra(def || {}, linha.regra_id, linha.descricao);
		await avisos.enviar([Number(linha.usuario_id), ...await avisos.supervisores(linha.usuario_id)], {
			titulo: `Regra de imposto não aplicada: ${nome}`,
			mensagem: `A alteração programada para ${regras.dataBr(linha.inicio)} não foi aplicada, e continua valendo a regra atual.\n${e.message}`,
			link: def ? linkPendentes(def) : '', registroTabela: 'regra_imposto_alteracao', registroId: id,
		});
		return 'ERRO';
	}
	if (!feito) return null;
	const req = { userId: linha.usuario_id, headers: {}, origemAuditoria: 'SAXWEB', computadorAuditoria: 'SAXWEB vigência' };
	const log = await registrarLog(req, def, feito);
	const aprovador = linha.aprovador_id ? `, aprovada por ${await avisos.nomeUsuario(linha.aprovador_id)}` : '';
	await avisarAlteracao(def, { quem: dados.perfil, usuario: linha.usuario_id, aprovador: linha.aprovador_id, ...log, origem: `Alteração programada em ${regras.dataBr(linha.data)}${aprovador}.` });
	await avisos.enviar([Number(linha.usuario_id)], {
		titulo: `A sua alteração já está valendo: ${nomeRegra(def, log.codigo, log.descricao)}`, mensagem: `${def.titulo}: a alteração programada foi aplicada hoje.`,
		link: linkRegra(def, log.codigo), registroTabela: def.log.tabela, registroId: codigoTela(def, log.codigo),
	});
	return 'APLICADA';
}

/** Aplica todas as que chegaram na data, na ordem da vigência. Uma falha não impede as outras. */
async function aplicarVencidas() {
	const linhas = await b.consultar(`SELECT ID id FROM ${T()} WHERE SITUACAO = 'PROGRAMADA' AND VIGENCIA_INICIO <= :hoje ORDER BY VIGENCIA_INICIO, ID`, { hoje: regras.hoje() });
	const total = { aplicadas: 0, erros: 0 };
	for (const l of linhas) {
		try {
			const r = await aplicar(l.id);
			if (r === 'APLICADA') total.aplicadas++;
			if (r === 'ERRO') total.erros++;
		} catch (e) {
			total.erros++;
			console.error(`[Regras de imposto] alteração programada ${l.id}:`, e.message || e);
		}
	}
	return total;
}

/* ------------------------------------------------------------------ tela "Alterações programadas" */

async function buscar(id) {
	try {
		const [l] = await b.consultar(`SELECT ${COLUNAS} FROM ${T()} WHERE ID = :id`, { id: Number(id) || 0 });
		if (l) return l;
	} catch (e) {
		if (!semTabela(e)) throw e;
	}
	throw erro(404, 'Alteração não encontrada.');
}

function paraTela(req, l, nomes, filiais) {
	const def = definicao(l.imposto);
	const { dados, antes } = l;
	const supervisor = regras.perfil(req) === 'SUPERVISOR';
	const pendente = regras.PENDENTES.includes(l.situacao);
	return {
		id: Number(l.id), imposto: l.imposto, titulo: def ? def.titulo : l.imposto, regra_id: l.regra_id ? codigoTela(def || {}, Number(l.regra_id)) : null, descricao: l.descricao, nova: !antes,
		vigencia_inicio: l.inicio, situacao: l.situacao, situacao_texto: regras.SITUACOES[l.situacao], usuario: nomes.get(Number(l.usuario_id)) || '', data: l.data,
		aprovador: nomes.get(Number(l.aprovador_id)) || '', data_aprovacao: l.data_aprovacao, data_aplicacao: l.data_aplicacao, motivo: l.motivo,
		alteracoes: def && dados.log ? diferencas(def, empresas.logVisivel(antes, filiais), empresas.logVisivel(dados, filiais)) : [],
		pode: { aprovar: supervisor && l.situacao === 'AGUARDANDO_APROVACAO', cancelar: pendente && (supervisor || Number(l.usuario_id) === Number(req.userId)) },
	};
}

/** Alterações de um imposto: as pendentes primeiro e, depois, as últimas concluídas (`regra`: só as dela). */
async function listar(req, imposto, { regra = 0, limite = 50 } = {}) {
	const def = exigir(imposto);
	const p = await lerParametros();
	const quem = regras.perfil(req);
	const base = {
		disponivel: await disponivel(), simula: def.simula, simulacao_obrigatoria: quem === 'CONTADOR' && def.simula, alcance: def.alcance || '', emitidos: def.emitidos || '', documento: def.documento === 'CTE' ? 'CTE' : 'NF',
		exige_aprovacao: regras.exigeAprovacao(p.regra_imposto_aprovacao, quem), hoje: regras.hoje(), pendentes: 0, data: [],
	};
	if (!base.disponivel) return base;
	const filtro = { imposto: def.chave, regra: Number(regra) || 0, pendentes: regras.PENDENTES };
	const onde = `IMPOSTO = :imposto ${filtro.regra ? 'AND REGRA_ID = :regra' : ''}`;
	const quantas = Math.min(Math.max(Number(limite) || 50, 1), 200);
	const filiais = await empresas.doUsuario(req, def);
	// A empresa da regra está no JSON: para quem não vê todas, filtra aqui (as pendentes vêm primeiro)
	const restrito = filiais !== null;
	const lidas = (await b.consultar(`SELECT ${COLUNAS} FROM ${T()} WHERE ${onde} ORDER BY SITUACAO IN (:pendentes) DESC, ID DESC LIMIT ${restrito ? 1000 : quantas}`, filtro))
		.map((l) => ({ ...l, dados: deJson(l.dados) || {}, antes: deJson(l.dados_antes) }));
	const visiveis = lidas.filter((l) => empresas.alteracaoVisivel(l.dados, l.antes, filiais));
	const linhas = visiveis.slice(0, quantas);
	const pendentes = restrito ? visiveis.filter((l) => regras.PENDENTES.includes(l.situacao)).length
		: (await b.consultar(`SELECT COUNT(*) q FROM ${T()} WHERE ${onde} AND SITUACAO IN (:pendentes)`, filtro))[0].q;
	const nomes = new Map();
	for (const c of new Set(linhas.flatMap((l) => [Number(l.usuario_id), Number(l.aprovador_id)]).filter(Boolean))) nomes.set(c, await avisos.nomeUsuario(c));
	return { ...base, pendentes: Number(pendentes), data: linhas.map((l) => paraTela(req, l, nomes, filiais)) };
}

function exigirSupervisor(req) {
	if (regras.perfil(req) !== 'SUPERVISOR') throw erro(403, 'Só um supervisor pode aprovar ou recusar a alteração de uma regra de imposto.');
}
const jaTratada = () => erro(409, 'Esta alteração já foi tratada por outra pessoa. Atualize a lista.');

async function avisarAutor(l, def, titulo, mensagem) {
	await avisos.enviar([Number(l.usuario_id)], { titulo: `${titulo}: ${nomeRegra(def, l.regra_id, l.descricao)}`, mensagem, link: linkPendentes(def), registroTabela: 'regra_imposto_alteracao', registroId: l.id });
}

/** Supervisor aprova: aplica já se a data chegou; senão, fica programada. */
async function aprovar(req, l) {
	exigirSupervisor(req);
	const def = exigir(l.imposto);
	const mudou = await b.executar(`UPDATE ${T()} SET SITUACAO = 'PROGRAMADA', APROVADOR_ID = :u, DATA_APROVACAO = :agora WHERE ID = :id AND SITUACAO = 'AGUARDANDO_APROVACAO'`, { id: l.id, u: Number(req.userId) || 0, agora: agora() });
	if (!mudou) throw jaTratada();
	if (l.inicio > regras.hoje()) {
		await avisarAutor(l, def, 'Alteração de regra aprovada', `Vai valer a partir de ${regras.dataBr(l.inicio)}.`);
		return { situacao: 'PROGRAMADA', message: `Alteração aprovada. Vai valer a partir de ${regras.dataBr(l.inicio)}.` };
	}
	if (await aplicar(l.id) === 'ERRO') throw erro(409, `A alteração foi aprovada, mas não pôde ser aplicada: ${(await buscar(l.id)).motivo}`);
	return { situacao: 'APLICADA', message: 'Alteração aprovada. A regra nova já está valendo.' };
}

async function encerrar(req, l, situacao, motivo) {
	const de = situacao === 'RECUSADA' ? ['AGUARDANDO_APROVACAO'] : regras.PENDENTES;
	const mudou = await b.executar(`UPDATE ${T()} SET SITUACAO = :situacao, PENDENTE_CHAVE = NULL, MOTIVO = :motivo ${situacao === 'RECUSADA' ? ', APROVADOR_ID = :u, DATA_APROVACAO = :agora' : ''}
		WHERE ID = :id AND SITUACAO IN (:de)`, { id: l.id, situacao, motivo: String(motivo || '').trim().slice(0, 500), u: Number(req.userId) || 0, agora: agora(), de });
	if (!mudou) throw jaTratada();
}

async function recusar(req, l, motivo) {
	exigirSupervisor(req);
	const texto = String(motivo || '').trim();
	if (!texto) throw erro(422, 'Informe o motivo da recusa.');
	await encerrar(req, l, 'RECUSADA', texto);
	await avisarAutor(l, exigir(l.imposto), 'Alteração de regra recusada', `Continua valendo a regra atual.\nMotivo: ${texto}`);
	return { situacao: 'RECUSADA', message: 'Alteração recusada. Continua valendo a regra atual.' };
}

/** Quem programou ou um supervisor desiste da alteração. */
async function cancelar(req, l, motivo) {
	const autor = Number(l.usuario_id) === Number(req.userId);
	if (!autor && regras.perfil(req) !== 'SUPERVISOR') throw erro(403, 'Só quem programou a alteração ou um supervisor pode cancelá-la.');
	await encerrar(req, l, 'CANCELADA', motivo);
	if (!autor) await avisarAutor(l, exigir(l.imposto), 'Alteração de regra cancelada', `${await avisos.nomeUsuario(req.userId)} cancelou a alteração. Continua valendo a regra atual.`);
	return { situacao: 'CANCELADA', message: 'Alteração cancelada. Continua valendo a regra atual.' };
}

async function simular(req, imposto, codigo, dados, opcoes) {
	const { vigencia_inicio: _v, simulacao: _s, ...regra } = dados || {};
	const def = exigir(imposto);
	const filiais = await empresas.doUsuario(req, def);
	await empresas.exigirVisivel(def, [Number(codigo) || 0], filiais, erro);
	return simulacao.simular(req, def, Number(codigo) || 0, regra, opcoes, filiais);
}

module.exports = { DEFINICOES, definicao, gravar, excluir, simular, listar, buscar, aprovar, recusar, cancelar, aplicar, aplicarVencidas, semTabela };
