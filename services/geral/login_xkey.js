const fetch = require('node-fetch');
const { QueryTypes } = require('sequelize');
const empresas = require('./empresa_cnpj');
const { ErroEmpresa } = empresas;
const contexto = require('../../utils/contexto_requisicao');
const acessoContador = require('./acesso_contador');

/*
 * Login da MaestriaTech e do aplicativo pelo usuário da MaestriaTech (app.maestriatech.com.br):
 *   1. o e-mail e a senha são conferidos no app.maestriatech.com.br (POST maestriaerp_app/login), que devolve o id do usuário
 *      e os CNPJs das unidades dele habilitadas no produto Maestria;
 *   2. no banco de cada CNPJ (um banco por prefixo/servidor), o colaborador com cad_vend.XKEY_USUARIO_ID = id;
 *   3. entra com o colaborador vinculado, ativo, com acesso ao sistema e não bloqueado (as mesmas condições do login por
 *      usuário e senha); com mais de uma empresa, o front mostra a escolha.
 * Sem vínculo (ou sem a coluna, script_cad_vend_xkey_usuario.sql não aplicado) vale o login por usuário e senha.
 * Empresas com servidor próprio (url_node): esta API não acessa o banco delas. A API central pergunta à API do cliente
 * (POST <url_node>/auth/xkey com { remoto: true, cnpjs }), que confere na MaestriaTech de novo, acha o colaborador no banco dela e
 * devolve o login pronto ou a escolha; a entrada acontece lá (o front e o app passam a usar a API do cliente).
 *
 * O vínculo é feito no Cadastro de colaboradores (usuariosDoCnpj: os usuários da MaestriaTech ligados ao CNPJ, consultados
 * com o token_api da empresa, que não sai desta API).
 * O cad_vend.ID_SAXWEB do desktop é outro vínculo e não é usado aqui: XKEY_USUARIO_ID fica separado.
 *
 * URLs: MAESTRIA_LOGIN_URL / MAESTRIA_USUARIOS_URL (ou XKEY_LOGIN_URL / XKEY_USUARIOS_URL) ou, sem elas, a do
 * MAESTRIA_EMPRESA_URL / XKEY_EMPRESA_URL trocando o /banco final (padrão https://app.maestriatech.com.br/maestriaerp_app).
 */

const BASE_PADRAO = 'https://app.maestriatech.com.br/maestriaerp_app';
const MSG_FORA = 'Não foi possível conferir o acesso na MaestriaTech agora. Tente novamente em instantes.';
const MSG_RESTRITO = 'Usuário da equipe MaestriaTech: entre pelo botão "Acesso restrito".';

function urlXkey(nome, variavel) {
	const maestriaVar = nome === 'login'
		? String(process.env.MAESTRIA_LOGIN_URL || '').trim()
		: (variavel === 'XKEY_USUARIOS_URL' ? String(process.env.MAESTRIA_USUARIOS_URL || '').trim() : '');
	if (maestriaVar) return maestriaVar;
	const proprio = String(process.env[variavel] || '').trim();
	if (proprio && !/xkeysti\.com\.br|\/saxweb_app\b/i.test(proprio)) return proprio;
	const banco = String(process.env.MAESTRIA_EMPRESA_URL || process.env.XKEY_EMPRESA_URL || '').trim();
	if (banco && !/xkeysti\.com\.br|\/saxweb_app\b/i.test(banco) && /\/banco\/?$/.test(banco)) {
		return banco.replace(/\/banco\/?$/, `/${nome}`);
	}
	return `${BASE_PADRAO}/${nome}`;
}

async function postarXkey(url, corpo, tempoLimite = 15000) {
	let resposta;
	try {
		resposta = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
			body: JSON.stringify(corpo),
			timeout: tempoLimite,
		});
	} catch (erro) {
		console.error(`[Login MaestriaTech] Falha ao conectar em ${url}:`, erro.code || '', erro.message);
		throw new ErroEmpresa(MSG_FORA, 503);
	}
	const texto = await resposta.text().catch(() => '');
	let json = null;
	try { json = JSON.parse(texto); } catch (e) { /* resposta sem JSON */ }
	if (!resposta.ok || !json) {
		// Sem a senha: só o endereço, o status e o começo da resposta
		console.error(`[Login MaestriaTech] ${url} respondeu ${resposta.status}${json ? '' : ' (sem JSON)'}:`,
			texto.replace(/\s+/g, ' ').slice(0, 300));
	}
	return { status: resposta.status, ok: resposta.ok, json };
}

/**
 * Confere o e-mail e a senha na MaestriaTech: { usuario: { id, nome, email }, empresas: [{ cnpj, nome, servidor_proprio }] }.
 * Usuário da equipe MaestriaTech (grupos do acesso restrito): 403 com o aviso do botão "Acesso restrito".
 */
