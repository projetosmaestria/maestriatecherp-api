#!/usr/bin/env node
/*
 * Traz as atualizações do SaxWeb (Bitbucket da Xkey) para o MaestriaTech, com a marca e o layout do MaestriaTech.
 * Só vai do SaxWeb para o MaestriaTech: o remoto "saxweb" fica sem endereço de envio.
 *
 * Uso (na pasta MaestriaTech/api):
 *   node maestria/sincronizar.js                 traz o SaxWeb para api e front (sem enviar)
 *   node maestria/sincronizar.js --repo=front    só um repositório (api ou front)
 *   node maestria/sincronizar.js --enviar        e envia a master para o GitHub do MaestriaTech
 *   node maestria/sincronizar.js --concluir      depois de resolver os conflitos à mão: grava a atualização
 *   node maestria/sincronizar.js --ligar         só na primeira vez: liga o histórico ao commit do SaxWeb copiado
 *
 * Como funciona: para cada arquivo que mudou no SaxWeb desde a última atualização, aplica as regras de marca
 * (maestria/marca.js) à versão anterior e à nova e faz o merge de 3 vias com o MaestriaTech. Assim só chega o que o
 * SaxWeb mudou, já com os nomes do MaestriaTech, e o que o MaestriaTech mudou fica. Os arquivos de layout (logos,
 * ícones, banner, certificados) ficam sempre na versão do MaestriaTech. O commit gerado tem o SaxWeb como segundo pai,
 * e a próxima atualização começa dali.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const marca = require('./marca');

const RAIZ = path.resolve(__dirname, '..', '..');
const REPOS = {
	api: {
		dir: path.join(RAIZ, 'api'),
		remoto: 'git@bitbucket-xkey:projetos-xkey/api.git',
		ramo: 'master',
		// Commit do SaxWeb de onde a cópia de 01/12/2026 saiu (o "Commit inicial" do MaestriaTech)
		origem: '22968c7b93deea87f4875d0577eabea05adbc989',
	},
	front: {
		dir: path.join(RAIZ, 'front'),
		remoto: 'git@bitbucket-xkey:projetos-xkey/saxweb3.0.git',
		ramo: 'master',
		origem: 'c99875960226ad81bda255eb5a5f403559637fe8',
	},
};
const REMOTO = 'saxweb';
const SEM_ENVIO = 'DESLIGADO-o-MaestriaTech-nao-envia-para-o-SaxWeb';
const ESTADO = '.git/MAESTRIA_SINCRONIZACAO.json';

const args = process.argv.slice(2);
const opcao = (nome) => args.includes(`--${nome}`);
const repoPedido = (args.find((a) => a.startsWith('--repo=')) || '').split('=')[1];

function git(dir, params, { entrada, env, permitirErro } = {}) {
	try {
		return execFileSync('git', params, { cwd: dir, input: entrada, env: env ? { ...process.env, ...env } : process.env, maxBuffer: 512 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
	} catch (erro) {
		if (permitirErro) return { erro, saida: erro.stdout, status: erro.status };
		throw new Error(`git ${params.join(' ')}: ${(erro.stderr || erro.message).toString().trim()}`);
	}
}
const txt = (b) => b.toString('utf8').trim();

function prepararRemoto(r) {
	const remotos = txt(git(r.dir, ['remote'])).split(/\s+/);
	if (!remotos.includes(REMOTO)) git(r.dir, ['remote', 'add', REMOTO, r.remoto]);
	git(r.dir, ['remote', 'set-url', '--push', REMOTO, SEM_ENVIO]);
	git(r.dir, ['fetch', '-q', REMOTO, r.ramo]);
	return txt(git(r.dir, ['rev-parse', `${REMOTO}/${r.ramo}`]));
}

function conferirLimpo(r, nome) {
	const sujo = txt(git(r.dir, ['status', '--porcelain', '--untracked-files=no']));
	if (sujo) throw new Error(`${nome}: há alterações não gravadas; faça o commit ou guarde (git stash) antes:\n${sujo}`);
	const ramo = txt(git(r.dir, ['branch', '--show-current']));
	if (ramo !== r.ramo) throw new Error(`${nome}: está no ramo "${ramo}"; volte para o ${r.ramo}.`);
}

function ligado(r, saxweb) {
	const base = git(r.dir, ['merge-base', 'HEAD', saxweb], { permitirErro: true });
	return Buffer.isBuffer(base) ? txt(base) : null;
}

/** Conteúdo de um arquivo num commit, com as regras de marca (se for texto em UTF-8). null = não existe. */
function versaoComMarca(r, cfg, commit, caminho) {
	const res = git(r.dir, ['cat-file', 'blob', `${commit}:${caminho}`], { permitirErro: true });
	if (!Buffer.isBuffer(res)) return null;
	if (!cfg.incluir(caminho)) return res;
	const texto = res.toString('utf8');
	if (!Buffer.from(texto, 'utf8').equals(res)) return res; // não é UTF-8: fica como está
	return Buffer.from(marca.aplicarArquivo(cfg, texto, caminho), 'utf8');
}

