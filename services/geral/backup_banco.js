const fs = require('fs');
const os = require('os');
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
 * banco de dados"): a opção 2 do Utilitário.bat da equipe (mysqldump de cada banco da empresa, compactado), uma empresa
 * por vez para cada usuário.
 *
 * - Empresa: só uma da lista do Acesso restrito da Xkey (e-mail e senha de quem pede); prefixo e IP pela consulta de
 *   sempre (atualizar_banco.bancoDaEmpresa), com DB_LOCAL_HOST em desenvolvimento.
 * - Gerado no servidor, baixado e apagado: iniciar() confere tudo (acesso, empresa, mysqldump, bancos existentes),
 *   começa o mysqldump em segundo plano num .zip na pasta temporária do sistema (os.tmpdir(), que existe no Windows e no
 *   Linux: <pasta>/saxweb_backup_banco/bkp_<id>.zip; BACKUP_PASTA troca a pasta) e devolve o código de download de quem
 *   pediu. Com o arquivo pronto, o navegador abre GET /atualizar_banco/backup/download/<código>; quando o envio termina,
 *   o arquivo é apagado. Download interrompido pode ser repetido enquanto o arquivo está disponível (30 minutos depois
 *   de pronto); vencido, cancelado ou com erro, o arquivo também é apagado. Arquivos esquecidos na pasta (API
 *   reiniciada no meio) são apagados depois de 6 horas, no próximo backup.
 * - Bancos: os do Utilitário que existirem no servidor (<prefixo>_financeiro, _pedagogico, _principal, _producao,
 *   _publico, _sped_efd, _xlog e _shopping); o que não existe fica de fora sem erro. O _xlog (log do sistema, às vezes
 *   enorme e raramente usado) só entra se quem pede marcar (`xlog: false` deixa de fora, situação "ignorado").
 * - mysqldump: MYSQLDUMP_CAMINHO, se informado; senão o do PATH ou o primeiro encontrado nas instalações comuns (WAMP,
 *   XAMPP, MySQL e MariaDB no Windows; /usr/bin, /usr/local no Linux). Opções: --force como o Utilitário, mais
 *   --single-transaction (cópia coerente sem travar as tabelas InnoDB), --routines, --triggers e --hex-blob (fotos e
 *   anexos em hexadecimal: o .sql não se corrompe ao ser aberto ou transferido como texto); a senha vai pela variável
 *   MYSQL_PWD do processo (nunca na linha de comando). Com o mysqldump 8 e o servidor 5.6, --column-statistics=0.
 * - Arquivo: .zip (ZIP64 para bancos grandes) com um <prefixo>_<banco>.sql por banco, como o rar do Utilitário. Banco
 *   que o mysqldump não exportou (nada gravado) ou falha no meio encerram o backup com erro (o arquivo é apagado).
 *   Saída com aviso (ex.: view quebrada, que o --force pula) entra com o aviso na tela.
 * - Um backup por banco: enquanto um usuário faz o backup de um banco (gerando, esperando o download ou baixando),
 *   outro que pedir o mesmo banco recebe 409 com quem está fazendo (`ocupado`); a situação lista os backups dos outros
 *   usuários (`outros`) para a tela avisar antes. Bancos diferentes podem ter backup ao mesmo tempo; cada usuário, um
 *   por vez. Só quem pediu acompanha o andamento, baixa e cancela.
 * - Servidor próprio (url_node): o IP é da rede interna do cliente; a API do cliente gera o arquivo no servidor dela
 *   (POST <url_node>/atualizar_banco/backup/iniciar { remoto: true }), esta API acompanha pelo GET com a chave dela e
 *   repassa o download dela (que apaga o arquivo lá ao terminar). A API do cliente precisa desta versão.
 */

