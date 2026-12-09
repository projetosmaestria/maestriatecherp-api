const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const servidores = require('./servidor');
const clonar = require('./clonar');

const { ErroImplantacao, BANCOS } = servidores;

/*
 * Pacote da base modelo: a matriz de toda base de cliente novo guardada em ARQUIVOS (implantacao/modelo/), versionada
 * junto com a API. Assim a implantação funciona num servidor MySQL vazio, sem nenhuma base modelo instalada nele.
 *
 *   pacote.json                    prefixo de origem, data, versões anotadas e a lista de catálogos (banco.tabela)
 *   estrutura_<banco>.sql          tabelas, views, gatilhos e rotinas, sem dados e sem DEFINER
 *   catalogos_<banco>.sql.gz       dados dos catálogos (implantacao/catalogos.txt), compactados
 *
 * Gerado por `node implantacao/exportar_modelo.js` a partir de uma base modelo atualizada (implantacao/criar_modelo.sh e
 * implantacao/aplicar_scripts.js). Atualizar a matriz = gerar de novo e enviar o pacote com o código da API.
 */

const PASTA_PADRAO = path.join(__dirname, '..', '..', 'implantacao', 'modelo');
const MANIFESTO = 'pacote.json';

const pastaDoPacote = () => process.env.IMPLANTACAO_PACOTE_PASTA || PASTA_PADRAO;
const arquivoEstrutura = (pasta, banco) => path.join(pasta, `estrutura_${banco}.sql`);
const arquivoCatalogos = (pasta, banco) => path.join(pasta, `catalogos_${banco}.sql.gz`);

/** Pacote gravado na pasta, ou null se não há pacote (sem pacote.json). 503 se o pacote existe mas está incompleto. */
function ler(pasta = pastaDoPacote()) {
	let manifesto;
	try {
		manifesto = JSON.parse(fs.readFileSync(path.join(pasta, MANIFESTO), 'utf8'));
	} catch (erro) {
		if (erro.code === 'ENOENT') return null;
		throw new ErroImplantacao(`O pacote da base modelo está ilegível (${path.join(pasta, MANIFESTO)}): ${erro.message}`, 503);
	}
	const catalogos = (manifesto.catalogos || []).map((c) => {
		const [banco, tabela] = String(c).split('.');
		return { banco, tabela };
	});
	const prefixo = manifesto.prefixo;
	if (!/^[A-Za-z0-9_]{1,40}$/.test(String(prefixo || ''))) throw new ErroImplantacao('O pacote da base modelo não informa o prefixo de origem.', 503);
	const faltam = BANCOS.filter((b) => !fs.existsSync(arquivoEstrutura(pasta, b)))
		.concat(BANCOS.filter((b) => catalogos.some((c) => c.banco === b) && !fs.existsSync(arquivoCatalogos(pasta, b))));
	if (faltam.length) throw new ErroImplantacao(`O pacote da base modelo está incompleto em ${pasta}: faltam arquivos de ${[...new Set(faltam)].join(', ')}.`, 503);
	return {
		pasta, prefixo, geradoEm: manifesto.gerado_em, versoesAnotadas: manifesto.versoes_anotadas || 0, catalogos,
		arquivoEstrutura: (banco) => arquivoEstrutura(pasta, banco),
		arquivoCatalogos: (banco) => arquivoCatalogos(pasta, banco),
	};
}

/**
 * De onde sai a matriz da base nova: o pacote de arquivos (padrão) ou a base modelo viva no servidor
 * (IMPLANTACAO_MODELO=banco, ou quando não há pacote gerado).
 */
function escolherFonte() {
	if (process.env.IMPLANTACAO_MODELO === 'banco') return { tipo: 'banco', pacote: null };
	const pacote = ler();
	return pacote ? { tipo: 'pacote', pacote } : { tipo: 'banco', pacote: null };
}