/** Árvore = HEAD com os arquivos `caminhos` na versão de `commit` (com a marca). */
function arvoreCom(r, cfg, commit, caminhos, modos) {
	const indice = path.join(os.tmpdir(), `maestria-indice-${process.pid}-${Date.now()}`);
	const env = { GIT_INDEX_FILE: indice };
	try {
		git(r.dir, ['read-tree', 'HEAD'], { env });
		const linhas = [];
		for (const c of caminhos) {
			const conteudo = versaoComMarca(r, cfg, commit, c);
			if (conteudo === null) { git(r.dir, ['update-index', '--force-remove', '--', c], { env }); continue; }
			const blob = txt(git(r.dir, ['hash-object', '-w', '--stdin'], { entrada: conteudo }));
			linhas.push(`${modos[`${commit}:${c}`] || '100644'} ${blob}\t${c}`);
		}
		if (linhas.length) git(r.dir, ['update-index', '--add', '--index-info'], { env, entrada: linhas.join('\n') + '\n' });
		return txt(git(r.dir, ['write-tree'], { env }));
	} finally {
		fs.rmSync(indice, { force: true });
	}
}

function modosDosArquivos(r, commit, caminhos) {
	const modos = {};
	if (!caminhos.length) return modos;
	const saida = txt(git(r.dir, ['ls-tree', '-r', commit])).split('\n');
	const quero = new Set(caminhos);
	for (const l of saida) { const m = /^(\d+) \w+ \w+\t(.*)$/.exec(l); if (m && quero.has(m[2])) modos[`${commit}:${m[2]}`] = m[1]; }
	return modos;
}

/** Volta os arquivos de layout para a versão do MaestriaTech (HEAD) na árvore `arvore`. */
function manterLayout(r, cfg, arvore, caminhos) {
	const layout = caminhos.filter((c) => cfg.layout.some((re) => re.test(c)));
	if (!layout.length) return { arvore, layout };
	const indice = path.join(os.tmpdir(), `maestria-layout-${process.pid}-${Date.now()}`);
	const env = { GIT_INDEX_FILE: indice };
	try {
		git(r.dir, ['read-tree', arvore], { env });
		for (const c of layout) {
			const atual = git(r.dir, ['ls-tree', 'HEAD', '--', c]).toString().trim();
			if (atual) git(r.dir, ['update-index', '--add', '--index-info'], { env, entrada: atual.replace(/^(\d+) blob (\w+)\t/, '$1 $2\t') + '\n' });
			else git(r.dir, ['update-index', '--force-remove', '--', c], { env });
		}
		return { arvore: txt(git(r.dir, ['write-tree'], { env })), layout };
	} finally {
		fs.rmSync(indice, { force: true });
	}
}