const BANCOS = ['financeiro', 'pedagogico', 'principal', 'producao', 'publico', 'sped_efd', 'xlog', 'shopping'];
/** Gerando, esperando o download ou baixando: ocupa o banco e a vez do usuário. */
const ATIVAS = ['gerando', 'pronto', 'baixando'];
const ABANDONADO_MS = 6 * 60 * 60 * 1000;
const MANTER_ENCERRADOS_MS = 12 * 60 * 60 * 1000;
const FALHAS_REMOTAS_MAX = 20;
let VALIDADE_DOWNLOAD_MS = 30 * 60 * 1000;
let ESPERA_REMOTA_MS = 3000;
let ESPERA_APAGAR_MS = 500;

const tarefas = new Map(); // id -> tarefa
let mysqldump = null; // Promise<{ caminho, extras }>

const agora = () => new Date().toISOString();
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
const ativa = (t) => ATIVAS.includes(t.situacao);
const mesmoUsuario = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const horaLocal = (quando) => new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

/** Pasta dos arquivos de backup no servidor da API: a temporária do sistema (Windows e Linux), ou BACKUP_PASTA. */
const pastaBackup = () => process.env.BACKUP_PASTA || path.join(os.tmpdir(), 'saxweb_backup_banco');
const ARQUIVO_BACKUP = /^bkp_[0-9a-f-]{36}\.zip$/;

