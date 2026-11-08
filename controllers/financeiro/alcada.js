const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const b = require('../../services/financeiro/baixa/banco');
const motor = require('../../services/financeiro/alcada/motor');
const cadastros = require('../../services/financeiro/alcada/cadastros');
const assinatura = require('../../services/financeiro/alcada/assinatura');
const anexos = require('../../services/financeiro/alcada/anexos');
const filaServico = require('../../services/financeiro/alcada/fila');
const contextoRequisicao = require('../../utils/contexto_requisicao');

/*
 * Aprovação de contas a pagar por alçadas (rota /alcadas).
 * Cadastros (1021 - Alçadas de aprovação): níveis, regras, aprovadores, substitutos e motivos de reprovação.
 * Títulos (1022 - Aprovação de pagamentos): situação, cadeia e trilha; reenviar para aprovação.
 * Aprovar e reprovar não dependem de permissão: só quem é aprovador vigente do nível da etapa (cadastro de
 * aprovadores) decide; supervisor não tem atalho.
 */

const PERM = {
	consultar: ['1021.01', 'Consultar (1021.01)'],
	novo: ['1021.02', 'Novo (1021.02)'],
	alterar: ['1021.03', 'Alterar (1021.03)'],
	excluir: ['1021.04', 'Excluir (1021.04)'],
	titulos: ['1022.01', 'Consultar (1022.01)'],
	reenviar: ['1022.02', 'Reenviar para aprovação (1022.02)'],
};
const CAMINHO = {
	1021: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1021 - Alçadas de aprovação',
	1022: 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Pagamentos &gt; 1022 - Aprovação de pagamentos',
};

async function exigir(req, res, [codigo, funcao], acao) {
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({
		message: `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO[codigo.slice(0, 4)]} &gt; Marcar ${funcao}</small>`,
		permissao: codigo,
	});
	return false;
}

function responderErro(res, erro, contexto) {
	if (erro instanceof motor.ErroAlcada) return res.status(erro.status).json({ message: erro.message, ...(erro.detalhes || {}) });
	console.error(`[Alçadas] ${contexto}:`, erro);
	return res.status(500).json({ message: `Não foi possível ${contexto} agora.` });
}

const ENTIDADES = Object.keys(cadastros.ENTIDADES);
const idDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;
const contexto = (req) => ({
	usuarioId: req.userId,
	origem: String((req.body && req.body.origem) || req.headers['x-origem'] || 'WEB').toUpperCase().slice(0, 10),
	ip: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim(),
	dispositivo: String((req.body && req.body.dispositivo) || req.headers['user-agent'] || '').slice(0, 120),
	assinatura: (req.body && req.body.assinatura) || '',
	motivo: req.body && req.body.motivo,
	justificativa: req.body && req.body.justificativa,
});

// ---------- cadastros ----------

module.exports.listar = async function (req, res) {
	const nome = req.params.entidade;
	if (!ENTIDADES.includes(nome)) return res.status(404).json({ message: 'Cadastro não encontrado.' });
	// Os motivos de reprovação servem a quem aprova (aplicativo), sem a permissão do cadastro
	if (nome !== 'motivos' && !(await exigir(req, res, PERM.consultar, 'consultar as alçadas de aprovação'))) return;
	try {
		const data = await cadastros.listar(nome, { ativo: req.query.ativo, texto: req.query.texto });
		res.json({ total: data.length, data });
	} catch (erro) { responderErro(res, erro, 'listar o cadastro'); }
};

module.exports.ler = async function (req, res) {
	const nome = req.params.entidade;
	if (!ENTIDADES.includes(nome)) return res.status(404).json({ message: 'Cadastro não encontrado.' });
	if (!(await exigir(req, res, PERM.consultar, 'consultar as alçadas de aprovação'))) return;
	try {
		const r = await cadastros.ler(nome, idDe(req.params.id));
		if (!r) return res.status(404).json({ message: 'Registro não encontrado.' });
		res.json(r);
	} catch (erro) { responderErro(res, erro, 'ler o registro'); }
};