function mensagem(r, base, saxweb) {
	const qtd = txt(git(r.dir, ['rev-list', '--count', `${base}..${saxweb}`]));
	const resumo = txt(git(r.dir, ['log', '--no-merges', '--format=- %s', `${base}..${saxweb}`])).split('\n').slice(0, 40).join('\n');
	return `Atualização do SaxWeb até ${saxweb.slice(0, 8)} (${qtd} commits), com a marca MaestriaTech\n\n${resumo}${Number(qtd) > 40 ? '\n- ...' : ''}\n`;
}

function verificar(r, nome, caminhos) {
	const problemas = [];
	for (const c of caminhos) {
		const arq = path.join(r.dir, c);
		if (!fs.existsSync(arq)) continue;
		if (/\.js$/.test(c) && !/^(public\/plugins|vendor|node_modules)\//.test(c)) {
			try { execFileSync(process.execPath, ['--check', arq], { stdio: 'pipe' }); } catch (e) { problemas.push(`${c}: ${String(e.stderr).split('\n').find((l) => /Error/.test(l)) || 'erro de sintaxe'}`); }
		}
		if (nome === 'front' && /\.php$/.test(c) && process.env.PHP_BIN !== '') {
			const php = process.env.PHP_BIN || 'C:/wamp64/bin/php/php8.2.29/php.exe';
			if (fs.existsSync(php)) {
				try { execFileSync(php, ['-l', arq], { stdio: 'pipe' }); } catch (e) { problemas.push(`${c}: ${String(e.stdout).trim().split('\n')[0]}`); }
			}
		}
		const conteudo = fs.readFileSync(arq);
		if (/^(<{7}|>{7}) /m.test(conteudo.toString('latin1'))) problemas.push(`${c}: ainda tem marcas de conflito`);
	}
	return problemas;
}

function sincronizar(nome) {
	const r = REPOS[nome];
	const cfg = marca[nome];
	console.log(`\n=== ${nome}`);
	if (fs.existsSync(path.join(r.dir, ESTADO))) throw new Error(`${nome}: há uma atualização com conflitos em andamento; resolva e rode com --concluir.`);
	conferirLimpo(r, nome);
	const saxweb = prepararRemoto(r);

	let base = ligado(r, saxweb);
	if (!base) {
		if (!opcao('ligar')) throw new Error(`${nome}: o histórico ainda não está ligado ao SaxWeb; rode uma vez com --ligar.`);
		git(r.dir, ['fetch', '-q', REMOTO, r.origem]);
		git(r.dir, ['merge', '-q', '-s', 'ours', '--allow-unrelated-histories', '--no-edit', '-m',
			`Ligação com o SaxWeb: a cópia inicial saiu do commit ${r.origem.slice(0, 8)}\n\nDaqui em diante as atualizações do SaxWeb chegam por maestria/sincronizar.js. Nenhum arquivo muda neste commit.`, r.origem]);
		console.log(`ligado ao commit ${r.origem.slice(0, 8)} do SaxWeb`);
		base = ligado(r, saxweb);
	}
	if (base === saxweb) { console.log('já está com tudo do SaxWeb'); return { nome, ok: true }; }

	const caminhos = txt(git(r.dir, ['diff', '--name-only', '--no-renames', base, saxweb])).split('\n').filter(Boolean);
	const modos = { ...modosDosArquivos(r, base, caminhos), ...modosDosArquivos(r, saxweb, caminhos) };
	// Commits temporários (não ficam em ramo nenhum) com a versão anterior e a nova do SaxWeb já com a marca
	const temp = (arvore, pais, msg) => txt(git(r.dir, ['commit-tree', arvore, ...pais.flatMap((p) => ['-p', p])], { entrada: msg }));
	const commitBase = temp(arvoreCom(r, cfg, base, caminhos, modos), [], 'base com a marca');
	const commitSaxweb = temp(arvoreCom(r, cfg, saxweb, caminhos, modos), [commitBase], 'SaxWeb com a marca');
	const res = git(r.dir, ['merge-tree', '--write-tree', '--name-only', `--merge-base=${commitBase}`, 'HEAD', commitSaxweb], { permitirErro: true });
	const saida = (Buffer.isBuffer(res) ? res : res.saida).toString('utf8').split('\n');
	const conflitos = Buffer.isBuffer(res) ? [] : saida.slice(1, saida.indexOf('')).filter(Boolean);
	const { arvore, layout } = manterLayout(r, cfg, saida[0].trim(), caminhos);
	const pendentes = conflitos.filter((c) => !layout.includes(c));
	console.log(`${caminhos.length} arquivo(s) mudaram no SaxWeb; ${layout.length} de layout mantidos do MaestriaTech; ${pendentes.length} com conflito`);

	// Atualiza a pasta com o resultado (os conflitos ficam com as marcas <<<<<<< ======= >>>>>>>)
	git(r.dir, ['read-tree', '-m', '-u', 'HEAD', arvore]);
	if (pendentes.length) {
		fs.writeFileSync(path.join(r.dir, ESTADO), JSON.stringify({ saxweb, base, conflitos: pendentes, caminhos }, null, 2));
		console.log('Resolva os conflitos destes arquivos e rode de novo com --concluir:\n' + pendentes.map((c) => `  ${c}`).join('\n'));
		return { nome, ok: false, conflitos: pendentes };
	}
	return concluirCommit(r, nome, { saxweb, base, caminhos });
}

