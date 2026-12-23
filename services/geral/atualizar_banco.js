const crypto = require('crypto');
const fetch = require('node-fetch');
const mysql = require('mysql2/promise');
const acessoRestrito = require('./acesso_restrito');
const empresasXkey = require('./empresa_cnpj');

/*
 * "Atualizar banco de dados" do SAX Web (botão na tela do Acesso restrito que lista as empresas): o mesmo
 * "Atualizar banco" da área restrita do desktop (newsax/Forms And Units/_Shared/uExecutaScripts.pas), mas para todas
 * as empresas habilitadas no SaxWeb, um banco de cada vez.
 *
 * - Empresas: a lista do Acesso restrito da MaestriaTech (maestriaerp_app/empresas, com o e-mail e a senha de quem pede); para cada
 *   CNPJ, o prefixo e o IP do banco pela consulta de sempre (empresa_cnpj.localizar → maestriaerp_app/banco). Empresas
 *   no mesmo banco (mesmo servidor e prefixo) são atualizadas uma vez só. Com DB_LOCAL_HOST (desenvolvimento) o servidor
 *   é o de teste, como no resto da API.
 * - Servidor próprio (url_node na Xkey): o IP da Xkey é o da rede interna do cliente (ex.: 192.168.10.251, ETIMEDOUT
 *   daqui, 27/11/2026). Essas empresas são atualizadas pela API do cliente, depois das do servidor da Xkey, um cliente
 *   por vez: POST <url_node>/atualizar_banco/iniciar { email, senha, cnpjs, remoto: true } (a API do cliente confere
 *   o Acesso restrito na Xkey de novo e atualiza pelo IP, que lá dentro é alcançável) e o andamento é lido pelo GET com
 *   a chave devolvida e copiado para a tela. A verificação faz o mesmo com /verificar. Com { remoto: true } a API
 *   atualiza todas pelo IP (não chama a si mesma). A API do cliente precisa desta versão e do XKEYHOSTS_DB_* no .env.
 * - Scripts: a tabela versao_script_sax do cadastro central da Xkey (banco xkeyhosts17; conexão XKEYHOSTS_DB_*), as
 *   versões com versao_sax >= 1.5.3.0 (o mesmo corte do desktop), em ordem de versão. Em cada banco entram todas as que
 *   ainda não estão em <prefixo>_principal.versao_script_sax (como a caixa "Todas as versões" do desktop).
 * - Execução como o desktop: banco_principal, banco_publico... trocados pelos bancos da empresa; o script é dividido por
 *   ";" (ou pelos marcadores /***TRIGGER***\/ e /***VIEW***\/; procedure, função, gatilho e evento sem o marcador ficam
 *   inteiros até o END deles) e roda comando a comando no <prefixo>_principal; falha em
 *   comando com /***IGNORAR_FALHA***\/ é registrada e segue; outra falha para aquele banco naquela versão (a versão não
 *   é anotada) e a rotina vai para o próximo banco. Cada versão aplicada é anotada em versao_script_sax do cliente.
 * - Banco sem nenhuma versão anotada (ex.: o demo, gerado do zero) fica de fora: receberia os scripts desde 2015.
 * - Uma atualização por vez (nesta instância da API), acompanhada pela tela (situacao()) e que pode ser parada entre um
 *   banco e outro. Se ela travar (ex.: timeout de uma API de cliente, banco que não responde), o Acesso restrito força a
 *   parada (parar({ forcar: true })) e pode iniciar de novo; sem andamento por TRAVADA_MS ela já conta como travada e
 *   iniciar() a encerra sozinho. A rotina antiga que ainda estiver presa só termina o comando dela, sem seguir.
 * - Verificação (verificar()): confere em segundo plano, sem executar nada, quantas versões faltam no banco de cada
 *   empresa; o último resultado de cada uma (refeito a cada empresa atualizada) faz a tela mostrar "Banco atualizado"
 *   e não deixar marcar. A atualização interrompe a verificação em andamento.
 */

const VERSAO_SAX_MINIMA = '1.5.3.0';
const BANCOS = ['publico', 'principal', 'financeiro', 'sped_efd', 'pedagogico', 'shopping', 'producao', 'xlog'];
const TROCA_BANCOS = new RegExp(`\\bbanco_(${BANCOS.join('|')})\\b`, 'g');
// Consulta da Xkey: no máximo uma a cada 1,2 s (o limite por IP é dividido com o login de todas as empresas)
let ESPACO_CONSULTA_MS = 1200;
let ESPERA_LIMITE_MS = 60 * 1000;
// API do cliente (servidor próprio): consulta o andamento a cada 3 s; 10 falhas seguidas na consulta encerram o cliente
let ESPERA_REMOTA_MS = 3000;
const FALHAS_REMOTAS_MAX = 10;
// Sem nenhum andamento (versão, empresa ou resposta diferente da API do cliente) por este tempo, a atualização conta
// como travada: iniciar() pode encerrá-la e a API do cliente parada assim deixa de ser acompanhada
let TRAVADA_MS = 30 * 60 * 1000;

let tarefa = null;

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const agora = () => new Date().toISOString();
/** Anota que a atualização andou (para saber quando ela está travada). */
const andou = (t) => { t.andamento = Date.now(); };
const travada = (t) => !!t && t.situacao === 'executando' && Date.now() - (t.andamento || 0) > TRAVADA_MS;

class ErroAtualizacao extends Error {
	constructor(mensagem, status) {
		super(mensagem);
		this.status = status;
	}
}

