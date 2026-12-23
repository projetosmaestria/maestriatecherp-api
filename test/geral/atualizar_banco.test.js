/*
 * Atualizar banco de dados de todas as empresas, na tela de empresas do Acesso restrito (services/geral/atualizar_banco.js
 * e controllers/geral/atualizar_banco.js):
 * os scripts do desktop (versao_script_sax do cadastro central) em todas as empresas, um banco de cada vez.
 *  - execução como o desktop: banco_* trocados, divisão por ";" ou /***TRIGGER***\/, falha com IGNORAR_FALHA segue,
 *    outra falha para o banco sem anotar a versão; versão aplicada anotada no cliente;
 *  - empresas no mesmo banco atualizadas uma vez; banco já em dia; banco sem histórico fica de fora; empresa sem
 *    cadastro na Xkey vira erro e a rotina segue; parar depois do banco atual;
 *  - rotas: iniciar confere o e-mail e a senha na Xkey (401 sem acesso, 422 sem os campos) e devolve a chave; acompanhar
 *    e parar só com a chave (401 sem ela, vencida ou de outro tipo); 409 com outra em andamento; parada forçada e
 *    atualização travada (sem andamento) liberam iniciar de novo, e a rotina presa não segue para outra versão.
 * Sem banco: mysql2 e a Xkey simulados.
 * Rodar: npx jest test/geral/atualizar_banco.test.js
 */

const mockBancos = {}; // prefixo -> { versoes: Set, executados: [], inseridos: [] }
let mockCentrais = [];
let mockTrava = null; // comando com TRAVA espera esta promessa (banco que não responde)
jest.mock('mysql2/promise', () => ({
	createConnection: jest.fn(async (cfg) => {
		if (cfg.database === 'xkeyhosts17') {
			return { query: async () => [mockCentrais], end: async () => {} };
		}
		const prefixo = String(cfg.database).replace(/_principal$/, '');
		const b = mockBancos[prefixo];
		if (!b) throw new Error(`Unknown database '${cfg.database}'`);
		return {
			end: async () => {},
			query: async (sql, valores) => {
				if (/^SELECT DISTINCT versao FROM versao_script_sax/.test(sql)) return [[...b.versoes].map((versao) => ({ versao }))];
				if (/^SELECT id FROM versao_script_sax WHERE versao/.test(sql)) return [b.versoes.has(valores[0]) ? [{ id: 1 }] : []];
				if (/^INSERT INTO versao_script_sax/.test(sql)) { b.versoes.add(valores[1]); b.inseridos.push(valores[1]); return [{}]; }
				if (/TRAVA/.test(sql) && mockTrava) await mockTrava;
				if (/QUEBRA/.test(sql)) throw new Error("Table 'x' doesn't exist");
				b.executados.push(sql);
				return [{}];
			},
		};
	}),
}));
jest.mock('node-fetch', () => jest.fn());
jest.mock('../../services/geral/acesso_restrito', () => ({ listarEmpresas: jest.fn() }));
jest.mock('../../services/geral/empresa_cnpj', () => ({
	...jest.requireActual('../../services/geral/empresa_cnpj'),
	localizar: jest.fn(),
}));

const fetch = require('node-fetch');
const mysql = require('mysql2/promise');
const acessoRestrito = require('../../services/geral/acesso_restrito');
const empresasXkey = require('../../services/geral/empresa_cnpj');
const servico = require('../../services/geral/atualizar_banco');
const controller = require('../../controllers/geral/atualizar_banco');

const { renomearBancos, comandos, titulo } = servico._teste;

const resposta = () => {
	const res = { statusCode: 200, corpo: null };
	res.status = (c) => { res.statusCode = c; return res; };
	res.json = (j) => { res.corpo = j; return res; };
	return res;
};
const pedir = async (fn, req = {}) => {
	const res = resposta();
	await fn({ body: {}, query: {}, headers: { 'x-chave-atualizacao': controller._teste.assinar('suporte@xkey') }, ...req }, res);
	return res;
};
const fim = async () => {
	for (let i = 0; i < 200 && servico.situacao().situacao === 'executando'; i += 1) await new Promise((ok) => setTimeout(ok, 5));
	return servico.situacao();
};

const novoBanco = (versoes) => ({ versoes: new Set(versoes), executados: [], inseridos: [] });
const EMPRESAS = {
	'11111111000111': { prefixo: 'alfa', ip: '10.0.0.1' },
	'22222222000122': { prefixo: 'alfa', ip: '10.0.0.1' }, // filial no mesmo banco
	'33333333000133': { prefixo: 'beta', ip: '10.0.0.2' }, // servidor próprio
	'44444444000144': { prefixo: 'gama', ip: '10.0.0.1' },
	'55555555000155': { prefixo: 'demo', ip: '10.0.0.1' },
};

