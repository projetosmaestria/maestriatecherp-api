const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { Transform } = require('stream');
const archiver = require('archiver');
const fetch = require('node-fetch');
const mysql = require('mysql2/promise');
const acessoRestrito = require('./acesso_restrito');
const empresasXkey = require('./empresa_cnpj');
const atualizacao = require('./atualizar_banco');

/*
 * "Backup de banco de dados" do SAX Web (botão na tela do Acesso restrito que lista as empresas, abaixo do "Atualizar
 * banco de dados"): a opção 2 do Utilitário.bat da equipe (mysqldump de cada banco da empresa, compactado), para uma
 * empresa por vez, baixado direto no computador de quem pediu: nada é gravado no servidor.
 *
 * - Empresa: só uma da lista do Acesso restrito da Xkey (e-mail e senha de quem pede); prefixo e IP pela consulta de
 *   sempre (atualizar_banco.bancoDaEmpresa), com DB_LOCAL_HOST em desenvolvimento.
 * - Dois passos: iniciar() confere tudo (acesso, empresa, mysqldump, bancos existentes) e devolve um código de download
 *   de uso único, válido por 2 minutos; o navegador abre GET /atualizar_banco/backup/download/<código> e baixar() faz o
 *   mysqldump de cada banco direto para o .zip que vai sendo enviado (archiver → resposta HTTP).
 * - Bancos: os do Utilitário que existirem no servidor (<prefixo>_financeiro, _pedagogico, _principal, _producao,
 *   _publico, _sped_efd, _xlog e _shopping); o que não existe fica de fora sem erro. O _xlog (log do sistema, às vezes
 *   enorme e raramente usado) só entra se quem pede marcar (`xlog: false` deixa de fora, situação "ignorado").
 * - mysqldump: MYSQLDUMP_CAMINHO, se informado; senão o do PATH ou o primeiro encontrado nas instalações comuns (WAMP,
 *   XAMPP, MySQL e MariaDB no Windows; /usr/bin, /usr/local no Linux). Opções: --force como o Utilitário, mais
 *   --single-transaction (cópia coerente sem travar as tabelas InnoDB), --routines, --triggers e --hex-blob (fotos e
 *   anexos em hexadecimal: o .sql não se corrompe ao ser aberto ou transferido como texto); a senha vai pela variável
 *   MYSQL_PWD do processo (nunca na linha de comando). Com o mysqldump 8 e o servidor 5.6, --column-statistics=0.
 * - Arquivo: .zip (ZIP64 para bancos grandes) com um <prefixo>_<banco>.sql por banco, como o rar do Utilitário.
 *   Banco que o mysqldump não exportou (nada gravado) ou falha no meio interrompem a conexão: o navegador mostra o
 *   download como falho (backup incompleto nunca chega como se estivesse inteiro). Saída com aviso (ex.: view quebrada,
 *   que o --force pula) entra com o aviso na tela. Fechar o download no navegador cancela o backup.
 * - Servidor próprio (url_node): o IP é da rede interna do cliente; a API do cliente faz o backup
 *   (POST <url_node>/atualizar_banco/backup/iniciar { remoto: true } e o download dela, repassado por esta API), com o
 *   andamento lido pelo GET com a chave dela. A API do cliente precisa desta versão.
 * - Um backup por vez nesta instância da API, acompanhado pela tela (situacao()) e que pode ser cancelado.
 */

const BANCOS = ['financeiro', 'pedagogico', 'principal', 'producao', 'publico', 'sped_efd', 'xlog', 'shopping'];
let VALIDADE_CODIGO_MS = 2 * 60 * 1000;
let ESPERA_REMOTA_MS = 3000;

let tarefa = null;
let mysqldump = null; // Promise<{ caminho, extras }>

const agora = () => new Date().toISOString();
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

class ErroBackup extends Error {
	constructor(mensagem, status) {
		super(mensagem);
		this.status = status;
	}
}

/* ---------- mysqldump ---------- */

