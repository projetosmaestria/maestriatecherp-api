const contexto = require('../../../utils/contexto_requisicao');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { servidorDaEmpresa } = require('../../geral/empresa_cnpj');
const filaXkey = require('../../geral/fila_xkey');
const areaRegras = require('../area_contador/regras');
const { hoje } = require('../../geral/acesso_contador');
const leitura = require('./leitura');
const regras = require('./regras');

/*
 * Montagem do painel do escritório (GET /contador_painel), no molde do monitor da CBS:
 *   - até 4 clientes lidos por vez, 10 s cada; erro ou tempo só marca aquele cliente;
 *   - o resultado fica 10 min na sessão da chave (nunca é dividido entre usuários); o erro, 1 min;
 *   - o vínculo, o bloqueio e o prazo do contador são conferidos no banco do cliente antes de devolver o que está guardado, no
 *     máximo 1 min antes: acesso retirado some do painel sem esperar os 10 min;
 *   - vários CNPJs no mesmo banco viram um cliente só (o primeiro da lista), como no login;
 *   - a resposta espera até `esperarMs`; o que faltar segue em segundo plano e vem com em_andamento: true.
 */

const cfg = { concorrencia: 4, limiteMs: 10000, cacheMs: 600000, erroMs: 60000, acessoMs: 60000 };
const SERVIDORES = 'servidores';

class ErroPainel extends Error {
	constructor(status, mensagem) { super(mensagem); this.status = status; }
}

function comLimite(promessa, ms) {
	let timer;
	return Promise.race([
		promessa.finally(() => clearTimeout(timer)),
		new Promise((_, falha) => { timer = setTimeout(() => falha(new Error(`passou de ${Math.round(ms / 1000)} s`)), ms); }),
	]);
}

/** Executa no banco do cliente. */
const noBanco = (empresa, fn) => new Promise((ok, falha) => { contexto.executar({ empresa }, () => fn().then(ok, falha)); });

/** Banco do CNPJ. Banco único (MULTI_EMPRESA=N): sempre o do .env. */
async function localizar(cnpj) {
	return bancoEmpresa.multiEmpresa() ? filaXkey.localizar(cnpj) : bancoEmpresa.empresaPadrao();
}

/** Lê um cliente deste servidor. `anterior`: o que está guardado e ainda vale; aí só o acesso é conferido. */
async function lerLocal(sessao, item, mes, anterior) {
	const falhou = (leituraTipo, mensagem) => ({ linhas: [regras.linha({ cnpj: item.cnpj, cliente: item.nome, leitura: leituraTipo, mensagem })], erro: true });
	let empresa;
	try {
		empresa = await localizar(item.cnpj);
	} catch (e) {
		return falhou('ERRO', e.status ? e.message : undefined);
	}
	// Na chamada da API central (remoto), a empresa com url_node é desta API
	if (empresa.urlApi && !sessao.remoto) return { ...falhou('ENTRAR'), erro: false }; // a Xkey não avisou do servidor próprio na entrada
	try {
		const s = servidorDaEmpresa(empresa);
		const banco = `${s.host}|${s.port}|${empresa.prefixo}`;
		if (!sessao.donos.has(banco)) sessao.donos.set(banco, item.cnpj);
		if (sessao.donos.get(banco) !== item.cnpj) return { linhas: [], repetido: true };
		return await comLimite(noBanco(empresa, async () => {
			const acesso = await leitura.conferirAcesso(sessao.usuario.id);
			if (!acesso) return { linhas: [], colaborador: null };
			const mesmo = anterior && !acesso.bloqueado && anterior.colaborador === acesso.codigo && anterior.valido_ate === acesso.valido_ate;
			if (mesmo) return { ...anterior, mantido: true };
			return { linhas: await leitura.lerCliente(item, acesso, mes), colaborador: acesso.bloqueado ? null : acesso.codigo, valido_ate: acesso.valido_ate };
		}), cfg.limiteMs);
	} catch (e) {
		console.error(`[Painel do escritório] ${item.cnpj}:`, e.message);
		return falhou('ERRO');
	}
}

