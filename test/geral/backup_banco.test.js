/*
 * Backup de banco de dados, na tela de empresas do Acesso restrito (services/geral/backup_banco.js e as rotas
 * /atualizar_banco/backup* em controllers/geral/atualizar_banco.js), gerado no servidor e apagado depois do download:
 *  - iniciar confere acesso, empresa, mysqldump e bancos e começa a gerar o .zip na pasta do servidor (BACKUP_PASTA aqui);
 *  - pronto, o download envia o arquivo e o apaga; interrompido, volta a "pronto" (baixa de novo); vencido, apagado;
 *  - mysqldump: senha só no MYSQL_PWD, --column-statistics=0 quando aceito, achado sem configuração (ou MYSQLDUMP_CAMINHO);
 *  - saída com aviso entra; banco sem nada exportado encerra com erro e apaga o arquivo; cancelar apaga o arquivo;
 *  - um backup por banco: outro usuário no mesmo banco recebe 409 com quem está fazendo; outro banco, ao mesmo tempo;
 *  - servidor próprio: gerado na API do cliente, andamento copiado e download repassado;
 *  - rotas: 422 sem os campos, 401 sem a chave, chave e código no iniciar, 409 com `ocupado`, página de erro do download.
 * Sem banco e sem mysqldump: mysql2, child_process e a Xkey simulados; os arquivos vão para uma pasta temporária.
 * Rodar: npx jest test/geral/backup_banco.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Writable, Readable } = require('stream');
const { unzipSync, strFromU8, zipSync, strToU8 } = require('fflate');

const mockServidor = { bancos: [] };
const mockDumps = {}; // banco -> { codigo, saida, erro, travar }
const mockChamadas = [];
const mockConfig = { semMysqldump: false, comColumnStatistics: true };

jest.mock('mysql2/promise', () => ({
	createConnection: jest.fn(async () => ({
		query: async (sql) => (/SHOW DATABASES/.test(sql) ? [mockServidor.bancos.map((Database) => ({ Database }))] : [[]]),
		end: async () => {},
	})),
}));
jest.mock('child_process', () => ({
	spawn: jest.fn((comando, args, opcoes) => {
		const { EventEmitter } = require('events');
		const { PassThrough } = require('stream');
		const filho = new EventEmitter();
		filho.stdout = new PassThrough();
		filho.stderr = new PassThrough();
		filho.kill = jest.fn(() => { filho.stdout.end(); setImmediate(() => filho.emit('close', null)); });
		mockChamadas.push({ comando, args, opcoes, filho });
		setImmediate(() => {
			if (mockConfig.semMysqldump) { filho.emit('error', new Error('spawn mysqldump ENOENT')); return; }
			if (args[0] === '--help') {
				filho.stdout.end(mockConfig.comColumnStatistics ? '  --column-statistics  Add ANALYZE TABLE...' : 'outras opções');
				setImmediate(() => filho.emit('close', 0));
				return;
			}
			const d = mockDumps[args[args.length - 1]] || { codigo: 0, saida: `-- dump de ${args[args.length - 1]}\n` };
			if (d.travar) return; // só termina no kill
			if (d.erro) filho.stderr.write(d.erro);
			filho.stdout.end(d.saida || '');
			setImmediate(() => filho.emit('close', d.codigo));
		});
		return filho;
	}),
}));
jest.mock('node-fetch', () => jest.fn());
jest.mock('../../services/geral/acesso_restrito', () => ({ listarEmpresas: jest.fn() }));
jest.mock('../../services/geral/empresa_cnpj', () => ({
	...jest.requireActual('../../services/geral/empresa_cnpj'),
	localizar: jest.fn(),
}));

const fetch = require('node-fetch');
const acessoRestrito = require('../../services/geral/acesso_restrito');
const empresasXkey = require('../../services/geral/empresa_cnpj');
const atualizacao = require('../../services/geral/atualizar_banco');
const backup = require('../../services/geral/backup_banco');
const controller = require('../../controllers/geral/atualizar_banco');

const EMPRESAS = [
	{ cnpj: '11222333000181', nome: 'Empresa Teste' },
	{ cnpj: '11222333000262', nome: 'Empresa Teste Filial' }, // mesmo banco (emp)
	{ cnpj: '55666777000188', nome: 'Outra Empresa' },
	{ cnpj: '44555666000199', nome: 'Cliente Próprio', servidor_proprio: true },
];
const credenciais = { email: 'equipe@xkey.com.br', senha: 'segredo' };
const colega = { email: 'colega@xkey.com.br', senha: 'outra' };
const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'teste_backup_banco_'));

/** Resposta HTTP falsa: guarda os cabeçalhos e o corpo; `cair` derruba a conexão no primeiro pedaço. */
function respostaDownload({ cair = false } = {}) {
	const partes = [];
	const res = new Writable({
		write(pedaco, _c, cb) {
			if (cair) { cb(); res.destroy(); return; }
			partes.push(Buffer.from(pedaco));
			cb();
		},
	});
	res.on('error', () => {});
	res.cabecalhos = {};
	res.setHeader = (k, v) => { res.cabecalhos[k.toLowerCase()] = v; };
	Object.defineProperty(res, 'headersSent', { get: () => Object.keys(res.cabecalhos).length > 0 });
	res.corpo = () => Buffer.concat(partes);
	return res;
}