async function gravar(req, res, id) {
	const nome = req.params.entidade;
	if (!ENTIDADES.includes(nome)) return res.status(404).json({ message: 'Cadastro não encontrado.' });
	if (!(await exigir(req, res, id ? PERM.alterar : PERM.novo, id ? 'alterar as alçadas de aprovação' : 'cadastrar nas alçadas de aprovação'))) return;
	try {
		const { antes, depois, entidade } = await cadastros.gravar(nome, id, req.body, req.userId);
		await auditoria.registrar(req, {
			tabela: entidade.tabela, entidade: entidade.entidade, registroId: depois.id, acao: id ? 'A' : 'I', antes, depois,
			rotulos: entidade.rotulos, descricao: entidade.rotulo(depois),
		});
		res.json(depois);
	} catch (erro) { responderErro(res, erro, 'gravar o registro'); }
}
module.exports.criar = (req, res) => gravar(req, res, 0);
module.exports.alterar = (req, res) => gravar(req, res, idDe(req.params.id));

module.exports.excluir = async function (req, res) {
	const nome = req.params.entidade;
	if (!ENTIDADES.includes(nome)) return res.status(404).json({ message: 'Cadastro não encontrado.' });
	if (!(await exigir(req, res, PERM.excluir, 'excluir nas alçadas de aprovação'))) return;
	try {
		const { antes, entidade } = await cadastros.excluir(nome, idDe(req.params.id));
		await auditoria.registrar(req, { tabela: entidade.tabela, entidade: entidade.entidade, registroId: antes.id, acao: 'E', antes, rotulos: entidade.rotulos, descricao: entidade.rotulo(antes) });
		res.json({ ok: true });
	} catch (erro) { responderErro(res, erro, 'excluir o registro'); }
};

// ---------- simulação e sincronização ----------

/** GET /alcadas/simular?valor=&filial=&plano_id=&centro_custo_id=&projeto_id= — nível exigido e cadeia. */
module.exports.simular = async function (req, res) {
	if (!(await exigir(req, res, PERM.consultar, 'consultar as alçadas de aprovação'))) return;
	try {
		const q = req.query;
		const tit = { valor: b.r2(q.valor), filial: Number(q.filial) || 0, plano: Number(q.plano_id) || 0, centro_custo: Number(q.centro_custo_id) || 0, projeto: Number(q.projeto_id) || 0 };
		const exigido = await motor.nivelExigido(tit);
		if (!exigido.nivel) return res.json({ nivel_exigido: null, cadeia: [], mensagem: 'Nenhum nível de alçada ativo cadastrado.' });
		const hoje = motor.agoraTexto().slice(0, 10);
		const cadeia = [];
		for (let i = 0; i <= exigido.indice; i += 1) {
			const n = exigido.niveis[i];
			const aprov = await motor.aprovadoresDoNivel(tit, n.id, hoje);
			cadeia.push({ nivel: n.codigo, nome: n.nome, situacao: aprov.length ? 'aguarda' : (i === exigido.indice ? 'sem_aprovador' : 'dispensado'),
				aprovadores: aprov.map((a) => ({ usuario: a.usuario, nome: a.nome, plena: a.plena === 'S', substituto_de: a.titular || null })) });
		}
		res.json({ nivel_exigido: exigido.nivel.codigo, nivel_pelo_valor: exigido.porValor.codigo, regras: exigido.regras, cadeia });
	} catch (erro) { responderErro(res, erro, 'simular a alçada'); }
};

/** POST /alcadas/sincronizar — inclui os títulos desde a data de corte e remonta as cadeias pendentes. */
module.exports.sincronizar = async function (req, res) {
	if (!(await exigir(req, res, PERM.alterar, 'sincronizar a aprovação por alçadas'))) return;
	try {
		res.json(await motor.sincronizar({ limite: 1000 }));
	} catch (erro) { responderErro(res, erro, 'sincronizar a aprovação'); }
};

// ---------- títulos ----------

