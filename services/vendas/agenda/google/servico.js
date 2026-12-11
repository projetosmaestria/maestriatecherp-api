const b = require('../../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../../utils/banco_empresa');
const S = require('./seguranca');
const G = require('./cliente');
const R = require('./regras');
const regrasAgenda = require('../regras');

/*
 * Agenda > Google Agenda (etapa 2 de "Agenda: Google e link de agendamento"; decisões na memória do projeto e no
 * docs/agenda/README.md): a conta Google de cada colaborador e a sincronização.
 *
 * - SAX → Google: cada linha da agenda do colaborador (o compromisso de que é responsável e a cópia de que é
 *   envolvido) vira um evento no calendário principal dele, sem convite a ninguém. agenda_google_evento guarda o par
 *   (linha, evento) e a assinatura do que foi enviado: só regrava o que mudou, apaga o evento da linha que sumiu
 *   (excluída no SAX Web ou no desktop) e recria o que foi apagado no Google. O SAX prevalece.
 * - Google → SAX: os eventos do Google (não criados pelo SAX) aparecem cinza e só para leitura na agenda e ocupam os
 *   horários do link de agendamento. São lidos na hora (guardados por 1 minuto), nunca gravados no banco.
 * - Sincroniza ao gravar (sem esperar: a resposta não depende do Google) e a cada 5 minutos (cron.js, que pega também
 *   o que foi mudado pelo desktop). Janela: de 30 dias atrás até 180 dias à frente.
 * - Só funciona com a integração "Google Agenda" ativada na Loja de integrações (integracao_empresa) e o .env
 *   configurado (seguranca.js). Os acessos ficam cifrados (AES-256-GCM) e nunca saem da API.
 */

const CHAVE_INTEGRACAO = 'google_agenda';
const DIAS_ANTES = 30;
const DIAS_DEPOIS = 180;
const LIMITE_POR_RODADA = 300;
const CACHE_OCUPADOS_MS = 60 * 1000;
const contexto = (colaborador) => `GOOGLE_AGENDA:${colaborador}`;
const AGORA_SQL = () => { const a = b.agora(); return `${a.data} ${a.hora}`; };