const resposta = () => {
	const res = { statusCode: 200, corpo: null, headersSent: false };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	res.type = (tipo) => { res.tipo = tipo; return res; };
	res.send = (s) => { res.corpo = s; return res; };
	return res;
};

const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** Espera a condição (sem depender do tempo da máquina): até 3 segundos. */
async function ate(condicao) {
	for (let i = 0; i < 300 && !condicao(); i += 1) await pausa(10);
}
const arquivosNaPasta = () => (fs.existsSync(PASTA) ? fs.readdirSync(PASTA) : []);
const tarefa = () => backup._teste.tarefas()[0];

beforeAll(() => {
	process.env.DB_USER = 'xkey';
	process.env.DB_PASSWORD = 'senha_banco';
	process.env.SECRET = 'segredo_jwt_teste';
	process.env.BACKUP_PASTA = PASTA;
	delete process.env.DB_LOCAL_HOST;
	atualizacao._teste.esperas(0, 0, 0);
	backup._teste.esperaRemota(1);
	backup._teste.esperaApagar(1);
});
afterAll(() => {
	backup._teste.limpar();
	fs.rmSync(PASTA, { recursive: true, force: true });
	delete process.env.BACKUP_PASTA;
});
beforeEach(() => {
	backup._teste.limpar();
	backup._teste.validadeDownload(30 * 60 * 1000);
	jest.clearAllMocks();
	mockChamadas.length = 0;
	Object.keys(mockDumps).forEach((k) => delete mockDumps[k]);
	Object.assign(mockConfig, { semMysqldump: false, comColumnStatistics: true });
	delete process.env.MYSQLDUMP_CAMINHO;
	arquivosNaPasta().forEach((n) => fs.rmSync(path.join(PASTA, n), { force: true }));
	mockServidor.bancos = ['emp_principal', 'emp_publico', 'emp_financeiro', 'outra_principal'];
	acessoRestrito.listarEmpresas.mockResolvedValue(EMPRESAS);
	empresasXkey.localizar.mockImplementation(async (cnpj) => {
		if (cnpj === '44555666000199') return { prefixo: 'cli', ip: '192.168.10.251', urlApi: 'https://cliente.exemplo.com.br' };
		if (cnpj === '55666777000188') return { prefixo: 'outra', ip: '10.0.0.5' };
		return { prefixo: 'emp', ip: '10.0.0.5' };
	});
});

/** Inicia e espera o arquivo ficar pronto no servidor. */
async function gerar(cnpj = '11222333000181', quem = credenciais, extra = {}) {
	const { situacao, codigo } = await backup.iniciar({ ...quem, cnpj, ...extra });
	await backup._teste.aguardar();
	return { inicio: situacao, codigo, pronto: backup.situacao(quem.email) };
}

async function gerarEBaixar(cnpj, quem = credenciais) {
	const { inicio, codigo, pronto } = await gerar(cnpj, quem);
	const res = respostaDownload();
	await backup.baixar(codigo, res);
	return { inicio, codigo, pronto, res, fim: backup.situacao(quem.email) };
}