beforeEach(() => {
	jest.clearAllMocks();
	servico._teste.limpar();
	servico._teste.esperas(0, 0);
	mockTrava = null;
	delete process.env.DB_LOCAL_HOST;
	process.env.XKEYHOSTS_DB_PASSWORD = 'segredo';
	process.env.SECRET = 'segredo-de-teste';
	mockCentrais = [
		{ versao: '4.3.4.7', autor: 'RODNEY', script: '/***A***/\n/***IGNORAR_FALHA***/\nALTER TABLE `banco_principal`.`t` ADD COLUMN `a` INT;\n\nUPDATE banco_publico.cad_prod SET X = 1;' },
		{ versao: '4.3.4.8', autor: 'RODNEY', script: '/***B***/\n/***IGNORAR_FALHA***/\nQUEBRA ignorada;\n\nINSERT INTO banco_xlog.log VALUES (1);' },
		{ versao: '4.3.4.9', autor: 'THIAGO', script: 'ALTER TABLE `banco_principal`.`empresa_parametros` ADD COLUMN `d` CHAR(1);' },
	];
	mockBancos.alfa = novoBanco(['4.3.4.6']);
	mockBancos.beta = novoBanco(['4.3.4.6', '4.3.4.7', '4.3.4.8', '4.3.4.9']);
	mockBancos.gama = novoBanco(['4.3.4.6']);
	mockBancos.demo = novoBanco([]);
	acessoRestrito.listarEmpresas.mockResolvedValue([
		{ cnpj: '11111111000111', nome: 'Alfa Matriz', servidor_proprio: false },
		{ cnpj: '22222222000122', nome: 'Alfa Filial', servidor_proprio: false },
		{ cnpj: '33333333000133', nome: 'Beta', servidor_proprio: true },
		{ cnpj: '44444444000144', nome: 'Gama', servidor_proprio: false },
		{ cnpj: '55555555000155', nome: 'Demo', servidor_proprio: false },
		{ cnpj: '66666666000166', nome: 'Sem cadastro', servidor_proprio: false },
	]);
	empresasXkey.localizar.mockImplementation(async (cnpj) => {
		if (!EMPRESAS[cnpj]) throw Object.assign(new Error('Empresa não encontrada.'), { status: 404 });
		return { cnpj, ...EMPRESAS[cnpj] };
	});
});