/** Onde procurar o mysqldump sem MYSQLDUMP_CAMINHO: o do PATH e as instalações comuns. */
function candidatosMysqldump() {
	const lista = ['mysqldump'];
	const subpastas = (pai, filtro = () => true) => {
		try {
			return fs.readdirSync(pai).filter(filtro).sort().map((p) => path.join(pai, p));
		} catch (e) {
			return [];
		}
	};
	if (process.platform === 'win32') {
		const exe = (pasta) => path.join(pasta, 'mysqldump.exe');
		for (const raiz of ['C:/wamp64/bin', 'C:/wamp/bin']) {
			subpastas(path.join(raiz, 'mysql')).forEach((p) => lista.push(exe(path.join(p, 'bin'))));
			subpastas(path.join(raiz, 'mariadb')).forEach((p) => lista.push(exe(path.join(p, 'bin'))));
		}
		lista.push(exe('C:/xampp/mysql/bin'));
		for (const programas of [process.env.ProgramFiles || 'C:/Program Files', process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)']) {
			subpastas(path.join(programas, 'MySQL')).forEach((p) => { lista.push(exe(path.join(p, 'bin'))); lista.push(exe(p)); });
			subpastas(programas, (n) => /^MariaDB/i.test(n)).forEach((p) => lista.push(exe(path.join(p, 'bin'))));
		}
	} else {
		lista.push('/usr/bin/mysqldump', '/usr/local/bin/mysqldump', '/usr/local/mysql/bin/mysqldump', '/opt/homebrew/bin/mysqldump');
	}
	return lista.filter((c) => c === 'mysqldump' || fs.existsSync(c));
}

/** Roda `<caminho> --help`; resolve com o texto da ajuda ou rejeita se o programa não existe. */
function ajuda(caminho) {
	return new Promise((ok, falha) => {
		let saida = '';
		let filho;
		try {
			filho = spawn(caminho, ['--help'], { windowsHide: true });
		} catch (e) {
			falha(e);
			return;
		}
		filho.stdout.on('data', (d) => { saida += d; });
		filho.on('error', falha);
		filho.on('close', (codigo) => (codigo === 0 || saida ? ok(saida) : falha(new Error(`terminou com o código ${codigo}`))));
	});
}

/**
 * Acha o mysqldump (uma vez por processo) e as opções que ele aceita: o mysqldump 8 lê COLUMN_STATISTICS, que o MySQL
 * 5.6 não tem (--column-statistics=0 desliga); o 5.x e o do MariaDB não conhecem a opção.
 */
function localizarMysqldump() {
	if (!mysqldump) {
		mysqldump = (async () => {
			const lista = process.env.MYSQLDUMP_CAMINHO ? [process.env.MYSQLDUMP_CAMINHO] : candidatosMysqldump();
			for (const caminho of lista) {
				try {
					const texto = await ajuda(caminho);
					return { caminho, extras: texto.includes('column-statistics') ? ['--column-statistics=0'] : [] };
				} catch (e) { /* próximo */ }
			}
			throw new ErroBackup(process.env.MYSQLDUMP_CAMINHO
				? `O mysqldump não foi encontrado em ${process.env.MYSQLDUMP_CAMINHO} (MYSQLDUMP_CAMINHO). Fale com o suporte da Xkey.`
				: 'O mysqldump não está instalado no servidor da API (procurado no PATH, no WAMP, no XAMPP e nas pastas do MySQL/MariaDB). Instale o cliente do MySQL ou informe MYSQLDUMP_CAMINHO.', 503);
		})().catch((e) => { mysqldump = null; throw e; });
	}
	return mysqldump;
}

/* ---------- bancos ---------- */

/** Bancos do Utilitário que existem no servidor para o prefixo. */
async function bancosExistentes(servidor, prefixo) {
	let conexao;
	try {
		conexao = await mysql.createConnection({ ...servidor, connectTimeout: 15000 });
	} catch (erro) {
		throw new ErroBackup(`Não foi possível conectar no servidor de banco ${servidor.host}: ${erro.message}`, 502);
	}
	try {
		const [linhas] = await conexao.query('SHOW DATABASES');
		const nomes = new Set(linhas.map((l) => String(Object.values(l)[0]).toLowerCase()));
		return new Set(BANCOS.filter((b) => nomes.has(`${prefixo}_${b}`.toLowerCase())));
	} finally {
		await conexao.end().catch(() => {});
	}
}