describe('gerado no servidor, baixado e apagado', () => {
	test('iniciar começa a gerar; pronto, o .zip fica na pasta do servidor com um .sql por banco que existe', async () => {
		const { situacao, codigo } = await backup.iniciar({ ...credenciais, cnpj: '11.222.333/0001-81' });
		expect(situacao).toMatchObject({ situacao: 'gerando', prefixo: 'emp', nome: 'Empresa Teste', externo: false });
		expect(codigo).toMatch(/^[0-9a-f]{48}$/);
		expect(JSON.stringify(situacao)).not.toContain(codigo);
		await backup._teste.aguardar();
		const pronto = backup.situacao(credenciais.email);
		expect(pronto.situacao).toBe('pronto');
		expect(pronto.arquivo).toMatch(/^emp_backup_\d{4}-\d{2}-\d{2}_\d{4}\.zip$/);
		expect(new Date(pronto.expira).getTime()).toBeGreaterThan(Date.now() + 29 * 60 * 1000);
		expect(arquivosNaPasta()).toEqual([`bkp_${pronto.id}.zip`]);
		const noServidor = fs.readFileSync(path.join(PASTA, `bkp_${pronto.id}.zip`));
		expect(pronto.tamanho).toBe(noServidor.length);
		const conteudo = unzipSync(noServidor);
		expect(Object.keys(conteudo).sort()).toEqual(['emp_financeiro.sql', 'emp_principal.sql', 'emp_publico.sql']);
		expect(strFromU8(conteudo['emp_publico.sql'])).toBe('-- dump de emp_publico\n');
		const porBanco = Object.fromEntries(pronto.bancos.map((b) => [b.banco, b.situacao]));
		expect(porBanco).toMatchObject({ principal: 'exportado', publico: 'exportado', financeiro: 'exportado', pedagogico: 'inexistente', xlog: 'inexistente' });
	});

	test('o download envia o arquivo e, ao terminar, apaga-o do servidor; o código não vale mais', async () => {
		const { codigo, pronto, res, fim } = await gerarEBaixar();
		expect(res.cabecalhos['content-type']).toBe('application/zip');
		expect(res.cabecalhos['content-disposition']).toBe(`attachment; filename="${pronto.arquivo}"`);
		expect(res.cabecalhos['content-length']).toBe(String(pronto.tamanho));
		expect(Object.keys(unzipSync(res.corpo())).sort()).toEqual(['emp_financeiro.sql', 'emp_principal.sql', 'emp_publico.sql']);
		expect(fim).toMatchObject({ situacao: 'concluido', enviado: pronto.tamanho, baixado: expect.any(String) });
		expect(arquivosNaPasta()).toEqual([]);
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 410 });
	});

	test('download interrompido volta a "pronto" com o arquivo guardado; o segundo termina e apaga', async () => {
		const { codigo, pronto } = await gerar();
		await backup.baixar(codigo, respostaDownload({ cair: true }));
		expect(backup.situacao(credenciais.email).situacao).toBe('pronto');
		expect(arquivosNaPasta()).toEqual([`bkp_${pronto.id}.zip`]);
		const res = respostaDownload();
		await backup.baixar(codigo, res);
		expect(backup.situacao(credenciais.email).situacao).toBe('concluido');
		expect(res.corpo().length).toBe(pronto.tamanho);
		expect(arquivosNaPasta()).toEqual([]);
	});

	test('baixar enquanto gera responde 409; código errado responde 410', async () => {
		mockDumps.emp_financeiro = { travar: true };
		const { codigo } = await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 409 });
		await expect(backup.baixar(`${codigo.slice(0, -1)}${codigo.endsWith('0') ? '1' : '0'}`, respostaDownload())).rejects.toMatchObject({ status: 410 });
		backup.cancelar(credenciais.email);
		await backup._teste.aguardar();
	});

	test('arquivo não baixado a tempo vence e é apagado', async () => {
		backup._teste.validadeDownload(5);
		const { codigo } = await gerar();
		await ate(() => backup.situacao(credenciais.email).situacao === 'expirado' && !arquivosNaPasta().length);
		expect(backup.situacao(credenciais.email).situacao).toBe('expirado');
		expect(arquivosNaPasta()).toEqual([]);
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 410 });
	});

	test('arquivo sumido do servidor responde 410 e encerra com erro', async () => {
		const { codigo, pronto } = await gerar();
		fs.rmSync(path.join(PASTA, `bkp_${pronto.id}.zip`));
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 410 });
		expect(backup.situacao(credenciais.email)).toMatchObject({ situacao: 'erro', erro: expect.stringContaining('não está mais no servidor') });
	});

	test('backups esquecidos na pasta (6 horas parados) são apagados; outros arquivos ficam', async () => {
		const velho = path.join(PASTA, 'bkp_0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0.zip');
		const alheio = path.join(PASTA, 'outro_arquivo.zip');
		fs.writeFileSync(velho, 'x');
		fs.writeFileSync(alheio, 'x');
		const antigo = new Date(Date.now() - 7 * 60 * 60 * 1000);
		fs.utimesSync(velho, antigo, antigo);
		fs.utimesSync(alheio, antigo, antigo);
		await backup._teste.limparAbandonados();
		expect(fs.existsSync(velho)).toBe(false);
		expect(fs.existsSync(alheio)).toBe(true);
	});
});