/** mysqldump → arquivo. `transformar` por linha e `gzip` opcionais. Resolve quando o dump e a gravação terminam. */
function dumpParaArquivo({ programas, origem, args, arquivo, transformar = null, gzip = false }) {
	return new Promise((ok, falha) => {
		const dump = spawn(programas.dump, ['-h', origem.host, '-P', String(origem.port), '-u', origem.user, '--default-character-set=utf8', ...args],
			{ env: { ...process.env, MYSQL_PWD: origem.password }, windowsHide: true });
		let erro = '';
		let codigo = null;
		let gravado = false;
		let acabou = false;
		const concluir = (e) => {
			if (acabou) return;
			if (e) { acabou = true; falha(e); return; }
			if (codigo === null || !gravado) return;
			acabou = true;
			if (codigo !== 0) falha(new ErroImplantacao(`mysqldump terminou com o código ${codigo}: ${clonar.semAvisoDeSenha(erro)}`, 500));
			else ok();
		};
		dump.stderr.on('data', (d) => { erro += d; });
		dump.on('error', (e) => concluir(new ErroImplantacao(`Não foi possível executar o mysqldump: ${e.message}`, 503)));
		dump.on('close', (c) => { codigo = c; concluir(); });
		let fluxo = dump.stdout;
		if (transformar) fluxo = fluxo.pipe(clonar.porLinha(transformar));
		if (gzip) fluxo = fluxo.pipe(zlib.createGzip({ level: 9 }));
		const saida = fs.createWriteStream(arquivo);
		saida.on('error', (e) => concluir(new ErroImplantacao(`Não foi possível gravar ${arquivo}: ${e.message}`, 500)));
		saida.on('finish', () => { gravado = true; concluir(); });
		fluxo.pipe(saida);
	});
}

/**
 * Gera o pacote a partir de uma base modelo viva: estrutura de cada banco (sem os objetos de manutenção bkp_*, temp000,
 * *_old) e os dados dos catálogos. Troca nada de nome: o prefixo de origem fica no arquivo e é trocado na importação.
 * Devolve o manifesto gravado.
 */
async function exportar({ origem, prefixoOrigem, pasta = pastaDoPacote(), catalogos = clonar.lerCatalogos(), aoAvancar = () => {} }) {
	const programas = await servidores.localizarProgramas();
	fs.mkdirSync(pasta, { recursive: true });

	const conexao = await servidores.conectar(origem);
	let existentes;
	let versoes;
	let mysql;
	try {
		const [tabelas] = await conexao.query('SELECT table_schema AS s, table_name AS t FROM information_schema.tables WHERE table_schema LIKE ?', [`${prefixoOrigem.replace(/_/g, '\\_')}\\_%`]);
		existentes = new Set(tabelas.map((l) => `${l.s}.${l.t}`));
		[[{ n: versoes }]] = await conexao.query(`SELECT COUNT(*) AS n FROM \`${prefixoOrigem}_principal\`.versao_script_sax`);
		[[{ v: mysql }]] = await conexao.query('SELECT VERSION() AS v');
	} finally {
		await conexao.end().catch(() => {});
	}
	if (!versoes) throw new ErroImplantacao(`A base ${prefixoOrigem}_principal não tem versões anotadas (versao_script_sax): não serve de matriz.`, 422);

	const limpar = (linha) => clonar.trocarPrefixo(linha, prefixoOrigem, prefixoOrigem);
	for (const banco of BANCOS) {
		aoAvancar(`Estrutura de ${prefixoOrigem}_${banco}`);
		const fora = await clonar.ignorados(origem, prefixoOrigem, banco);
		await dumpParaArquivo({
			programas, origem, arquivo: arquivoEstrutura(pasta, banco), transformar: limpar,
			args: ['--no-data', '--routines', '--triggers', '--add-drop-trigger', '--skip-comments', '--single-transaction', ...fora, `${prefixoOrigem}_${banco}`],
		});
	}

	const gravados = [];
	for (const banco of BANCOS) {
		const tabelas = catalogos.filter((c) => c.banco === banco && existentes.has(`${prefixoOrigem}_${banco}.${c.tabela}`)).map((c) => c.tabela);
		const arquivo = arquivoCatalogos(pasta, banco);
		if (!tabelas.length) { fs.rmSync(arquivo, { force: true }); continue; }
		aoAvancar(`Catálogos de ${prefixoOrigem}_${banco} (${tabelas.length} tabelas)`);
		await dumpParaArquivo({
			programas, origem, arquivo, gzip: true, transformar: limpar,
			args: ['--no-create-info', '--skip-triggers', '--skip-comments', '--single-transaction', '--skip-add-locks', '--skip-disable-keys', `${prefixoOrigem}_${banco}`, ...tabelas],
		});
		tabelas.forEach((t) => gravados.push(`${banco}.${t}`));
	}

	const manifesto = { formato: 1, prefixo: prefixoOrigem, gerado_em: new Date().toISOString(), mysql, versoes_anotadas: versoes, catalogos: gravados };
	fs.writeFileSync(path.join(pasta, MANIFESTO), `${JSON.stringify(manifesto, null, 2)}\n`);
	return manifesto;
}

module.exports = { ler, escolherFonte, exportar, dumpParaArquivo, pastaDoPacote, PASTA_PADRAO, MANIFESTO };