function concluirCommit(r, nome, estado) {
	const problemas = verificar(r, nome, estado.caminhos);
	if (problemas.length) {
		fs.writeFileSync(path.join(r.dir, ESTADO), JSON.stringify({ ...estado, conflitos: estado.conflitos || [] }, null, 2));
		console.log('Problemas encontrados (corrija e rode com --concluir):\n' + problemas.map((p) => `  ${p}`).join('\n'));
		return { nome, ok: false, problemas };
	}
	const existentes = estado.caminhos.filter((c) => fs.existsSync(path.join(r.dir, c)));
	if (existentes.length) git(r.dir, ['add', '-A', '-f', '--pathspec-from-file=-'], { entrada: existentes.join('\n') + '\n' });
	const arvore = txt(git(r.dir, ['write-tree']));
	const commit = txt(git(r.dir, ['commit-tree', arvore, '-p', 'HEAD', '-p', estado.saxweb], { entrada: mensagem(r, estado.base, estado.saxweb) }));
	git(r.dir, ['reset', '-q', '--soft', commit]);
	fs.rmSync(path.join(r.dir, ESTADO), { force: true });
	console.log(`gravado: ${commit.slice(0, 8)} ${txt(git(r.dir, ['log', '-1', '--format=%s']))}`);
	if (opcao('enviar')) {
		git(r.dir, ['push', '-q', 'origin', r.ramo]);
		console.log(`enviado para o origin/${r.ramo}`);
	}
	return { nome, ok: true };
}

function concluir(nome) {
	const r = REPOS[nome];
	const arq = path.join(r.dir, ESTADO);
	if (!fs.existsSync(arq)) return { nome, ok: true, nada: true };
	console.log(`\n=== ${nome}`);
	return concluirCommit(r, nome, JSON.parse(fs.readFileSync(arq, 'utf8')));
}

const nomes = repoPedido ? [repoPedido] : Object.keys(REPOS);
if (nomes.some((n) => !REPOS[n])) { console.error(`--repo deve ser ${Object.keys(REPOS).join(' ou ')}`); process.exit(2); }
let falhou = false;
for (const n of nomes) {
	try {
		const r = opcao('concluir') ? concluir(n) : sincronizar(n);
		if (!r.ok) falhou = true;
	} catch (erro) {
		console.error(`\n${erro.message}`);
		falhou = true;
	}
}
process.exit(falhou ? 1 : 0);