async function conferirXkey(email, senha) {
	email = String(email || '').trim();
	senha = String(senha || '');
	if (!email || !senha) throw new ErroEmpresa('Informe o e-mail e a senha.', 401);
	const url = urlXkey('login', 'XKEY_LOGIN_URL');
	console.info(`[Login MaestriaTech] Conferindo e-mail "${email}" em ${url}`);
	const r = await postarXkey(url, { email, password: senha });
	const j = r.json;
	console.info(`[Login MaestriaTech] Retorno de ${url}: HTTP ${r.status}, login=${j && j.login}, restrito=${Boolean(j && j.restrito)}, usuarioId=${j && j.usuario && j.usuario.id}, empresas=${Array.isArray(j && j.empresas) ? j.empresas.length : 'n/a'}`);
	if (r.status === 401 || (r.ok && j && j.login === 'failure')) {
		throw new ErroEmpresa((j && j.msg) || 'E-mail ou senha inválidos.', 401);
	}
	if (r.status === 429) throw new ErroEmpresa((j && j.msg) || 'Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente novamente.', 429);
	if (r.ok && j && j.login === 'success' && j.restrito === true) {
		console.info(`[Login MaestriaTech] E-mail "${email}" identificado como equipe restrita -> 403 (usar botão Acesso restrito)`);
		throw Object.assign(new ErroEmpresa(MSG_RESTRITO, 403), { restrito: true });
	}
	const dadosUsuario = (j && j.usuario && typeof j.usuario === 'object') ? j.usuario : j;
	const usuarioId = Number(dadosUsuario && (dadosUsuario.id || dadosUsuario.usuario_id || dadosUsuario.user_id || 0));
	if (!r.ok || !j || j.login !== 'success' || !(usuarioId > 0) || !Array.isArray(j.empresas)) {
		if (r.ok && j) console.error('[Login MaestriaTech] Resposta da MaestriaTech fora do esperado:', JSON.stringify(j).slice(0, 300));
		throw new ErroEmpresa(MSG_FORA, 503);
	}
	const vistos = new Set();
	const lista = [];
	for (const e of j.empresas) {
		const cnpj = empresas.normalizarCnpj(e && e.cnpj);
		if (!empresas.cnpjValido(cnpj) || vistos.has(cnpj)) continue;
		vistos.add(cnpj);
		lista.push({ cnpj, nome: String(e.unidade || e.nome || '').trim() || cnpj, servidor_proprio: e.servidor_proprio === true });
	}
	return {
		usuario: {
			id: usuarioId,
			nome: String((dadosUsuario && dadosUsuario.nome) || '').trim(),
			email: String((dadosUsuario && dadosUsuario.email) || email).trim(),
		},
		empresas: lista,
	};
}

/** Executa `fn` no banco da empresa (como uma requisição dela). */
const naEmpresa = (empresa, fn) => contexto.executar({ empresa }, fn);

const semColuna = (erro) => /Unknown column 'XKEY_USUARIO_ID'/i.test(String((erro && erro.original && erro.original.sqlMessage) || (erro && erro.message) || ''));

/**
 * Colaborador vinculado ao usuário da Xkey no banco da empresa atual (null sem vínculo ou sem a coluna). Inativo ou sem
 * acesso ao sistema conta como bloqueado: o login por usuário e senha também não deixa entrar. Contador com o prazo
 * vencido também. `contador`: o acesso dele nesta empresa é o de contador (atalho do Painel do escritório no login).
 */
async function colaboradorDoUsuario(usuarioId) {
	const publico = require('../../databases/sq_publico');
	try {
		const [c] = await publico.query(`SELECT CODIGO codigo, NOME nome, APELIDO apelido, BLOQUEADO bloqueado, ATIVO ativo, ACESSO acesso FROM cad_vend
			WHERE XKEY_USUARIO_ID = :id LIMIT 1`, { replacements: { id: Number(usuarioId) }, type: QueryTypes.SELECT });
		const sn = (v, padrao) => String(v || padrao).trim().toUpperCase() === 'S';
		if (!c) return null;
		const { ativo, acesso, ...dados } = c;
		const barrado = sn(c.bloqueado, 'N') || !sn(ativo, 'N') || !sn(acesso, 'N');
		const doContador = await acessoContador.lerAgora(c.codigo);
		return { ...dados, bloqueado: barrado || acessoContador.vencido(doContador), contador: doContador.contador };
	} catch (erro) {
		if (semColuna(erro)) return null;
		throw erro;
	}
}

/**
 * Onde o usuário da Xkey entra: para cada CNPJ dele, a empresa (prefixo e servidor) e o colaborador vinculado.
 * Empresas no mesmo banco (mesmo servidor e prefixo) são conferidas uma vez e aparecem uma vez (a primeira).
 * As de servidor próprio (url_node) vão para `remotos`, agrupadas pela API do cliente: [{ api, empresas: [{ cnpj, nome }] }].
 * Com { remoto: true } (chamada da API central na API do cliente) só os `cnpjs` informados são conferidos, todos aqui.
 * Devolve { acessos: [{ empresa, nome, colaborador }], bloqueados: [...], remotos: [...], erros: [...] }.
 */