describe('execução de um script, como o desktop', () => {
	test('troca banco_* pelos bancos da empresa, com e sem crase', () => {
		expect(renomearBancos('ALTER TABLE `banco_principal`.`t`; UPDATE banco_publico.x, banco_sped_efd.y', 'cli'))
			.toBe('ALTER TABLE `cli_principal`.`t`; UPDATE cli_publico.x, cli_sped_efd.y');
	});

	test('divide por ";" (sem os pedaços só de comentário) ou pelo marcador de gatilho', () => {
		expect(comandos('/***X***/\nA;\n\nB;\n/***fim***/')).toEqual(['/***X***/\nA', 'B']);
		expect(comandos('CREATE TRIGGER t BEGIN SET a = 1; SET b = 2; END/***TRIGGER***/DROP TRIGGER y')).toEqual(['CREATE TRIGGER t BEGIN SET a = 1; SET b = 2; END', 'DROP TRIGGER y']);
		expect(titulo('/***CRIANDO COLUNA X***/\n/***IGNORAR_FALHA***/\nALTER TABLE t')).toBe('CRIANDO COLUNA X');
	});

	test('não corta comando em ";" dentro de aspas (caso real da versão 4.3.5.7), crases ou comentários', () => {
		const script4357 = [
			"/***ADICIONANDO CAMPO***/\n/***IGNORAR_FALHA***/\nALTER TABLE `banco_publico`.`lista_servicos` ADD COLUMN `REGRA_RETENCAO_ISS` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'S = a retencao deste item vale no lugar da regra de ISS';",
			"/***ADICIONANDO CAMPO***/\n/***IGNORAR_FALHA***/\nALTER TABLE `banco_publico`.`lista_servicos` ADD COLUMN `RETEM_ISS_TOMADOR` ENUM('N','S') NOT NULL DEFAULT 'N' COMMENT 'Com REGRA_RETENCAO_ISS = S: S = tomador retem o ISS; N = nao retem';",
			"/***ADICIONANDO CAMPO***/\n/***IGNORAR_FALHA***/\nALTER TABLE `banco_publico`.`lista_servicos` ADD COLUMN `DESTACA_ISS_XML` ENUM('N','S') NOT NULL DEFAULT 'S' COMMENT 'Com REGRA_RETENCAO_ISS = S: S = envia o ISS no XML nacional; N = XML sem o ISS';",
		].join('\n\n');
		const lista = comandos(script4357);
		expect(lista).toHaveLength(3);
		expect(lista[1]).toContain("COMMENT 'Com REGRA_RETENCAO_ISS = S: S = tomador retem o ISS; N = nao retem'");
		expect(lista[2]).toContain("COMMENT 'Com REGRA_RETENCAO_ISS = S: S = envia o ISS no XML nacional; N = XML sem o ISS'");

		// Aspas escapadas (\' e ''), aspas duplas, comentário de bloco e de linha com ";"
		const misto = [
			"/* aviso; nao cortar */ INSERT INTO `t` (`a;b`) VALUES ('it\\'s ok; ''sim;nao''', \"texto;duplo\");",
			"-- comentario; de linha\nUPDATE t SET x = 1;",
		].join('\n');
		expect(comandos(misto)).toHaveLength(2);
	});

	test('procedure/gatilho sem /***TRIGGER***/ sai inteiro, um comando por bloco (4.2.9.3 parada em 23/12/2026)', () => {
		const { blocoCortado } = servico._teste;
		// como a 4.2.9.3: DROP e CREATE com ";", CASE e IF dentro, texto com "END;" e o primeiro END sem ";" depois
		const bu = 'CREATE TRIGGER `f`.`bu` BEFORE UPDATE ON `f`.`t` FOR EACH ROW\r\nBEGIN\r\n  DECLARE v INT DEFAULT IF(1, 2, 3);\r\n  IF NEW.END > 0 THEN\r\n    SET v = CASE v WHEN 1 THEN 2 ELSE 3 END;\r\n  END IF;\r\n'
			+ "  CASE v WHEN 1 THEN BEGIN SET v = 2; END; ELSE SET v = 3; END CASE; -- fim; END\r\n  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'nao; END; pode';\r\nEND";
		const proc = 'CREATE DEFINER=`root`@`%` PROCEDURE p.x(IN a INT)\nsair: BEGIN\n  laco: LOOP SET a = a + 1; IF a > 5 THEN LEAVE laco; END IF; END LOOP laco;\n  WHILE a > 0 DO SET a = a - 1; END WHILE;\nEND sair';
		const script = `/***A***/\r\nDROP TRIGGER IF EXISTS f.bu;\r\n\r\n/***B***/\r\n${bu}\r\n\r\n/***C***/\r\nDROP PROCEDURE IF EXISTS p.x;\n${proc};\nCALL p.x(1);\nUPDATE t SET a = CASE WHEN 1 THEN 2 END;\nALTER TABLE t ADD b INT;`;
		expect(comandos(script)).toEqual(['/***A***/\r\nDROP TRIGGER IF EXISTS f.bu', `/***B***/\r\n${bu}`, '/***C***/\r\nDROP PROCEDURE IF EXISTS p.x', proc, 'CALL p.x(1)', 'UPDATE t SET a = CASE WHEN 1 THEN 2 END', 'ALTER TABLE t ADD b INT']);
		expect(blocoCortado(script)).toBe(false);
		// gatilho de um comando só, sem BEGIN
		expect(comandos('CREATE TRIGGER t BEFORE INSERT ON x FOR EACH ROW SET NEW.a = 1;\nDROP TABLE y;')).toHaveLength(2);
	});

	test('bloco cortado de verdade (BEGIN sem END ou END sobrando) é recusado; comando comum e marcador, não', () => {
		const { blocoCortado } = servico._teste;
		expect(blocoCortado('CREATE PROCEDURE p.x()\nBEGIN\n  DECLARE a INT;\n  SET a = 1;\nUPDATE t SET a = 1;')).toBe(true);
		expect(blocoCortado('SET @a = 1;\nEND;')).toBe(true);
		expect(blocoCortado('CREATE PROCEDURE p.x() BEGIN SET @a = 1; END\n/***TRIGGER***/\nCALL p.x()')).toBe(false);
		expect(blocoCortado('/***CREATE TRIGGER antigo: BEGIN***/\nALTER TABLE t ADD COLUMN a INT;\nUPDATE t SET a = 1;')).toBe(false);
	});
});