describe('mysqldump', () => {
	test('recebe as opções do backup e a senha só pelo MYSQL_PWD', async () => {
		await gerar();
		const dump = mockChamadas.find((c) => c.args.includes('emp_principal'));
		expect(dump.args).toEqual(expect.arrayContaining(['--host=10.0.0.5', '--user=xkey', '--force', '--single-transaction', '--routines', '--triggers', '--hex-blob', '--column-statistics=0']));
		expect(dump.args.join(' ')).not.toContain('senha_banco');
		expect(dump.opcoes.env.MYSQL_PWD).toBe('senha_banco');
	});

	test('o que não aceita --column-statistics não recebe a opção', async () => {
		mockConfig.comColumnStatistics = false;
		await gerar();
		expect(mockChamadas.find((c) => c.args.includes('emp_principal')).args).not.toContain('--column-statistics=0');
	});

	test('é achado sem configuração; MYSQLDUMP_CAMINHO só para instalação fora do comum', async () => {
		expect(backup._teste.candidatosMysqldump()[0]).toBe('mysqldump');
		await gerar();
		expect(mockChamadas.find((c) => c.args.includes('emp_principal')).comando).toBe('mysqldump');
		backup._teste.limpar();
		mockChamadas.length = 0;
		process.env.MYSQLDUMP_CAMINHO = '/opt/mysql/bin/mysqldump';
		await gerar();
		expect(mockChamadas.find((c) => c.args.includes('emp_principal')).comando).toBe('/opt/mysql/bin/mysqldump');
	});

	test('saída com aviso (ex.: view quebrada pulada pelo --force) entra no backup com o aviso', async () => {
		mockDumps.emp_principal = { codigo: 2, saida: '-- parcial\n', erro: "mysqldump: Couldn't execute 'SHOW FIELDS FROM `v_quebrada`'\n" };
		const { pronto } = await gerar();
		expect(pronto.situacao).toBe('pronto');
		const principal = pronto.bancos.find((b) => b.banco === 'principal');
		expect(principal.situacao).toBe('aviso');
		expect(principal.aviso).toContain('v_quebrada');
	});

	test('banco sem nada exportado encerra com erro e apaga o arquivo', async () => {
		mockDumps.emp_financeiro = { codigo: 2, saida: '', erro: 'mysqldump: Got error: 1044: Access denied for user\n' };
		const { codigo, pronto } = await gerar();
		expect(pronto.situacao).toBe('erro');
		expect(pronto.erro).toContain('emp_financeiro');
		expect(pronto.erro).toContain('Access denied');
		expect(mockChamadas.some((c) => c.args.includes('emp_principal'))).toBe(false); // parou no primeiro com erro
		expect(arquivosNaPasta()).toEqual([]);
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 410 });
	});

	test('o _xlog entra por padrão e fica de fora com xlog: false (sem mysqldump dele)', async () => {
		mockServidor.bancos.push('emp_xlog');
		const com = await gerarEBaixar();
		expect(Object.keys(unzipSync(com.res.corpo()))).toContain('emp_xlog.sql');

		mockChamadas.length = 0;
		const { codigo, pronto } = await gerar('11222333000181', credenciais, { xlog: false });
		expect(pronto.bancos.find((b) => b.banco === 'xlog').situacao).toBe('ignorado');
		const sem = respostaDownload();
		await backup.baixar(codigo, sem);
		expect(Object.keys(unzipSync(sem.corpo())).sort()).toEqual(['emp_financeiro.sql', 'emp_principal.sql', 'emp_publico.sql']);
		expect(mockChamadas.some((c) => c.args.includes('emp_xlog'))).toBe(false);
	});

	test('prefixo só com o _xlog e a opção desmarcada responde 422 pedindo para marcar', async () => {
		mockServidor.bancos = ['emp_xlog'];
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181', xlog: false }))
			.rejects.toMatchObject({ status: 422, message: expect.stringContaining('Incluir o banco _xlog') });
		expect(backup.situacao(credenciais.email).situacao).toBe('nenhuma');
	});

	test('prefixo sem nenhum banco no servidor responde 422; sem o mysqldump, 503', async () => {
		mockServidor.bancos = ['outra_principal'];
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181' })).rejects.toMatchObject({ status: 422 });
		backup._teste.limpar(); // o mysqldump achado fica guardado
		mockConfig.semMysqldump = true;
		await expect(backup.iniciar({ ...credenciais, cnpj: '55666777000188' })).rejects.toMatchObject({ status: 503 });
		expect(backup.situacao(credenciais.email).situacao).toBe('nenhuma');
	});
});

