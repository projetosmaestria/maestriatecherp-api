const { Readable } = require('stream');
const { trocarPrefixo, porLinha, lerCatalogos } = require('../../services/implantacao/clonar');
const servidores = require('../../services/implantacao/servidor');

/* Implantação de cliente novo: a cópia da base modelo (troca de prefixo, catálogos) e as regras de servidor. */

describe('Implantação: troca de prefixo do dump', () => {
	test('troca o banco entre crases, depois de separador, e tira AUTO_INCREMENT e DEFINER', () => {
		const origem = 'CREATE ALGORITHM=UNDEFINED DEFINER=`root`@`localhost` SQL SECURITY DEFINER VIEW `modelo_principal`.`vcp` AS select a from modelo_publico.cad_prod join `modelo_financeiro`.`ct_receb`';
		const r = trocarPrefixo(origem, 'modelo', 'cliente1');
		expect(r).toContain('`cliente1_principal`.`vcp`');
		expect(r).toContain('cliente1_publico.cad_prod');
		expect(r).toContain('`cliente1_financeiro`.`ct_receb`');
		expect(r).not.toContain('modelo_');
		// sai o DEFINER=`usuário`@`host` (o objeto passa a ser de quem importa); o SQL SECURITY DEFINER do mysqldump fica
		expect(r).not.toMatch(/DEFINER=/);
		expect(r).toContain('SQL SECURITY DEFINER');
		expect(trocarPrefixo(') ENGINE=InnoDB AUTO_INCREMENT=1234 DEFAULT CHARSET=latin1;', 'modelo', 'x')).toBe(') ENGINE=InnoDB DEFAULT CHARSET=latin1;');
	});

	test('tira o que o MySQL 8 recusa e o 5.6 aceitava: ROW_FORMAT=FIXED/COMPACT em InnoDB e NO_AUTO_CREATE_USER no sql_mode', () => {
		expect(trocarPrefixo(") ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=FIXED COMMENT='x';", 'modelo', 'x')).toBe(") ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='x';");
		expect(trocarPrefixo(") ENGINE=InnoDB DEFAULT CHARSET=latin1 ROW_FORMAT=COMPACT COMMENT='Parâmetros para NF-e';", 'modelo', 'x')).toBe(") ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Parâmetros para NF-e';");
		expect(trocarPrefixo(') ENGINE=InnoDB ROW_FORMAT=DYNAMIC;', 'modelo', 'x')).toBe(') ENGINE=InnoDB ROW_FORMAT=DYNAMIC;');
		expect(trocarPrefixo("/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION' */ ;;", 'modelo', 'x'))
			.toBe("/*!50003 SET sql_mode              = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION' */ ;;");
		expect(trocarPrefixo("SET sql_mode = 'NO_AUTO_CREATE_USER,STRICT_TRANS_TABLES'", 'modelo', 'x')).toBe("SET sql_mode = 'STRICT_TRANS_TABLES'");
		expect(trocarPrefixo("SET sql_mode = 'STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER'", 'modelo', 'x')).toBe("SET sql_mode = 'STRICT_TRANS_TABLES'");
		expect(trocarPrefixo("SET sql_mode = 'NO_AUTO_CREATE_USER'", 'modelo', 'x')).toBe("SET sql_mode = ''");
	});

	test('não mexe em tabela ou coluna que só se parece com o prefixo', () => {
		// Só vale o nome de banco (prefixo + banco da implantação), inteiro
		expect(trocarPrefixo('CREATE TABLE `modelo_veic` (`modelo_id` int)', 'modelo', 'x')).toBe('CREATE TABLE `modelo_veic` (`modelo_id` int)');
		expect(trocarPrefixo('texto modelo_historico', 'modelo', 'x')).toBe('texto modelo_historico');
		expect(trocarPrefixo('modelo_principalx e `modelo_principal_log`', 'modelo', 'x')).toBe('modelo_principalx e `modelo_principal_log`');
		expect(trocarPrefixo('`modelo_principal`.`modelo_veic`', 'modelo', 'x')).toBe('`x_principal`.`modelo_veic`');
		expect(trocarPrefixo('FROM modelo_sped_efd.t', 'modelo', 'x')).toBe('FROM x_sped_efd.t');
	});

	test('porLinha aplica a troca em cada linha, sem partir acentos entre blocos', async () => {
		const texto = 'CREATE TABLE `modelo_principal`.`t` (\n  `descrição` varchar(10) COMMENT \'ação\'\n);\nINSERT INTO modelo_publico.t VALUES (\'é\');';
		const buffer = Buffer.from(texto, 'utf8');
		// blocos de 7 bytes: parte os caracteres de 2 bytes
		const blocos = [];
		for (let i = 0; i < buffer.length; i += 7) blocos.push(buffer.subarray(i, i + 7));
		const saida = [];
		await new Promise((ok, falha) => {
			Readable.from(blocos).pipe(porLinha((l) => trocarPrefixo(l, 'modelo', 'novo')))
				.on('data', (d) => saida.push(d.toString('utf8'))).on('end', ok).on('error', falha);
		});
		const r = saida.join('');
		expect(r).toContain('`novo_principal`.`t`');
		expect(r).toContain('novo_publico.t');
		expect(r).toContain('`descrição`');
		expect(r).toContain("COMMENT 'ação'");
		expect(r).toContain("VALUES ('é');");
	});
});