/** Últimas linhas úteis da saída de erro do mysqldump (sem o aviso de senha). */
function resumoErro(texto) {
	return String(texto || '').split(/\r?\n/).map((l) => l.trim())
		.filter((l) => l && !/password|MYSQL_PWD/i.test(l))
		.slice(-5).join(' | ').slice(0, 600);
}

/**
 * mysqldump de um banco direto para uma entrada do zip. Resolve quando o processo terminou e a entrada foi gravada;
 * `item` recebe bytes e o resultado (exportado | aviso | erro | cancelado).
 */
function exportarBanco(t, { programa, servidor, banco, nomeArquivo, zip, item }) {
	return new Promise((ok, falha) => {
		const args = [
			`--host=${servidor.host}`, `--port=${servidor.port}`, `--user=${servidor.user}`,
			'--force', '--single-transaction', '--quick', '--routines', '--triggers', '--hex-blob', '--max_allowed_packet=1G',
			'--default-character-set=utf8mb4', ...programa.extras, banco,
		];
		const filho = spawn(programa.caminho, args, { env: { ...process.env, MYSQL_PWD: servidor.password || '' }, windowsHide: true });
		t.filho = filho;
		let erroTexto = '';
		let codigo = null;
		let entradaGravada = false;
		let fim = false;
		const concluir = () => {
			if (fim || codigo === null || !entradaGravada) return;
			fim = true;
			zip.removeListener('entry', aoGravar);
			t.filho = null;
			if (t.cancelar) item.situacao = 'cancelado';
			else if (codigo === 0) item.situacao = 'exportado';
			else if (item.bytes > 0) { item.situacao = 'aviso'; item.aviso = resumoErro(erroTexto) || `O mysqldump terminou com o código ${codigo}.`; }
			else { item.situacao = 'erro'; item.erro = resumoErro(erroTexto) || `O mysqldump terminou com o código ${codigo} sem exportar nada.`; }
			ok(item);
		};
		const aoGravar = (entrada) => {
			if (entrada && entrada.name === nomeArquivo) { entradaGravada = true; concluir(); }
		};
		zip.on('entry', aoGravar);
		const contador = new Transform({
			transform(pedaco, _cod, cb) { item.bytes += pedaco.length; cb(null, pedaco); },
		});
		filho.stdout.pipe(contador);
		filho.stderr.on('data', (d) => { erroTexto = (erroTexto + d).slice(-8000); });
		filho.on('error', (e) => {
			if (fim) return;
			fim = true;
			zip.removeListener('entry', aoGravar);
			t.filho = null;
			falha(new ErroBackup(`Não foi possível executar o mysqldump (${programa.caminho}): ${e.message}`, 503));
		});
		filho.on('close', (c) => { codigo = c === null ? -1 : c; concluir(); });
		zip.append(contador, { name: nomeArquivo });
	});
}

/** <prefixo>_backup_AAAA-MM-DD_HHMM.zip, na hora local do servidor. */
function nomeZip(prefixo, inicio) {
	const d = new Date(inicio);
	const p = (n) => String(n).padStart(2, '0');
	return `${prefixo}_backup_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}.zip`;
}

function cabecalhosZip(res, nome) {
	res.setHeader('Content-Type', 'application/zip');
	res.setHeader('Content-Disposition', `attachment; filename="${String(nome).replace(/[^\w.-]/g, '_')}"`);
	res.setHeader('X-Content-Type-Options', 'nosniff');
	res.setHeader('Cache-Control', 'no-store');
}