/** Conexão com o cadastro central da Xkey (onde o desktop busca os scripts). */
function configCentral() {
	const password = process.env.XKEYHOSTS_DB_PASSWORD;
	if (!password) {
		throw new ErroAtualizacao('A conexão com o cadastro central de scripts não está configurada nesta API (XKEYHOSTS_DB_PASSWORD no .env).', 503);
	}
	return {
		host: process.env.XKEYHOSTS_DB_HOST || 'xmysql.xkeyhosts.com.br',
		port: Number(process.env.XKEYHOSTS_DB_PORT) || 3306,
		user: process.env.XKEYHOSTS_DB_USER || 'xkeyhosts17',
		password,
		database: process.env.XKEYHOSTS_DB_NAME || 'xkeyhosts17',
		charset: 'utf8mb4',
		connectTimeout: 15000,
	};
}

/** Scripts da tabela central, em ordem de versão: [{ versao, autor, script }]. */
async function scriptsCentrais() {
	let conexao;
	try {
		conexao = await mysql.createConnection(configCentral());
	} catch (erro) {
		if (erro instanceof ErroAtualizacao) throw erro;
		console.error('[Atualizar banco] Falha ao conectar no cadastro central:', erro.message);
		throw new ErroAtualizacao('Não foi possível conectar no cadastro central de scripts da Xkey.', 503);
	}
	try {
		const [linhas] = await conexao.query(
			'SELECT versao, autor, script FROM versao_script_sax WHERE versao_sax >= ? ORDER BY versao', [VERSAO_SAX_MINIMA],
		);
		return linhas.map((l) => ({ versao: String(l.versao), autor: String(l.autor || ''), script: String(l.script || '') }));
	} finally {
		await conexao.end().catch(() => {});
	}
}

/* ---------- execução de um script, como o desktop (puras) ---------- */

/** Troca banco_principal, `banco_publico`... pelos bancos da empresa (CAD.renomeiaBancoDeDadosNaConsulta). */
const renomearBancos = (script, prefixo) => String(script).replace(TROCA_BANCOS, (_, nome) => `${prefixo}_${nome}`);

/**
 * Divide um script SQL por ";" ignorando ";" dentro de strings ('...', "..."), identificadores (`...`) e comentários
 * (/* ... *\/, -- ..., #...), igual ao ZSQLProcessor / separarComandosEspeciais do desktop.
 * O bloco BEGIN ... END de procedure, função, gatilho ou evento sai inteiro, como um comando só, mesmo que a versão tenha
 * sido gravada sem /***TRIGGER***\/ e mesmo sem ";" depois do END (versão 4.2.9.3, 23/12/2026).
 */
