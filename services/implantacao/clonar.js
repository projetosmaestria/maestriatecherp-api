const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Transform } = require('stream');
const { StringDecoder } = require('string_decoder');
const zlib = require('zlib');
const servidores = require('./servidor');

const { ErroImplantacao, BANCOS } = servidores;

/*
 * Clona a base modelo para o prefixo do cliente novo: a estrutura (mysqldump --no-data) e os catálogos de
 * implantacao/catalogos.txt (mysqldump --no-create-info), cada um enviado direto ao mysql do servidor de destino.
 * Funciona com a modelo e o destino em servidores diferentes. A senha vai só em MYSQL_PWD do processo filho.
 * Mesma lógica do implantacao/criar_modelo.sh.
 */

const ARQUIVO_CATALOGOS = path.join(__dirname, '..', '..', 'implantacao', 'catalogos.txt');
// Objetos de manutenção da origem que não fazem parte da estrutura (bkp_*, temp000, *_old, nomes com ponto)
const FILTRO_FORA = "(table_name LIKE 'bkp\\_%' OR table_name LIKE '%.%' OR table_name LIKE '%\\_old' OR table_name LIKE '%-old' OR table_name REGEXP '^temp[0-9]+$')";

/** Catálogos: [{ banco, tabela }] de implantacao/catalogos.txt. */
function lerCatalogos(arquivo = ARQUIVO_CATALOGOS) {
	return fs.readFileSync(arquivo, 'utf8').split(/\r?\n/).map((l) => l.trim())
		.filter((l) => l && !l.startsWith('#'))
		.map((l) => {
			const [banco, tabela] = l.split(/\s+/)[0].split(':');
			if (!BANCOS.includes(banco) || !/^[A-Za-z0-9_]+$/.test(tabela || '')) throw new ErroImplantacao(`Linha inválida em catalogos.txt: ${l}`, 500);
			return { banco, tabela };
		});
}

/**
 * Troca o prefixo da origem pelo do destino, zera o AUTO_INCREMENT e tira o DEFINER, linha a linha (o objeto passa a ser
 * do usuário que importa). Os nomes de banco aparecem entre crases ou depois de um separador.
 */
function trocarPrefixo(linha, origem, destino) {
	const bancos = BANCOS.join('|');
	// Só o nome de banco (prefixo + um dos bancos da implantação): uma tabela ou coluna chamada modelo_veic não é trocada
	return linha
		.replace(new RegExp(`(^|[^a-zA-Z0-9_])${origem}_(${bancos})(?![a-zA-Z0-9_])`, 'g'), `$1${destino}_$2`)
		.replace(/ AUTO_INCREMENT=\d+/g, '')
		// O MySQL 5.6 ignorava ROW_FORMAT=FIXED em tabela InnoDB; o 8.0 recusa (erro 1031 "doesn't have this option").
		// ROW_FORMAT=COMPACT explícito estoura o limite de linha no 8.0 em tabela com muitas colunas largas (erro 1118, ex.: param_nfe):
		// sem ele cada servidor usa o formato padrão dele (COMPACT no 5.6, DYNAMIC no 8.0), que serve nos dois.
		.replace(/ ROW_FORMAT=(FIXED|COMPACT)/g, '')
		// O dump das rotinas e gatilhos define sql_mode com NO_AUTO_CREATE_USER, que o MySQL 8.0 removeu (erro 1231)
		.replace(/,NO_AUTO_CREATE_USER|NO_AUTO_CREATE_USER,?/g, '')
		.replace(/DEFINER=`[^`]*`@`[^`]*`/g, '');
}

/** Stream que aplica `funcao` em cada linha (sem partir caractere acentuado entre dois blocos). */
function porLinha(funcao) {
	const decoder = new StringDecoder('utf8');
	let resto = '';
	return new Transform({
		transform(bloco, _enc, cb) {
			const linhas = (resto + decoder.write(bloco)).split('\n');
			resto = linhas.pop();
			cb(null, linhas.map((l) => `${funcao(l)}\n`).join(''));
		},
		flush(cb) {
			cb(null, resto ? funcao(resto + decoder.end()) : decoder.end());
		},
	});
}

const semAvisoDeSenha = (texto) => String(texto || '').split(/\r?\n/).map((l) => l.trim())
	.filter((l) => l && !/using a password on the command line/i.test(l)).slice(-6).join(' | ');