async function acessosDoUsuario(usuarioXkey, lista, { remoto = false, cnpjs = null } = {}) {
	const resultado = { acessos: [], bloqueados: [], remotos: [], erros: [] };
	const bancos = new Map();
	const porApi = new Map();
	const conferir = remoto && Array.isArray(cnpjs) ? new Set(cnpjs.map((c) => empresas.normalizarCnpj(c))) : null;
	for (const item of lista) {
		if (conferir && !conferir.has(item.cnpj)) continue;
		let empresa;
		try {
			empresa = await empresas.localizar(item.cnpj);
		} catch (erro) {
			console.warn(`[Login MaestriaTech] CNPJ ${item.cnpj} (${item.nome}): falha ao localizar banco (${erro.status || 'erro'}): ${erro.message}`);
			resultado.erros.push({ cnpj: item.cnpj, nome: item.nome, erro: erro.message });
			continue;
		}
		if (empresa.urlApi && !remoto) {
			const api = baseApi(empresa.urlApi);
			if (!porApi.has(api)) { porApi.set(api, { api, empresas: [] }); resultado.remotos.push(porApi.get(api)); }
			porApi.get(api).empresas.push({ cnpj: item.cnpj, nome: item.nome });
			continue;
		}
		const servidor = empresas.servidorDaEmpresa(empresa);
		const chave = `${servidor.host}|${servidor.port}|${empresa.prefixo}`;
		if (bancos.has(chave)) continue;
		bancos.set(chave, true);
		try {
			const colaborador = await naEmpresa(empresa, () => colaboradorDoUsuario(usuarioXkey.id));
			if (!colaborador) {
				console.info(`[Login MaestriaTech] Banco ${empresa.prefixo} (${servidor.host}): nenhum colaborador com XKEY_USUARIO_ID=${usuarioXkey.id}`);
				continue;
			}
			console.info(`[Login MaestriaTech] Banco ${empresa.prefixo}: colaborador ${colaborador.codigo} (${colaborador.apelido || colaborador.nome}) bloqueado=${colaborador.bloqueado}`);
			const acesso = { empresa, nome: item.nome, colaborador };
			(colaborador.bloqueado ? resultado.bloqueados : resultado.acessos).push(acesso);
		} catch (erro) {
			console.error(`[Login MaestriaTech] Erro ao conferir o vínculo no banco ${empresa.prefixo}:`, erro.message);
			resultado.erros.push({ cnpj: item.cnpj, nome: item.nome, erro: 'Não foi possível acessar o banco desta empresa.' });
		}
	}
	resultado.acessos.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR', { sensitivity: 'base' }));
	return resultado;
}

/** Endereço da API do cliente com a barra final (o url_node pode vir com ou sem). */
const baseApi = (url) => `${String(url || '').trim().replace(/\/+$/, '')}/`;

/**
 * Login pela conta Xkey na API do cliente (servidor próprio): POST <api>auth/xkey { email, senha, remoto: true, cnpjs }
 * ou, na escolha, POST <api>auth/xkey/empresa { chave, cnpj }. Devolve o corpo da resposta (auth / escolher /
 * sem_vinculo) ou null quando a API do cliente não responde (fora do ar ou versão sem o login pela Xkey).
 */
async function chamarApiCliente(api, rota, corpo) {
	const r = await postarXkey(`${baseApi(api)}${rota}`, corpo).catch((erro) => {
		console.error(`[Login MaestriaTech] API do cliente ${api} fora do ar:`, erro.message);
		return null;
	});
	if (!r || !r.json || typeof r.json !== 'object') {
		if (r) console.error(`[Login MaestriaTech] API do cliente ${api} respondeu ${r.status} sem o login pela MaestriaTech`);
		return null;
	}
	return { ...r.json, status: r.status };
}

/** Usuários da MaestriaTech ligados ao CNPJ (para o vínculo no Cadastro de colaboradores): [{ id, nome, email }]. */
async function usuariosDoCnpj(cnpj) {
	const empresa = await empresas.localizar(cnpj);
	if (!empresa.tokenApi) throw new ErroEmpresa('Esta empresa não tem o token da API cadastrado na MaestriaTech. Entre em contato com o suporte.', 503);
	const r = await postarXkey(urlXkey('usuarios', 'XKEY_USUARIOS_URL'), { cnpj: empresa.cnpj, token: empresa.tokenApi });
	if (r.status === 401 || r.status === 404) throw new ErroEmpresa('A MaestriaTech não reconheceu esta empresa para listar os usuários. Entre em contato com o suporte.', 503);
	if (r.status === 429) throw new ErroEmpresa('Muitas consultas à MaestriaTech em pouco tempo. Aguarde alguns instantes.', 429);
	if (!r.ok || !r.json || !Array.isArray(r.json.usuarios)) throw new ErroEmpresa(MSG_FORA, 503);
	return r.json.usuarios
		.map((u) => ({ id: Number(u.id) || 0, nome: String(u.nome || '').trim(), email: String(u.email || '').trim() }))
		.filter((u) => u.id > 0);
}

module.exports = { conferirXkey, acessosDoUsuario, colaboradorDoUsuario, usuariosDoCnpj, chamarApiCliente, baseApi, urlXkey, postarXkey, semColuna, naEmpresa };