describe('todas as empresas', () => {
	test('um banco por vez: aplica as pendentes, anota as versões e mostra empresa a empresa', async () => {
		const res = await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		expect(res.statusCode).toBe(202);
		expect(acessoRestrito.listarEmpresas).toHaveBeenCalledWith('suporte@xkey', 'certa');
		const s = await fim();
		expect(s.situacao).toBe('concluido');
		const porNome = Object.fromEntries(s.empresas.map((e) => [e.nome, e]));

		// Alfa: as três versões, com a falha ignorada na 4.3.4.8 e os mockBancos trocados
		expect(porNome['Alfa Matriz']).toEqual(expect.objectContaining({ situacao: 'atualizado', prefixo: 'alfa', versoes_aplicadas: 3, falhas_ignoradas: 1, ultima_aplicada: '4.3.4.9' }));
		expect(mockBancos.alfa.inseridos).toEqual(['4.3.4.7', '4.3.4.8', '4.3.4.9']);
		expect(mockBancos.alfa.executados.join('\n')).toMatch(/`alfa_principal`\.`t`[\s\S]*alfa_publico\.cad_prod[\s\S]*alfa_xlog\.log[\s\S]*`alfa_principal`\.`empresa_parametros`/);
		// Filial no mesmo banco: não roda de novo
		expect(porNome['Alfa Filial']).toEqual(expect.objectContaining({ situacao: 'mesmo_banco', mesmo_banco_de: 'Alfa Matriz' }));
		// Servidor próprio já em dia; demo sem histórico fica de fora; sem cadastro na Xkey vira erro e segue
		expect(porNome.Beta).toEqual(expect.objectContaining({ situacao: 'ja_atualizado', externo: true }));
		expect(porNome.Demo.situacao).toBe('sem_historico');
		expect(mockBancos.demo.executados).toHaveLength(0);
		expect(porNome['Sem cadastro']).toEqual(expect.objectContaining({ situacao: 'erro', erro: 'Empresa não encontrada.' }));
		expect(s.contadores).toEqual(expect.objectContaining({ empresas: 6, atualizados: 2, ja_atualizados: 1, mesmo_banco: 1, sem_historico: 1, erros: 1 }));
		expect(controller._teste.lerChave({ headers: { 'x-chave-atualizacao': res.corpo.chave } })).toBe('suporte@xkey');
	});

	test('só as empresas escolhidas (cnpjs); lista vazia ou só com CNPJ fora do Acesso restrito: 422', async () => {
		const res = await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['44.444.444/0001-44', '99999999000199'] } });
		expect(res.statusCode).toBe(202);
		const s = await fim();
		expect(s.empresas.map((e) => e.nome)).toEqual(['Gama']);
		expect(s.empresas[0].situacao).toBe('atualizado');
		expect(mockBancos.alfa.inseridos).toEqual([]);

		let r = await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [] } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.erros).toEqual(['Escolha ao menos uma empresa para atualizar.']);
		r = await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['99999999000199'] } });
		expect(r.statusCode).toBe(422);
		expect(r.corpo.message).toMatch(/Nenhuma das empresas escolhidas/);
	});

	test('falha sem IGNORAR_FALHA: para aquele banco sem anotar a versão e segue para o próximo', async () => {
		mockCentrais[2].script = 'QUEBRA de verdade;';
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		const s = await fim();
		const alfa = s.empresas.find((e) => e.nome === 'Alfa Matriz');
		expect(alfa).toEqual(expect.objectContaining({ situacao: 'erro', versoes_aplicadas: 2 }));
		expect(alfa.erro).toMatch(/Versão 4\.3\.4\.9 \(QUEBRA de verdade\): Table 'x' doesn't exist/);
		expect(mockBancos.alfa.inseridos).toEqual(['4.3.4.7', '4.3.4.8']);
		expect(s.empresas.find((e) => e.nome === 'Gama').situacao).toBe('erro');
		expect(s.situacao).toBe('concluido');
	});

	test('versão com procedure sem /***TRIGGER***/: aplicada, com a procedure num comando só', async () => {
		mockCentrais[2].script = '/***IGNORAR_FALHA***/\nDROP PROCEDURE IF EXISTS banco_principal.p;\n\n/***IGNORAR_FALHA***/\nCREATE PROCEDURE banco_principal.p()\nBEGIN\n  DECLARE a INT;\n  SET a = 1;\nEND;';
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['44444444000144'] } });
		const s = await fim();
		expect(s.empresas[0]).toEqual(expect.objectContaining({ situacao: 'atualizado', versoes_aplicadas: 3 }));
		expect(mockBancos.gama.executados.filter((c) => /PROCEDURE/.test(c))).toEqual([
			'/***IGNORAR_FALHA***/\nDROP PROCEDURE IF EXISTS gama_principal.p',
			'/***IGNORAR_FALHA***/\nCREATE PROCEDURE gama_principal.p()\nBEGIN\n  DECLARE a INT;\n  SET a = 1;\nEND',
		]);
		expect(mockBancos.gama.inseridos).toEqual(['4.3.4.7', '4.3.4.8', '4.3.4.9']);
	});

	test('versão com a procedure cortada (sem o END): recusada sem executar nenhum comando dela', async () => {
		mockCentrais[2].script = 'DROP PROCEDURE IF EXISTS banco_principal.p;\nCREATE PROCEDURE banco_principal.p()\nBEGIN\n  DECLARE a INT;\n  SET a = 1;';
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['44444444000144'] } });
		const s = await fim();
		expect(s.empresas[0]).toEqual(expect.objectContaining({ situacao: 'erro', versoes_aplicadas: 2 }));
		expect(s.empresas[0].erro).toMatch(/Versão 4\.3\.4\.9: o script tem procedure\/função\/gatilho cortado .* Nada desta versão foi executado/);
		expect(mockBancos.gama.executados.join('\n')).not.toMatch(/PROCEDURE/);
		expect(mockBancos.gama.inseridos).toEqual(['4.3.4.7', '4.3.4.8']);
	});

	test('parar: termina o banco atual e deixa as seguintes como "parado"', async () => {
		let liberar;
		empresasXkey.localizar.mockImplementationOnce(async (cnpj) => { await new Promise((ok) => { liberar = ok; }); return { cnpj, ...EMPRESAS[cnpj] }; });
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		for (let i = 0; i < 100 && !liberar; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		const res = await pedir(controller.parar);
		expect(res.statusCode).toBe(200);
		liberar();
		const s = await fim();
		expect(s.situacao).toBe('parado');
		expect(s.empresas[0].situacao).toBe('atualizado');
		expect(s.empresas.slice(1).every((e) => e.situacao === 'parado')).toBe(true);
	});
});