/**
 * Roda `dump` (mysqldump) e manda a saída para `cliente` (mysql do destino), passando por `transformar`.
 * Resolve quando os dois terminam; rejeita com o erro do que falhou.
 */
function canalizar({ programas, origem, destino, args, banco, transformar = null, antes = '' }) {
	return new Promise((ok, falha) => {
		const dump = spawn(programas.dump, ['-h', origem.host, '-P', String(origem.port), '-u', origem.user, '--default-character-set=utf8', ...args],
			{ env: { ...process.env, MYSQL_PWD: origem.password }, windowsHide: true });
		const cliente = spawn(programas.cliente, ['-h', destino.host, '-P', String(destino.port), '-u', destino.user, '--default-character-set=utf8', banco],
			{ env: { ...process.env, MYSQL_PWD: destino.password }, windowsHide: true });
		let erroDump = '';
		let erroCliente = '';
		let encerrados = 0;
		let codigos = [0, 0];
		const fim = () => {
			if (++encerrados < 2) return;
			if (codigos[1] !== 0) falha(new ErroImplantacao(`Falha ao gravar em ${banco}: ${semAvisoDeSenha(erroCliente) || `mysql terminou com o código ${codigos[1]}`}`, 500));
			else if (codigos[0] !== 0) falha(new ErroImplantacao(`Falha ao ler a base modelo: ${semAvisoDeSenha(erroDump) || `mysqldump terminou com o código ${codigos[0]}`}`, 500));
			else ok();
		};
		dump.stderr.on('data', (d) => { erroDump += d; });
		cliente.stderr.on('data', (d) => { erroCliente += d; });
		cliente.stdout.resume();
		dump.on('error', (e) => { falha(new ErroImplantacao(`Não foi possível executar o mysqldump: ${e.message}`, 503)); cliente.kill(); });
		cliente.on('error', (e) => { falha(new ErroImplantacao(`Não foi possível executar o mysql: ${e.message}`, 503)); dump.kill(); });
		dump.on('close', (c) => { codigos[0] = c; fim(); });
		cliente.on('close', (c) => { codigos[1] = c; fim(); });
		// O mysql encerra no primeiro erro e fecha a entrada: o EPIPE do dump não é o erro de verdade
		cliente.stdin.on('error', () => {});
		dump.stdout.on('error', () => {});
		if (antes) cliente.stdin.write(antes);
		(transformar ? dump.stdout.pipe(porLinha(transformar)) : dump.stdout).pipe(cliente.stdin);
	});
}

/**
 * Manda um arquivo do pacote da modelo (.sql ou .sql.gz, ver pacote.js) para o mysql do destino, passando por `transformar`.
 * É o caminho que dispensa a base modelo no servidor: serve num MySQL vazio.
 */
function canalizarArquivo({ programas, destino, banco, arquivo, transformar = null, antes = '' }) {
	return new Promise((ok, falha) => {
		const cliente = spawn(programas.cliente, ['-h', destino.host, '-P', String(destino.port), '-u', destino.user, '--default-character-set=utf8', banco],
			{ env: { ...process.env, MYSQL_PWD: destino.password }, windowsHide: true });
		let erroCliente = '';
		let encerrado = false;
		const quebrar = (erro) => {
			if (encerrado) return;
			encerrado = true;
			cliente.kill();
			falha(erro);
		};
		cliente.stderr.on('data', (d) => { erroCliente += d; });
		cliente.stdout.resume();
		cliente.on('error', (e) => quebrar(new ErroImplantacao(`Não foi possível executar o mysql: ${e.message}`, 503)));
		cliente.on('close', (codigo) => {
			if (encerrado) return;
			encerrado = true;
			if (codigo !== 0) falha(new ErroImplantacao(`Falha ao gravar em ${banco}: ${semAvisoDeSenha(erroCliente) || `mysql terminou com o código ${codigo}`}`, 500));
			else ok();
		});
		// O mysql encerra no primeiro erro e fecha a entrada: o EPIPE da leitura não é o erro de verdade
		cliente.stdin.on('error', () => {});
		const erroArquivo = (e) => quebrar(new ErroImplantacao(`Não foi possível ler ${path.basename(arquivo)} do pacote da base modelo: ${e.message}`, 503));
		let fluxo = fs.createReadStream(arquivo);
		fluxo.on('error', erroArquivo);
		if (/\.gz$/i.test(arquivo)) {
			const descompactar = zlib.createGunzip();
			descompactar.on('error', erroArquivo);
			fluxo = fluxo.pipe(descompactar);
		}
		if (transformar) fluxo = fluxo.pipe(porLinha(transformar));
		if (antes) cliente.stdin.write(antes);
		fluxo.pipe(cliente.stdin);
	});
}