/** Backup pelo IP, nesta API, direto na resposta. */
async function enviarLocal(t, res) {
	const zip = archiver('zip', { zlib: { level: 6 } });
	const enviado = new Promise((ok, falha) => {
		res.on('finish', ok);
		zip.on('error', falha);
	});
	zip.on('warning', (e) => console.warn('[Backup de banco] Aviso ao compactar:', e.message));
	cabecalhosZip(res, t.arquivo);
	zip.pipe(res);
	try {
		for (const item of t.bancos) {
			if (item.situacao === 'inexistente' || item.situacao === 'ignorado') continue;
			if (t.cancelar) { item.situacao = 'cancelado'; continue; }
			item.situacao = 'exportando';
			t.atual = { etapa: `Exportando ${t.prefixo}_${item.banco}`, banco: item.banco };
			await exportarBanco(t, { programa: t.programa, servidor: t.conexao, banco: `${t.prefixo}_${item.banco}`, nomeArquivo: `${t.prefixo}_${item.banco}.sql`, zip, item });
			if (item.situacao === 'erro') throw new ErroBackup(`O backup não foi concluído: ${t.prefixo}_${item.banco} (${item.erro})`, 500);
		}
		if (t.cancelar) throw new ErroBackup('Backup cancelado.', 499);
		t.atual = { etapa: 'Compactando' };
		await zip.finalize();
		await enviado;
	} catch (erro) {
		zip.abort();
		throw erro;
	} finally {
		t.tamanho = zip.pointer();
	}
	if (t.cancelar) throw new ErroBackup('Backup cancelado.', 499);
}

/** Servidor próprio: repassa o download da API do cliente e copia o andamento dela para a situação. */
async function enviarRemoto(t, res) {
	const { api, chave, codigo } = t.remoto;
	const controle = new AbortController();
	t.abortarRemoto = () => controle.abort();
	let resposta;
	try {
		resposta = await fetch(`${api}atualizar_banco/backup/download/${codigo}`, { headers: { 'ngrok-skip-browser-warning': '1' }, signal: controle.signal });
	} catch (erro) {
		throw new ErroBackup(t.cancelar ? 'Backup cancelado.' : `A API do cliente (${api}) não respondeu: ${erro.message}`, t.cancelar ? 499 : 502);
	}
	if (!resposta.ok) {
		const corpo = await resposta.text().catch(() => '');
		const mensagem = (corpo.match(/"backupErro":"([^"]+)"/) || corpo.match(/"message":"([^"]+)"/) || [])[1];
		throw new ErroBackup(`API do cliente: ${mensagem || `erro ${resposta.status}`}`, 502);
	}
	let ativo = true;
	const copiar = async () => {
		try {
			const s = await atualizacao.chamarApiCliente(api, '/backup', { chave });
			if (Array.isArray(s.bancos)) t.bancos = s.bancos;
			if (s.atual) t.atual = s.atual;
			if (s.erro) t.erroRemoto = s.erro;
		} catch (e) { /* a próxima consulta tenta de novo */ }
	};
	const acompanhar = (async () => { while (ativo) { await esperar(ESPERA_REMOTA_MS); if (ativo) await copiar(); } })();
	cabecalhosZip(res, t.arquivo);
	try {
		await new Promise((ok, falha) => {
			resposta.body.on('data', (pedaco) => { t.tamanho += pedaco.length; });
			resposta.body.on('error', falha);
			resposta.body.on('end', ok);
			res.on('close', () => { if (!res.writableFinished) falha(new ErroBackup('Download interrompido.', 499)); });
			resposta.body.pipe(res);
		});
	} catch (erro) {
		ativo = false;
		await copiar();
		throw new ErroBackup(t.erroRemoto || (t.cancelar ? 'Backup cancelado.' : erro.message), t.cancelar || erro.status === 499 ? 499 : 502);
	}
	ativo = false;
	await acompanhar.catch(() => {});
	await copiar();
	if (t.erroRemoto) throw new ErroBackup(t.erroRemoto, 502);
}

/* ---------- situação, início, download e cancelamento ---------- */

const expirado = (t) => t.situacao === 'aguardando' && Date.now() > t.codigoExpira;