/** GET /alcadas/situacoes?codigos=1,2,3 — situação resumida de cada título (selo da listagem de pagamentos). */
module.exports.situacoes = async function (req, res) {
	try {
		const codigos = String(req.query.codigos || '').split(',').map(idDe).filter((c) => c > 0).slice(0, 500);
		if (!codigos.length) return res.json({});
		const linhas = await b.consultar(`SELECT a.PAGAR_ID AS codigo, a.SITUACAO AS situacao, a.REABRIR AS reabrir, a.SEM_APROVADOR AS sem_aprovador,
				nx.CODIGO AS nivel_exigido, na.CODIGO AS nivel_atual, DATE_FORMAT(a.PRAZO_SLA, '%Y-%m-%d %H:%i:%s') AS prazo_sla
			FROM ${b.FIN()}.aprovacao_titulo a
			LEFT JOIN ${b.FIN()}.alcada_nivel nx ON nx.ID = a.NIVEL_EXIGIDO_ID
			LEFT JOIN ${b.FIN()}.aprovacao_etapa e ON e.ID = a.ETAPA_ATUAL
			LEFT JOIN ${b.FIN()}.alcada_nivel na ON na.ID = e.NIVEL_ID
			WHERE a.PAGAR_ID IN (:codigos)`, { codigos }).catch(() => []);
		res.json(Object.fromEntries(linhas.map((l) => [l.codigo, l])));
	} catch (erro) { responderErro(res, erro, 'consultar as situações'); }
};

/** O usuário pode ver o título: 1022.01 ou aprovador vigente de algum nível da cadeia dele. */
async function podeVer(req, tit) {
	if (await helper.verificarPermissao(PERM.titulos[0], req.userId)) return true;
	return (await motor.vinculosDoUsuario(tit, req.userId)).length > 0;
}

/** GET /alcadas/titulos/:id — situação, cadeia (com aprovadores) e trilha conferida. */
module.exports.titulo = async function (req, res) {
	try {
		const codigo = idDe(req.params.id);
		const tit = await motor.lerTitulo(codigo);
		if (!tit) return res.status(404).json({ message: `Título ${req.params.id} não encontrado.` });
		if (!(await podeVer(req, tit))) {
			return exigir(req, res, PERM.titulos, 'consultar a aprovação deste título');
		}
		const cadeia = await motor.cadeia(codigo);
		if (!cadeia) return res.json({ codigo, na_alcada: false });
		const meus = await motor.vinculosDoUsuario(tit, req.userId);
		const atual = cadeia.etapas.find((e) => e.atual);
		// Antes de mostrar, refaz a cadeia de título alterado (não espera a rotina agendada)
		if (cadeia.reabrir === 'S') {
			await b.emTransacao(null, (t) => motor.montarCadeia(codigo, t)).catch((e) => console.error('[Alçadas] remontar:', e.message));
			return module.exports.titulo(req, res);
		}
		const [desf] = await b.consultar(`SELECT DESFAZER AS d FROM ${b.FIN()}.aprovacao_titulo WHERE PAGAR_ID = :p`, { p: codigo });
		let desfazer = null;
		try { desfazer = desf && desf.d ? JSON.parse(desf.d) : null; } catch (e) { desfazer = null; }
		const pendencia = await motor.pendenciaAberta(codigo);
		const financeiro = await helper.verificarPermissao(PERM.reenviar[0], req.userId);
		const listaAnexos = await anexos.listar(codigo);
		res.json({
			codigo, na_alcada: true, ...cadeia, titulo: await filaServico.detalheTitulo(codigo), anexos: listaAnexos,
			documento_ausente: listaAnexos.length ? null : (await motor.parametros(tit.filial)).documento_ausente,
			trilha: await motor.trilha(codigo), pendencia,
			pode_responder: !!pendencia && await podeResponderDuvida(req, codigo, pendencia, financeiro),
			pode_reenviar: financeiro && ['R', 'A'].includes(cadeia.situacao),
			desfazer_ate: desfazer && Number(desfazer.usuario) === Number(req.userId) && desfazer.ate > motor.agoraTexto() ? desfazer.ate : null,
			pode_decidir: !!atual && ['A', 'P'].includes(cadeia.situacao) && cadeia.reabrir !== 'S' && !!motor.vinculoParaEtapa(meus, atual),
			// Seleção múltipla (aplicativo): só títulos que o usuário decide sozinho (alçada plena até o nível exigido)
			alcada_plena: meus.some((m) => m.plena && cadeia.etapas.every((e) => e.situacao !== 'A' || m.nivel.ordem >= e.ordem)),
		});
	} catch (erro) { responderErro(res, erro, 'consultar a aprovação do título'); }
};