/** CREATE DATABASE de cada banco do prefixo. Devolve os criados (para o rollback). */
async function criarBancos(servidor, prefixo, criados) {
	const conexao = await servidores.conectar(servidor);
	try {
		for (const b of BANCOS) {
			await conexao.query(`CREATE DATABASE \`${prefixo}_${b}\` DEFAULT CHARACTER SET latin1`);
			criados.push(`${prefixo}_${b}`);
		}
	} finally {
		await conexao.end().catch(() => {});
	}
}

/** Apaga só os bancos que esta implantação criou (nunca um que já existia). */
async function apagarCriados(servidor, criados) {
	if (!criados.length) return [];
	const apagados = [];
	const conexao = await servidores.conectar(servidor);
	try {
		await conexao.query('SET FOREIGN_KEY_CHECKS=0');
		for (const banco of criados) {
			try {
				await conexao.query(`DROP DATABASE IF EXISTS \`${banco}\``);
				apagados.push(banco);
			} catch (e) {
				console.error(`[Implantação] Não foi possível apagar ${banco}: ${e.message}`);
			}
		}
	} finally {
		await conexao.end().catch(() => {});
	}
	return apagados;
}

/** Argumentos --ignore-table para os objetos de manutenção do banco de origem. */
async function ignorados(origem, prefixoOrigem, banco) {
	const conexao = await servidores.conectar(origem);
	try {
		const [linhas] = await conexao.query(
			`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = ? AND ${FILTRO_FORA}`, [`${prefixoOrigem}_${banco}`]);
		return linhas.map((l) => `--ignore-table=${prefixoOrigem}_${banco}.${l.t}`);
	} finally {
		await conexao.end().catch(() => {});
	}
}

/**
 * Estrutura de todos os bancos. Duas passadas: a segunda refaz os bancos cuja importação citou um objeto de outro banco
 * ainda não criado (views entre bancos). Com `pacote` (pacote.js) lê os arquivos dele; sem, o mysqldump da base modelo viva.
 */
async function clonarEstrutura({ origem, destino, prefixoOrigem, prefixoDestino, pacote = null, aoAvancar = () => {} }) {
	const programas = await servidores.localizarProgramas();
	const importar = async (banco) => {
		if (pacote) {
			await canalizarArquivo({
				programas, destino, banco: `${prefixoDestino}_${banco}`, arquivo: pacote.arquivoEstrutura(banco),
				transformar: (linha) => trocarPrefixo(linha, prefixoOrigem, prefixoDestino),
			});
			return;
		}
		const fora = await ignorados(origem, prefixoOrigem, banco);
		await canalizar({
			programas, origem, destino, banco: `${prefixoDestino}_${banco}`,
			args: ['--no-data', '--routines', '--triggers', '--add-drop-trigger', '--skip-comments', '--single-transaction', ...fora, `${prefixoOrigem}_${banco}`],
			transformar: (linha) => trocarPrefixo(linha, prefixoOrigem, prefixoDestino),
		});
	};
	const pendentes = [];
	for (const banco of BANCOS) {
		aoAvancar(`Estrutura de ${prefixoDestino}_${banco}`);
		try {
			await importar(banco);
		} catch (erro) {
			pendentes.push(banco);
		}
	}
	for (const banco of pendentes) {
		aoAvancar(`Estrutura de ${prefixoDestino}_${banco} (2ª passada)`);
		await importar(banco);
	}
}