describe('verificação (o que falta em cada banco, sem executar)', () => {
	const fimVerificacao = async () => {
		for (let i = 0; i < 200 && servico.situacao().verificacao.situacao === 'executando'; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		return servico.situacao().verificacao;
	};

	test('em dia, pendentes (da primeira à última), sem histórico e erro, sem executar nada', async () => {
		const res = await pedir(controller.verificar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		expect(res.statusCode).toBe(202);
		expect(controller._teste.lerChave({ headers: { 'x-chave-atualizacao': res.corpo.chave } })).toBe('suporte@xkey');
		const v = await fimVerificacao();
		expect(v).toEqual(expect.objectContaining({ situacao: 'concluido', total: 6, feitas: 6, ultima_versao: '4.3.4.9' }));
		expect(v.bancos['11111111000111']).toEqual(expect.objectContaining({ situacao: 'pendente', pendentes: 3, primeira_pendente: '4.3.4.7', ultima_pendente: '4.3.4.9', prefixo: 'alfa' }));
		expect(v.bancos['22222222000122']).toEqual(expect.objectContaining({ situacao: 'pendente', pendentes: 3 }));
		expect(v.bancos['33333333000133']).toEqual(expect.objectContaining({ situacao: 'em_dia', pendentes: 0 }));
		expect(v.bancos['55555555000155'].situacao).toBe('sem_historico');
		expect(v.bancos['66666666000166']).toEqual(expect.objectContaining({ situacao: 'erro', erro: 'Empresa não encontrada.' }));
		expect(Object.values(mockBancos).every((b) => !b.executados.length && !b.inseridos.length)).toBe(true);
	});

	test('a empresa atualizada passa a "em dia"; com erro, fica com o que ainda falta', async () => {
		mockCentrais[2].script = 'QUEBRA de verdade;';
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['11111111000111', '22222222000122', '44444444000144'] } });
		await fim();
		mockCentrais[2].script = 'SELECT 1;';
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['44444444000144'] } });
		await fim();
		const bancos = servico.situacao().verificacao.bancos;
		expect(bancos['11111111000111']).toEqual(expect.objectContaining({ situacao: 'erro', pendentes: 1, primeira_pendente: '4.3.4.9' }));
		expect(bancos['22222222000122'].situacao).toBe('erro'); // mesmo banco da Alfa Matriz
		expect(bancos['44444444000144']).toEqual(expect.objectContaining({ situacao: 'em_dia', pendentes: 0 }));
	});

	test('a atualização interrompe a verificação; verificar com atualização em andamento: 409', async () => {
		let liberar;
		empresasXkey.localizar.mockImplementationOnce(async (cnpj) => { await new Promise((ok) => { liberar = ok; }); return { cnpj, ...EMPRESAS[cnpj] }; });
		await pedir(controller.verificar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		for (let i = 0; i < 100 && !liberar; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		empresasXkey.localizar.mockImplementationOnce(() => new Promise(() => {}));
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['44444444000144'] } });
		liberar();
		const v = await fimVerificacao();
		expect(v).toEqual(expect.objectContaining({ situacao: 'parado', feitas: 1 }));
		const res = await pedir(controller.verificar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		expect(res.statusCode).toBe(409);
	});
});