async function lerServidores(sessao, mes, atualizar) {
	const grupos = await sessao.servidores;
	const lidos = await Promise.all(grupos.map((g) => leitura.lerServidor(g, mes, { atualizar, limiteMs: cfg.limiteMs })));
	sessao.refazer = lidos.some((r) => r.refazer);
	const linhas = lidos.flatMap((r) => r.linhas);
	return { linhas, erro: linhas.some((l) => l.leitura === 'ERRO') };
}

function proxima(sessao) {
	while (sessao.ativas < cfg.concorrencia && sessao.fila.length) {
		const { k, executar, ok } = sessao.fila.shift();
		sessao.ativas += 1;
		executar().catch((e) => { console.error('[Painel do escritório]', e); return { linhas: [], erro: true }; }).then((r) => {
			const agora = Date.now();
			const antes = sessao.cache.get(k);
			sessao.cache.set(k, { ...r, mantido: undefined, em: r.mantido && antes ? antes.em : agora, conferido: agora });
		}).finally(() => {
			sessao.lendo.delete(k);
			sessao.ativas -= 1;
			ok();
			proxima(sessao);
		});
	}
}

function agendar(sessao, k, executar) {
	if (!sessao.lendo.has(k)) {
		sessao.lendo.set(k, new Promise((ok) => { sessao.fila.push({ k, executar, ok }); }));
		proxima(sessao);
	}
	return sessao.lendo.get(k);
}

/** GET /contador_painel. sessao: a da chave (acesso.sessaoDa). */
async function montar(sessao, { mes = '', atualizar = false, esperarMs = 25000, texto = '', filtro = '' } = {}) {
	const dia = hoje();
	const mesLido = String(mes || '') || areaRegras.somarMeses(dia.slice(0, 7), -1);
	if (!areaRegras.mesValido(mesLido) || mesLido > dia.slice(0, 7)) throw new ErroPainel(422, 'Informe um mês até o atual, no formato AAAA-MM.');
	const unidades = [
		...sessao.locais.map((item) => ({ k: `${item.cnpj}|${mesLido}`, ler: (anterior) => lerLocal(sessao, item, mesLido, anterior) })),
		...(sessao.servidores ? [{ k: `${SERVIDORES}|${mesLido}`, remoto: true, ler: () => lerServidores(sessao, mesLido, atualizar) }] : []),
	];
	const agora = Date.now();
	const pendentes = [];
	let guardadas = 0;
	for (const u of unidades) {
		const c = sessao.cache.get(u.k);
		const vale = !atualizar && c && agora - c.em < (c.erro ? cfg.erroMs : cfg.cacheMs);
		// No servidor próprio quem confere o acesso é a API do cliente: passado 1 min, pergunta de novo a ela
		if (vale && !sessao.lendo.has(u.k) && (c.repetido || agora - c.conferido < cfg.acessoMs)) { guardadas += 1; continue; }
		pendentes.push(agendar(sessao, u.k, () => u.ler(vale && !c.erro && c.colaborador ? c : null)));
	}
	if (pendentes.length) {
		let timer;
		await Promise.race([Promise.all(pendentes), new Promise((ok) => { timer = setTimeout(ok, esperarMs); })]);
		clearTimeout(timer);
	}
	const lidas = unidades.filter((u) => !sessao.lendo.has(u.k) && sessao.cache.has(u.k)).map((u) => sessao.cache.get(u.k));
	const todas = regras.ordenar(lidas.flatMap((c) => c.linhas));
	const maisAntiga = lidas.length ? Math.min(...lidas.map((c) => c.em)) : agora;
	return {
		mes: mesLido, hoje: dia, gerado_em: new Date(maisAntiga).toISOString(), em_cache: unidades.length > 0 && guardadas === unidades.length,
		em_andamento: lidas.length < unidades.length, progresso: { lidos: lidas.length, total: unidades.length }, refazer_entrada: sessao.refazer,
		resumo: regras.resumo(todas), empresas: regras.filtrar(todas, { texto, filtro }),
	};
}

module.exports = { ErroPainel, montar, _configurar: (o) => Object.assign(cfg, o) };