describe('Implantação: lista de catálogos (implantacao/catalogos.txt)', () => {
	const lista = lerCatalogos();
	const nomes = lista.map((c) => `${c.banco}.${c.tabela}`);

	test('traz os catálogos oficiais e as versões anotadas', () => {
		['publico.municipios', 'publico.class_fiscal', 'publico.regras_cfop', 'principal.permissoes_funcoes', 'principal.versao_script_sax', 'principal.parametros'].forEach((t) => expect(nomes).toContain(t));
	});

	test('não traz nenhuma tabela de cadastro, movimento ou token de cliente', () => {
		['principal.empresas', 'publico.cad_vend', 'publico.cad_clie', 'publico.cad_prod', 'principal.parametro_api_sax', 'principal.transacoes', 'principal.permissoes'].forEach((t) => expect(nomes).not.toContain(t));
	});

	test('cada banco é um banco da implantação', () => {
		lista.forEach((c) => expect(servidores.BANCOS).toContain(c.banco));
	});
});

describe('Implantação: servidor de destino', () => {
	const env = { ...process.env };
	afterEach(() => { process.env = { ...env }; });

	test('com DB_LOCAL_HOST vale ele e o IP informado é ignorado', () => {
		process.env.DB_USER = 'u'; process.env.DB_PASSWORD = 's'; process.env.DB_LOCAL_HOST = '192.168.100.241';
		expect(servidores.servidorDestino('200.1.1.1').host).toBe('192.168.100.241');
	});

	test('sem DB_LOCAL_HOST usa o IP informado', () => {
		process.env.DB_USER = 'u'; process.env.DB_PASSWORD = 's'; delete process.env.DB_LOCAL_HOST; delete process.env.IMPLANTACAO_SERVIDORES;
		expect(servidores.servidorDestino('200.1.1.1')).toMatchObject({ host: '200.1.1.1', user: 'u' });
	});

	test('com IMPLANTACAO_SERVIDORES só os IPs da lista (403)', () => {
		process.env.DB_USER = 'u'; process.env.DB_PASSWORD = 's'; delete process.env.DB_LOCAL_HOST; process.env.IMPLANTACAO_SERVIDORES = '10.0.0.1, 10.0.0.2';
		expect(servidores.servidorDestino('10.0.0.2').host).toBe('10.0.0.2');
		expect(() => servidores.servidorDestino('200.1.1.1')).toThrow(/não está liberado/);
		try { servidores.servidorDestino('200.1.1.1'); } catch (e) { expect(e.status).toBe(403); }
	});

	test('sem credenciais do banco responde 503', () => {
		delete process.env.DB_USER; delete process.env.DB_PASSWORD; delete process.env.DB_LOCAL_HOST;
		try { servidores.servidorDestino('10.0.0.1'); throw new Error('não lançou'); } catch (e) { expect(e.status).toBe(503); }
	});

	test('o prefixo da base modelo é validado', () => {
		process.env.MODELO_PREFIXO = 'x; drop';
		expect(() => servidores.prefixoModelo()).toThrow(/MODELO_PREFIXO/);
		delete process.env.MODELO_PREFIXO;
		expect(servidores.prefixoModelo()).toBe('modelo');
	});
});