describe('um backup por banco, com aviso de quem está fazendo', () => {
	test('outro usuário no mesmo banco (mesmo pela filial) recebe 409 com quem está fazendo', async () => {
		mockDumps.emp_financeiro = { travar: true };
		await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		for (const cnpj of ['11222333000181', '11222333000262']) {
			const erro = await backup.iniciar({ ...colega, cnpj }).catch((e) => e);
			expect(erro).toMatchObject({ status: 409, message: expect.stringContaining('está sendo feito por equipe@xkey.com.br') });
			expect(erro.dados.ocupado).toMatchObject({ usuario: credenciais.email, nome: 'Empresa Teste', prefixo: 'emp', situacao: 'gerando' });
		}
		// A tela do colega já mostra o backup em andamento
		expect(backup.situacao(colega.email)).toMatchObject({
			situacao: 'nenhuma', outros: [expect.objectContaining({ usuario: credenciais.email, cnpj: '11222333000181', situacao: 'gerando' })],
		});
		expect(backup.situacao(credenciais.email).outros).toEqual([]);
		backup.cancelar(credenciais.email);
		await backup._teste.aguardar();
		delete mockDumps.emp_financeiro;
		await expect(backup.iniciar({ ...colega, cnpj: '11222333000181' })).resolves.toMatchObject({ codigo: expect.any(String) });
		await backup._teste.aguardar();
	});

	test('arquivo pronto esperando o download também ocupa o banco; baixado, libera', async () => {
		const { codigo } = await gerar();
		await expect(backup.iniciar({ ...colega, cnpj: '11222333000181' }))
			.rejects.toMatchObject({ status: 409, message: expect.stringContaining('está pronto, esperando o download') });
		await backup.baixar(codigo, respostaDownload());
		await expect(backup.iniciar({ ...colega, cnpj: '11222333000181' })).resolves.toMatchObject({ codigo: expect.any(String) });
		await backup._teste.aguardar();
	});

	test('bancos diferentes ao mesmo tempo; o mesmo usuário só um por vez', async () => {
		mockDumps.emp_financeiro = { travar: true };
		await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		await expect(backup.iniciar({ ...credenciais, cnpj: '55666777000188' }))
			.rejects.toMatchObject({ status: 409, message: expect.stringContaining('Você já tem um backup em andamento') });
		const { codigo } = await backup.iniciar({ ...colega, cnpj: '55666777000188' });
		await ate(() => backup.situacao(colega.email).situacao === 'pronto');
		expect(backup.situacao(colega.email).situacao).toBe('pronto');
		expect(backup.situacao(credenciais.email).situacao).toBe('gerando');
		const res = respostaDownload();
		await backup.baixar(codigo, res);
		expect(Object.keys(unzipSync(res.corpo()))).toEqual(['outra_principal.sql']);
		backup.cancelar(credenciais.email);
		await backup._teste.aguardar();
	});

	test('cancelar durante a geração encerra o mysqldump e apaga o arquivo; só o dono cancela', async () => {
		mockDumps.emp_financeiro = { travar: true };
		await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		await ate(() => arquivosNaPasta().length === 1);
		expect(arquivosNaPasta()).toHaveLength(1);
		expect(() => backup.cancelar(colega.email)).toThrow(expect.objectContaining({ status: 409 }));
		backup.cancelar(credenciais.email);
		await backup._teste.aguardar();
		expect(backup.situacao(credenciais.email).situacao).toBe('cancelado');
		expect(mockChamadas.find((c) => c.args.includes('emp_financeiro')).filho.kill).toHaveBeenCalled();
		expect(arquivosNaPasta()).toEqual([]);
		expect(() => backup.cancelar(credenciais.email)).toThrow(expect.objectContaining({ status: 409 }));
	});

	test('cancelar com o arquivo pronto apaga o arquivo', async () => {
		const { codigo } = await gerar();
		expect(backup.cancelar(credenciais.email).situacao).toBe('cancelado');
		await ate(() => !arquivosNaPasta().length);
		expect(arquivosNaPasta()).toEqual([]);
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 410 });
	});

	test('empresa fora da lista do Acesso restrito responde 422', async () => {
		await expect(backup.iniciar({ ...credenciais, cnpj: '99888777000166' })).rejects.toMatchObject({ status: 422 });
	});
});

