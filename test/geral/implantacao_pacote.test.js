jest.mock('child_process', () => ({
	spawn: jest.fn(() => {
		const { EventEmitter } = require('events');
		const { PassThrough } = require('stream');
		const filho = new EventEmitter();
		filho.stdin = new PassThrough();
		filho.stdout = new PassThrough();
		filho.stderr = new PassThrough();
		filho.kill = jest.fn();
		const partes = [];
		filho.stdin.on('data', (d) => partes.push(d));
		filho.stdin.on('end', () => setImmediate(() => filho.emit('close', 0)));
		filho.recebido = () => Buffer.concat(partes).toString('utf8');
		return filho;
	}),
}));
jest.mock('../../services/implantacao/servidor', () => {
	const real = jest.requireActual('../../services/implantacao/servidor');
	return { ...real, localizarProgramas: jest.fn(async () => ({ dump: 'mysqldump', cliente: 'mysql' })), conectar: jest.fn() };
});

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn } = require('child_process');
const servidores = require('../../services/implantacao/servidor');
const clonar = require('../../services/implantacao/clonar');
const pacote = require('../../services/implantacao/pacote');

/* Pacote da base modelo (implantacao/modelo/): a matriz em arquivos, para implantar em um MySQL vazio. */

const destino = { host: 'destino', port: 3306, user: 'u', password: 's' };
const { BANCOS } = servidores;
let pasta;

function gravarPacote({ comCatalogos = true, faltando = [] } = {}) {
	BANCOS.filter((b) => !faltando.includes(b)).forEach((b) => {
		fs.writeFileSync(path.join(pasta, `estrutura_${b}.sql`),
			`DROP TABLE IF EXISTS \`t\`;\nCREATE TABLE \`t\` (\`id\` int) ENGINE=InnoDB AUTO_INCREMENT=7;\nCREATE DEFINER=\`root\`@\`localhost\` VIEW \`v\` AS select * from \`modelo_publico\`.\`cad_prod\`;\n-- árvore\n`);
	});
	if (comCatalogos) {
		fs.writeFileSync(path.join(pasta, 'catalogos_publico.sql.gz'), zlib.gzipSync("INSERT INTO `estados` VALUES ('PR','Paraná');\n"));
		fs.writeFileSync(path.join(pasta, 'catalogos_principal.sql.gz'), zlib.gzipSync("INSERT INTO `parametros` VALUES (1);\n"));
	}
	fs.writeFileSync(path.join(pasta, 'pacote.json'), JSON.stringify({
		formato: 1, prefixo: 'modelo', gerado_em: '2026-12-09T10:00:00.000Z', versoes_anotadas: 2445,
		catalogos: comCatalogos ? ['publico.estados', 'principal.parametros'] : [],
	}));
}