describe('servidor próprio: pela API do cliente (o IP da Xkey é da rede interna dele)', () => {
	const API = 'https://cliente.exemplo';
	const DELTA = '77777777000177';
	const DELTA_FILIAL = '88888888000188';
	const chamadas = () => fetch.mock.calls.map(([url, op]) => ({ url, metodo: op.method, corpo: op.body ? JSON.parse(op.body) : null, chave: op.headers['x-chave-atualizacao'] }));
	const responder = (status, json) => ({ status, ok: status >= 200 && status < 300, json: async () => { if (json === null) throw new Error('HTML'); return json; } });

	beforeEach(() => {
		EMPRESAS[DELTA] = { prefixo: 'delta', ip: '192.168.10.251', urlApi: `${API}/` };
		EMPRESAS[DELTA_FILIAL] = { prefixo: 'delta', ip: '192.168.10.251', urlApi: API };
		mockBancos.delta = novoBanco(['4.3.4.6']);
		acessoRestrito.listarEmpresas.mockResolvedValue([
			{ cnpj: '44444444000144', nome: 'Gama', servidor_proprio: false },
			{ cnpj: DELTA, nome: 'Delta', servidor_proprio: true },
			{ cnpj: DELTA_FILIAL, nome: 'Delta Filial', servidor_proprio: true },
		]);
		// API do cliente: iniciar devolve executando; o 1º GET ainda executando, o 2º concluído
		let consultas = 0;
		fetch.mockImplementation(async (url, op) => {
			if (url === `${API}/atualizar_banco/iniciar`) {
				return responder(202, { situacao: 'executando', chave: 'chave-do-cliente', atual: { cnpj: DELTA, nome: 'Delta', etapa: 'Atualizando delta (192.168.10.251)' }, empresas: [{ cnpj: DELTA, situacao: 'atualizando' }, { cnpj: DELTA_FILIAL, situacao: 'aguardando' }] });
			}
			if (url === `${API}/atualizar_banco/verificar`) {
				return responder(202, { situacao: 'nenhuma', chave: 'chave-do-cliente', verificacao: { situacao: 'executando', bancos: {} } });
			}
			if (url === `${API}/atualizar_banco` && op.method === 'GET') {
				consultas += 1;
				if (consultas < 2) return responder(200, { situacao: 'executando', empresas: [{ cnpj: DELTA, situacao: 'atualizando', versao_atual: '4.3.4.8' }], verificacao: { situacao: 'executando', bancos: {} } });
				return responder(200, {
					situacao: 'concluido',
					empresas: [
						{ cnpj: DELTA, situacao: 'atualizado', prefixo: 'delta', servidor: '192.168.10.251', versoes_aplicadas: 3, ultima_aplicada: '4.3.4.9', falhas_ignoradas: 1 },
						{ cnpj: DELTA_FILIAL, situacao: 'mesmo_banco', mesmo_banco_de: 'Delta', prefixo: 'delta', servidor: '192.168.10.251' },
					],
					verificacao: { situacao: 'concluido', bancos: {
						[DELTA]: { situacao: 'em_dia', pendentes: 0, prefixo: 'delta', servidor: '192.168.10.251' },
						[DELTA_FILIAL]: { situacao: 'em_dia', pendentes: 0, prefixo: 'delta', servidor: '192.168.10.251' },
					} },
				});
			}
			return responder(404, null);
		});
	});

	afterEach(() => {
		delete EMPRESAS[DELTA];
		delete EMPRESAS[DELTA_FILIAL];
		delete mockBancos.delta;
	});

	test('atualiza pela API do cliente (uma chamada por cliente, remoto: true), sem conectar no IP interno, e mostra o andamento dela', async () => {
		const res = await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		expect(res.statusCode).toBe(202);
		const s = await fim();
		expect(s.situacao).toBe('concluido');
		const c = chamadas();
		expect(c[0]).toEqual({ url: `${API}/atualizar_banco/iniciar`, metodo: 'POST', chave: undefined, corpo: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA, DELTA_FILIAL], remoto: true } });
		expect(c.slice(1).every((x) => x.url === `${API}/atualizar_banco` && x.metodo === 'GET' && x.chave === 'chave-do-cliente')).toBe(true);
		expect(mysql.createConnection.mock.calls.some(([cfg]) => cfg.host === '192.168.10.251')).toBe(false);
		expect(mockBancos.delta.executados).toHaveLength(0);

		const porNome = Object.fromEntries(s.empresas.map((e) => [e.nome, e]));
		expect(porNome.Gama).toEqual(expect.objectContaining({ situacao: 'atualizado', versoes_aplicadas: 3 }));
		expect(porNome.Delta).toEqual(expect.objectContaining({ situacao: 'atualizado', externo: true, prefixo: 'delta', servidor: '192.168.10.251', versoes_aplicadas: 3, ultima_aplicada: '4.3.4.9', falhas_ignoradas: 1 }));
		expect(porNome['Delta Filial']).toEqual(expect.objectContaining({ situacao: 'mesmo_banco', mesmo_banco_de: 'Delta' }));
		expect(s.contadores).toEqual(expect.objectContaining({ atualizados: 2, mesmo_banco: 1, erros: 0 }));
		expect(s.verificacao.bancos[DELTA]).toEqual(expect.objectContaining({ situacao: 'em_dia', pendentes: 0 }));
		// A senha não aparece na situação
		expect(JSON.stringify(s)).not.toMatch(/certa/);
	});

	test('com remoto: true (chamada da API central) atualiza pelo IP, sem chamar a API do cliente', async () => {
		const res = await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA], remoto: true } });
		expect(res.statusCode).toBe(202);
		const s = await fim();
		expect(fetch).not.toHaveBeenCalled();
		expect(s.empresas[0]).toEqual(expect.objectContaining({ situacao: 'atualizado', servidor: '192.168.10.251', versoes_aplicadas: 3 }));
		expect(mockBancos.delta.inseridos).toEqual(['4.3.4.7', '4.3.4.8', '4.3.4.9']);
		// remoto só vale como true de verdade
		servico._teste.limpar();
		mockBancos.delta = novoBanco(['4.3.4.6']);
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA], remoto: 'true' } });
		await fim();
		expect(fetch).toHaveBeenCalled();
	});

	test('API do cliente fora do ar ou sem a atualização (versão antiga): erro nas empresas dela e a rotina segue', async () => {
		fetch.mockImplementationOnce(async () => { throw new Error('getaddrinfo ENOTFOUND cliente.exemplo'); });
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		let s = await fim();
		expect(s.situacao).toBe('concluido');
		const delta = s.empresas.filter((e) => e.externo);
		expect(delta.every((e) => e.situacao === 'erro' && /A API do cliente \(https:\/\/cliente\.exemplo\/\) não respondeu: getaddrinfo ENOTFOUND/.test(e.erro))).toBe(true);
		expect(s.empresas.find((e) => e.nome === 'Gama').situacao).toBe('atualizado');
		expect(s.verificacao.bancos[DELTA]).toEqual(expect.objectContaining({ situacao: 'erro' }));

		servico._teste.limpar();
		fetch.mockImplementationOnce(async () => responder(404, null));
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA] } });
		s = await fim();
		expect(s.empresas[0].erro).toMatch(/não tem a atualização de banco \(API desatualizada ou endereço errado; respondeu 404\)/);

		servico._teste.limpar();
		fetch.mockImplementationOnce(async () => responder(503, { message: 'A conexão com o cadastro central de scripts não está configurada nesta API (XKEYHOSTS_DB_PASSWORD no .env).' }));
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA] } });
		s = await fim();
		expect(s.empresas[0].erro).toMatch(/^API do cliente \(https:\/\/cliente\.exemplo\/\): A conexão com o cadastro central/);
	});

	test('parar durante o cliente pede para parar lá também', async () => {
		let liberar;
		const original = fetch.getMockImplementation();
		fetch.mockImplementation(async (url, op) => {
			if (url.endsWith('/atualizar_banco') && op.method === 'GET' && !liberar) await new Promise((ok) => { liberar = ok; });
			return original(url, op);
		});
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA] } });
		for (let i = 0; i < 100 && !liberar; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		await pedir(controller.parar);
		liberar();
		await fim();
		expect(chamadas().some((x) => x.url === `${API}/atualizar_banco/parar` && x.metodo === 'POST' && x.chave === 'chave-do-cliente')).toBe(true);
	});

	test('API do cliente sem andamento (mesma resposta por TRAVADA_MS): força a parada lá e a rotina segue', async () => {
		servico._teste.esperas(0, 0, 2, 30);
		const original = fetch.getMockImplementation();
		fetch.mockImplementation(async (url, op) => {
			if (url === `${API}/atualizar_banco` && op.method === 'GET') return responder(200, { situacao: 'executando', empresas: [{ cnpj: DELTA, situacao: 'atualizando', versao_atual: '4.3.4.8' }] });
			return original(url, op);
		});
		await pedir(controller.iniciar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA] } });
		const s = await fim();
		expect(s.situacao).toBe('concluido');
		expect(s.empresas[0].situacao).toBe('erro');
		expect(s.empresas[0].erro).toMatch(/sem andamento há mais de/);
		expect(chamadas().some((x) => x.url === `${API}/atualizar_banco/parar` && x.corpo && x.corpo.forcar === true)).toBe(true);
	});

	test('verificação: as do cliente conferidas pela API dele (cnpjs e remoto: true)', async () => {
		const res = await pedir(controller.verificar, { body: { email: 'suporte@xkey', senha: 'certa' } });
		expect(res.statusCode).toBe(202);
		let v;
		for (let i = 0; i < 200; i += 1) {
			v = servico.situacao().verificacao;
			if (v.situacao !== 'executando') break;
			await new Promise((ok) => setTimeout(ok, 5));
		}
		expect(v).toEqual(expect.objectContaining({ situacao: 'concluido', total: 3, feitas: 3 }));
		expect(chamadas()[0]).toEqual(expect.objectContaining({ url: `${API}/atualizar_banco/verificar`, corpo: { email: 'suporte@xkey', senha: 'certa', cnpjs: [DELTA, DELTA_FILIAL], remoto: true } }));
		expect(v.bancos[DELTA]).toEqual(expect.objectContaining({ situacao: 'em_dia', servidor: '192.168.10.251' }));
		expect(v.bancos['44444444000144']).toEqual(expect.objectContaining({ situacao: 'pendente', pendentes: 3 }));
		expect(mysql.createConnection.mock.calls.some(([cfg]) => cfg.host === '192.168.10.251')).toBe(false);
	});

	test('verificar só as escolhidas (cnpjs); lista inválida: 422', async () => {
		fetch.mockImplementation(async () => { throw new Error('não deveria chamar'); });
		await pedir(controller.verificar, { body: { email: 'suporte@xkey', senha: 'certa', cnpjs: ['44444444000144'] } });
		for (let i = 0; i < 200 && servico.situacao().verificacao.situacao === 'executando'; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		expect(servico.situacao().verificacao).toEqual(expect.objectContaining({ situacao: 'concluido', total: 1 }));
		expect(fetch).not.toHaveBeenCalled();
		expect((await pedir(controller.verificar, { body: { email: 'a', senha: 'b', cnpjs: [] } })).statusCode).toBe(422);
	});
});