async function podeResponderDuvida(req, codigo, pendencia, financeiro) {
	if (financeiro) return true;
	if (pendencia.destinatario === 'FINANCEIRO') return false;
	if (pendencia.destinatario === 'COMPRADOR') {
		const tit = await motor.lerTitulo(codigo);
		return !!tit && Number(tit.comprador) === Number(req.userId);
	}
	return Number(pendencia.destinatario_id) === Number(req.userId);
}

/** Executa uma ação do título na transação e registra no log de auditoria. */
async function acaoDoTitulo(req, res, nome, rotina, descricao) {
	try {
		const codigo = idDe(req.params.id);
		const antes = await motor.lerAprovacao(codigo);
		const r = await b.emTransacao(null, (t) => rotina(codigo, t));
		const depois = await motor.lerAprovacao(codigo);
		await auditoria.registrar(req, {
			tabela: 'aprovacao_titulo', entidade: 'Aprovação de pagamento', registroId: codigo, acao: 'A',
			antes: { situacao: antes && antes.situacao }, depois: { situacao: depois && depois.situacao }, rotulos: { situacao: 'Situação da aprovação' },
			descricao: `Título a pagar ${codigo} - ${descricao(r)}`,
		});
		res.json(r);
	} catch (erro) { responderErro(res, erro, nome); }
}

/** POST /alcadas/titulos/:id/pendente { duvida, destinatario: FINANCEIRO | COMPRADOR | U:<código>, prazo? } */
module.exports.pendente = async (req, res) => {
	let ctx;
	try { ctx = await assinar(req, contexto(req), 'pendente', [idDe(req.params.id)]); } catch (erro) { return responderErro(res, erro, 'enviar o título para pendente'); }
	return acaoDoTitulo(req, res, 'enviar o título para pendente',
		(codigo, t) => motor.pendente(codigo, req.body || {}, ctx, t), (r) => `enviado para pendente (${r.destinatario})`);
};

/** POST /alcadas/titulos/:id/responder { resposta } — destinatário da dúvida ou Financeiro (1022.02). */
module.exports.responder = async (req, res) => {
	const financeiro = await helper.verificarPermissao(PERM.reenviar[0], req.userId);
	return acaoDoTitulo(req, res, 'responder a dúvida', (codigo, t) => motor.responder(codigo, req.body || {}, { ...contexto(req), financeiro }, t), () => 'dúvida respondida');
};

/** POST /alcadas/titulos/:id/desfazer — a última ação do próprio usuário, em até 10 segundos. */
module.exports.desfazer = (req, res) => acaoDoTitulo(req, res, 'desfazer a ação', (codigo, t) => motor.desfazer(codigo, contexto(req), t), () => 'ação desfeita');

/** GET /alcadas/titulos/:id/destinatarios — opções de destinatário da dúvida. */
module.exports.destinatarios = async (req, res) => {
	try { res.json(await motor.destinatarios(idDe(req.params.id))); } catch (erro) { responderErro(res, erro, 'listar os destinatários'); }
};

/** POST /alcadas/alertas — roda os alertas de prazo agora (a rotina agendada roda a cada 15 minutos). Exige 1021.03. */
module.exports.alertas = async (req, res) => {
	if (!(await exigir(req, res, PERM.alterar, 'rodar os alertas da aprovação'))) return;
	try { res.json(await motor.alertar()); } catch (erro) { responderErro(res, erro, 'rodar os alertas'); }
};

/**
 * Assinatura da decisão (aplicativo): com origem APP ou desafio_id no corpo, confere o PIN e o código de uso único
 * (services/financeiro/alcada/assinatura.js) e devolve o contexto com a assinatura e o aparelho. Na web vale a sessão.
 */
async function assinar(req, ctx, acao, codigos) {
	const corpo = req.body || {};
	if (ctx.origem !== 'APP' && !corpo.desafio_id) return ctx;
	if (!corpo.desafio_id) throw new motor.ErroAlcada(401, 'Decisão pelo aplicativo exige a assinatura (PIN ou biometria).', { codigo: 'assinatura_obrigatoria' });
	const r = await assinatura.conferir(req.userId, corpo, acao, codigos);
	return { ...ctx, origem: 'APP', assinatura: r.assinatura, dispositivo: r.dispositivo || ctx.dispositivo };
}