describe('Implantação: pacote da base modelo', () => {
	const env = { ...process.env };
	beforeEach(() => {
		jest.clearAllMocks();
		pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'pacote-modelo-'));
		process.env.IMPLANTACAO_PACOTE_PASTA = pasta;
		delete process.env.IMPLANTACAO_MODELO;
	});
	afterEach(() => {
		process.env = { ...env };
		fs.rmSync(pasta, { recursive: true, force: true });
	});

	test('sem pacote.json: ler devolve null e a fonte é a base modelo no servidor', () => {
		expect(pacote.ler()).toBeNull();
		expect(pacote.escolherFonte()).toEqual({ tipo: 'banco', pacote: null });
	});

	test('com pacote: ler devolve o prefixo, os catálogos e os caminhos dos arquivos', () => {
		gravarPacote();
		const p = pacote.ler();
		expect(p.prefixo).toBe('modelo');
		expect(p.versoesAnotadas).toBe(2445);
		expect(p.catalogos).toEqual([{ banco: 'publico', tabela: 'estados' }, { banco: 'principal', tabela: 'parametros' }]);
		expect(p.arquivoEstrutura('principal')).toBe(path.join(pasta, 'estrutura_principal.sql'));
		expect(pacote.escolherFonte().tipo).toBe('pacote');
	});

	test('IMPLANTACAO_MODELO=banco força a base modelo viva mesmo com pacote', () => {
		gravarPacote();
		process.env.IMPLANTACAO_MODELO = 'banco';
		expect(pacote.escolherFonte()).toEqual({ tipo: 'banco', pacote: null });
	});

	test('pacote incompleto (falta a estrutura de um banco ou um catálogo): 503 dizendo o que falta', () => {
		gravarPacote({ faltando: ['xlog'] });
		expect(() => pacote.ler()).toThrow(/incompleto.*xlog/);
		fs.rmSync(path.join(pasta, 'catalogos_publico.sql.gz'));
		fs.writeFileSync(path.join(pasta, 'estrutura_xlog.sql'), '');
		expect(() => pacote.ler()).toThrow(/publico/);
	});

	test('pacote.json ilegível: 503, não o erro cru', () => {
		fs.writeFileSync(path.join(pasta, 'pacote.json'), '{quebrado');
		expect(() => pacote.ler()).toThrow(/ilegível/);
	});

	test('a estrutura vai ao mysql do destino com o prefixo trocado, sem DEFINER e sem AUTO_INCREMENT (sem base modelo)', async () => {
		gravarPacote();
		const p = pacote.ler();
		await clonar.clonarEstrutura({ origem: null, destino, prefixoOrigem: 'modelo', prefixoDestino: 'cliente', pacote: p });
		expect(spawn).toHaveBeenCalledTimes(BANCOS.length);
		const [, args] = spawn.mock.calls[0];
		expect(args[args.length - 1]).toBe('cliente_publico');
		const enviado = spawn.mock.results[0].value.recebido();
		expect(enviado).toContain('`cliente_publico`.`cad_prod`');
		expect(enviado).not.toMatch(/modelo_/);
		expect(enviado).not.toMatch(/DEFINER|AUTO_INCREMENT/);
		expect(enviado).toContain('-- árvore');
		// Nenhuma conexão com o servidor de origem
		expect(servidores.conectar).not.toHaveBeenCalled();
	});

	test('os catálogos saem dos .sql.gz, um mysql por banco, e os parâmetros do cliente de origem são zerados', async () => {
		gravarPacote();
		const conexao = { query: jest.fn(async () => [[]]), end: jest.fn(async () => {}) };
		servidores.conectar.mockResolvedValue(conexao);
		const copiadas = await clonar.copiarCatalogos({ origem: null, destino, prefixoOrigem: 'modelo', prefixoDestino: 'cliente', pacote: pacote.ler() });
		expect(copiadas).toEqual(['publico.estados', 'principal.parametros']);
		expect(spawn).toHaveBeenCalledTimes(2);
		expect(spawn.mock.calls.map((c) => c[1][c[1].length - 1])).toEqual(['cliente_publico', 'cliente_principal']);
		expect(spawn.mock.results[0].value.recebido()).toMatch(/SET FOREIGN_KEY_CHECKS=0[\s\S]*INSERT INTO `estados` VALUES \('PR','Paraná'\)/);
		expect(conexao.query).toHaveBeenCalledWith(expect.stringMatching(/UPDATE `cliente_principal`\.parametros SET FOTOS = ''/));
		// Só a conexão do destino, para os parâmetros
		expect(servidores.conectar).toHaveBeenCalledTimes(1);
		expect(servidores.conectar).toHaveBeenCalledWith(destino);
	});

	test('arquivo do pacote que não abre: erro 503 claro, e o mysql é encerrado', async () => {
		gravarPacote();
		const erro = await clonar.canalizarArquivo({
			programas: { cliente: 'mysql' }, destino, banco: 'cliente_publico', arquivo: path.join(pasta, 'nao_existe.sql'),
		}).catch((e) => e);
		expect(erro.status).toBe(503);
		expect(erro.message).toMatch(/nao_existe\.sql/);
		expect(spawn.mock.results[0].value.kill).toHaveBeenCalled();
	});

	test('.sql.gz corrompido: erro 503, sem derrubar a API', async () => {
		fs.writeFileSync(path.join(pasta, 'ruim.sql.gz'), Buffer.from('isto não é gzip'));
		const erro = await clonar.canalizarArquivo({ programas: { cliente: 'mysql' }, destino, banco: 'cliente_publico', arquivo: path.join(pasta, 'ruim.sql.gz') }).catch((e) => e);
		expect(erro.status).toBe(503);
		expect(erro.message).toMatch(/ruim\.sql\.gz/);
	});
});