describe('rotas', () => {
	test('acompanhar e parar sem chave, com chave vencida ou de outro tipo: 401', async () => {
		const jwt = require('jsonwebtoken');
		const chaves = [undefined, 'qualquer', jwt.sign({ t: 'liberacao_preco', email: 'a' }, process.env.SECRET), jwt.sign({ t: 'atualizar_banco', email: 'a' }, process.env.SECRET, { expiresIn: -10 })];
		for (const chave of chaves) {
			for (const fn of [controller.situacao, controller.parar]) {
				const res = await pedir(fn, { headers: chave ? { 'x-chave-atualizacao': chave } : {} });
				expect(res.statusCode).toBe(401);
			}
		}
		expect((await pedir(controller.situacao)).statusCode).toBe(200);
	});

	test('sem e-mail ou senha: 422; senha errada na Xkey: 401 da Xkey; sem a conexão central: 503', async () => {
		let res = await pedir(controller.iniciar, { body: {} });
		expect(res.statusCode).toBe(422);
		expect(res.corpo.erros).toEqual(['Informe o e-mail do Acesso restrito.', 'Informe a senha do Acesso restrito.']);
		acessoRestrito.listarEmpresas.mockRejectedValueOnce(Object.assign(new Error('E-mail ou senha inválidos.'), { status: 401 }));
		res = await pedir(controller.iniciar, { body: { email: 'a', senha: 'errada' } });
		expect(res.statusCode).toBe(401);
		delete process.env.XKEYHOSTS_DB_PASSWORD;
		res = await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa' } });
		expect(res.statusCode).toBe(503);
		expect(servico.situacao().situacao).toBe('nenhuma');
	});

	test('outra em andamento: 409; parar sem nenhuma: 409', async () => {
		expect((await pedir(controller.parar)).statusCode).toBe(409);
		empresasXkey.localizar.mockImplementation(() => new Promise(() => {}));
		await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa' } });
		const res = await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa' } });
		expect(res.statusCode).toBe(409);
		expect(res.corpo.message).toMatch(/Já existe uma atualização em andamento/);
	});

	test('forçar parada: encerra na hora a atualização presa e libera iniciar de novo', async () => {
		empresasXkey.localizar.mockImplementationOnce(() => new Promise(() => {})); // Xkey que nunca responde
		await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa', cnpjs: ['44444444000144'] } });
		expect((await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa' } })).statusCode).toBe(409);
		const res = await pedir(controller.parar, { body: { forcar: true } });
		expect(res.statusCode).toBe(200);
		expect(res.corpo).toEqual(expect.objectContaining({ situacao: 'parado', erro: 'Parada forçada por suporte@xkey.' }));
		expect(res.corpo.empresas[0].situacao).toBe('parado');
		const nova = await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa', cnpjs: ['44444444000144'] } });
		expect(nova.statusCode).toBe(202);
		const s = await fim();
		expect(s.situacao).toBe('concluido');
		expect(s.empresas[0].situacao).toBe('atualizado');
	});

	test('sem andamento por TRAVADA_MS: a situação avisa e o próximo iniciar encerra a anterior', async () => {
		servico._teste.esperas(0, 0, 0, -1);
		empresasXkey.localizar.mockImplementationOnce(() => new Promise(() => {}));
		await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa', cnpjs: ['44444444000144'] } });
		const antiga = servico._teste.tarefa();
		expect(servico.situacao().travada).toBe(true);
		const res = await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa', cnpjs: ['44444444000144'] } });
		expect(res.statusCode).toBe(202);
		expect(antiga).toEqual(expect.objectContaining({ situacao: 'parado' }));
		expect(antiga.erro).toMatch(/^Encerrada sem andamento/);
		expect((await fim()).empresas[0].situacao).toBe('atualizado');
	});

	test('forçada no meio de um banco: termina o comando preso e não aplica a versão seguinte', async () => {
		let liberar;
		mockTrava = new Promise((ok) => { liberar = ok; });
		mockCentrais[0].script = 'UPDATE banco_principal.t SET TRAVA = 1;';
		await pedir(controller.iniciar, { body: { email: 'a', senha: 'certa', cnpjs: ['44444444000144'] } });
		const antiga = servico._teste.tarefa();
		for (let i = 0; i < 100 && antiga.empresas[0].situacao !== 'atualizando'; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		await new Promise((ok) => setTimeout(ok, 5));
		await pedir(controller.parar, { body: { forcar: true } });
		liberar();
		for (let i = 0; i < 100 && !antiga.empresas[0].fim; i += 1) await new Promise((ok) => setTimeout(ok, 5));
		await new Promise((ok) => setTimeout(ok, 20));
		expect(mockBancos.gama.inseridos).toEqual(['4.3.4.7']);
		expect(antiga.situacao).toBe('parado');
		expect(antiga.empresas[0].situacao).toBe('parado');
	});
});
