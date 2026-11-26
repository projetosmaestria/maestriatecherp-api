const crypto = require('crypto');
const mysql = require('mysql2/promise');
const acessoRestrito = require('./acesso_restrito');
const empresasXkey = require('./empresa_cnpj');

/*
 * "Atualizar banco de dados" do SAX Web (botão na tela do Acesso restrito que lista as empresas): o mesmo
 * "Atualizar banco" da área restrita do desktop (newsax/Forms And Units/_Shared/uExecutaScripts.pas), mas para todas
 * as empresas habilitadas no SaxWeb, um banco de cada vez.
 *
 * - Empresas: a lista do Acesso restrito da Xkey (saxweb_app/empresas, com o e-mail e a senha de quem pede); para cada
 *   CNPJ, o prefixo e o IP do banco pela consulta de sempre (empresa_cnpj.localizar → saxweb_app/banco), inclusive as de
 *   servidor próprio (url_node: o banco é atualizado pelo IP e prefixo da Xkey, como as do servidor da Xkey). Empresas
 *   no mesmo banco (mesmo servidor e prefixo) são atualizadas uma vez só. Com DB_LOCAL_HOST (desenvolvimento) o servidor
 *   é o de teste, como no resto da API.
 * - Scripts: a tabela versao_script_sax do cadastro central da Xkey (banco xkeyhosts17; conexão XKEYHOSTS_DB_*), as
 *   versões com versao_sax >= 1.5.3.0 (o mesmo corte do desktop), em ordem de versão. Em cada banco entram todas as que
 *   ainda não estão em <prefixo>_principal.versao_script_sax (como a caixa "Todas as versões" do desktop).
 * - Execução como o desktop: banco_principal, banco_publico... trocados pelos bancos da empresa; o script é dividido por
 *   ";" (ou pelos marcadores /***TRIGGER***\/ e /***VIEW***\/) e roda comando a comando no <prefixo>_principal; falha em
 *   comando com /***IGNORAR_FALHA***\/ é registrada e segue; outra falha para aquele banco naquela versão (a versão não
 *   é anotada) e a rotina vai para o próximo banco. Cada versão aplicada é anotada em versao_script_sax do cliente.
 * - Banco sem nenhuma versão anotada (ex.: o demo, gerado do zero) fica de fora: receberia os scripts desde 2015.
 * - Uma atualização por vez (nesta instância da API), acompanhada pela tela (situacao()) e que pode ser parada entre um
 *   banco e outro.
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

let tarefa = null;

const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const agora = () => new Date().toISOString();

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

/** Comandos do script: divide por /***TRIGGER***\/, /***VIEW***\/ ou ";" (setDelimitador) e tira os só de comentário. */
function comandos(script) {
	const texto = String(script);
	let separador = ';';
	if (texto.includes('/***TRIGGER***/')) separador = '/***TRIGGER***/';
	else if (texto.includes('/***VIEW***/')) separador = '/***VIEW***/';
	return texto.split(separador).map((c) => c.trim()).filter((c) => c.replace(/\/\*[\s\S]*?\*\//g, '').trim());
}

const ignoraFalha = (comando) => comando.includes('/***IGNORAR_FALHA***/');

/**
 * Script que não pode ser dividido por ";": procedure, função, gatilho ou evento (BEGIN ... END tem ";" dentro) sem o
 * marcador /***TRIGGER***\/. Dividido, o bloco vira pedaços que não rodam e a versão para no meio (4.3.5.0, 25/11/2026:
 * gravada à mão sem os marcadores, parou em "DECLARE v_principal..."). Recusado antes de executar qualquer comando.
 */
function blocoSemMarcador(script) {
	const texto = String(script);
	if (texto.includes('/***TRIGGER***/')) return false;
	return /\bCREATE\s+(DEFINER\s*=\s*\S+\s+)?(PROCEDURE|FUNCTION|TRIGGER|EVENT)\b[\s\S]*?\bBEGIN\b/i.test(texto.replace(/\/\*[\s\S]*?\*\//g, ''));
}

/** Descrição do comando para o resultado: o comentário /***...***\/ dele (como o log do desktop) ou o começo. */
function titulo(comando) {
	const nomes = [...comando.matchAll(/\/\*\*\*([\s\S]*?)\*\*\*\//g)].map((m) => m[1].trim())
		.filter((n) => n && !['IGNORAR_FALHA', 'TRIGGER', 'VIEW'].includes(n));
	return (nomes.length ? nomes[nomes.length - 1] : comando.replace(/\/\*[\s\S]*?\*\//g, '').trim().slice(0, 80)).replace(/\s+/g, ' ');
}

/* ---------- um banco ---------- */

/**
 * Aplica no banco (servidor + prefixo) as versões que faltam. `aoAvancar(versao, i, total)` avisa a tela.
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
			aoAvancar(s.versao, i + 1, pendentes.length);
			// Outra estação (desktop) pode ter aplicado a versão enquanto esta rodava: confere de novo, como o desktop
			const [ja] = await conexao.query('SELECT id FROM versao_script_sax WHERE versao = ? LIMIT 1', [s.versao]);
			if (ja.length) continue;
			if (blocoSemMarcador(s.script)) {
				return {
					situacao: 'erro', versoes: aplicadas, falhas_ignoradas: falhas,
					erro: `Versão ${s.versao}: o script tem procedure/função/gatilho (BEGIN ... END) sem o marcador /***TRIGGER***/ e seria cortado nos ";". `
						+ 'Nada desta versão foi executado. Corrija o cadastro da versão no cadastro central (/***TRIGGER***/ depois de cada comando, como o arquivo de scripts_banco/versao_sax) e atualize de novo.',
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
			const log = `SAX Web: versão aplicada pela atualização de todas as empresas${falhasVersao ? ` (${falhasVersao} falha(s) ignorada(s))` : ''}`;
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

/** Prefixo e servidor do banco da empresa. A consulta que foi à Xkey (não veio do cache) espaça a próxima. */
async function bancoDaEmpresa(cnpj) {
	const inicio = Date.now();
	const dados = await localizarComEspera(cnpj);
	if (Date.now() - inicio > 30) await esperar(ESPACO_CONSULTA_MS);
	return { prefixo: dados.prefixo, servidor: servidorDe(dados) };
}

async function verificarTodas(v, lista, scripts) {
	const porBanco = new Map(); // "host|prefixo" -> resultado (empresas no mesmo banco conferem uma vez)
	try {
		for (const e of lista) {
			if (v.parar) break;
			v.atual = { cnpj: e.cnpj, nome: e.nome };
			let r;
			try {
				const b = await bancoDaEmpresa(e.cnpj);
				const chave = `${b.servidor.host}|${b.prefixo}`;
				if (!porBanco.has(chave)) porBanco.set(chave, await pendentesDoBanco(b.servidor, b.prefixo, scripts));
				r = { ...porBanco.get(chave), prefixo: b.prefixo, servidor: b.servidor.host };
			} catch (erro) {
				r = { situacao: 'erro', pendentes: 0, erro: erro.message || String(erro) };
			}
			anotar(e.cnpj, r);
			v.feitas += 1;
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

async function executar(t, scripts) {
	const bancos = new Map(); // "host|prefixo" -> empresa que atualizou
	try {
		for (const e of t.empresas) {
			if (t.parar) {
				e.situacao = 'parado';
				continue;
			}
			t.atual = { cnpj: e.cnpj, nome: e.nome, etapa: 'Consultando o banco na Xkey' };
			let servidor;
			try {
				const b = await bancoDaEmpresa(e.cnpj);
				servidor = b.servidor;
				e.prefixo = b.prefixo;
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
				t.atual.etapa = `Atualizando ${e.prefixo} (${servidor.host}): versão ${versao} (${i} de ${total})`;
				e.versao_atual = versao;
			});
			Object.assign(e, r, { fim: agora(), versao_atual: null });
			e.versoes_aplicadas = r.versoes.length;
			delete e.versoes;
			e.ultima_aplicada = r.versoes.length ? r.versoes[r.versoes.length - 1] : null;
			// Resultado da empresa para a tela: em dia depois de atualizar; com erro, o que ainda falta
			const base = { prefixo: e.prefixo, servidor: servidor.host };
			if (r.situacao === 'atualizado' || r.situacao === 'ja_atualizado') anotar(e.cnpj, { ...base, situacao: 'em_dia', pendentes: 0 });
			else if (r.situacao === 'sem_historico') anotar(e.cnpj, { ...base, situacao: 'sem_historico', pendentes: 0, erro: r.erro });
			else anotar(e.cnpj, { ...base, ...(await pendentesDoBanco(servidor, e.prefixo, scripts)), situacao: 'erro', erro: r.erro });
		}
		t.situacao = t.parar ? 'parado' : 'concluido';
	} catch (erro) {
		console.error('[Atualizar banco] Erro inesperado:', erro);
		t.situacao = 'erro';
		t.erro = erro.message || String(erro);
	} finally {
		t.atual = null;
		t.fim = agora();
		const c = contadores(t);
		console.log(`[Atualizar banco] ${t.situacao}: ${c.atualizados} atualizado(s), ${c.ja_atualizados} já em dia, ${c.erros} com erro, ${c.mesmo_banco} no mesmo banco de outra empresa`);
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
	};
}

/**
 * Confere, em segundo plano, quantas versões faltam no banco de cada empresa da lista do Acesso restrito (sem executar
 * nada), para a tela mostrar "Banco atualizado" e não deixar marcar. Mesma conferência do e-mail e da senha na Xkey.
 * Com uma verificação em andamento devolve a situação dela; com uma atualização em andamento, 409.
 */
async function verificar({ email, senha, usuario }) {
	if (tarefa && tarefa.situacao === 'executando') throw new ErroAtualizacao('Há uma atualização em andamento: a verificação fica para depois dela.', 409);
	const lista = await acessoRestrito.listarEmpresas(email, senha);
	if (verificacao && verificacao.situacao === 'executando') return situacao();
	if (!lista.length) throw new ErroAtualizacao('Nenhuma empresa habilitada no SaxWeb na Xkey.', 422);
	const scripts = await scriptsCentrais();
	verificacao = {
		situacao: 'executando', usuario: usuario || email, inicio: agora(), total: lista.length, feitas: 0, parar: false, atual: null,
		ultimaVersao: scripts.length ? scripts[scripts.length - 1].versao : null,
	};
	verificarTodas(verificacao, lista, scripts);
	return situacao();
}

/**
 * Começa a atualização: confere o e-mail e a senha do Acesso restrito na Xkey (a mesma lista do login), fica com as
 * empresas escolhidas (`cnpjs`; sem ela, todas), lê os scripts centrais e roda em segundo plano. 409 se já houver uma
 * em andamento.
 */
async function iniciar({ email, senha, usuario, cnpjs = null }) {
	if (tarefa && tarefa.situacao === 'executando') {
		throw new ErroAtualizacao(`Já existe uma atualização em andamento, iniciada por ${tarefa.usuario} às ${tarefa.inicio}.`, 409);
	}
	let lista = await acessoRestrito.listarEmpresas(email, senha);
	if (!lista.length) throw new ErroAtualizacao('Nenhuma empresa habilitada no SaxWeb na Xkey.', 422);
	// Só as empresas escolhidas na tela (sem a lista: todas). CNPJ fora da lista do Acesso restrito não entra
	if (Array.isArray(cnpjs)) {
		const escolhidas = new Set(cnpjs.map((c) => empresasXkey.normalizarCnpj(c)));
		lista = lista.filter((e) => escolhidas.has(empresasXkey.normalizarCnpj(e.cnpj)));
		if (!lista.length) throw new ErroAtualizacao('Nenhuma das empresas escolhidas está habilitada no SaxWeb na Xkey.', 422);
	}
	const scripts = await scriptsCentrais();
	if (!scripts.length) throw new ErroAtualizacao('Nenhum script encontrado no cadastro central.', 422);
	// A verificação em andamento para (a atualização confere cada banco de novo)
	if (verificacao && verificacao.situacao === 'executando') verificacao.parar = true;
	tarefa = {
		id: crypto.randomUUID(), situacao: 'executando', usuario: usuario || email, inicio: agora(), parar: false,
		ultimaVersao: scripts[scripts.length - 1].versao, totalVersoes: scripts.length, atual: null,
		empresas: lista.map((e) => ({ cnpj: e.cnpj, nome: e.nome, externo: !!e.servidor_proprio, situacao: 'aguardando' })),
	};
	executar(tarefa, scripts);
	return situacao();
}

/** Pede para parar depois do banco atual. */
function parar() {
	if (!tarefa || tarefa.situacao !== 'executando') throw new ErroAtualizacao('Não há atualização em andamento.', 409);
	tarefa.parar = true;
	return situacao();
}

module.exports = {
	ErroAtualizacao, iniciar, parar, verificar, situacao, scriptsCentrais, atualizarBanco, pendentesDoBanco,
	_teste: {
		renomearBancos, comandos, ignoraFalha, titulo, executar, servidorDe, blocoSemMarcador,
		limpar: () => { tarefa = null; verificacao = null; resultados.clear(); },
		esperas: (consulta, limite) => { ESPACO_CONSULTA_MS = consulta; ESPERA_LIMITE_MS = limite; },
		tarefa: () => tarefa,
	},
};