class ErroBackup extends Error {
	constructor(mensagem, status, dados = null, definitivo = false) {
		super(mensagem);
		this.status = status;
		this.dados = dados;
		this.definitivo = definitivo;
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
				? `O mysqldump não foi encontrado em ${process.env.MYSQLDUMP_CAMINHO} (MYSQLDUMP_CAMINHO). Fale com o suporte da MaestriaTech.`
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

/* ---------- arquivo no servidor ---------- */

/** Apaga o arquivo do backup (no Windows, um arquivo recém-fechado pode ficar preso alguns instantes: tenta de novo). */
async function apagarArquivo(t) {
	const caminho = t.caminho;
	t.caminho = null;
	if (!caminho) return;
	for (let tentativa = 1; ; tentativa += 1) {
		try {
			await fs.promises.unlink(caminho);
			return;
		} catch (e) {
			if (e.code === 'ENOENT') return;
			if (tentativa >= 5 || !['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) {
				console.error(`[Backup de banco] Não foi possível apagar ${caminho}:`, e.message);
				return;
			}
			await esperar(ESPERA_APAGAR_MS * tentativa);
		}
	}
}

/** Apaga da pasta os backups esquecidos (API reiniciada no meio): só os arquivos bkp_<id>.zip parados há 6 horas. */
async function limparAbandonados() {
	const pasta = pastaBackup();
	let nomes;
	try {
		nomes = await fs.promises.readdir(pasta);
	} catch (e) {
		return;
	}
	const emUso = new Set([...tarefas.values()].map((t) => t.caminho && path.basename(t.caminho)).filter(Boolean));
	for (const nome of nomes) {
		if (!ARQUIVO_BACKUP.test(nome) || emUso.has(nome)) continue;
		const caminho = path.join(pasta, nome);
		try {
			const info = await fs.promises.stat(caminho);
			if (Date.now() - info.mtimeMs > ABANDONADO_MS) {
				await fs.promises.unlink(caminho);
				console.log(`[Backup de banco] Arquivo esquecido apagado: ${caminho}`);
			}
		} catch (e) { /* outro processo apagou ou está usando */ }
	}
}

/** mysqldump de cada banco direto no .zip gravado em t.caminho. Falha ou cancelamento: arquivo fechado (o chamador apaga). */
async function compactar(t) {
	const arquivo = fs.createWriteStream(t.caminho);
	const zip = archiver('zip', { zlib: { level: 6 } });
	let rejeitar;
	const falha = new Promise((_ok, r) => { rejeitar = r; });
	falha.catch(() => {});
	arquivo.on('error', (e) => rejeitar(new ErroBackup(`Não foi possível gravar o backup em ${pastaBackup()}: ${e.message}`, 507)));
	zip.on('error', (e) => rejeitar(new ErroBackup(`Erro ao compactar o backup: ${e.message}`, 500)));
	zip.on('warning', (e) => console.warn('[Backup de banco] Aviso ao compactar:', e.message));
	const gravado = new Promise((ok) => arquivo.on('close', ok));
	zip.pipe(arquivo);
	try {
		for (const item of t.bancos) {
			if (item.situacao === 'inexistente' || item.situacao === 'ignorado') continue;
			if (t.cancelar) { item.situacao = 'cancelado'; continue; }
			item.situacao = 'exportando';
			t.atual = { etapa: `Exportando ${t.prefixo}_${item.banco}`, banco: item.banco };
			await Promise.race([
				exportarBanco(t, { programa: t.programa, servidor: t.conexao, banco: `${t.prefixo}_${item.banco}`, nomeArquivo: `${t.prefixo}_${item.banco}.sql`, zip, item }),
				falha,
			]);
			if (item.situacao === 'erro') throw new ErroBackup(`O backup não foi concluído: ${t.prefixo}_${item.banco} (${item.erro})`, 500);
		}
		if (t.cancelar) throw new ErroBackup('Backup cancelado.', 499);
		t.atual = { etapa: 'Compactando' };
		await Promise.race([zip.finalize(), falha]);
		await Promise.race([gravado, falha]);
	} catch (erro) {
		if (t.filho) t.filho.kill();
		zip.abort();
		arquivo.destroy();
		await new Promise((ok) => (arquivo.closed ? ok() : arquivo.once('close', ok)));
		throw erro;
	}
}

/* ---------- etapas da tarefa ---------- */

function agendarExpiracao(t, ms = t.expira - Date.now()) {
	clearTimeout(t.timer);
	t.timer = setTimeout(() => expirar(t), Math.max(0, ms));
	if (t.timer.unref) t.timer.unref();
}

/** Arquivo pronto, esperando o download de quem pediu (30 minutos). */
function ficarPronto(t) {
	t.situacao = 'pronto';
	t.fim = agora();
	t.pronto = t.fim;
	t.atual = null;
	t.expira = Date.now() + VALIDADE_DOWNLOAD_MS;
	agendarExpiracao(t);
}

/** Ninguém baixou a tempo: o arquivo é apagado. Durante um download, espera ele acabar. */
function expirar(t) {
	if (t.situacao === 'baixando') { agendarExpiracao(t, 60 * 1000); return; }
	if (t.situacao !== 'pronto') return;
	t.situacao = 'expirado';
	t.codigo = null;
	console.log(`[Backup de banco] ${t.prefixo} (${t.nome}) de ${t.usuario} não foi baixado a tempo: arquivo apagado`);
	apagarArquivo(t);
}

/** Encerra com erro ou cancelado (499); o arquivo é apagado por quem chama. */
function encerrar(t, erro) {
	const cancelado = erro.status === 499 || t.cancelar;
	clearTimeout(t.timer);
	t.situacao = cancelado ? 'cancelado' : 'erro';
	t.erro = cancelado ? '' : erro.message;
	t.fim = agora();
	t.atual = null;
	t.codigo = null;
	if (!cancelado) console.error(`[Backup de banco] ${t.prefixo} (${t.nome}):`, erro.message);
}

/** Backup pelo IP, nesta API, gravado na pasta do servidor. */
async function gerarLocal(t) {
	t.inicio = agora();
	t.arquivo = nomeZip(t.prefixo, t.inicio);
	try {
		await fs.promises.mkdir(pastaBackup(), { recursive: true });
		t.caminho = path.join(pastaBackup(), `bkp_${t.id}.zip`);
		await compactar(t);
		t.tamanho = (await fs.promises.stat(t.caminho)).size;
		if (t.cancelar) throw new ErroBackup('Backup cancelado.', 499);
		ficarPronto(t);
		console.log(`[Backup de banco] ${t.prefixo} (${t.nome}) pronto para ${t.usuario}: ${t.arquivo}, ${t.tamanho} bytes em ${t.caminho}`);
	} catch (erro) {
		encerrar(t, erro);
		await apagarArquivo(t);
	} finally {
		t.filho = null;
	}
}

/** Servidor próprio: copia para cá o andamento do backup na API do cliente, até ficar pronto (ou falhar). */
function copiarRemota(t, s) {
	if (Array.isArray(s.bancos)) t.bancos = s.bancos;
	t.atual = s.atual || null;
	if (s.arquivo) t.arquivo = s.arquivo;
	if (s.inicio) t.inicio = s.inicio;
	if (s.situacao === 'pronto') {
		t.tamanho = Number(s.tamanho) || 0;
		ficarPronto(t);
	} else if (['erro', 'cancelado', 'expirado'].includes(s.situacao)) {
		encerrar(t, s.situacao === 'cancelado' ? new ErroBackup('Backup cancelado.', 499) : new ErroBackup(s.erro || 'O backup não foi concluído na API do cliente.', 502));
	}
}

async function acompanharRemoto(t) {
	let falhas = 0;
	while (t.situacao === 'gerando') {
		await esperar(ESPERA_REMOTA_MS);
		if (t.situacao !== 'gerando') return;
		try {
			copiarRemota(t, await atualizacao.chamarApiCliente(t.remoto.api, '/backup', { chave: t.remoto.chave }));
			falhas = 0;
		} catch (e) {
			falhas += 1;
			if (falhas >= FALHAS_REMOTAS_MAX && t.situacao === 'gerando') {
				encerrar(t, new ErroBackup(`A API do cliente (${t.remoto.api}) parou de responder: ${e.message}`, 502));
			}
		}
	}
}

/* ---------- envio do arquivo ---------- */

/** Envia o arquivo; resolve true se o envio terminou, false se a conexão caiu (com o arquivo já fechado). */
function enviarArquivo(t, res) {
	return new Promise((ok) => {
		const leitura = fs.createReadStream(t.caminho);
		let feito = false;
		const terminar = (completo) => {
			if (feito) return;
			feito = true;
			leitura.destroy();
			if (leitura.closed) ok(completo);
			else leitura.once('close', () => ok(completo));
		};
		cabecalhosZip(res, t.arquivo);
		res.setHeader('Content-Length', String(t.tamanho));
		leitura.on('data', (pedaco) => { t.enviado += pedaco.length; });
		leitura.on('error', (e) => {
			console.error(`[Backup de banco] Erro ao ler ${t.caminho}:`, e.message);
			if (!res.destroyed) res.destroy();
			terminar(false);
		});
		res.on('finish', () => terminar(true));
		res.on('close', () => { if (!res.writableFinished) terminar(false); });
		leitura.pipe(res);
	});
}

/** Servidor próprio: repassa o download da API do cliente (que apaga o arquivo lá quando o envio termina). */
async function enviarRemoto(t, res) {
	const { api, codigo } = t.remoto;
	const controle = new AbortController();
	let resposta;
	try {
		resposta = await fetch(`${api}atualizar_banco/backup/download/${codigo}`, { headers: { 'ngrok-skip-browser-warning': '1' }, signal: controle.signal });
	} catch (erro) {
		throw new ErroBackup(`A API do cliente (${api}) não respondeu: ${erro.message}`, 502);
	}
	if (!resposta.ok) {
		const corpo = await resposta.text().catch(() => '');
		const mensagem = (corpo.match(/"backupErro":"([^"]+)"/) || corpo.match(/"message":"([^"]+)"/) || [])[1];
		throw new ErroBackup(`API do cliente: ${mensagem || `erro ${resposta.status}`}`, 502, null, resposta.status === 410);
	}
	cabecalhosZip(res, t.arquivo);
	const tamanho = resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('content-length') : null;
	if (tamanho) res.setHeader('Content-Length', tamanho);
	return new Promise((ok) => {
		let feito = false;
		const terminar = (completo) => { if (!feito) { feito = true; ok(completo); } };
		resposta.body.on('data', (pedaco) => { t.enviado += pedaco.length; });
		resposta.body.on('error', () => { if (!res.destroyed) res.destroy(); terminar(false); });
		res.on('finish', () => terminar(true));
		res.on('close', () => { if (!res.writableFinished) { controle.abort(); terminar(false); } });
		resposta.body.pipe(res);
	});
}

/* ---------- situação, início, download e cancelamento ---------- */

/** Esquece os backups encerrados há mais de 12 horas. */
function podar() {
	const limite = Date.now() - MANTER_ENCERRADOS_MS;
	for (const [id, t] of tarefas) {
		if (!ativa(t) && new Date(t.fim || t.criado).getTime() < limite) tarefas.delete(id);
	}
}

/** O que a tela mostra de um backup (sem senhas, código de download, caminho nem a chave da API do cliente). */
function vista(t) {
	return {
		situacao: t.situacao, id: t.id, usuario: t.usuario, cnpj: t.cnpj, nome: t.nome, prefixo: t.prefixo, servidor: t.servidor,
		externo: t.externo, criado: t.criado, inicio: t.inicio || null, fim: t.fim || null, pronto: t.pronto || null,
		expira: t.expira ? new Date(t.expira).toISOString() : null, baixado: t.baixado || null, cancelar: !!t.cancelar,
		atual: t.situacao === 'gerando' ? t.atual : null, arquivo: t.arquivo, tamanho: t.tamanho || 0, enviado: t.enviado || 0,
		bancos: t.bancos.map((b) => ({ banco: b.banco, situacao: b.situacao, bytes: b.bytes || 0, aviso: b.aviso || '', erro: b.erro || '' })),
		erro: t.erro || '',
	};
}

/** Backup de outro usuário que ocupa um banco (aviso da tela e do 409). */
const ocupadoPor = (t) => ({ usuario: t.usuario, cnpj: t.cnpj, nome: t.nome, prefixo: t.prefixo, situacao: t.situacao, criado: t.criado });

function mensagemOcupado(t) {
	const banco = `O backup do banco ${t.prefixo} (${t.nome})`;
	const espera = 'Aguarde terminar para fazer outro.';
	if (t.situacao === 'gerando') return `${banco} está sendo feito por ${t.usuario} desde as ${horaLocal(t.criado)}. ${espera}`;
	if (t.situacao === 'baixando') return `${banco} feito por ${t.usuario} está sendo baixado. ${espera}`;
	return `${banco} feito por ${t.usuario} está pronto, esperando o download (até as ${horaLocal(t.expira)}). ${espera}`;
}

const ativaDoUsuario = (email) => [...tarefas.values()].find((t) => ativa(t) && mesmoUsuario(t.usuario, email));

/** 409 se o usuário já tem um backup ativo ou se o banco está com o backup de outro. */
function conferirLivre(chaveBanco, email) {
	const propria = ativaDoUsuario(email);
	if (propria) {
		throw new ErroBackup(`Você já tem um backup em andamento (${propria.nome}). Espere terminar ou cancele antes de fazer outro.`, 409, { ocupado: ocupadoPor(propria) });
	}
	const outra = [...tarefas.values()].find((t) => ativa(t) && t.chaveBanco === chaveBanco);
	if (outra) throw new ErroBackup(mensagemOcupado(outra), 409, { ocupado: ocupadoPor(outra) });
}

/**
 * Situação para a tela de quem pede: o último backup dele (ou situacao "nenhuma") e, em `outros`, os backups em
 * andamento dos outros usuários (quem, qual empresa e banco).
 */
function situacao(email) {
	podar();
	const lista = [...tarefas.values()];
	const minha = lista.filter((t) => mesmoUsuario(t.usuario, email)).sort((a, b) => (a.criado < b.criado ? 1 : -1))[0];
	return { ...(minha ? vista(minha) : { situacao: 'nenhuma' }), outros: lista.filter((t) => ativa(t) && !mesmoUsuario(t.usuario, email)).map(ocupadoPor) };
}

/**
 * Começa o backup de uma empresa: confere o e-mail e a senha do Acesso restrito na Xkey, exige a empresa na lista dele,
 * localiza o banco, confere o mysqldump e os bancos que existem (no servidor próprio, a API do cliente faz essa parte),
 * começa a gerar o arquivo em segundo plano e devolve { situacao, codigo } — o código do download, só de quem pediu.
 * 409 se o banco está com o backup de outro usuário (mensagem e `ocupado` com quem) ou se quem pede já tem um.
 * `remoto`: chamada da API central na API do cliente (faz pelo IP). `xlog: false`: sem o banco _xlog.
 */
async function iniciar({ email, senha, cnpj, remoto = false, xlog = true }) {
	podar();
	conferirLivre(null, email); // já tem um backup ativo
	const alvo = empresasXkey.normalizarCnpj(cnpj);
	const lista = await acessoRestrito.listarEmpresas(email, senha);
	const empresa = lista.find((e) => empresasXkey.normalizarCnpj(e.cnpj) === alvo);
	if (!empresa) throw new ErroBackup('A empresa escolhida não está habilitada no MaestriaTech na MaestriaTech para o seu acesso.', 422);
	const banco = await atualizacao.bancoDaEmpresa(alvo, remoto);
	if (!empresasXkey.prefixoValido(banco.prefixo)) throw new ErroBackup(`Prefixo de banco inválido no cadastro da MaestriaTech: ${banco.prefixo || '(vazio)'}`, 422);
	const chaveBanco = `${banco.api || banco.servidor.host}|${banco.prefixo}`.toLowerCase();
	conferirLivre(chaveBanco, email);

	const t = {
		id: crypto.randomUUID(), situacao: 'gerando', usuario: email, cnpj: alvo, nome: empresa.nome || alvo, prefixo: banco.prefixo,
		servidor: banco.servidor ? banco.servidor.host : '', externo: !!banco.api, criado: agora(), inicio: null, fim: null, pronto: null,
		expira: null, baixado: null, cancelar: false, atual: null, bancos: BANCOS.map((b) => ({ banco: b, situacao: 'aguardando', bytes: 0 })),
		arquivo: '', tamanho: 0, enviado: 0, erro: '', codigo: crypto.randomBytes(24).toString('hex'), chaveBanco,
		conexao: banco.servidor, programa: null, remoto: null, filho: null, caminho: null, timer: null, res: null, geracao: null,
	};
	if (banco.api) {
		const r = await atualizacao.chamarApiCliente(banco.api, '/backup/iniciar', { corpo: { email, senha, cnpj: alvo, remoto: true, xlog } });
		if (!r.chave || !r.codigo || r.situacao !== 'gerando') {
			throw new ErroBackup(`A API do cliente (${banco.api}) não tem esta versão do backup (gerado no servidor e apagado depois do download): atualize a API do cliente.`, 502);
		}
		t.remoto = { api: banco.api, chave: r.chave, codigo: r.codigo };
		if (Array.isArray(r.bancos)) t.bancos = r.bancos;
		if (r.prefixo) t.prefixo = r.prefixo;
		if (r.servidor) t.servidor = r.servidor;
		if (r.arquivo) t.arquivo = r.arquivo;
		t.inicio = r.inicio || agora();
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
	// De novo: outro pedido do mesmo banco pode ter começado enquanto este conferia
	try {
		conferirLivre(chaveBanco, email);
	} catch (erro) {
		if (t.remoto) atualizacao.chamarApiCliente(t.remoto.api, '/backup/cancelar', { corpo: {}, chave: t.remoto.chave }).catch(() => {});
		throw erro;
	}
	for (const [id, antiga] of tarefas) if (mesmoUsuario(antiga.usuario, email)) tarefas.delete(id);
	tarefas.set(t.id, t);
	t.geracao = t.remoto ? acompanharRemoto(t) : gerarLocal(t);
	limparAbandonados().catch(() => {});
	return { situacao: vista(t), codigo: t.codigo };
}

/** Backup do código de download (comparação em tempo constante). */
function porCodigo(codigo) {
	if (typeof codigo !== 'string' || !codigo) return null;
	const informado = Buffer.from(codigo);
	return [...tarefas.values()].find((t) => t.codigo && t.codigo.length === codigo.length && crypto.timingSafeEqual(informado, Buffer.from(t.codigo))) || null;
}

/**
 * GET /atualizar_banco/backup/download/<código>: envia o arquivo pronto e, quando o envio termina, apaga-o do servidor.
 * Download interrompido volta a "pronto" (pode baixar de novo até vencer). Erro antes do envio vira exceção (o
 * controller responde); depois do início, a falha interrompe a conexão.
 */
async function baixar(codigo, res) {
	const t = porCodigo(codigo);
	if (!t || !ativa(t)) {
		throw new ErroBackup('Este link de download não vale mais: o arquivo já foi baixado (e apagado do servidor), venceu ou o backup foi cancelado. Faça o backup de novo.', 410);
	}
	if (t.situacao === 'gerando') throw new ErroBackup('O backup ainda está sendo gerado: o download começa quando ficar pronto.', 409);
	if (t.situacao === 'baixando') throw new ErroBackup('Este backup já está sendo baixado. Acompanhe nos downloads do navegador.', 409);
	if (!t.remoto) {
		try {
			await fs.promises.access(t.caminho || '');
		} catch (e) {
			encerrar(t, new ErroBackup('O arquivo do backup não está mais no servidor (a API foi reiniciada ou o arquivo foi apagado). Faça o backup de novo.', 410));
			throw new ErroBackup(t.erro, 410);
		}
	}
	t.situacao = 'baixando';
	t.enviado = 0;
	t.res = res;
	let completo = false;
	try {
		completo = t.remoto ? await enviarRemoto(t, res) : await enviarArquivo(t, res);
	} catch (erro) {
		t.res = null;
		if (erro.definitivo) {
			encerrar(t, erro);
			await apagarArquivo(t);
		} else {
			t.situacao = 'pronto';
		}
		if (!res.headersSent) throw erro;
		if (!res.destroyed) res.destroy();
		return;
	}
	t.res = null;
	if (completo && !t.cancelar) {
		clearTimeout(t.timer);
		t.situacao = 'concluido';
		t.baixado = agora();
		t.codigo = null;
		await apagarArquivo(t);
		console.log(`[Backup de banco] ${t.prefixo} (${t.nome}) baixado por ${t.usuario}: ${t.arquivo}, ${t.enviado} bytes; arquivo apagado do servidor`);
	} else if (t.cancelar) {
		encerrar(t, new ErroBackup('Backup cancelado.', 499));
		await apagarArquivo(t);
	} else {
		t.situacao = 'pronto'; // pode baixar de novo
		if (Date.now() >= t.expira) expirar(t);
	}
}

/**
 * Cancela o backup ativo de quem pede: gerando, o mysqldump é encerrado; pronto, o arquivo é apagado; baixando, o
 * download é interrompido e o arquivo apagado. 409 sem backup dele em andamento.
 */
function cancelar(email) {
	const t = ativaDoUsuario(email);
	if (!t) throw new ErroBackup('Não há backup seu em andamento.', 409);
	t.cancelar = true;
	if (t.remoto) atualizacao.chamarApiCliente(t.remoto.api, '/backup/cancelar', { corpo: {}, chave: t.remoto.chave }).catch(() => {});
	if (t.situacao === 'gerando') {
		if (t.filho) t.filho.kill();
		if (t.remoto) encerrar(t, new ErroBackup('Backup cancelado.', 499));
	} else if (t.situacao === 'pronto') {
		encerrar(t, new ErroBackup('Backup cancelado.', 499));
		apagarArquivo(t);
	} else if (t.res && !t.res.destroyed) {
		t.res.destroy();
	}
	return vista(t);
}

module.exports = {
	ErroBackup, iniciar, baixar, cancelar, situacao, pastaBackup, BANCOS,
	_teste: {
		limpar: () => { tarefas.forEach((t) => clearTimeout(t.timer)); tarefas.clear(); mysqldump = null; },
		esperaRemota: (ms) => { ESPERA_REMOTA_MS = ms; },
		esperaApagar: (ms) => { ESPERA_APAGAR_MS = ms; },
		validadeDownload: (ms) => { VALIDADE_DOWNLOAD_MS = ms; },
		tarefas: () => [...tarefas.values()],
		/** Espera a geração em segundo plano de todos os backups. */
		aguardar: () => Promise.all([...tarefas.values()].map((t) => t.geracao)),
		resumoErro, candidatosMysqldump, limparAbandonados,
	},
};
