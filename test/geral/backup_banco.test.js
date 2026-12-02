/*
 * Backup de banco de dados, na tela de empresas do Acesso restrito (services/geral/backup_banco.js e as rotas
 * /atualizar_banco/backup* em controllers/geral/atualizar_banco.js), baixado direto no navegador (nada no servidor):
 *  - iniciar confere acesso, empresa, mysqldump e bancos e devolve o código de download (uso único, 2 minutos);
 *  - o download faz o mysqldump de cada banco que existe direto no .zip da resposta; senha só no MYSQL_PWD;
 *    --column-statistics=0 quando o mysqldump aceita; o mysqldump é achado sem configuração (ou MYSQLDUMP_CAMINHO);
 *  - saída com aviso entra; banco sem nada exportado ou fechar o download interrompem (erro / cancelado);
 *  - empresa fora da lista (422), um backup por vez (409), código usado, errado ou vencido (410), sem mysqldump (503);
 *  - servidor próprio: o download da API do cliente repassado e o andamento copiado;
 *  - rotas: 422 sem os campos, 401 sem a chave, iniciar devolve a chave e o código, página de erro do download.
 * Sem banco e sem mysqldump: mysql2, child_process e a Xkey simulados.
 * Rodar: npx jest test/geral/backup_banco.test.js
 */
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

const EMPRESAS = [{ cnpj: '11222333000181', nome: 'Empresa Teste' }, { cnpj: '44555666000199', nome: 'Cliente Próprio', servidor_proprio: true }];
const credenciais = { email: 'equipe@xkey.com.br', senha: 'segredo' };

