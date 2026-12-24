/*
 * Testes da Gestão de Vendas (services/vendas/gestao_vendas): tags e escape dos modelos de e-mail, cadastros simples
 * (Catálogos/Frotas), lotes (gravação por diferença), layout das etiquetas e o envio do e-mail personalizado com um
 * servidor de e-mail falso. Leitura e gravação também foram testadas nos bancos reais (gravação em transação desfeita;
 * nenhum e-mail enviado).
 * Rodar: npx jest test/vendas/gestao_vendas
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn(), transaction: (fn) => fn('TR') }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/gestao_vendas/modelo_email_regras');

describe('modelos de e-mail: escape e tags', () => {
	test('escape do desktop (" e \\) ida e volta', () => {
		const t = 'Olá "cliente" C:\\pasta';
		expect(regras.escapar(t)).toBe('Olá ¤cliente¤ C:¥pasta');
		expect(regras.desfazerEscape(regras.escapar(t))).toBe(t);
	});
	test('blob em Windows-1252 como o desktop (ida e volta; fora do cp1252 vira ?)', () => {
		const buf = regras.paraCp1252('Ação — »C1[000] “x” € 漢');
		expect([...buf.slice(1, 3)]).toEqual([0xE7, 0xE3]);
		expect(buf.includes(0x97) && buf.includes(0xBB) && buf.includes(0x80)).toBe(true);
		expect(regras.deCp1252(buf)).toBe('Ação — »C1[000] “x” € ?');
		expect(regras.deCp1252('texto')).toBe('texto');
	});
	test('tags com largura 0 (inteira) e com largura (cortada/completada); desconhecidas ficam', () => {
		const v = regras.valores({ empresa: { razao_social: 'EMPRESA X', endereco: 'RUA A', numero: '10', complemento: 'SALA 2' }, cliente: { nome: 'JOSE DA SILVA', email: 'j@x.com' }, hoje: '2026-11-28' });
		expect(v.E4).toBe('RUA A, 10 - SALA 2');
		expect(regras.aplicar('Prezado »C1[000], da »E1[000].', v)).toBe('Prezado JOSE DA SILVA, da EMPRESA X.');
		expect(regras.aplicar('[»C1[004]]', v)).toBe('[JOSE]');
		expect(regras.aplicar('[»E1[012]]', v)).toBe('[EMPRESA X   ]');
		expect(regras.aplicar('»X2[000]', v)).toBe('28 DE NOVEMBRO DE 2026');
		expect(regras.aplicar('Valor »G2[000] e »D0[000]', v)).toBe('Valor »G2[000] e j@x.com');
		expect(regras.semValor('»G2[000] »C1[000] »N0[000]')).toEqual(['G2', 'N0']);
		expect(regras.tag('C1', 30)).toBe('»C1[030]');
	});
});

describe('modelos de e-mail: validação', () => {
	test('descrição gravada como digitada (sem forçar maiúsculas)', () => {
		const modelos = require('../../services/vendas/gestao_vendas/modelos_email');
		const v = modelos.validar({ descricao: '  Boas   vindas ', destinatario: 'c', formato: 'm', empresa: 1, configuracao: 'Olá' }, {});
		expect(v.problemas).toEqual([]);
		expect(v.d).toMatchObject({ descricao: 'Boas vindas', destinatario: 'C', formato: 'M' });
	});
});

describe('modelos de e-mail: listagem, colunas, filtro avançado e exclusão', () => {
	const ctx = { filiais: ' AND m.LIG_ID_FILIAL IN (1)', empresas: [1] };
	let b;
	let modelos;
	let consultas;
	let existentes;
	const linha = (id) => ({ id, descricao: `MODELO ${id}`, empresa: 1, empresa_nome: 'X', formato: 'M', destinatario: 'C', data_cadastro: '2026-01-01', col_tamanho: '30', configuracao: regras.paraCp1252('»C1[000] »C1[010] »G1[000]') });
	beforeEach(() => {
		jest.resetModules();
		b = require('../../services/financeiro/baixa/banco');
		modelos = require('../../services/vendas/gestao_vendas/modelos_email');
		consultas = [];
		existentes = [4, 7];
		jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
		jest.spyOn(b, 'executar').mockImplementation(async () => 1);
		jest.spyOn(b, 'consultar').mockImplementation(async (sql, p) => {
			consultas.push({ sql, p });
			if (/COUNT\(\*\)/.test(sql)) return [{ total: 2 }];
			if (/m\.ID = :id/.test(sql)) return existentes.includes(p.id) ? [linha(p.id)] : [];
			return [linha(4)];
		});
	});
	afterEach(() => jest.restoreAllMocks());

	test('sem parâmetros: ordem pela descrição, só empresas liberadas e sem ler o texto', async () => {
		const r = await modelos.listar({}, ctx);
		const { sql } = consultas[1];
		expect(sql).toContain('ORDER BY m.DESCRICAO, m.ID LIMIT 25 OFFSET 0');
		expect(sql).toContain('AND m.LIG_ID_FILIAL IN (1)');
		expect(sql).not.toContain('m.CONFIGURACAO');
		expect(r.data[0]).not.toHaveProperty('tags');
	});
	test('colunas opcionais: tamanho no SQL, tags contadas do texto; ordem pela coluna', async () => {
		const r = await modelos.listar({ colunas: 'descricao,tamanho,tags,tags_sem_valor', ordem: '[{"campo":"tamanho","ordem":"desc"}]' }, ctx);
		expect(consultas[1].sql).toContain('ORDER BY `col_tamanho` DESC, m.ID DESC');
		expect(r.data[0]).toMatchObject({ col_tamanho: 30, tags: 3, tags_sem_valor: ['G1'] });
		expect(r.data[0]).not.toHaveProperty('configuracao');
	});
	test('ordem desconhecida ou de coluna calculada usa a padrão', async () => {
		await modelos.listar({ colunas: 'descricao,tags', ordem: '[{"campo":"tags","ordem":"asc"}]' }, ctx);
		expect(consultas[1].sql).toContain('ORDER BY m.DESCRICAO, m.ID');
	});
	test('busca pela descrição (curingas literais) ou pelo código; só o total', async () => {
		expect(await modelos.listar({ texto: '50%', somente_total: '1' }, ctx)).toEqual({ total: 2 });
		expect(consultas).toHaveLength(1);
		expect(consultas[0].p).toMatchObject({ txt: '%50\\%%', codigo: -1 });
		await modelos.listar({ texto: '4' }, ctx);
		expect(consultas[1].p).toMatchObject({ txt: '%4%', codigo: 4 });
	});
	test('filtro avançado: texto do modelo como parâmetro; campo inválido responde 422', async () => {
		await modelos.listar({ avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'texto', operador: 'contem', valor: 'prezado' }] }) }, ctx);
		expect(consultas[0].sql).toContain('CONVERT(m.CONFIGURACAO USING latin1)');
		expect(consultas[0].p).toMatchObject({ fa0: '%prezado%' });
		consultas.length = 0;
		await modelos.listar({ avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'formato', operador: 'em', valor: ['M'] }, { campo: 'destinatario', operador: 'nao_em', valor: ['F'] }] }) }, ctx);
		expect(consultas[0].p).toMatchObject({ fa0: ['M'], fa1: ['F'] });
		await expect(modelos.listar({ avancado: JSON.stringify({ op: 'E', itens: [{ campo: 'x', operador: 'igual', valor: 1 }] }) }, ctx)).rejects.toMatchObject({ status: 422 });
	});
	test('exclusão em lote é tudo ou nada', async () => {
		expect((await modelos.excluir(['7', '4', '7'], ctx)).antes.map((m) => m.id)).toEqual([4, 7]);
		expect(b.executar).toHaveBeenCalledWith(expect.stringContaining('ID IN (:ids)'), { ids: [4, 7] }, 'TR');
		b.executar.mockClear();
		await expect(modelos.excluir([4, 9], ctx)).rejects.toMatchObject({ status: 409, message: expect.stringContaining('código 9') });
		await expect(modelos.excluir(9, ctx)).rejects.toMatchObject({ status: 404 });
		await expect(modelos.excluir(['x'], ctx)).rejects.toMatchObject({ status: 422 });
		expect(b.executar).not.toHaveBeenCalled();
	});
	test('catálogos: colunas padrão, tags sem ordenação e opções das listas', () => {
		const f = require('../../services/vendas/gestao_vendas/modelos_email_filtros');
		const grid = require('../../utils/colunas_grid');
		expect(grid.colunasPadrao(f.colunas())).toEqual(['codigo', 'descricao', 'empresa', 'destinatario', 'formato', 'data_cadastro']);
		expect(grid.catalogoPublico(f.colunas()).filter((c) => !c.ordem).map((c) => c.coluna)).toEqual(['tags', 'tags_sem_valor']);
		expect(f.opcoes([{ codigo: 1, texto: '01 - X' }])).toMatchObject({ empresa: [{ valor: '1', texto: '01 - X' }], formato: [{ valor: 'M' }, { valor: 'H' }] });
	});
});

describe('cadastros simples (Catálogos e Frotas)', () => {
	let b;
	let simples;
	let estado;
	beforeEach(() => {
		jest.resetModules();
		b = require('../../services/financeiro/baixa/banco');
		simples = require('../../services/vendas/gestao_vendas/cadastro_simples');
		estado = { linhas: { 5: { id: 5, descricao: 'CATALOGO A', ativo: 'S', data_cadastro: '2026-01-01' } }, repetida: null, usos: 0, sql: [] };
		jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
		jest.spyOn(b, 'consultar').mockImplementation(async (sql, p) => {
			if (/UPPER\(TRIM\(DESCRICAO\)\)/.test(sql)) return estado.repetida ? [{ id: estado.repetida }] : [];
			if (/COUNT\(\*\) n/.test(sql)) return [{ n: estado.usos }];
			if (/WHERE x\.(ID|ID_FROTA) = :id/.test(sql)) return estado.linhas[p.id] ? [estado.linhas[p.id]] : [];
			return [];
		});
		jest.spyOn(b, 'executar').mockImplementation(async (sql, p) => { estado.sql.push(sql); if (/^UPDATE/.test(sql.trim())) Object.assign(estado.linhas[p.id], { descricao: p.descricao, ativo: p.ativo }); return 1; });
		jest.spyOn(b, 'inserir').mockImplementation(async (sql, p) => { estado.linhas[9] = { id: 9, descricao: p.descricao, ativo: p.ativo, data_cadastro: p.hoje }; return 9; });
	});
	afterEach(() => jest.restoreAllMocks());

	test('validação: descrição sem espaços extras, como digitada, obrigatória e até 100', () => {
		expect(simples.catalogos.validar({ descricao: '  verão   2026 ', ativo: 'N' })).toMatchObject({ descricao: 'verão 2026', ativo: 'N', problemas: [] });
		expect(simples.catalogos.validar({ descricao: '   ' }).problemas).toEqual(['Informe a descrição.']);
		expect(simples.frotas.validar({ descricao: 'x'.repeat(101) }).problemas[0]).toMatch(/100/);
	});
	test('novo, alterar e descrição repetida', async () => {
		const n = await simples.catalogos.salvar(null, { descricao: 'novo' });
		expect(n.depois).toMatchObject({ id: 9, descricao: 'novo', ativo: true });
		const a = await simples.catalogos.salvar(5, { descricao: 'outro', ativo: false });
		expect(a.antes.descricao).toBe('CATALOGO A');
		expect(a.depois).toMatchObject({ descricao: 'outro', ativo: false });
		estado.repetida = 7;
		await expect(simples.catalogos.salvar(5, { descricao: 'x' })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/código 7/) });
	});
	test('descrição repetida conferida sem diferenciar maiúsculas de minúsculas', async () => {
		await simples.catalogos.salvar(null, { descricao: 'Linha Leve' });
		const sql = b.consultar.mock.calls.map((c) => c[0]).find((s) => /UPPER\(TRIM\(DESCRICAO\)\)/.test(s));
		expect(sql).toMatch(/UPPER\(TRIM\(DESCRICAO\)\) = UPPER\(:d\)/);
	});
	test('exclusão recusada quando em uso; permitida sem uso', async () => {
		estado.usos = 3;
		await expect(simples.catalogos.excluir(5)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/3 lotes/) });
		estado.usos = 0;
		await expect(simples.catalogos.excluir(5)).resolves.toMatchObject({ antes: { id: 5 } });
		expect(estado.sql.some((s) => /DELETE FROM principal\.catalogos WHERE ID = :id/.test(s))).toBe(true);
		await expect(simples.frotas.excluir(99)).rejects.toMatchObject({ status: 404 });
	});
});

describe('lotes: gravação por diferença', () => {
	let b;
	let lotes;
	let estado;
	beforeEach(() => {
		jest.resetModules();
		b = require('../../services/financeiro/baixa/banco');
		lotes = require('../../services/vendas/gestao_vendas/lotes');
		estado = {
			lote: { id: 3, catalogo: 1, usuario: 7, clientes: 0, enviados: 0 },
			itens: [{ linha: 11, cliente: 100, contato: 1000, enviou: 'S' }, { linha: 12, cliente: 101, contato: 1010, enviou: 'N' }],
			validos: [{ cliente: 102, contato: 1020 }], exec: [],
		};
		jest.spyOn(b, 'emTransacao').mockImplementation((tr, fn) => fn('TR'));
		jest.spyOn(b, 'consultar').mockImplementation(async (sql, p) => {
			if (/FROM principal\.catalogos_lote l/.test(sql) && /l\.ID_LOTE = :id/.test(sql)) return [estado.lote];
			if (/FROM principal\.catalogos_lista_clientes lc/.test(sql)) return estado.itens;
			if (/FROM principal\.catalogos WHERE ID/.test(sql)) return [{ ID: 1, ATIVO: 'S' }];
			if (/FROM publico\.cad_vend WHERE CODIGO/.test(sql)) return [{ CODIGO: 7 }];
			if (/RECEBER_CATALOGO = 'S' AND cc\.CODIGO IN/.test(sql)) return estado.validos;
			return [];
		});
		jest.spyOn(b, 'executar').mockImplementation(async (sql, p) => { estado.exec.push({ sql, p }); return 1; });
		jest.spyOn(b, 'inserir').mockImplementation(async () => 50);
	});
	afterEach(() => jest.restoreAllMocks());

	test('alterar mantém quem fica (e o envio), tira quem saiu e inclui os novos', async () => {
		const r = await lotes.salvar(3, { catalogo: 1, vendedor: 7, itens: [{ cliente: 100, contato: 1000 }, { cliente: 102, contato: 1020 }, { cliente: 102, contato: 1020 }] }, { usuario: 7, todos: false });
		expect(r).toMatchObject({ id: 3, entraram: 1, sairam: 1, total: 2 });
		expect(estado.exec.find((e) => /DELETE FROM principal\.catalogos_lista_clientes WHERE LIG_ID_LOTE = :id AND ID IN/.test(e.sql)).p.linhas).toEqual([12]);
		expect(estado.exec.filter((e) => /INSERT INTO principal\.catalogos_lista_clientes/.test(e.sql)).map((e) => e.p)).toEqual([{ id: 3, cliente: 102, contato: 1020 }]);
	});
	test('recusas: lista vazia, sem vendedor, contato que não recebe catálogo, lote de outro usuário', async () => {
		await expect(lotes.salvar(null, { catalogo: 1, vendedor: 0, itens: [] }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/vendedor.*lista de clientes está vazia/) });
		estado.validos = [];
		await expect(lotes.salvar(3, { catalogo: 1, vendedor: 7, itens: [{ cliente: 102, contato: 1020 }] }, { usuario: 7 })).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/receber catálogo/) });
		await expect(lotes.salvar(3, { catalogo: 1, vendedor: 7, itens: [{ cliente: 100, contato: 1000 }] }, { usuario: 8, todos: false })).rejects.toMatchObject({ status: 404 });
	});
	test('exclusão apaga a lista e o lote', async () => {
		await lotes.excluir(3, { usuario: 7, todos: false });
		expect(estado.exec.map((e) => e.sql)).toEqual([expect.stringMatching(/DELETE FROM principal\.catalogos_lista_clientes WHERE LIG_ID_LOTE/), expect.stringMatching(/DELETE FROM principal\.catalogos_lote WHERE ID_LOTE/)]);
	});
});

describe('etiquetas do lote', () => {
	test('layout de endereço cabe na etiqueta', () => {
		const { layoutEndereco } = require('../../services/vendas/gestao_vendas/etiquetas_lote');
		const gabaritos = require('../../services/etiquetas/gabaritos');
		const midia = gabaritos.midia('PIMACO_6180');
		const l = layoutEndereco(midia);
		expect(l.elementos.map((e) => e.texto)).toEqual(['{cliente.nome}', 'A/C {contato.nome}', '{cliente.endereco}', '{cliente.bairro}', '{cliente.cep}  {cliente.cidade_uf}']);
		for (const e of l.elementos) expect(e.y + e.altura).toBeLessThanOrEqual(midia.etiqueta.altura + 0.01);
	});
});

describe('e-mail personalizado', () => {
	let email;
	let b;
	beforeEach(() => {
		jest.resetModules();
		b = require('../../services/financeiro/baixa/banco');
		jest.spyOn(b, 'consultar').mockImplementation(async (sql) => {
			if (/FROM publico\.cad_clie WHERE CODIGO/.test(sql)) return [{ codigo: 50, nome: 'CLIENTE TESTE', email: 'teste@exemplo.com' }];
			if (/FROM publico\.cli_cont WHERE CLIENTE/.test(sql)) return [{ sequencia: 1, nome: 'COMPRAS', email: 'compras@exemplo.com' }];
			return [];
		});
		email = require('../../services/vendas/gestao_vendas/email_personalizado');
	});
	afterEach(() => jest.restoreAllMocks());

	const corpo = { empresa: 1, cliente: 50, para: 'Teste@Exemplo.com; compras@exemplo.com', assunto: 'Oferta', mensagem: 'Olá', formato: 'M' };
	test('validação: empresa liberada, destinatário, assunto, anexos', () => {
		expect(email.validar(corpo, { empresas: [1] }).problemas).toEqual([]);
		expect(email.validar(corpo, { empresas: [1] }).d.para).toEqual(['teste@exemplo.com', 'compras@exemplo.com']);
		const ruim = email.validar({ ...corpo, empresa: 2, para: 'x@', assunto: '', anexos: Array.from({ length: 6 }, () => ({ nome: 'a', conteudo: 'YQ==' })) }, { empresas: [1] });
		expect(ruim.problemas.join(' ')).toMatch(/não está liberada.*E-mail inválido.*Assunto em branco.*Máximo 5 anexos/);
	});
	test('envia pelo servidor falso: texto com assinatura (formato M) e anexos', async () => {
		const enviados = [];
		const falso = { smtpFinanceiro: async () => ({ transporte: {}, de: {}, assinatura: '' }), enviar: async (smtp, m) => { enviados.push(m); return { ok: true }; } };
		const r = await email.enviar({ ...corpo, anexos: [{ nome: 'tabela.pdf', tipo: 'application/pdf', conteudo: Buffer.from('PDF').toString('base64') }] }, { empresas: [1] }, falso);
		expect(r.texto_log).toBe('Enviado e-mail para o cliente CLIENTE TESTE');
		expect(enviados[0]).toMatchObject({ para: 'teste@exemplo.com, compras@exemplo.com', assunto: 'Oferta', texto: 'Olá' });
		expect(enviados[0].anexos[0].content.toString()).toBe('PDF');
		await email.enviar({ ...corpo, formato: 'H', mensagem: '<p>Olá</p>' }, { empresas: [1] }, falso);
		expect(enviados[1]).toMatchObject({ html: '<p>Olá</p>' });
	});
	test('servidor sem configuração e recusa do envio viram erro', async () => {
		await expect(email.enviar(corpo, { empresas: [1] }, { smtpFinanceiro: async () => ({ erro: 'sem servidor' }) })).rejects.toMatchObject({ status: 422, message: 'sem servidor' });
		await expect(email.enviar(corpo, { empresas: [1] }, { smtpFinanceiro: async () => ({}), enviar: async () => ({ ok: false, erro: 'recusado' }) })).rejects.toMatchObject({ status: 502 });
	});
});

describe('rotas de gravação (permissões, 422/409, empresas liberadas e auditoria)', () => {
	let controller;
	let gv;
	let auditoria;
	let permitidas;
	const TODAS = ['479.01', '479.02', '479.03', '479.04', '481.01', '481.02', '481.03', '481.04', '480.01', '480.02', '480.03', '480.04', '480.06',
		'484.01', '484.02', '484.03', '484.04', '477.03'];
	const pedir = async (fn, req = {}) => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (j) => { res.corpo = j; return res; };
		await fn({ userId: 9, params: { id: '5' }, body: { descricao: 'X' }, query: {}, headers: {}, ...req }, res);
		return res;
	};
	const simples = { id: 5, descricao: 'CATALOGO NATAL', ativo: true };
	const lote = { id: 3, catalogo: 1, catalogo_nome: 'NATAL', usuario: 9, usuario_nome: 'ANA', clientes: 2 };
	const modelo = { id: 4, descricao: 'BOAS VINDAS', empresa: 1, destinatario: 'C', formato: 'M', configuracao: 'Olá' };

	beforeEach(() => {
		jest.resetModules();
		permitidas = new Set(TODAS);
		jest.doMock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async (p) => permitidas.has(p)) }));
		jest.doMock('../../utils/auditoria', () => ({ registrar: jest.fn(async () => {}), logDesktop: jest.fn(async () => {}) }));
		jest.doMock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(async () => [1]), condicao: jest.fn(async (req, campo) => ` AND ${campo} IN (1)`) }));
		const cadastro = () => ({
			listar: jest.fn(async () => ({ data: [] })), detalhe: jest.fn(async () => simples),
			salvar: jest.fn(async (id) => ({ antes: id ? { ...simples, ativo: false } : null, depois: simples })), excluir: jest.fn(async () => ({ antes: simples })),
		});
		jest.doMock('../../services/vendas/gestao_vendas', () => ({
			tabelas: jest.requireActual('../../services/vendas/gestao_vendas/tabelas'),
			catalogos: cadastro(), frotas: cadastro(),
			lotes: {
				salvar: jest.fn(async () => ({ id: 3, total: 2, entraram: 1, sairam: 1, antes: lote })), ler: jest.fn(async () => lote),
				excluir: jest.fn(async () => ({ antes: lote })),
			},
			etiquetas: { gerar: jest.fn(async () => ({ lote: { id: 3, envio: null }, pdf: Buffer.from('%PDF'), etiquetas: 2, paginas: 1, marcados: 2, avisos: [] })) },
			modelos: { salvar: jest.fn(async (id) => ({ antes: id ? { ...modelo, descricao: 'ANTIGO' } : null, depois: modelo })), excluir: jest.fn(async () => ({ antes: [modelo, { ...modelo, id: 7 }] })) },
			email: {
				enviar: jest.fn(async () => ({ para: 'teste@exemplo.com', cliente: { codigo: 50 }, texto_log: 'EMAIL PERSONALIZADO ENVIADO - Cliente: 50' })),
				registrarContato: jest.fn(async () => {}),
			},
		}));
		controller = require('../../controllers/vendas/gestao_vendas');
		gv = require('../../services/vendas/gestao_vendas');
		auditoria = require('../../utils/auditoria');
	});

	test('cada gravação exige a própria permissão: 403 com o código e o caminho, sem gravar nem registrar', async () => {
		const casos = [
			[controller.catalogos.novo, '479.02', gv.catalogos.salvar, '479 - GESTAO VENDAS: Catalogos'],
			[controller.catalogos.alterar, '479.03', gv.catalogos.salvar],
			[controller.catalogos.excluir, '479.04', gv.catalogos.excluir],
			[controller.frotas.novo, '481.02', gv.frotas.salvar, '481 - GESTAO VENDAS: Frotas'],
			[controller.frotas.alterar, '481.03', gv.frotas.salvar],
			[controller.frotas.excluir, '481.04', gv.frotas.excluir],
			[controller.lotes.novo, '480.02', gv.lotes.salvar, '480 - GESTAO VENDAS: Catalogos - Lotes'],
			[controller.lotes.alterar, '480.03', gv.lotes.salvar],
			[controller.lotes.excluir, '480.04', gv.lotes.excluir],
			[controller.lotes.etiquetas, '480.06', gv.etiquetas.gerar],
			[controller.modelos.novo, '484.02', gv.modelos.salvar, '484 - GESTAO VENDAS: Configuração Modelo Email'],
			[controller.modelos.alterar, '484.03', gv.modelos.salvar],
			[controller.modelos.excluir, '484.04', gv.modelos.excluir],
			[controller.email.enviar, '477.03', gv.email.enviar, '477 - GESTAO VENDAS: Clientes'],
		];
		for (const [fn, codigo, gravacao, caminho] of casos) {
			permitidas = new Set(TODAS.filter((p) => p !== codigo));
			const res = await pedir(fn);
			expect([codigo, res.statusCode, res.corpo.permissao]).toEqual([codigo, 403, codigo]);
			if (caminho) expect(res.corpo.message).toContain(caminho);
			expect(gravacao).not.toHaveBeenCalled();
		}
		// Sem a de consultar da tela, nem a gravação abre
		permitidas = new Set(TODAS.filter((p) => p !== '479.01'));
		expect((await pedir(controller.catalogos.novo)).corpo.permissao).toBe('479.01');
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
		expect(gv.email.registrarContato).not.toHaveBeenCalled();
	});

	test('422 e 409 dos serviços chegam à tela, sem auditoria', async () => {
		const { ErroBaixa } = require('../../services/financeiro/baixa/banco');
		gv.catalogos.salvar.mockRejectedValueOnce(new ErroBaixa(422, 'Informe a descrição.'));
		expect((await pedir(controller.catalogos.novo, { body: {} })).statusCode).toBe(422);
		gv.frotas.excluir.mockRejectedValueOnce(new ErroBaixa(409, 'A frota está em uso e não pode ser excluída.'));
		expect((await pedir(controller.frotas.excluir)).statusCode).toBe(409);
		gv.lotes.salvar.mockRejectedValueOnce(new ErroBaixa(422, 'Inclua ao menos um cliente ou contato no lote.'));
		expect((await pedir(controller.lotes.novo)).statusCode).toBe(422);
		gv.modelos.salvar.mockRejectedValueOnce(new ErroBaixa(422, 'Informe a descrição do modelo.'));
		const res = await pedir(controller.modelos.alterar);
		expect([res.statusCode, res.corpo.message]).toEqual([422, 'Informe a descrição do modelo.']);
		gv.email.enviar.mockRejectedValueOnce(new ErroBaixa(422, 'Informe o destinatário.'));
		expect((await pedir(controller.email.enviar)).statusCode).toBe(422);
		expect(auditoria.registrar).not.toHaveBeenCalled();
		expect(auditoria.logDesktop).not.toHaveBeenCalled();
		expect(gv.email.registrarContato).not.toHaveBeenCalled();
	});

	test('empresas liberadas (modelos e e-mail) e lotes só do próprio usuário sem a 480.07', async () => {
		await pedir(controller.modelos.alterar);
		expect(gv.modelos.salvar).toHaveBeenCalledWith('5', expect.anything(), { filiais: ' AND m.LIG_ID_FILIAL IN (1)', empresas: [1] });
		await pedir(controller.email.enviar);
		expect(gv.email.enviar).toHaveBeenCalledWith(expect.anything(), { filiais: ' AND m.LIG_ID_FILIAL IN (1)', empresas: [1] });
		await pedir(controller.lotes.excluir);
		expect(gv.lotes.excluir).toHaveBeenCalledWith('5', { usuario: 9, todos: false });
		permitidas.add('480.07');
		await pedir(controller.lotes.excluir);
		expect(gv.lotes.excluir).toHaveBeenLastCalledWith('5', { usuario: 9, todos: true });
	});

	test('auditoria: inclusão, alteração e exclusão; e-mail enviado no log do desktop e no contato do cliente', async () => {
		let res = await pedir(controller.catalogos.novo);
		expect(res.statusCode).toBe(201);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'catalogos', registroId: 5, acao: 'I', antes: {}, depois: { descricao: 'CATALOGO NATAL', ativo: 'Sim' },
		}));
		await pedir(controller.catalogos.alterar);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ acao: 'A', antes: { descricao: 'CATALOGO NATAL', ativo: 'Não' } }));
		await pedir(controller.catalogos.excluir);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: 'catalogos', acao: 'E', depois: {} }));
		expect(auditoria.logDesktop).toHaveBeenLastCalledWith(expect.anything(), '5', 'CATÁLOGO - Cód.: 5 EXCLUÍDO');
		await pedir(controller.lotes.excluir);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: 'catalogos_lote', registroId: 3, acao: 'E' }));
		await pedir(controller.lotes.etiquetas);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: 'catalogos_lote', acao: 'A', antes: { envio: 'não enviado' } }));
		res = await pedir(controller.modelos.excluir, { params: { id: '4,7' } });
		expect(gv.modelos.excluir).toHaveBeenLastCalledWith(['4', '7'], expect.anything());
		expect(res.corpo).toEqual({ excluidos: [4, 7], message: '2 modelos excluídos.' });
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ tabela: 'configuracao_modelo_email', registroId: 7, acao: 'E', depois: {} }));
		await pedir(controller.modelos.novo);
		expect(auditoria.registrar).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
			tabela: 'configuracao_modelo_email', registroId: 4, acao: 'I', depois: expect.objectContaining({ destinatario: 'Clientes', formato: 'Texto' }),
		}));
		res = await pedir(controller.email.enviar);
		expect(res.corpo).toMatchObject({ para: 'teste@exemplo.com' });
		expect(auditoria.logDesktop).toHaveBeenLastCalledWith(expect.anything(), '6', 'EMAIL PERSONALIZADO ENVIADO - Cliente: 50');
		expect(gv.email.registrarContato).toHaveBeenCalledWith({ cliente: 50, usuario: 9, texto: 'EMAIL PERSONALIZADO ENVIADO - Cliente: 50' });
	});
});