const ROTINA = /^CREATE (OR REPLACE )?(DEFINER .*?)?(AGGREGATE )?(PROCEDURE|FUNCTION|TRIGGER|EVENT) /;
function dividirPorPontoEVirgula(texto) {
	const partes = [];
	let atual = '';
	let estado = 'normal'; // normal | simples | dupla | crase | bloco | linha
	let cabecalho = ''; // primeiras palavras do comando atual, para saber se é um CREATE PROCEDURE/FUNCTION/TRIGGER/EVENT
	let nivel = 0; // BEGIN e CASE abertos no bloco
	let rotulo = ''; // rótulo do BEGIN de fora ("fim: BEGIN ... END fim")
	const fechar = () => { partes.push(atual); atual = ''; cabecalho = ''; nivel = 0; rotulo = ''; };
	for (let i = 0; i < texto.length; i += 1) {
		const ch = texto[i];
		const prox = texto[i + 1] || '';
		if (estado === 'normal') {
			if (ch === ';' && !nivel) {
				fechar();
				continue;
			}
			if (/[a-z_]/i.test(ch) && !/[\w$.@]/.test(texto[i - 1] || '')) {
				const palavra = /^[\w$]+/.exec(texto.slice(i, i + 80))[0];
				const nome = palavra.toUpperCase();
				const rotina = ROTINA.test(cabecalho);
				atual += palavra;
				i += palavra.length - 1;
				if (!rotina) {
					if (cabecalho.length < 200) cabecalho += `${nome} `;
				} else if (nome === 'BEGIN' || (nome === 'CASE' && nivel)) {
					if (!nivel) rotulo = (/([\w$]+)`?\s*:\s*$/.exec(atual.slice(0, -palavra.length)) || [])[1] || '';
					nivel += 1;
				} else if (nome === 'END' && nivel) {
					const depois = /^\s+(IF|LOOP|REPEAT|WHILE|CASE)\b/i.exec(texto.slice(i + 1, i + 200));
					if (depois) { atual += depois[0]; i += depois[0].length; }
					if (!depois || depois[1].toUpperCase() === 'CASE') nivel -= 1;
					if (!nivel) {
						const resto = texto.slice(i + 1);
						const fim = /^\s*`?([\w$]+)`?/.exec(resto);
						if (rotulo && fim && fim[1].toUpperCase() === rotulo.toUpperCase()) { atual += fim[0]; i += fim[0].length; }
						const pontoEVirgula = /^\s*;/.exec(texto.slice(i + 1));
						if (pontoEVirgula) i += pontoEVirgula[0].length;
						fechar();
					}
				}
				continue;
			}
			if (ch === "'") estado = 'simples';
			else if (ch === '"') estado = 'dupla';
			else if (ch === '`') estado = 'crase';
			else if (ch === '/' && prox === '*') {
				estado = 'bloco';
				atual += '/*';
				i += 1;
				continue;
			} else if ((ch === '-' && prox === '-' && /\s|$/.test(texto[i + 2] || '')) || ch === '#') {
				estado = 'linha';
			}
			atual += ch;
		} else if (estado === 'simples') {
			atual += ch;
			if (ch === '\\' && prox) { atual += prox; i += 1; }
			else if (ch === "'" && prox === "'") { atual += prox; i += 1; }
			else if (ch === "'") estado = 'normal';
		} else if (estado === 'dupla') {
			atual += ch;
			if (ch === '\\' && prox) { atual += prox; i += 1; }
			else if (ch === '"' && prox === '"') { atual += prox; i += 1; }
			else if (ch === '"') estado = 'normal';
		} else if (estado === 'crase') {
			atual += ch;
			if (ch === '`' && prox === '`') { atual += prox; i += 1; }
			else if (ch === '`') estado = 'normal';
		} else if (estado === 'bloco') {
			atual += ch;
			if (ch === '*' && prox === '/') { atual += prox; i += 1; estado = 'normal'; }
		} else if (estado === 'linha') {
			atual += ch;
			if (ch === '\n') estado = 'normal';
		}
	}
	if (atual) partes.push(atual);
	return partes;
}

/** Comandos do script: divide por /***TRIGGER***\/, /***VIEW***\/ ou ";" (setDelimitador) e tira os só de comentário. */
function comandos(script) {
	const texto = String(script);
	let partes;
	if (texto.includes('/***TRIGGER***/')) partes = texto.split('/***TRIGGER***/');
	else if (texto.includes('/***VIEW***/')) partes = texto.split('/***VIEW***/');
	else partes = dividirPorPontoEVirgula(texto);
	return partes.map((c) => c.trim()).filter((c) => c.replace(/\/\*[\s\S]*?\*\//g, '').trim());
}

const ignoraFalha = (comando) => comando.includes('/***IGNORAR_FALHA***/');

/**
 * Script com procedure, função, gatilho ou evento cortado: sem o marcador /***TRIGGER***\/ e com o BEGIN sem o END dele (ou
 * o contrário), sobra um pedaço que não roda e a versão pararia no meio, com parte dos comandos já aplicada (4.3.5.0,
 * 25/11/2026). Recusado antes de executar qualquer comando.
 */
function blocoCortado(script) {
	const texto = String(script);
	if (texto.includes('/***TRIGGER***/') || texto.includes('/***VIEW***/')) return false;
	const semTextos = (c) => c.replace(/\/\*[\s\S]*?\*\/|--\s.*|#.*|'(?:[^'\\]|\\.|'')*'|"(?:[^"\\]|\\.|"")*"|`[^`]*`/g, ' x ');
	return comandos(texto).some((c) => {
		const limpo = semTextos(c).replace(/^[\sx]+(?=\w{2})/, '');
		if (/^(END|ELSE|ELSEIF|DECLARE|LEAVE|ITERATE|FETCH|SIGNAL)\b/i.test(limpo)) return true;
		return /^CREATE\b/i.test(limpo) && /\b(PROCEDURE|FUNCTION|TRIGGER|EVENT)\b[\s\S]*\bBEGIN\b/i.test(limpo) && !/\bEND(\s+[\w$]+)?\s*$/i.test(limpo);
	});
}

/** Descrição do comando para o resultado: o comentário /***...***\/ dele (como o log do desktop) ou o começo. */
function titulo(comando) {
	const nomes = [...comando.matchAll(/\/\*\*\*([\s\S]*?)\*\*\*\//g)].map((m) => m[1].trim())
		.filter((n) => n && !['IGNORAR_FALHA', 'TRIGGER', 'VIEW'].includes(n));
	return (nomes.length ? nomes[nomes.length - 1] : comando.replace(/\/\*[\s\S]*?\*\//g, '').trim().slice(0, 80)).replace(/\s+/g, ' ');
}

/* ---------- um banco ---------- */

/**
 * Aplica no banco (servidor + prefixo) as versões que faltam. `aoAvancar(versao, i, total)` avisa a tela; se devolver
 * false (parada forçada), para antes da versão, sem executá-la.
 * Devolve { situacao: 'atualizado' | 'ja_atualizado' | 'sem_historico' | 'erro', versoes: [...], falhas_ignoradas, erro }.
 */
async function atualizarBanco(servidor, prefixo, scripts, aoAvancar = () => {}) {
	if (!empresasXkey.prefixoValido(prefixo)) return { situacao: 'erro', versoes: [], falhas_ignoradas: 0, erro: `Prefixo de banco inválido: ${prefixo}` };
	let conexao;
	try {
		conexao = await mysql.createConnection({ ...servidor, database: `${prefixo}_principal`, charset: 'utf8mb4', connectTimeout: 15000 });
	} catch (erro) {
		return { situacao: 'erro', versoes: [], falhas_ignoradas: 0, erro: `Não foi possível conectar no banco ${prefixo}_principal em ${servidor.host}: ${erro.message}` };
	}
	const aplicadas = [];
	let falhas = 0;
	try {
		let anotadas;
		try {
			[anotadas] = await conexao.query('SELECT DISTINCT versao FROM versao_script_sax');
		} catch (erro) {
			return { situacao: 'erro', versoes: [], falhas_ignoradas: 0, erro: `Sem a tabela de versões (${prefixo}_principal.versao_script_sax): ${erro.message}` };
		}
		const feitas = new Set(anotadas.map((l) => String(l.versao)));
		if (!feitas.size) {
			return { situacao: 'sem_historico', versoes: [], falhas_ignoradas: 0, erro: 'Banco sem nenhuma versão anotada: atualize pelo desktop (receberia todos os scripts desde o início).' };
		}
		const pendentes = scripts.filter((s) => !feitas.has(s.versao));
		if (!pendentes.length) return { situacao: 'ja_atualizado', versoes: [], falhas_ignoradas: 0 };

		for (let i = 0; i < pendentes.length; i += 1) {
			const s = pendentes[i];
			if (aoAvancar(s.versao, i + 1, pendentes.length) === false) {
				return { situacao: 'erro', versoes: aplicadas, falhas_ignoradas: falhas, erro: `Parada forçada antes da versão ${s.versao}.` };
			}
			// Outra estação (desktop) pode ter aplicado a versão enquanto esta rodava: confere de novo, como o desktop
			const [ja] = await conexao.query('SELECT id FROM versao_script_sax WHERE versao = ? LIMIT 1', [s.versao]);
			if (ja.length) continue;
			if (blocoCortado(s.script)) {
				return {
					situacao: 'erro', versoes: aplicadas, falhas_ignoradas: falhas,
					erro: `Versão ${s.versao}: o script tem procedure/função/gatilho cortado (BEGIN sem o END dele). `
						+ 'Nada desta versão foi executado. Corrija o cadastro da versão no cadastro central (igual ao arquivo de scripts_banco/versao_sax) e atualize de novo.',
				};
			}
			let falhasVersao = 0;
			for (const comando of comandos(renomearBancos(s.script, prefixo))) {
				try {
					await conexao.query(comando);
				} catch (erro) {
					if (!ignoraFalha(comando)) {
						return {
							situacao: 'erro', versoes: aplicadas, falhas_ignoradas: falhas + falhasVersao,
							erro: `Versão ${s.versao} (${titulo(comando)}): ${erro.message}`,
						};
					}
					falhasVersao += 1;
				}
			}
			falhas += falhasVersao;
			const log = `MaestriaTech: versão aplicada pela atualização de todas as empresas${falhasVersao ? ` (${falhasVersao} falha(s) ignorada(s))` : ''}`;
			try {
				await conexao.query("INSERT INTO versao_script_sax (autor, versao, criado_em, script, log) VALUES (?, ?, NOW(), ' ', ?)", [s.autor, s.versao, log]);
			} catch (erro) {
				// Tabela antiga, sem a coluna log (o desktop faz o mesmo)
				await conexao.query("INSERT INTO versao_script_sax (autor, versao, criado_em, script) VALUES (?, ?, NOW(), ' ')", [s.autor, s.versao]);
			}
			aplicadas.push(s.versao);
		}
		return { situacao: 'atualizado', versoes: aplicadas, falhas_ignoradas: falhas };
	} catch (erro) {
		return { situacao: 'erro', versoes: aplicadas, falhas_ignoradas: falhas, erro: erro.message };
	} finally {
		await conexao.end().catch(() => {});
	}
}

/**
 * Só confere (não executa nada): quantas versões faltam no banco. Devolve { situacao: 'em_dia' | 'pendente' |
 * 'sem_historico' | 'erro', pendentes, primeira_pendente, ultima_pendente, erro }.
 */
async function pendentesDoBanco(servidor, prefixo, scripts) {
	if (!empresasXkey.prefixoValido(prefixo)) return { situacao: 'erro', pendentes: 0, erro: `Prefixo de banco inválido: ${prefixo}` };
	let conexao;
	try {
		conexao = await mysql.createConnection({ ...servidor, database: `${prefixo}_principal`, charset: 'utf8mb4', connectTimeout: 15000 });
	} catch (erro) {
		return { situacao: 'erro', pendentes: 0, erro: `Não foi possível conectar no banco ${prefixo}_principal em ${servidor.host}: ${erro.message}` };
	}
	try {
		const [anotadas] = await conexao.query('SELECT DISTINCT versao FROM versao_script_sax');
		const feitas = new Set(anotadas.map((l) => String(l.versao)));
		if (!feitas.size) return { situacao: 'sem_historico', pendentes: 0, erro: 'Banco sem nenhuma versão anotada: atualize pelo desktop.' };
		const pendentes = scripts.filter((s) => !feitas.has(s.versao));
		if (!pendentes.length) return { situacao: 'em_dia', pendentes: 0 };
		return { situacao: 'pendente', pendentes: pendentes.length, primeira_pendente: pendentes[0].versao, ultima_pendente: pendentes[pendentes.length - 1].versao };
	} catch (erro) {
		return { situacao: 'erro', pendentes: 0, erro: `Sem a tabela de versões (${prefixo}_principal.versao_script_sax): ${erro.message}` };
	} finally {
		await conexao.end().catch(() => {});
	}
}

/* ---------- todas as empresas ---------- */

/*
 * Último resultado conhecido de cada empresa (CNPJ -> { situacao: em_dia | pendente | sem_historico | erro, pendentes,
 * prefixo, servidor, em }): preenchido pela verificação e refeito a cada empresa atualizada. A tela não deixa marcar
 * as em dia. Fica na memória desta instância da API.
 */
const resultados = new Map();
const anotar = (cnpj, r) => resultados.set(cnpj, { ...r, em: agora() });

// Verificação em segundo plano (uma por vez; a atualização interrompe a verificação em andamento)
let verificacao = null;

/** Prefixo e IP da empresa na Xkey, respeitando o limite de consultas (429: espera um minuto, até 3 vezes). */
async function localizarComEspera(cnpj) {
	for (let tentativa = 1; ; tentativa += 1) {
		try {
			return await empresasXkey.localizar(cnpj);
		} catch (erro) {
			if (erro.status !== 429 || tentativa >= 3) throw erro;
			await esperar(ESPERA_LIMITE_MS);
		}
	}
}

/** Servidor de banco da empresa: o IP da Xkey (servidor próprio também), DB_USER/DB_PASSWORD; DB_LOCAL_HOST em desenvolvimento. */
function servidorDe(empresa) {
	const host = process.env.DB_LOCAL_HOST || empresa.ip;
	if (!host || host === '0') throw new ErroAtualizacao('Sem o IP do servidor de banco no cadastro da Xkey.', 422);
	return { host, port: Number(process.env.DB_PORT) || 3306, user: process.env.DB_USER, password: process.env.DB_PASSWORD };
}

/** Endereço da API do cliente (url_node) com a barra final; null quando a empresa é atualizada daqui, pelo IP. */
function apiDoCliente(dados, remoto) {
	if (remoto || process.env.DB_LOCAL_HOST || !dados.urlApi) return null;
	return `${String(dados.urlApi).trim().replace(/\/+$/, '')}/`;
}

/**
 * Banco da empresa: { prefixo, servidor } ou, no servidor próprio, { prefixo, api } (a API do cliente atualiza). A consulta
 * que foi à Xkey (não veio do cache) espaça a próxima. `remoto`: chamada da API central nesta API do cliente.
 */
async function bancoDaEmpresa(cnpj, remoto = false) {
	const inicio = Date.now();
	const dados = await localizarComEspera(cnpj);
	if (Date.now() - inicio > 30) await esperar(ESPACO_CONSULTA_MS);
	const api = apiDoCliente(dados, remoto);
	return api ? { prefixo: dados.prefixo, api, servidor: null } : { prefixo: dados.prefixo, api: null, servidor: servidorDe(dados) };
}

/* ---------- servidor próprio: pela API do cliente ---------- */

/** Chama a rota /atualizar_banco da API do cliente: POST com `corpo`, GET sem ele. Erros viram ErroAtualizacao. */
async function chamarApiCliente(api, rota, { corpo = null, chave = null } = {}) {
	let resposta;
	try {
		resposta = await fetch(`${api}atualizar_banco${rota}`, {
			method: corpo ? 'POST' : 'GET',
			headers: {
				'Content-Type': 'application/json', Accept: 'application/json', 'ngrok-skip-browser-warning': '1',
				...(chave ? { 'x-chave-atualizacao': chave } : {}),
			},
			body: corpo ? JSON.stringify(corpo) : undefined,
			timeout: 30000,
		});
	} catch (erro) {
		throw new ErroAtualizacao(`A API do cliente (${api}) não respondeu: ${erro.message}`, 503);
	}
	let json = null;
	try { json = await resposta.json(); } catch (e) { /* resposta sem JSON */ }
	if (!json || typeof json !== 'object') {
		throw new ErroAtualizacao(`A API do cliente (${api}) não tem a atualização de banco (API desatualizada ou endereço errado; respondeu ${resposta.status}).`, 502);
	}
	if (!resposta.ok) throw new ErroAtualizacao(`API do cliente (${api}): ${json.message || `erro ${resposta.status}`}`, resposta.status);
	return json;
}

const CAMPOS_REMOTOS = ['situacao', 'prefixo', 'servidor', 'versao_atual', 'versoes_aplicadas', 'ultima_aplicada', 'falhas_ignoradas', 'erro', 'mesmo_banco_de', 'inicio', 'fim'];
const emAberto = (e) => e.situacao === 'aguardando' || e.situacao === 'atualizando';
const porCnpj = (lista) => new Map(lista.map(([cnpj, valor]) => [empresasXkey.normalizarCnpj(cnpj), valor]));

/** Copia para as empresas daqui o andamento delas na API do cliente (pelo CNPJ). */
function copiarRemotas(grupo, remotas) {
	const mapa = porCnpj((Array.isArray(remotas) ? remotas : []).map((r) => [r.cnpj, r]));
	for (const e of grupo) {
		const r = mapa.get(empresasXkey.normalizarCnpj(e.cnpj));
		if (!r) continue;
		for (const c of CAMPOS_REMOTOS) if (r[c] !== undefined) e[c] = r[c];
	}
}

/** Último resultado de cada empresa do grupo na API do cliente (verificacao.bancos), pelo CNPJ. */
const bancosRemotos = (s) => porCnpj(Object.entries((s && s.verificacao && s.verificacao.bancos) || {}));

/**
 * Atualiza as empresas de um cliente (`grupo`, mesmo url_node) pela API dele e acompanha até terminar. Parar daqui
 * pede para parar lá. Falha na chamada vira erro das empresas que ainda não terminaram; a rotina segue.
 */
async function atualizarPelaApi(t, api, grupo, { email, senha }) {
	for (const e of grupo) Object.assign(e, { situacao: 'atualizando', servidor: api, inicio: agora() });
	t.atual = { cnpj: grupo[0].cnpj, nome: grupo[0].nome, etapa: `Atualizando pela API do cliente (${api})` };
	let s = null;
	try {
		s = await chamarApiCliente(api, '/iniciar', { corpo: { email, senha, cnpjs: grupo.map((e) => e.cnpj), remoto: true } });
		const { chave } = s;
		let pediuParar = false;
		let falhas = 0;
		let assinatura = '';
		let mudou = Date.now();
		while (s.situacao === 'executando') {
			if (t.abandonada) {
				// Parada forçada aqui: força lá também e deixa de acompanhar
				await chamarApiCliente(api, '/parar', { corpo: { forcar: true }, chave }).catch(() => {});
				break;
			}
			copiarRemotas(grupo, s.empresas);
			if (s.atual) t.atual = { cnpj: s.atual.cnpj, nome: s.atual.nome, etapa: `${s.atual.etapa} — pela API do cliente` };
			const agoraAssinatura = JSON.stringify([s.atual, (s.empresas || []).map((e) => [e.cnpj, e.situacao, e.versao_atual])]);
			if (agoraAssinatura !== assinatura) {
				assinatura = agoraAssinatura;
				mudou = Date.now();
				andou(t);
			} else if (s.travada || Date.now() - mudou > TRAVADA_MS) {
				await chamarApiCliente(api, '/parar', { corpo: { forcar: true }, chave }).catch(() => {});
				throw new ErroAtualizacao(`A API do cliente (${api}) está sem andamento há mais de ${Math.round(TRAVADA_MS / 60000)} minutos: a atualização lá foi parada.`, 504);
			}
			if (t.parar && !pediuParar) {
				pediuParar = true;
				await chamarApiCliente(api, '/parar', { corpo: {}, chave }).catch(() => {});
			}
			await esperar(ESPERA_REMOTA_MS);
			try {
				s = await chamarApiCliente(api, '', { chave });
				falhas = 0;
			} catch (erro) {
				falhas += 1;
				if (falhas >= FALHAS_REMOTAS_MAX) throw erro;
			}
		}
		copiarRemotas(grupo, s.empresas);
		if (s.erro) for (const e of grupo.filter(emAberto)) Object.assign(e, { situacao: 'erro', erro: `API do cliente: ${s.erro}` });
	} catch (erro) {
		for (const e of grupo.filter(emAberto)) Object.assign(e, { situacao: 'erro', erro: erro.message || String(erro) });
	}
	const bancos = bancosRemotos(s);
	for (const e of grupo) {
		if (emAberto(e)) Object.assign(e, t.parar ? { situacao: 'parado' } : { situacao: 'erro', erro: 'A API do cliente não atualizou esta empresa.' });
		Object.assign(e, { fim: e.fim || agora(), versao_atual: null });
		const r = bancos.get(empresasXkey.normalizarCnpj(e.cnpj));
		if (r) anotar(e.cnpj, { ...r, servidor: r.servidor || api });
		else if (e.situacao === 'atualizado' || e.situacao === 'ja_atualizado' || e.situacao === 'mesmo_banco') anotar(e.cnpj, { situacao: 'em_dia', pendentes: 0, prefixo: e.prefixo, servidor: api });
		else if (e.situacao === 'erro') anotar(e.cnpj, { situacao: 'erro', pendentes: 0, prefixo: e.prefixo, servidor: api, erro: e.erro });
	}
}

/** Verificação das empresas de um cliente pela API dele (só confere, como a daqui). */
async function verificarPelaApi(v, api, grupo, { email, senha }) {
	v.atual = { cnpj: grupo[0].cnpj, nome: grupo[0].nome };
	const comErro = (mensagem) => grupo.forEach((e) => anotar(e.cnpj, { situacao: 'erro', pendentes: 0, servidor: api, erro: mensagem }));
	try {
		let s = await chamarApiCliente(api, '/verificar', { corpo: { email, senha, cnpjs: grupo.map((e) => e.cnpj), remoto: true } });
		const { chave } = s;
		let falhas = 0;
		while (s.verificacao && s.verificacao.situacao === 'executando' && !v.parar) {
			await esperar(ESPERA_REMOTA_MS);
			try {
				s = await chamarApiCliente(api, '', { chave });
				falhas = 0;
			} catch (erro) {
				falhas += 1;
				if (falhas >= FALHAS_REMOTAS_MAX) throw erro;
			}
		}
		const bancos = bancosRemotos(s);
		for (const e of grupo) {
			const r = bancos.get(empresasXkey.normalizarCnpj(e.cnpj));
			anotar(e.cnpj, r ? { ...r, servidor: r.servidor || api }
				: { situacao: 'erro', pendentes: 0, servidor: api, erro: v.parar ? 'Verificação interrompida.' : 'A API do cliente não conferiu esta empresa.' });
		}
	} catch (erro) {
		comErro(erro.message || String(erro));
	}
	v.feitas += grupo.length;
}

/** Junta a empresa no grupo da API do cliente dela (url_node -> empresas). */
function noGrupo(grupos, api, e) {
	if (!grupos.has(api)) grupos.set(api, []);
	grupos.get(api).push(e);
}

async function verificarTodas(v, lista, scripts, credenciais = {}) {
	const porBanco = new Map(); // "host|prefixo" -> resultado (empresas no mesmo banco conferem uma vez)
	const remotas = new Map(); // url_node -> empresas (conferidas pela API do cliente, no fim)
	try {
		for (const e of lista) {
			if (v.parar) break;
			v.atual = { cnpj: e.cnpj, nome: e.nome };
			let r;
			try {
				const b = await bancoDaEmpresa(e.cnpj, credenciais.remoto);
				if (b.api) {
					noGrupo(remotas, b.api, e);
					continue;
				}
				const chave = `${b.servidor.host}|${b.prefixo}`;
				if (!porBanco.has(chave)) porBanco.set(chave, await pendentesDoBanco(b.servidor, b.prefixo, scripts));
				r = { ...porBanco.get(chave), prefixo: b.prefixo, servidor: b.servidor.host };
			} catch (erro) {
				r = { situacao: 'erro', pendentes: 0, erro: erro.message || String(erro) };
			}
			anotar(e.cnpj, r);
			v.feitas += 1;
		}
		for (const [api, grupo] of remotas) {
			if (v.parar) break;
			await verificarPelaApi(v, api, grupo, credenciais);
		}
		v.situacao = v.parar ? 'parado' : 'concluido';
	} catch (erro) {
		console.error('[Atualizar banco] Erro inesperado na verificação:', erro);
		v.situacao = 'erro';
		v.erro = erro.message || String(erro);
	} finally {
		v.atual = null;
		v.fim = agora();
	}
}

async function executar(t, scripts, credenciais = {}) {
	const bancos = new Map(); // "host|prefixo" -> empresa que atualizou
	const remotas = new Map(); // url_node -> empresas (atualizadas pela API do cliente, depois das daqui)
	try {
		for (const e of t.empresas) {
			if (t.parar) {
				if (emAberto(e)) e.situacao = 'parado';
				continue;
			}
			andou(t);
			t.atual = { cnpj: e.cnpj, nome: e.nome, etapa: 'Consultando o banco na MaestriaTech' };
			let servidor;
			try {
				const b = await bancoDaEmpresa(e.cnpj, credenciais.remoto);
				e.prefixo = b.prefixo;
				if (b.api) {
					e.servidor = b.api;
					noGrupo(remotas, b.api, e);
					continue;
				}
				servidor = b.servidor;
				e.servidor = servidor.host;
			} catch (erro) {
				e.situacao = 'erro';
				e.erro = erro.message || String(erro);
				anotar(e.cnpj, { situacao: 'erro', pendentes: 0, erro: e.erro });
				continue;
			}
			const chave = `${servidor.host}|${e.prefixo}`;
			if (bancos.has(chave)) {
				const primeira = bancos.get(chave);
				e.situacao = 'mesmo_banco';
				e.mesmo_banco_de = primeira.nome;
				if (resultados.has(primeira.cnpj)) anotar(e.cnpj, { ...resultados.get(primeira.cnpj) });
				continue;
			}
			bancos.set(chave, e);
			e.situacao = 'atualizando';
			t.atual.etapa = `Atualizando ${e.prefixo} (${servidor.host})`;
			e.inicio = agora();
			const r = await atualizarBanco(servidor, e.prefixo, scripts, (versao, i, total) => {
				if (t.abandonada) return false;
				andou(t);
				t.atual.etapa = `Atualizando ${e.prefixo} (${servidor.host}): versão ${versao} (${i} de ${total})`;
				e.versao_atual = versao;
			});
			Object.assign(e, r, { fim: agora(), versao_atual: null });
			// Parada forçada no meio deste banco: a empresa fica como parada (o que já foi aplicado continua anotado)
			if (t.abandonada && r.situacao === 'erro') e.situacao = 'parado';
			e.versoes_aplicadas = r.versoes.length;
			delete e.versoes;
			e.ultima_aplicada = r.versoes.length ? r.versoes[r.versoes.length - 1] : null;
			// Resultado da empresa para a tela: em dia depois de atualizar; com erro, o que ainda falta
			const base = { prefixo: e.prefixo, servidor: servidor.host };
			if (r.situacao === 'atualizado' || r.situacao === 'ja_atualizado') anotar(e.cnpj, { ...base, situacao: 'em_dia', pendentes: 0 });
			else if (r.situacao === 'sem_historico') anotar(e.cnpj, { ...base, situacao: 'sem_historico', pendentes: 0, erro: r.erro });
			else anotar(e.cnpj, { ...base, ...(await pendentesDoBanco(servidor, e.prefixo, scripts)), situacao: 'erro', erro: r.erro });
		}
		for (const [api, grupo] of remotas) {
			if (t.parar) {
				grupo.forEach((e) => { if (emAberto(e)) e.situacao = 'parado'; });
				continue;
			}
			await atualizarPelaApi(t, api, grupo, credenciais);
		}
		// Parada forçada: a situação já foi encerrada por encerrarForcado()
		if (!t.abandonada) t.situacao = t.parar ? 'parado' : 'concluido';
	} catch (erro) {
		console.error('[Atualizar banco] Erro inesperado:', erro);
		if (!t.abandonada) {
			t.situacao = 'erro';
			t.erro = erro.message || String(erro);
		}
	} finally {
		if (!t.abandonada) {
			t.atual = null;
			t.fim = agora();
			const c = contadores(t);
			console.log(`[Atualizar banco] ${t.situacao}: ${c.atualizados} atualizado(s), ${c.ja_atualizados} já em dia, ${c.erros} com erro, ${c.mesmo_banco} no mesmo banco de outra empresa`);
		}
	}
}

function contadores(t) {
	const conta = (s) => t.empresas.filter((e) => e.situacao === s).length;
	return {
		empresas: t.empresas.length,
		atualizados: conta('atualizado'),
		ja_atualizados: conta('ja_atualizado'),
		erros: conta('erro'),
		sem_historico: conta('sem_historico'),
		mesmo_banco: conta('mesmo_banco'),
		aguardando: conta('aguardando'),
		parados: conta('parado'),
	};
}

/** Verificação em andamento ou a última, com o último resultado de cada empresa (CNPJ -> resultado). */
function resumoVerificacao() {
	return {
		situacao: verificacao ? verificacao.situacao : 'nenhuma',
		usuario: verificacao ? verificacao.usuario : null,
		inicio: verificacao ? verificacao.inicio : null,
		fim: verificacao ? verificacao.fim || null : null,
		total: verificacao ? verificacao.total : 0,
		feitas: verificacao ? verificacao.feitas : 0,
		atual: verificacao ? verificacao.atual : null,
		ultima_versao: verificacao ? verificacao.ultimaVersao : null,
		erro: verificacao ? verificacao.erro || null : null,
		bancos: Object.fromEntries(resultados),
	};
}

/** O que a tela mostra (sem nada além do que o Acesso restrito já vê). */
function situacao() {
	if (!tarefa) return { situacao: 'nenhuma', verificacao: resumoVerificacao() };
	return {
		id: tarefa.id, situacao: tarefa.situacao, usuario: tarefa.usuario, inicio: tarefa.inicio, fim: tarefa.fim || null,
		ultima_versao: tarefa.ultimaVersao, total_versoes: tarefa.totalVersoes, parar: tarefa.parar, erro: tarefa.erro || null,
		atual: tarefa.atual, contadores: contadores(tarefa), empresas: tarefa.empresas, verificacao: resumoVerificacao(),
		travada: travada(tarefa), ultimo_andamento: tarefa.andamento ? new Date(tarefa.andamento).toISOString() : null,
	};
}

/**
 * Confere, em segundo plano, quantas versões faltam no banco de cada empresa da lista do Acesso restrito (sem executar
 * nada), para a tela mostrar "Banco atualizado" e não deixar marcar. Mesma conferência do e-mail e da senha na Xkey.
 * Com uma verificação em andamento devolve a situação dela; com uma atualização em andamento, 409.
 * `cnpjs` (opcional) limita às empresas escolhidas; `remoto`: chamada da API central nesta API do cliente.
 */
async function verificar({ email, senha, usuario, cnpjs = null, remoto = false }) {
	if (tarefa && tarefa.situacao === 'executando' && !travada(tarefa)) throw new ErroAtualizacao('Há uma atualização em andamento: a verificação fica para depois dela.', 409);
	const lista = escolher(await acessoRestrito.listarEmpresas(email, senha), cnpjs);
	if (verificacao && verificacao.situacao === 'executando') return situacao();
	const scripts = await scriptsCentrais();
	verificacao = {
		situacao: 'executando', usuario: usuario || email, inicio: agora(), total: lista.length, feitas: 0, parar: false, atual: null,
		ultimaVersao: scripts.length ? scripts[scripts.length - 1].versao : null,
	};
	verificarTodas(verificacao, lista, scripts, { email, senha, remoto });
	return situacao();
}

/** Empresas da lista do Acesso restrito, só as escolhidas (`cnpjs`; sem ela, todas). CNPJ fora da lista não entra. */
function escolher(lista, cnpjs) {
	if (!lista.length) throw new ErroAtualizacao('Nenhuma empresa habilitada no MaestriaTech na Xkey.', 422);
	if (!Array.isArray(cnpjs)) return lista;
	const escolhidas = new Set(cnpjs.map((c) => empresasXkey.normalizarCnpj(c)));
	const filtrada = lista.filter((e) => escolhidas.has(empresasXkey.normalizarCnpj(e.cnpj)));
	if (!filtrada.length) throw new ErroAtualizacao('Nenhuma das empresas escolhidas está habilitada no MaestriaTech na Xkey.', 422);
	return filtrada;
}

/**
 * Começa a atualização: confere o e-mail e a senha do Acesso restrito na Xkey (a mesma lista do login), fica com as
 * empresas escolhidas (`cnpjs`; sem ela, todas), lê os scripts centrais e roda em segundo plano. 409 se já houver uma
 * em andamento. `remoto`: chamada da API central nesta API do cliente (atualiza todas pelo IP). O e-mail e a senha
 * ficam só na memória da rotina, para a chamada à API do cliente (servidor próprio); não vão para a situação.
 */
async function iniciar({ email, senha, usuario, cnpjs = null, remoto = false }) {
	if (tarefa && tarefa.situacao === 'executando' && !travada(tarefa)) {
		throw new ErroAtualizacao(`Já existe uma atualização em andamento, iniciada por ${tarefa.usuario} às ${tarefa.inicio}. Se ela não avança, use "Forçar parada" e inicie de novo.`, 409);
	}
	const lista = escolher(await acessoRestrito.listarEmpresas(email, senha), cnpjs);
	const scripts = await scriptsCentrais();
	if (!scripts.length) throw new ErroAtualizacao('Nenhum script encontrado no cadastro central.', 422);
	// Atualização travada (sem andamento por TRAVADA_MS): encerrada aqui para a nova começar
	if (travada(tarefa)) encerrarForcado(tarefa, `Encerrada sem andamento há mais de ${Math.round(TRAVADA_MS / 60000)} minutos, ao iniciar outra atualização.`);
	// A verificação em andamento para (a atualização confere cada banco de novo)
	if (verificacao && verificacao.situacao === 'executando') verificacao.parar = true;
	tarefa = {
		id: crypto.randomUUID(), situacao: 'executando', usuario: usuario || email, inicio: agora(), parar: false,
		ultimaVersao: scripts[scripts.length - 1].versao, totalVersoes: scripts.length, atual: null, andamento: Date.now(),
		empresas: lista.map((e) => ({ cnpj: e.cnpj, nome: e.nome, externo: !!e.servidor_proprio, situacao: 'aguardando' })),
	};
	executar(tarefa, scripts, { email, senha, remoto });
	return situacao();
}

/**
 * Encerra na hora a atualização (parada forçada): as empresas que não terminaram ficam como paradas e a rotina em
 * segundo plano, se ainda estiver presa num comando ou numa chamada, deixa de mexer nela e não segue para outro banco.
 */
function encerrarForcado(t, motivo) {
	Object.assign(t, { parar: true, abandonada: true, situacao: 'parado', erro: motivo, atual: null, fim: agora() });
	for (const e of t.empresas) {
		if (emAberto(e)) Object.assign(e, { situacao: 'parado', erro: motivo, versao_atual: null, fim: e.inicio ? agora() : e.fim });
	}
	console.log(`[Atualizar banco] ${motivo}`);
}

/**
 * Pede para parar depois do banco atual. `forcar`: encerra na hora (atualização travada), liberando iniciar outra; o
 * comando que estiver rodando no banco não é desfeito (a versão dele não é anotada e entra na próxima atualização).
 */
function parar({ forcar = false, usuario = null } = {}) {
	if (!tarefa || tarefa.situacao !== 'executando') throw new ErroAtualizacao('Não há atualização em andamento.', 409);
	tarefa.parar = true;
	if (forcar) encerrarForcado(tarefa, `Parada forçada${usuario ? ` por ${usuario}` : ''}.`);
	return situacao();
}

module.exports = {
	ErroAtualizacao, iniciar, parar, verificar, situacao, scriptsCentrais, atualizarBanco, pendentesDoBanco,
	// Também usados pelo Backup de banco de dados (services/geral/backup_banco.js)
	bancoDaEmpresa, chamarApiCliente,
	_teste: {
		renomearBancos, comandos, ignoraFalha, titulo, executar, servidorDe, blocoCortado,
		limpar: () => { tarefa = null; verificacao = null; resultados.clear(); },
		esperas: (consulta, limite, remota = 0, travadaMs = 30 * 60 * 1000) => { ESPACO_CONSULTA_MS = consulta; ESPERA_LIMITE_MS = limite; ESPERA_REMOTA_MS = remota; TRAVADA_MS = travadaMs; },
		tarefa: () => tarefa,
	},
};