async function decidir(req, res, acao) {
	try {
		const codigo = idDe(req.params.id);
		const ctx = await assinar(req, contexto(req), acao, [codigo]);
		const antes = await motor.lerAprovacao(codigo);
		const r = await b.emTransacao(null, (t) => motor.decidir(codigo, acao, ctx, t));
		await auditoria.registrar(req, {
			tabela: 'aprovacao_titulo', entidade: 'Aprovação de pagamento', registroId: codigo, acao: 'A',
			antes: { situacao: antes && antes.situacao }, depois: { situacao: r.situacao }, rotulos: { situacao: 'Situação da aprovação' },
			descricao: `Título a pagar ${codigo} - ${acao === 'aprovar' ? 'aprovado' : 'reprovado'}${r.autorizado ? ' e autorizado a pagar' : ''}`,
		});
		res.json(r);
	} catch (erro) { responderErro(res, erro, acao === 'aprovar' ? 'aprovar o título' : 'reprovar o título'); }
}
module.exports.aprovar = (req, res) => decidir(req, res, 'aprovar');
module.exports.reprovar = (req, res) => decidir(req, res, 'reprovar');

/** POST /alcadas/titulos/:id/reenviar — Financeiro reenvia o título reprovado (ou sem aprovador) para a cadeia. */
module.exports.reenviar = async function (req, res) {
	if (!(await exigir(req, res, PERM.reenviar, 'reenviar títulos para aprovação'))) return;
	try {
		const codigo = idDe(req.params.id);
		const r = await b.emTransacao(null, (t) => motor.reenviar(codigo, contexto(req), t));
		await auditoria.registrar(req, {
			tabela: 'aprovacao_titulo', entidade: 'Aprovação de pagamento', registroId: codigo, acao: 'A',
			antes: {}, depois: { situacao: r && r.situacao }, rotulos: { situacao: 'Situação da aprovação' },
			descricao: `Título a pagar ${codigo} - reenviado para aprovação`,
		});
		res.json(r);
	} catch (erro) { responderErro(res, erro, 'reenviar o título'); }
};

// ---------- aplicativo ----------

/** GET /alcadas/fila?aba=aprovar|pendentes|decididos&filial=&centro_custo=&projeto=&plano=&tipo_pagamento=&vencimento_de=&vencimento_ate=&texto=&offset=&limit= */
module.exports.fila = async function (req, res) {
	try {
		const financeiro = await helper.verificarPermissao(PERM.reenviar[0], req.userId);
		res.json(await filaServico.fila(req.userId, req.query, { financeiro }));
	} catch (erro) { responderErro(res, erro, 'carregar a fila de aprovação'); }
};

/** GET /alcadas/fila/filtros — opções dos filtros (empresas, centros de custo, projetos, naturezas, tipos de pagamento). */
module.exports.filaFiltros = async function (req, res) {
	try {
		const financeiro = await helper.verificarPermissao(PERM.reenviar[0], req.userId);
		res.json(await filaServico.opcoesFiltros(req.userId, { financeiro }));
	} catch (erro) { responderErro(res, erro, 'carregar os filtros'); }
};

/** POST /alcadas/dispositivo { dispositivo_id, nome, plataforma, push_token?, pin?, pin_atual?, senha? } */
module.exports.dispositivo = async function (req, res) {
	try {
		const r = await assinatura.registrarDispositivo(req.userId, req.body || {});
		if (req.body && req.body.pin) {
			await auditoria.registrar(req, { tabela: 'app_dispositivo', entidade: 'Aparelho do aplicativo', registroId: r.dispositivo_id, acao: 'A',
				antes: { pin: '' }, depois: { pin: 'definido' }, rotulos: { pin: 'PIN de assinatura' }, descricao: `PIN de assinatura definido em ${r.nome || r.dispositivo_id}` });
		}
		res.json(r);
	} catch (erro) { responderErro(res, erro, 'cadastrar o aparelho'); }
};

/** DELETE /alcadas/dispositivo/:dispositivo — tira o aparelho do push e apaga o PIN (sair do aplicativo). */
module.exports.removerDispositivo = async function (req, res) {
	try {
		await assinatura.removerDispositivo(req.userId, String(req.params.dispositivo || ''));
		res.json({ ok: true });
	} catch (erro) { responderErro(res, erro, 'remover o aparelho'); }
};