/* ---------- Estrutura e integração ---------- */

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({}));
/** As tabelas do script_agenda_google.sql existem nesta base? */
async function disponivel() {
	const c = cacheEstrutura();
	if (c.ok === true || (c.ok === false && Date.now() - c.em < 5 * 60 * 1000)) return c.ok;
	const [r] = await b.consultar(`SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri AND TABLE_NAME IN ('agenda_google_conta', 'agenda_google_evento')`,
		{ pri: String(b.PRI()).replace(/`/g, '') });
	c.ok = Number(r.n) === 2;
	c.em = Date.now();
	return c.ok;
}

/** Integração ativada na Loja em alguma das empresas (null = qualquer empresa). */
async function integracaoAtiva(empresas = null) {
	const catalogo = require('../../../../utils/integracoes_catalogo');
	const mapa = await catalogo.registradas(empresas);
	for (const chaves of mapa.values()) if (chaves.has(CHAVE_INTEGRACAO)) return true;
	return false;
}

/* ---------- Conta do colaborador ---------- */

const COLUNAS_CONTA = `ID id, COLABORADOR_ID colaborador, EMAIL email, ACESSO_CIFRADO acesso_cifrado, RENOVACAO_CIFRADA renovacao_cifrada,
	DATE_FORMAT(EXPIRA_EM, '%Y-%m-%d %H:%i:%s') expira_em, SITUACAO situacao, ERRO erro,
	DATE_FORMAT(ULTIMA_SINCRONIZACAO, '%Y-%m-%d %H:%i') ultima_sincronizacao, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i') cadastro`;
const SITUACOES = { C: 'Conectada', E: 'Conectar de novo', D: 'Desconectada' };

async function conta(colaborador, tr = null, travar = false) {
	const [c] = await b.consultar(`SELECT ${COLUNAS_CONTA} FROM ${b.PRI()}.agenda_google_conta WHERE COLABORADOR_ID = :c ${travar ? 'FOR UPDATE' : ''}`,
		{ c: Number(colaborador) || 0 }, tr);
	return c ? { ...c, id: Number(c.id), colaborador: Number(c.colaborador) } : null;
}

/** O que a tela mostra (sem os acessos). */
function paraTela(c) {
	if (!c || c.situacao === 'D') return null;
	return { email: c.email || '', situacao: c.situacao, situacao_nome: SITUACOES[c.situacao] || c.situacao, erro: c.erro || '', ultima_sincronizacao: c.ultima_sincronizacao || '', desde: c.cadastro || '' };
}
const paraHistorico = (c) => (c ? { email: c.email || '', situacao: SITUACOES[c.situacao] || '' } : {});
const ROTULOS = { email: 'Conta Google', situacao: 'Situação' };

/** Situação da ligação para a tela da agenda. empresas: as liberadas ao usuário. */
async function situacao(colaborador, empresas) {
	const estrutura = await disponivel();
	const ativa = estrutura && (await integracaoAtiva(empresas));
	return {
		ativa, estrutura, configurada: S.pendencias().length === 0,
		conta: ativa ? paraTela(await conta(colaborador)) : null,
	};
}

async function exigirAtiva(empresas) {
	if (!(await disponivel())) throw new ErroBaixa(503, 'O Google Agenda ainda não foi instalado nesta base (script_agenda_google.sql). Avise o suporte da MaestriaTech.');
	if (!(await integracaoAtiva(empresas))) {
		throw new ErroBaixa(409, 'A integração Google Agenda não está ativada. Ative em Parâmetros e Configurações > Integrações > Loja de integrações.');
	}
}

/** Grava a conexão depois do retorno do OAuth (insere ou reconecta). Devolve { antes, depois }. */
async function gravarConexao(colaborador, token, usuario) {
	return b.emTransacao(null, async (tr) => {
		const antes = await conta(colaborador, tr, true);
		const v = {
			c: colaborador, email: token.email || (antes && antes.email) || '', acesso: S.cifrar(token.acesso, contexto(colaborador)),
			renovacao: S.cifrar(token.renovacao, contexto(colaborador)), expira: formatar(token.expiraEm),
			escopos: token.escopos || '', u: usuario, agora: AGORA_SQL(),
		};
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.agenda_google_conta SET EMAIL = :email, ACESSO_CIFRADO = :acesso, RENOVACAO_CIFRADA = :renovacao, EXPIRA_EM = :expira,
				ESCOPOS = :escopos, SITUACAO = 'C', ERRO = NULL, USUARIO_ID = :u, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...v, id: antes.id }, tr);
			// outra conta Google: os eventos antigos ficaram na conta anterior; os pares são refeitos na nova
			if (antes.email && v.email && antes.email.toLowerCase() !== v.email.toLowerCase()) {
				await b.executar(`DELETE FROM ${b.PRI()}.agenda_google_evento WHERE CONTA_ID = :id`, { id: antes.id }, tr);
			}
		} else {
			await b.inserir(`INSERT INTO ${b.PRI()}.agenda_google_conta (COLABORADOR_ID, EMAIL, ACESSO_CIFRADO, RENOVACAO_CIFRADA, EXPIRA_EM, ESCOPOS, SITUACAO,
				USUARIO_ID, DATA_CADASTRO) VALUES (:c, :email, :acesso, :renovacao, :expira, :escopos, 'C', :u, :agora)`, v, tr);
		}
		return { antes, depois: await conta(colaborador, tr) };
	});
}

/** Date → "AAAA-MM-DD HH:MM:SS" de Brasília (EXPIRA_EM, comparado com o relógio da API). */
const formatar = (d) => R.brasilia(new Date(d).toISOString());

/** Marca a conta para conectar de novo e avisa o colaborador no sino (uma vez). */
async function marcarErro(c, erro) {
	const mensagem = String(erro.message || erro).slice(0, 500);
	const linhas = await b.executar(`UPDATE ${b.PRI()}.agenda_google_conta SET SITUACAO = 'E', ERRO = :m, DATA_ALTERACAO = :agora WHERE ID = :id AND SITUACAO = 'C'`,
		{ m: mensagem, agora: AGORA_SQL(), id: c.id });
	if (!linhas) return;
	try {
		await require('../../../../utils/notificacao').criar(c.colaborador, {
			tipo: 'AGENDA', titulo: 'Google Agenda desconectado', link: 'general/agenda',
			mensagem: `${mensagem} Abra a Agenda e clique em "Conectar" no quadro Google Agenda.`,
		});
	} catch (e) { /* sem o sino a situação continua na tela */ }
}

/** Acesso válido da conta (renova quando faltam menos de 5 minutos). */
async function acesso(c) {
	if (!c || c.situacao !== 'C') throw new S.ErroGoogle('O Google Agenda não está conectado.', { status: 409, reconectar: true });
	try {
		const expira = c.expira_em ? c.expira_em : '';
		if (expira && expira > R.somarMinutos(AGORA_SQL(), 5)) return S.decifrar(c.acesso_cifrado, contexto(c.colaborador));
		const t = await G.renovar(S.decifrar(c.renovacao_cifrada, contexto(c.colaborador)));
		await b.executar(`UPDATE ${b.PRI()}.agenda_google_conta SET ACESSO_CIFRADO = :a, EXPIRA_EM = :e, RENOVACAO_CIFRADA = :r WHERE ID = :id`, {
			a: S.cifrar(t.acesso, contexto(c.colaborador)), e: formatar(t.expiraEm), r: S.cifrar(t.renovacao, contexto(c.colaborador)), id: c.id,
		});
		return t.acesso;
	} catch (erro) {
		if (erro.reconectar) await marcarErro(c, erro);
		throw erro;
	}
}

/** Desconecta: apaga os eventos criados pelo SAX (se pedido), revoga no Google e apaga os acessos. */
async function desconectar(colaborador, usuario, { apagarEventos = false } = {}) {
	const c = await conta(colaborador);
	if (!c || c.situacao === 'D') throw new ErroBaixa(404, 'O Google Agenda não está conectado.');
	let apagados = 0;
	let falhou = '';
	if (apagarEventos && c.situacao === 'C') {
		try {
			const token = await acesso(c);
			const pares = await b.consultar(`SELECT ID id, GOOGLE_ID g FROM ${b.PRI()}.agenda_google_evento WHERE CONTA_ID = :id`, { id: c.id });
			for (const p of pares) {
				await G.excluirEvento(token, p.g);
				apagados++;
			}
		} catch (erro) {
			falhou = erro.message;
		}
	}
	try { await G.revogar(S.decifrar(c.renovacao_cifrada, contexto(c.colaborador))); } catch (e) { /* acesso ilegível: só apaga */ }
	await b.emTransacao(null, async (tr) => {
		await b.executar(`DELETE FROM ${b.PRI()}.agenda_google_evento WHERE CONTA_ID = :id`, { id: c.id }, tr);
		await b.executar(`UPDATE ${b.PRI()}.agenda_google_conta SET ACESSO_CIFRADO = NULL, RENOVACAO_CIFRADA = NULL, EXPIRA_EM = NULL, SITUACAO = 'D', ERRO = NULL,
			USUARIO_ID = :u, DATA_ALTERACAO = :agora WHERE ID = :id`, { u: usuario, agora: AGORA_SQL(), id: c.id }, tr);
	});
	limparCache(colaborador);
	return { antes: c, depois: await conta(colaborador), apagados, falhou };
}

/* ---------- SAX → Google ---------- */

async function linhasDaAgenda(colaborador) {
	const hoje = b.agora().data;
	return b.consultar(`SELECT ID_AGENDA id, ASSUNTO assunto, LOCAL local, DESCRICAO descricao,
			DATE_FORMAT(inicio_compromisso, '%Y-%m-%d %H:%i:%s') inicio, DATE_FORMAT(fim_compromisso, '%Y-%m-%d %H:%i:%s') fim,
			options opcoes, TIME_FORMAT(tempo_antes_lembrete, '%H:%i:%s') tempo_lembrete
		FROM ${b.PRI()}.agenda WHERE LIG_ID_COLABORADOR = :c AND inicio_compromisso IS NOT NULL
		  AND inicio_compromisso >= DATE_SUB(:hoje, INTERVAL ${DIAS_ANTES} DAY) AND inicio_compromisso < DATE_ADD(:hoje, INTERVAL ${DIAS_DEPOIS} DAY)
		ORDER BY inicio_compromisso LIMIT 3000`, { c: colaborador, hoje });
}

const compromisso = (l) => ({
	id: Number(l.id), assunto: l.assunto, local: l.local, descricao: l.descricao, inicio: l.inicio, fim: l.fim,
	lembrete: (Number(l.opcoes) & regrasAgenda.OPCAO_LEMBRETE) === regrasAgenda.OPCAO_LEMBRETE ? regrasAgenda.minutosDoTempo(l.tempo_lembrete) : null,
});

/**
 * Sincroniza a agenda de um colaborador com o Google. meet: código da linha da agenda que deve ganhar videochamada
 * (pedido aceito pelo link). Devolve { criados, alterados, excluidos, meet }.
 */
async function sincronizarConta(c, { meet = 0 } = {}) {
	const token = await acesso(c);
	const linhas = await linhasDaAgenda(c.colaborador);
	const pares = await b.consultar(`SELECT ID id, AGENDA_ID agenda, GOOGLE_ID g, ASSINATURA assinatura, MEET meet FROM ${b.PRI()}.agenda_google_evento WHERE CONTA_ID = :id`, { id: c.id });
	const porAgenda = new Map(pares.map((p) => [Number(p.agenda), p]));
	const r = { criados: 0, alterados: 0, excluidos: 0, meet: '' };
	let operacoes = 0;
	const agora = AGORA_SQL();
	for (const l of linhas) {
		if (operacoes >= LIMITE_POR_RODADA) break;
		const comp = compromisso(l);
		const corpo = R.corpoEvento(comp);
		const ass = R.assinatura(corpo);
		const par = porAgenda.get(comp.id);
		const querMeet = meet && comp.id === Number(meet);
		if (par && par.assinatura === ass && !(querMeet && !par.meet)) {
			if (querMeet) r.meet = par.meet || '';
			continue;
		}
		operacoes++;
		if (par) {
			try {
				const ev = await G.alterarEvento(token, par.g, querMeet ? R.corpoEvento(comp, { meet: true }) : corpo);
				const link = R.linkMeet(ev) || par.meet || '';
				await b.executar(`UPDATE ${b.PRI()}.agenda_google_evento SET ASSINATURA = :a, MEET = :m, DATA_SINCRONIZACAO = :agora WHERE ID = :id`,
					{ a: ass, m: link || null, agora, id: par.id });
				if (querMeet) r.meet = link;
				r.alterados++;
				continue;
			} catch (erro) {
				if (erro.http !== 404 && erro.http !== 410) throw erro;
				await b.executar(`DELETE FROM ${b.PRI()}.agenda_google_evento WHERE ID = :id`, { id: par.id }); // apagado no Google: recria
			}
		}
		const ev = await G.incluirEvento(token, R.corpoEvento(comp, { meet: querMeet }), { meet: querMeet });
		const link = R.linkMeet(ev);
		await b.executar(`INSERT INTO ${b.PRI()}.agenda_google_evento (CONTA_ID, AGENDA_ID, GOOGLE_ID, ASSINATURA, MEET, DATA_SINCRONIZACAO)
			VALUES (:conta, :agenda, :g, :a, :m, :agora) ON DUPLICATE KEY UPDATE GOOGLE_ID = VALUES(GOOGLE_ID), ASSINATURA = VALUES(ASSINATURA), MEET = VALUES(MEET),
			DATA_SINCRONIZACAO = VALUES(DATA_SINCRONIZACAO)`, { conta: c.id, agenda: comp.id, g: String(ev.id), a: ass, m: link || null, agora });
		if (querMeet) r.meet = link;
		r.criados++;
	}
	// Linhas que sumiram da agenda (excluídas no SAX Web ou no desktop, ou o colaborador saiu dos envolvidos)
	const naJanela = new Set(linhas.map((l) => Number(l.id)));
	const fora = pares.filter((p) => !naJanela.has(Number(p.agenda)));
	if (fora.length) {
		const existem = await b.consultar(`SELECT ID_AGENDA id FROM ${b.PRI()}.agenda WHERE LIG_ID_COLABORADOR = :c AND ID_AGENDA IN (:l)`,
			{ c: c.colaborador, l: fora.map((p) => Number(p.agenda)) });
		const vivas = new Set(existem.map((x) => Number(x.id)));
		for (const p of fora) {
			if (vivas.has(Number(p.agenda)) || operacoes >= LIMITE_POR_RODADA) continue; // fora da janela, mas existe: fica
			operacoes++;
			await G.excluirEvento(token, p.g);
			await b.executar(`DELETE FROM ${b.PRI()}.agenda_google_evento WHERE ID = :id`, { id: p.id });
			r.excluidos++;
		}
	}
	await b.executar(`UPDATE ${b.PRI()}.agenda_google_conta SET ULTIMA_SINCRONIZACAO = :agora, ERRO = NULL WHERE ID = :id`, { agora: AGORA_SQL(), id: c.id });
	if (r.criados || r.alterados || r.excluidos) limparCache(c.colaborador);
	return r;
}

/** Erro da sincronização que não é de autorização: fica registrado na conta (a próxima rodada tenta de novo). */
async function registrarFalha(c, erro) {
	if (erro.reconectar) return; // acesso() já marcou para conectar de novo
	console.error(`[Google Agenda] colaborador ${c.colaborador}:`, erro.message || erro);
	try {
		await b.executar(`UPDATE ${b.PRI()}.agenda_google_conta SET ERRO = :m WHERE ID = :id`, { m: `Última sincronização falhou: ${String(erro.message || erro)}`.slice(0, 500), id: c.id });
	} catch (e) { /* nada a fazer */ }
}

/** Sincroniza agora os colaboradores informados que têm o Google conectado (nunca lança erro). */
async function sincronizarColaboradores(colaboradores, opcoes = {}) {
	const resultado = {};
	try {
		if (!(await disponivel()) || S.pendencias().length || !(await integracaoAtiva())) return resultado;
		const lista = [...new Set((colaboradores || []).map(Number).filter(Boolean))];
		if (!lista.length) return resultado;
		const contas = await b.consultar(`SELECT ${COLUNAS_CONTA} FROM ${b.PRI()}.agenda_google_conta WHERE SITUACAO = 'C' AND COLABORADOR_ID IN (:l)`, { l: lista });
		for (const c of contas) {
			const conta_ = { ...c, id: Number(c.id), colaborador: Number(c.colaborador) };
			try {
				resultado[conta_.colaborador] = await sincronizarConta(conta_, opcoes);
			} catch (erro) {
				await registrarFalha(conta_, erro);
				resultado[conta_.colaborador] = { erro: erro.message };
			}
		}
	} catch (erro) {
		console.error('[Google Agenda] sincronização:', erro.message || erro);
	}
	return resultado;
}

/** Dispara a sincronização sem esperar (depois de gravar um compromisso). */
function sincronizarDepois(colaboradores) {
	setImmediate(() => { sincronizarColaboradores(colaboradores).catch(() => {}); });
}

/** Todas as contas conectadas da empresa atual (rotina de 5 minutos). */
async function sincronizarEmpresa() {
	if (!(await disponivel()) || !(await integracaoAtiva())) return { contas: 0 };
	const contas = await b.consultar(`SELECT COLABORADOR_ID c FROM ${b.PRI()}.agenda_google_conta WHERE SITUACAO = 'C'`);
	const r = await sincronizarColaboradores(contas.map((x) => x.c));
	return { contas: contas.length, resultado: r };
}

/* ---------- Google → SAX ---------- */

const cacheOcupados = bancoEmpresa.porEmpresa(() => new Map());
function limparCache(colaborador) {
	const mapa = cacheOcupados();
	for (const k of [...mapa.keys()]) if (k.startsWith(`${colaborador}|`)) mapa.delete(k);
}

/**
 * Eventos do Google dos colaboradores no período (Brasília, "AAAA-MM-DD" ou com hora): Map colaborador → ocupações.
 * Quem não tem o Google conectado não aparece; falha do Google só gera aviso (a agenda abre do mesmo jeito).
 */
async function ocupacoes(colaboradores, inicio, fim) {
	const mapa = new Map();
	const avisos = [];
	try {
		if (!(await disponivel()) || S.pendencias().length || !(await integracaoAtiva())) return { mapa, avisos };
		const lista = [...new Set((colaboradores || []).map(Number).filter(Boolean))];
		if (!lista.length) return { mapa, avisos };
		const contas = await b.consultar(`SELECT ${COLUNAS_CONTA} FROM ${b.PRI()}.agenda_google_conta WHERE SITUACAO = 'C' AND COLABORADOR_ID IN (:l)`, { l: lista });
		const cache = cacheOcupados();
		await Promise.all(contas.map(async (c0) => {
			const c = { ...c0, id: Number(c0.id), colaborador: Number(c0.colaborador) };
			const chave = `${c.colaborador}|${inicio}|${fim}`;
			const guardado = cache.get(chave);
			if (guardado && Date.now() - guardado.em < CACHE_OCUPADOS_MS) { mapa.set(c.colaborador, guardado.lista); return; }
			try {
				const token = await acesso(c);
				const lista2 = R.ocupados(await G.listarEventos(token, { inicio: R.rfc3339(inicio), fim: R.rfc3339(fim) }));
				cache.set(chave, { em: Date.now(), lista: lista2 });
				mapa.set(c.colaborador, lista2);
			} catch (erro) {
				avisos.push({ colaborador: c.colaborador, mensagem: erro.message });
			}
		}));
		if (cache.size > 500) cache.clear();
	} catch (erro) {
		console.error('[Google Agenda] leitura dos eventos:', erro.message || erro);
	}
	return { mapa, avisos };
}

module.exports = {
	CHAVE_INTEGRACAO, SITUACOES, ROTULOS, disponivel, integracaoAtiva, exigirAtiva, conta, paraTela, paraHistorico, situacao, gravarConexao, desconectar,
	sincronizarConta, sincronizarColaboradores, sincronizarDepois, sincronizarEmpresa, ocupacoes,
};