/** Situação para a tela (sem senhas, código de download nem a chave da API do cliente). */
function situacao() {
	if (!tarefa) return { situacao: 'nenhuma' };
	const t = tarefa;
	if (expirado(t)) { t.situacao = 'expirado'; t.codigo = null; t.credenciais = null; }
	return {
		situacao: t.situacao, id: t.id, usuario: t.usuario, cnpj: t.cnpj, nome: t.nome, prefixo: t.prefixo, servidor: t.servidor,
		externo: t.externo, criado: t.criado, inicio: t.inicio || null, fim: t.fim || null, cancelar: !!t.cancelar,
		atual: t.situacao === 'executando' ? t.atual : null, arquivo: t.arquivo, tamanho: t.tamanho || 0,
		bancos: t.bancos.map((b) => ({ banco: b.banco, situacao: b.situacao, bytes: b.bytes || 0, aviso: b.aviso || '', erro: b.erro || '' })),
		erro: t.erro || '',
	};
}

/**
 * Prepara o backup de uma empresa: confere o e-mail e a senha do Acesso restrito na Xkey, exige a empresa na lista dele,
 * localiza o banco, confere o mysqldump e os bancos que existem (no servidor próprio, a API do cliente faz essa parte) e
 * devolve { situacao, codigo } — o código de download, de uso único, vale 2 minutos. 409 com outro backup em andamento
 * ou esperando o download. `remoto`: chamada da API central na API do cliente (faz pelo IP). `xlog: false`: sem o
 * banco _xlog.
 */
async function iniciar({ email, senha, cnpj, remoto = false, xlog = true }) {
	situacao(); // vence o código esquecido
	if (tarefa && (tarefa.situacao === 'executando' || tarefa.situacao === 'aguardando')) {
		throw new ErroBackup(`Já existe um backup em andamento (${tarefa.nome}), iniciado por ${tarefa.usuario}.`, 409);
	}
	const alvo = empresasXkey.normalizarCnpj(cnpj);
	const lista = await acessoRestrito.listarEmpresas(email, senha);
	const empresa = lista.find((e) => empresasXkey.normalizarCnpj(e.cnpj) === alvo);
	if (!empresa) throw new ErroBackup('A empresa escolhida não está habilitada no SaxWeb na Xkey para o seu acesso.', 422);
	const banco = await atualizacao.bancoDaEmpresa(alvo, remoto);
	if (!empresasXkey.prefixoValido(banco.prefixo)) throw new ErroBackup(`Prefixo de banco inválido no cadastro da Xkey: ${banco.prefixo || '(vazio)'}`, 422);

	const t = {
		id: crypto.randomUUID(), situacao: 'aguardando', usuario: email, cnpj: alvo, nome: empresa.nome || alvo, prefixo: banco.prefixo,
		servidor: banco.servidor ? banco.servidor.host : '', externo: !!banco.api, criado: agora(), inicio: null, fim: null, cancelar: false,
		atual: null, bancos: BANCOS.map((b) => ({ banco: b, situacao: 'aguardando', bytes: 0 })), arquivo: '', tamanho: 0, erro: '',
		codigo: crypto.randomBytes(24).toString('hex'), codigoExpira: Date.now() + VALIDADE_CODIGO_MS,
		conexao: banco.servidor, programa: null, remoto: null, filho: null,
	};
	if (banco.api) {
		const r = await atualizacao.chamarApiCliente(banco.api, '/backup/iniciar', { corpo: { email, senha, cnpj: alvo, remoto: true, xlog } });
		if (!r.chave || !r.codigo) throw new ErroBackup(`A API do cliente (${banco.api}) não tem esta versão do backup (sem o código de download).`, 502);
		t.remoto = { api: banco.api, chave: r.chave, codigo: r.codigo };
		if (Array.isArray(r.bancos)) t.bancos = r.bancos;
		if (r.prefixo) t.prefixo = r.prefixo;
		if (r.servidor) t.servidor = r.servidor;
	} else {
		t.programa = await localizarMysqldump();
		const existentes = await bancosExistentes(banco.servidor, banco.prefixo);
		if (!existentes.size) throw new ErroBackup(`Nenhum banco com o prefixo ${banco.prefixo} foi encontrado em ${banco.servidor.host}.`, 422);
		t.bancos.forEach((b) => {
			if (!existentes.has(b.banco)) b.situacao = 'inexistente';
			else if (b.banco === 'xlog' && !xlog) b.situacao = 'ignorado';
		});
		if (!t.bancos.some((b) => b.situacao === 'aguardando')) {
			throw new ErroBackup(`O prefixo ${banco.prefixo} só tem o banco _xlog em ${banco.servidor.host}: marque "Incluir o banco _xlog" para fazer o backup.`, 422);
		}
	}
	tarefa = t;
	return { situacao: situacao(), codigo: t.codigo };
}