describe('servidor próprio: pela API do cliente', () => {
	const zipCliente = Buffer.from(zipSync({ 'cli_principal.sql': strToU8('-- dump do cliente\n') }));
	function apiCliente({ versaoAntiga = false, falharDownload = false } = {}) {
		fetch.mockImplementation(async (url) => {
			if (/backup\/iniciar$/.test(url)) {
				return { ok: true, status: 202, json: async () => ({ situacao: versaoAntiga ? 'aguardando' : 'gerando', prefixo: 'cli', chave: 'chave-do-cliente', codigo: 'codigo-do-cliente', bancos: [{ banco: 'principal', situacao: 'aguardando', bytes: 0 }] }) };
			}
			if (/backup\/download\//.test(url)) {
				if (falharDownload) return { ok: false, status: 410, text: async () => '{"backupErro":"Este link de download não vale mais"}' };
				return { ok: true, status: 200, headers: { get: () => String(zipCliente.length) }, body: Readable.from([zipCliente]) };
			}
			return { ok: true, status: 200, json: async () => ({ situacao: 'pronto', prefixo: 'cli', arquivo: 'cli_backup_2026-12-03_1000.zip', tamanho: zipCliente.length, bancos: [{ banco: 'principal', situacao: 'exportado', bytes: 19 }] }) };
		});
	}

	test('a API do cliente gera; o andamento é copiado e o download dela repassado', async () => {
		apiCliente();
		const { inicio, res, fim } = await gerarEBaixar('44555666000199');
		expect(inicio).toMatchObject({ situacao: 'gerando', externo: true });
		expect(fim).toMatchObject({ situacao: 'concluido', arquivo: 'cli_backup_2026-12-03_1000.zip' });
		expect(res.corpo().equals(zipCliente)).toBe(true);
		expect(res.cabecalhos['content-length']).toBe(String(zipCliente.length));
		expect(fim.bancos).toEqual([expect.objectContaining({ banco: 'principal', situacao: 'exportado', bytes: 19 })]);
		const [url, opcoes] = fetch.mock.calls[0];
		expect(url).toBe('https://cliente.exemplo.com.br/atualizar_banco/backup/iniciar');
		expect(JSON.parse(opcoes.body)).toEqual({ ...credenciais, cnpj: '44555666000199', remoto: true, xlog: true });
		expect(fetch.mock.calls.some(([u]) => u === 'https://cliente.exemplo.com.br/atualizar_banco/backup/download/codigo-do-cliente')).toBe(true);
		expect(fetch.mock.calls.find(([u]) => /\/backup$/.test(u))[1].headers['x-chave-atualizacao']).toBe('chave-do-cliente');
		expect(mockChamadas).toHaveLength(0); // nenhum mysqldump aqui
		expect(arquivosNaPasta()).toEqual([]); // nada gravado nesta API
	});

	test('API do cliente da versão anterior (download direto) responde 502 pedindo a atualização', async () => {
		apiCliente({ versaoAntiga: true });
		await expect(backup.iniciar({ ...credenciais, cnpj: '44555666000199' })).rejects.toMatchObject({ status: 502, message: expect.stringContaining('atualize a API do cliente') });
	});

	test('download recusado pela API do cliente vira erro do backup', async () => {
		apiCliente({ falharDownload: true });
		const { codigo } = await gerar('44555666000199');
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ message: expect.stringContaining('Este link de download não vale mais') });
		expect(backup.situacao(credenciais.email).situacao).toBe('erro');
	});

	test('com remoto: true (chamada da API central), faz pelo IP', async () => {
		mockServidor.bancos = ['cli_principal'];
		const { situacao } = await backup.iniciar({ ...credenciais, cnpj: '44555666000199', remoto: true });
		expect(situacao).toMatchObject({ externo: false, servidor: '192.168.10.251' });
		expect(fetch).not.toHaveBeenCalled();
		await backup._teste.aguardar();
	});
});