/** POST /alcadas/desafio { dispositivo_id, acao: aprovar|reprovar|pendente|lote, titulos: [códigos] } */
module.exports.desafio = async function (req, res) {
	try {
		const c = req.body || {};
		res.json(await assinatura.criarDesafio(req.userId, { dispositivo_id: c.dispositivo_id, acao: c.acao, titulos: (c.titulos || []).map(idDe) }));
	} catch (erro) { responderErro(res, erro, 'gerar o código de assinatura'); }
};

/**
 * POST /alcadas/aprovar_lote { titulos: [códigos], desafio_id, dispositivo_id, pin, origem } — seleção múltipla: só títulos
 * que o usuário decide sozinho (alçada plena até o nível exigido). Cada título na sua transação; devolve o resultado de cada um.
 */
module.exports.aprovarLote = async function (req, res) {
	try {
		const codigos = [...new Set(((req.body && req.body.titulos) || []).map(idDe).filter((c) => c > 0))];
		if (!codigos.length) return res.status(422).json({ message: 'Selecione os títulos.' });
		if (codigos.length > 200) return res.status(422).json({ message: 'No máximo 200 títulos por vez.' });
		const ctx = await assinar(req, contexto(req), 'lote', codigos);
		const resultados = [];
		let soma = 0;
		for (const codigo of codigos) {
			try {
				if (!(await motor.decideSozinho(codigo, req.userId))) throw new motor.ErroAlcada(409, 'Fora da sua alçada plena: decida este título individualmente.');
				const tit = await motor.lerTitulo(codigo);
				const r = await b.emTransacao(null, (t) => motor.decidir(codigo, 'aprovar', { ...ctx, justificativa: (req.body.justificativas || {})[codigo] }, t));
				soma += tit ? tit.valor : 0;
				resultados.push({ codigo, ok: true, ...r });
				await auditoria.registrar(req, { tabela: 'aprovacao_titulo', entidade: 'Aprovação de pagamento', registroId: codigo, acao: 'A',
					antes: { situacao: 'A' }, depois: { situacao: r.situacao }, rotulos: { situacao: 'Situação da aprovação' }, descricao: `Título a pagar ${codigo} - aprovado em lote` });
			} catch (erro) {
				if (!(erro instanceof motor.ErroAlcada)) console.error('[Alçadas] lote:', erro);
				resultados.push({ codigo, ok: false, erro: erro instanceof motor.ErroAlcada ? erro.message : 'Erro ao aprovar.', codigo_erro: (erro.detalhes && erro.detalhes.codigo) || null });
			}
		}
		res.json({ aprovados: resultados.filter((r) => r.ok).length, soma: b.r2(soma), resultados });
	} catch (erro) { responderErro(res, erro, 'aprovar os títulos'); }
};

/** GET /alcadas/titulos/:id/anexos/:ref/link — link assinado (5 minutos) para o visualizador. */
module.exports.linkAnexo = async function (req, res) {
	try {
		const codigo = idDe(req.params.id);
		const tit = await motor.lerTitulo(codigo);
		if (!tit) return res.status(404).json({ message: 'Título não encontrado.' });
		if (!(await podeVer(req, tit))) return exigir(req, res, PERM.titulos, 'abrir os anexos deste título');
		const r = await anexos.link(codigo, String(req.params.ref || ''), req.userId);
		const empresa = (contextoRequisicao.atual() || {}).empresa;
		res.json({ ...r, caminho: `${empresa && empresa.cnpj ? `cnpj/${empresa.cnpj}/` : ''}${r.caminho}` });
	} catch (erro) { responderErro(res, erro, 'gerar o link do anexo'); }
};

/** GET /alcadas/anexo/:token — abre o anexo pelo link assinado (sem JWT; vale 5 minutos; não fica em cache). */
module.exports.abrirAnexo = async function (req, res) {
	try {
		const a = await anexos.abrir(req.params.token);
		res.setHeader('Content-Type', a.mime);
		res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
		res.setHeader('Cache-Control', 'no-store, private');
		res.setHeader('X-Content-Type-Options', 'nosniff');
		if (a.buffer) return res.send(a.buffer);
		return require('fs').createReadStream(a.caminho).on('error', () => res.end()).pipe(res);
	} catch (erro) { responderErro(res, erro, 'abrir o anexo'); }
};