/**
 * GET /atualizar_banco/backup/download/<código>: o backup indo direto para a resposta. Erro antes do envio vira exceção
 * (o controller responde); depois do início, a falha interrompe a conexão (o navegador mostra o download como falho).
 */
async function baixar(codigo, res) {
	const t = tarefa;
	const valido = t && t.situacao === 'aguardando' && !expirado(t) && typeof codigo === 'string' && codigo.length === t.codigo.length
		&& crypto.timingSafeEqual(Buffer.from(codigo), Buffer.from(t.codigo));
	if (!valido) throw new ErroBackup('Este link de download não vale mais (é de uso único e vale 2 minutos). Escolha a empresa de novo.', 410);
	t.codigo = null;
	t.situacao = 'executando';
	t.inicio = agora();
	t.arquivo = nomeZip(t.prefixo, t.inicio);
	// Fechar o download no navegador cancela o backup
	res.on('close', () => {
		if (res.writableFinished || t.situacao !== 'executando') return;
		t.cancelar = true;
		if (t.filho) t.filho.kill();
		if (t.abortarRemoto) t.abortarRemoto();
	});
	try {
		if (t.remoto) await enviarRemoto(t, res);
		else await enviarLocal(t, res);
		t.situacao = 'concluido';
		t.fim = agora();
		t.atual = null;
		console.log(`[Backup de banco] ${t.prefixo} (${t.nome}) enviado para ${t.usuario}: ${t.arquivo}, ${t.tamanho} bytes`);
	} catch (erro) {
		const cancelado = erro.status === 499 || t.cancelar;
		t.situacao = cancelado ? 'cancelado' : 'erro';
		t.erro = cancelado ? '' : erro.message;
		t.fim = agora();
		t.atual = null;
		if (!cancelado) console.error(`[Backup de banco] ${t.prefixo} (${t.nome}):`, erro.message);
		if (!res.destroyed) res.destroy(cancelado ? undefined : erro);
	} finally {
		t.filho = null;
		t.abortarRemoto = null;
	}
}

/** Cancela o backup em andamento (o mysqldump é encerrado e o download interrompido) ou o que espera o download. */
function cancelar() {
	situacao();
	if (!tarefa || (tarefa.situacao !== 'executando' && tarefa.situacao !== 'aguardando')) throw new ErroBackup('Não há backup em andamento.', 409);
	if (tarefa.situacao === 'aguardando') {
		tarefa.situacao = 'cancelado';
		tarefa.codigo = null;
		tarefa.fim = agora();
		if (tarefa.remoto) atualizacao.chamarApiCliente(tarefa.remoto.api, '/backup/cancelar', { corpo: {}, chave: tarefa.remoto.chave }).catch(() => {});
		return situacao();
	}
	tarefa.cancelar = true;
	if (tarefa.filho) tarefa.filho.kill();
	if (tarefa.abortarRemoto) tarefa.abortarRemoto();
	return situacao();
}

module.exports = {
	ErroBackup, iniciar, baixar, cancelar, situacao, BANCOS,
	_teste: {
		limpar: () => { tarefa = null; mysqldump = null; },
		esperaRemota: (ms) => { ESPERA_REMOTA_MS = ms; },
		validadeCodigo: (ms) => { VALIDADE_CODIGO_MS = ms; },
		tarefa: () => tarefa,
		resumoErro, candidatosMysqldump,
	},
};