describe('rotas', () => {
	test('iniciar sem os campos responde 422', async () => {
		const res = resposta();
		await controller.backupIniciar({ body: { email: 'a@b.com' } }, res);
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe a senha do Acesso restrito.', 'Escolha a empresa do backup.']);
	});

	test('iniciar devolve 202 com a chave e o código; situação e cancelar exigem a chave', async () => {
		const res = resposta();
		await controller.backupIniciar({ body: { ...credenciais, cnpj: '11222333000181' } }, res);
		expect(res.statusCode).toBe(202);
		expect(res.corpo).toMatchObject({ situacao: 'gerando', chave: expect.any(String), codigo: expect.any(String) });
		await backup._teste.aguardar();
		for (const fn of ['backupSituacao', 'backupCancelar']) {
			const r = resposta();
			await controller[fn]({ headers: {} }, r);
			expect(r.statusCode).toBe(401);
		}
		const ok = resposta();
		await controller.backupSituacao({ headers: { 'x-chave-atualizacao': res.corpo.chave } }, ok);
		expect(ok.corpo).toMatchObject({ situacao: 'pronto', outros: [] });
	});

	test('o 409 de banco ocupado leva quem está fazendo; o acesso devolve a chave e os backups dos outros', async () => {
		mockDumps.emp_financeiro = { travar: true };
		await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		const res = resposta();
		await controller.backupIniciar({ body: { ...colega, cnpj: '11222333000181' } }, res);
		expect(res.statusCode).toBe(409);
		expect(res.corpo).toMatchObject({ message: expect.stringContaining(credenciais.email), ocupado: { usuario: credenciais.email, nome: 'Empresa Teste' } });

		const acesso = resposta();
		await controller.backupAcesso({ body: colega }, acesso);
		expect(acesso.corpo).toMatchObject({ situacao: 'nenhuma', chave: expect.any(String), outros: [expect.objectContaining({ usuario: credenciais.email })] });
		const sem = resposta();
		await controller.backupAcesso({ body: { email: colega.email } }, sem);
		expect(sem.statusCode).toBe(422);
		backup.cancelar(credenciais.email);
		await backup._teste.aguardar();
	});

	test('iniciar repassa xlog: false; sem o campo, o _xlog entra', async () => {
		mockServidor.bancos.push('emp_xlog');
		const sem = resposta();
		await controller.backupIniciar({ body: { ...credenciais, cnpj: '11222333000181', xlog: false } }, sem);
		expect(sem.corpo.bancos.find((b) => b.banco === 'xlog').situacao).toBe('ignorado');
		backup.cancelar(credenciais.email);
		await backup._teste.aguardar();
		const com = resposta();
		await controller.backupIniciar({ body: { ...credenciais, cnpj: '11222333000181' } }, com);
		expect(com.corpo.bancos.find((b) => b.banco === 'xlog').situacao).toBe('aguardando');
		await backup._teste.aguardar();
	});

	test('download com código inválido responde 410 com a página que avisa a tela', async () => {
		const res = resposta();
		await controller.backupDownload({ params: { codigo: '</script><script>alert(1)' } }, res);
		expect(res.statusCode).toBe(410);
		expect(res.corpo).toContain('parent.postMessage({"backupErro":"Este link de download não vale mais');
		expect(res.corpo).not.toContain('alert(1)');
	});

	test('sem acesso na MaestriaTech responde o status da conferência', async () => {
		acessoRestrito.listarEmpresas.mockRejectedValue(Object.assign(new Error('Sem acesso'), { status: 401 }));
		for (const fn of ['backupIniciar', 'backupAcesso']) {
			const res = resposta();
			await controller[fn]({ body: { ...credenciais, cnpj: '11222333000181' } }, res);
			expect(res.statusCode).toBe(401);
		}
	});
});