/** Nenhuma view, trigger ou rotina do destino pode citar um banco da modelo (prefixo + banco da implantação). */
async function conferirResiduos(destino, prefixoOrigem, prefixoDestino) {
	const conexao = await servidores.conectar(destino);
	try {
		const padrao = `(^|[^a-zA-Z0-9_])${prefixoOrigem}_(${BANCOS.join('|')})([^a-zA-Z0-9_]|$)`;
		const schema = `${prefixoDestino.replace(/_/g, '\\_')}\\_%`;
		const [linhas] = await conexao.query(
			`SELECT CONCAT('view ', table_schema, '.', table_name) AS o FROM information_schema.views WHERE table_schema LIKE ? AND view_definition REGEXP ?
			 UNION ALL SELECT CONCAT('trigger ', trigger_schema, '.', trigger_name) FROM information_schema.triggers WHERE trigger_schema LIKE ? AND action_statement REGEXP ?
			 UNION ALL SELECT CONCAT('rotina ', routine_schema, '.', routine_name) FROM information_schema.routines WHERE routine_schema LIKE ? AND routine_definition REGEXP ?`,
			[schema, padrao, schema, padrao, schema, padrao]);
		if (linhas.length) throw new ErroImplantacao(`Objetos ainda citam a base modelo: ${linhas.map((l) => l.o).slice(0, 10).join(', ')}`, 500);
	} finally {
		await conexao.end().catch(() => {});
	}
}

/**
 * Dados dos catálogos (lista de catalogos.txt) da modelo para o destino. Com `pacote` (pacote.js) vêm dos arquivos
 * catalogos_<banco>.sql.gz dele (um por banco); sem, do mysqldump da base modelo viva.
 */
async function copiarCatalogos({ origem, destino, prefixoOrigem, prefixoDestino, pacote = null, catalogos = lerCatalogos(), aoAvancar = () => {} }) {
	const programas = await servidores.localizarProgramas();
	const copiadas = [];
	if (pacote) {
		for (const banco of BANCOS) {
			const tabelas = pacote.catalogos.filter((c) => c.banco === banco).map((c) => c.tabela);
			if (!tabelas.length) continue;
			aoAvancar(`Catálogos de ${banco} (${tabelas.length} tabelas)`);
			await canalizarArquivo({
				programas, destino, banco: `${prefixoDestino}_${banco}`, arquivo: pacote.arquivoCatalogos(banco),
				antes: "SET FOREIGN_KEY_CHECKS=0; SET SESSION sql_mode='';\n",
			});
			tabelas.forEach((t) => copiadas.push(`${banco}.${t}`));
		}
	} else {
		const conexao = await servidores.conectar(origem);
		let existentes;
		try {
			const [linhas] = await conexao.query('SELECT table_schema AS s, table_name AS t FROM information_schema.tables WHERE table_schema LIKE ?', [`${prefixoOrigem.replace(/_/g, '\\_')}\\_%`]);
			existentes = new Set(linhas.map((l) => `${l.s}.${l.t}`));
		} finally {
			await conexao.end().catch(() => {});
		}
		for (const { banco, tabela } of catalogos) {
			if (!existentes.has(`${prefixoOrigem}_${banco}.${tabela}`)) continue;
			aoAvancar(`Catálogo ${banco}.${tabela}`);
			await canalizar({
				programas, origem, destino, banco: `${prefixoDestino}_${banco}`,
				args: ['--no-create-info', '--skip-triggers', '--skip-comments', '--single-transaction', '--skip-add-locks', '--skip-disable-keys', `${prefixoOrigem}_${banco}`, tabela],
				antes: "SET FOREIGN_KEY_CHECKS=0; SET SESSION sql_mode='';\n",
			});
			copiadas.push(`${banco}.${tabela}`);
		}
	}
	// Parâmetros: zera o que aponta para pastas e backups do cliente de origem
	const c = await servidores.conectar(destino);
	try {
		// As colunas não aceitam NULL: ULT_BACKUP volta ao valor padrão da coluna
		await c.query("SET SESSION sql_mode = ''");
		await c.query(`UPDATE \`${prefixoDestino}_principal\`.parametros SET FOTOS = '', DIRIMPR_PCP = '', ULT_BACKUP = '0000-00-00 00:00:00'`);
	} finally {
		await c.end().catch(() => {});
	}
	return copiadas;
}

module.exports = { lerCatalogos, trocarPrefixo, porLinha, canalizar, canalizarArquivo, criarBancos, apagarCriados, ignorados, clonarEstrutura, conferirResiduos, copiarCatalogos, semAvisoDeSenha, ARQUIVO_CATALOGOS };