/** Resposta HTTP falsa: guarda os cabeçalhos e o corpo; destroy() simula a conexão interrompida. */
function respostaDownload() {
	const partes = [];
	const res = new Writable({ write(pedaco, _c, cb) { partes.push(Buffer.from(pedaco)); cb(); } });
	res.on('error', () => {}); // destroy(erro) é a conexão interrompida
	res.cabecalhos = {};
	res.setHeader = (k, v) => { res.cabecalhos[k.toLowerCase()] = v; };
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

const outroCodigo = (codigo) => `${codigo.slice(0, -1)}${codigo.endsWith('0') ? '1' : '0'}`;
const pausa = (ms) => new Promise((ok) => setTimeout(ok, ms));

beforeAll(() => {
	process.env.DB_USER = 'xkey';
	process.env.DB_PASSWORD = 'senha_banco';
	process.env.SECRET = 'segredo_jwt_teste';
	delete process.env.DB_LOCAL_HOST;
	atualizacao._teste.esperas(0, 0, 0);
	backup._teste.esperaRemota(1);
});
beforeEach(() => {
	backup._teste.limpar();
	backup._teste.validadeCodigo(2 * 60 * 1000);
	jest.clearAllMocks();
	mockChamadas.length = 0;
	Object.keys(mockDumps).forEach((k) => delete mockDumps[k]);
	Object.assign(mockConfig, { semMysqldump: false, comColumnStatistics: true });
	delete process.env.MYSQLDUMP_CAMINHO;
	mockServidor.bancos = ['emp_principal', 'emp_publico', 'emp_financeiro', 'outra_principal'];
	acessoRestrito.listarEmpresas.mockResolvedValue(EMPRESAS);
	empresasXkey.localizar.mockImplementation(async (cnpj) => (cnpj === '44555666000199'
		? { prefixo: 'cli', ip: '192.168.10.251', urlApi: 'https://cliente.exemplo.com.br' }
		: { prefixo: 'emp', ip: '10.0.0.5' }));
});

async function baixarEmpresa(cnpj = '11222333000181') {
	const { situacao, codigo } = await backup.iniciar({ ...credenciais, cnpj });
	const res = respostaDownload();
	await backup.baixar(codigo, res);
	return { inicio: situacao, codigo, res, fim: backup.situacao() };
}

describe('backup pelo IP, direto na resposta', () => {
	test('iniciar só prepara: bancos que existem, código de download e nada exportado ainda', async () => {
		const { situacao, codigo } = await backup.iniciar({ ...credenciais, cnpj: '11.222.333/0001-81' });
		expect(situacao).toMatchObject({ situacao: 'aguardando', prefixo: 'emp', nome: 'Empresa Teste', externo: false });
		expect(codigo).toMatch(/^[0-9a-f]{48}$/);
		expect(JSON.stringify(situacao)).not.toContain(codigo);
		const porBanco = Object.fromEntries(situacao.bancos.map((b) => [b.banco, b.situacao]));
		expect(porBanco).toMatchObject({ principal: 'aguardando', publico: 'aguardando', financeiro: 'aguardando', pedagogico: 'inexistente', xlog: 'inexistente' });
		expect(mockChamadas.filter((c) => c.args[0] !== '--help')).toHaveLength(0);
	});

	test('o download envia o zip com um .sql por banco que existe', async () => {
		const { res, fim } = await baixarEmpresa();
		expect(fim.situacao).toBe('concluido');
		expect(fim.arquivo).toMatch(/^emp_backup_\d{4}-\d{2}-\d{2}_\d{4}\.zip$/);
		expect(res.cabecalhos['content-type']).toBe('application/zip');
		expect(res.cabecalhos['content-disposition']).toBe(`attachment; filename="${fim.arquivo}"`);
		const conteudo = unzipSync(res.corpo());
		expect(Object.keys(conteudo).sort()).toEqual(['emp_financeiro.sql', 'emp_principal.sql', 'emp_publico.sql']);
		expect(strFromU8(conteudo['emp_publico.sql'])).toBe('-- dump de emp_publico\n');
		expect(fim.tamanho).toBe(res.corpo().length);
	});

	test('o mysqldump recebe as opções do backup e a senha só pelo MYSQL_PWD', async () => {
		await baixarEmpresa();
		const dump = mockChamadas.find((c) => c.args.includes('emp_principal'));
		expect(dump.args).toEqual(expect.arrayContaining(['--host=10.0.0.5', '--user=xkey', '--force', '--single-transaction', '--routines', '--triggers', '--hex-blob', '--column-statistics=0']));
		expect(dump.args.join(' ')).not.toContain('senha_banco');
		expect(dump.opcoes.env.MYSQL_PWD).toBe('senha_banco');
	});

	test('mysqldump que não aceita --column-statistics não recebe a opção', async () => {
		mockConfig.comColumnStatistics = false;
		await baixarEmpresa();
		expect(mockChamadas.find((c) => c.args.includes('emp_principal')).args).not.toContain('--column-statistics=0');
	});

	test('o mysqldump é achado sem configuração; MYSQLDUMP_CAMINHO só para instalação fora do comum', async () => {
		expect(backup._teste.candidatosMysqldump()[0]).toBe('mysqldump');
		await baixarEmpresa();
		expect(mockChamadas.find((c) => c.args.includes('emp_principal')).comando).toBe('mysqldump');
		backup._teste.limpar();
		mockChamadas.length = 0;
		process.env.MYSQLDUMP_CAMINHO = '/opt/mysql/bin/mysqldump';
		await baixarEmpresa();
		expect(mockChamadas.find((c) => c.args.includes('emp_principal')).comando).toBe('/opt/mysql/bin/mysqldump');
	});

	test('saída com aviso (ex.: view quebrada pulada pelo --force) entra no backup com o aviso', async () => {
		mockDumps.emp_principal = { codigo: 2, saida: '-- parcial\n', erro: "mysqldump: Couldn't execute 'SHOW FIELDS FROM `v_quebrada`'\n" };
		const { fim } = await baixarEmpresa();
		expect(fim.situacao).toBe('concluido');
		const principal = fim.bancos.find((b) => b.banco === 'principal');
		expect(principal.situacao).toBe('aviso');
		expect(principal.aviso).toContain('v_quebrada');
	});

	test('banco sem nada exportado interrompe a conexão (o navegador mostra o download falho)', async () => {
		mockDumps.emp_financeiro = { codigo: 2, saida: '', erro: 'mysqldump: Got error: 1044: Access denied for user\n' };
		const { res, fim } = await baixarEmpresa();
		expect(fim.situacao).toBe('erro');
		expect(fim.erro).toContain('emp_financeiro');
		expect(fim.erro).toContain('Access denied');
		expect(res.destroyed).toBe(true);
		expect(mockChamadas.some((c) => c.args.includes('emp_principal'))).toBe(false); // parou no primeiro com erro
	});

	test('o _xlog entra por padrão e fica de fora com xlog: false (sem mysqldump dele)', async () => {
		mockServidor.bancos.push('emp_xlog');
		const { res } = await baixarEmpresa();
		expect(Object.keys(unzipSync(res.corpo()))).toContain('emp_xlog.sql');

		backup._teste.limpar();
		mockChamadas.length = 0;
		const { situacao, codigo } = await backup.iniciar({ ...credenciais, cnpj: '11222333000181', xlog: false });
		expect(situacao.bancos.find((b) => b.banco === 'xlog').situacao).toBe('ignorado');
		const semXlog = respostaDownload();
		await backup.baixar(codigo, semXlog);
		expect(backup.situacao().situacao).toBe('concluido');
		expect(Object.keys(unzipSync(semXlog.corpo())).sort()).toEqual(['emp_financeiro.sql', 'emp_principal.sql', 'emp_publico.sql']);
		expect(mockChamadas.some((c) => c.args.includes('emp_xlog'))).toBe(false);
		expect(backup.situacao().bancos.find((b) => b.banco === 'xlog').situacao).toBe('ignorado');
	});

	test('prefixo só com o _xlog e a opção desmarcada responde 422 pedindo para marcar', async () => {
		mockServidor.bancos = ['emp_xlog'];
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181', xlog: false }))
			.rejects.toMatchObject({ status: 422, message: expect.stringContaining('Incluir o banco _xlog') });
		expect(backup.situacao().situacao).toBe('nenhuma');
	});

	test('prefixo sem nenhum banco no servidor responde 422 no iniciar', async () => {
		mockServidor.bancos = ['outra_principal'];
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181' })).rejects.toMatchObject({ status: 422 });
	});
});

describe('código de download e um backup por vez', () => {
	test('o código vale uma vez só; errado ou vencido responde 410', async () => {
		const { codigo } = await baixarEmpresa();
		await expect(backup.baixar(codigo, respostaDownload())).rejects.toMatchObject({ status: 410 });

		const { codigo: novo } = await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		await expect(backup.baixar(outroCodigo(novo), respostaDownload())).rejects.toMatchObject({ status: 410 });
		expect(backup.situacao().situacao).toBe('aguardando'); // o errado não gasta o certo

		backup._teste.limpar();
		backup._teste.validadeCodigo(-1);
		const { codigo: vencido } = await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		await expect(backup.baixar(vencido, respostaDownload())).rejects.toMatchObject({ status: 410 });
		expect(backup.situacao().situacao).toBe('expirado');
	});

	test('empresa fora da lista do Acesso restrito responde 422', async () => {
		await expect(backup.iniciar({ ...credenciais, cnpj: '99888777000166' })).rejects.toMatchObject({ status: 422 });
		expect(backup.situacao().situacao).toBe('nenhuma');
	});

	test('com um backup esperando o download, outro responde 409; cancelar libera', async () => {
		await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181' })).rejects.toMatchObject({ status: 409 });
		expect(backup.cancelar().situacao).toBe('cancelado');
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181' })).resolves.toMatchObject({ codigo: expect.any(String) });
	});

	test('cancelar durante o envio encerra o mysqldump e interrompe o download', async () => {
		mockDumps.emp_financeiro = { travar: true };
		const { codigo } = await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		const res = respostaDownload();
		const envio = backup.baixar(codigo, res);
		await pausa(30);
		expect(backup.situacao().situacao).toBe('executando');
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181' })).rejects.toMatchObject({ status: 409 });
		backup.cancelar();
		await envio;
		expect(backup.situacao().situacao).toBe('cancelado');
		expect(mockChamadas.find((c) => c.args.includes('emp_financeiro')).filho.kill).toHaveBeenCalled();
		expect(res.destroyed).toBe(true);
		expect(() => backup.cancelar()).toThrow(expect.objectContaining({ status: 409 }));
	});

	test('fechar o download no navegador cancela o backup', async () => {
		mockDumps.emp_financeiro = { travar: true };
		const { codigo } = await backup.iniciar({ ...credenciais, cnpj: '11222333000181' });
		const res = respostaDownload();
		const envio = backup.baixar(codigo, res);
		await pausa(30);
		res.destroy(); // o navegador fechou a conexão
		await envio;
		expect(backup.situacao().situacao).toBe('cancelado');
		expect(mockChamadas.find((c) => c.args.includes('emp_financeiro')).filho.kill).toHaveBeenCalled();
	});

	test('sem o mysqldump no servidor responde 503 antes de começar', async () => {
		mockConfig.semMysqldump = true;
		await expect(backup.iniciar({ ...credenciais, cnpj: '11222333000181' })).rejects.toMatchObject({ status: 503 });
		expect(backup.situacao().situacao).toBe('nenhuma');
	});
});

describe('servidor próprio: pela API do cliente', () => {
	const zipCliente = Buffer.from(zipSync({ 'cli_principal.sql': strToU8('-- dump do cliente\n') }));
	function apiCliente({ falharDownload = false } = {}) {
		fetch.mockImplementation(async (url) => {
			if (/backup\/iniciar$/.test(url)) {
				return { ok: true, status: 202, json: async () => ({ situacao: 'aguardando', prefixo: 'cli', chave: 'chave-do-cliente', codigo: 'codigo-do-cliente', bancos: [{ banco: 'principal', situacao: 'aguardando', bytes: 0 }] }) };
			}
			if (/backup\/download\//.test(url)) {
				if (falharDownload) return { ok: false, status: 410, text: async () => '{"backupErro":"Este link de download não vale mais"}' };
				return { ok: true, status: 200, body: Readable.from([zipCliente]) };
			}
			return { ok: true, status: 200, json: async () => ({ situacao: 'concluido', prefixo: 'cli', bancos: [{ banco: 'principal', situacao: 'exportado', bytes: 19 }] }) };
		});
	}

	test('pede o backup à API do cliente e repassa o download dela, com o andamento copiado', async () => {
		apiCliente();
		const { inicio, res, fim } = await baixarEmpresa('44555666000199');
		expect(inicio).toMatchObject({ situacao: 'aguardando', externo: true });
		expect(fim.situacao).toBe('concluido');
		expect(res.corpo().equals(zipCliente)).toBe(true);
		expect(fim.bancos).toEqual([expect.objectContaining({ banco: 'principal', situacao: 'exportado', bytes: 19 })]);
		const [url, opcoes] = fetch.mock.calls[0];
		expect(url).toBe('https://cliente.exemplo.com.br/atualizar_banco/backup/iniciar');
		expect(JSON.parse(opcoes.body)).toEqual({ ...credenciais, cnpj: '44555666000199', remoto: true, xlog: true });
		expect(fetch.mock.calls.some(([u]) => u === 'https://cliente.exemplo.com.br/atualizar_banco/backup/download/codigo-do-cliente')).toBe(true);
		const consulta = fetch.mock.calls.find(([u]) => /\/backup$/.test(u));
		expect(consulta[1].headers['x-chave-atualizacao']).toBe('chave-do-cliente');
		expect(mockChamadas).toHaveLength(0); // nenhum mysqldump aqui
	});

	test('a escolha de deixar o _xlog de fora vai para a API do cliente', async () => {
		apiCliente();
		await backup.iniciar({ ...credenciais, cnpj: '44555666000199', xlog: false });
		expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ remoto: true, xlog: false });
	});

	test('download recusado pela API do cliente vira erro do backup', async () => {
		apiCliente({ falharDownload: true });
		const { fim } = await baixarEmpresa('44555666000199');
		expect(fim.situacao).toBe('erro');
		expect(fim.erro).toContain('Este link de download não vale mais');
	});

	test('com remoto: true (chamada da API central), faz pelo IP', async () => {
		mockServidor.bancos = ['cli_principal'];
		const { situacao } = await backup.iniciar({ ...credenciais, cnpj: '44555666000199', remoto: true });
		expect(situacao).toMatchObject({ externo: false, servidor: '192.168.10.251' });
		expect(fetch).not.toHaveBeenCalled();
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
		expect(res.corpo).toMatchObject({ situacao: 'aguardando', chave: expect.any(String), codigo: expect.any(String) });
		for (const fn of ['backupSituacao', 'backupCancelar']) {
			const r = resposta();
			await controller[fn]({ headers: {} }, r);
			expect(r.statusCode).toBe(401);
		}
		const ok = resposta();
		await controller.backupSituacao({ headers: { 'x-chave-atualizacao': res.corpo.chave } }, ok);
		expect(ok.corpo.situacao).toBe('aguardando');
	});

	test('iniciar repassa xlog: false; sem o campo, o _xlog entra', async () => {
		mockServidor.bancos.push('emp_xlog');
		const sem = resposta();
		await controller.backupIniciar({ body: { ...credenciais, cnpj: '11222333000181', xlog: false } }, sem);
		expect(sem.corpo.bancos.find((b) => b.banco === 'xlog').situacao).toBe('ignorado');
		backup._teste.limpar();
		const com = resposta();
		await controller.backupIniciar({ body: { ...credenciais, cnpj: '11222333000181' } }, com);
		expect(com.corpo.bancos.find((b) => b.banco === 'xlog').situacao).toBe('aguardando');
	});

	test('download com código inválido responde 410 com a página que avisa a tela', async () => {
		const res = resposta();
		await controller.backupDownload({ params: { codigo: '</script><script>alert(1)' } }, res);
		expect(res.statusCode).toBe(410);
		expect(res.corpo).toContain('parent.postMessage({"backupErro":"Este link de download não vale mais');
		expect(res.corpo).not.toContain('alert(1)');
	});

	test('sem acesso na Xkey responde o status da conferência', async () => {
		acessoRestrito.listarEmpresas.mockRejectedValue(Object.assign(new Error('Sem acesso'), { status: 401 }));
		const res = resposta();
		await controller.backupIniciar({ body: { ...credenciais, cnpj: '11222333000181' } }, res);
		expect(res.statusCode).toBe(401);
	});
});
