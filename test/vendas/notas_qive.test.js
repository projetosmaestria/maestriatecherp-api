/*
 * Testes das Notas Fiscais Qive (services/vendas/notas_qive), sem banco e sem a Qive: filtros, resumo da nota pelo XML,
 * busca/ordem/página da lista, GTIN, a sequência de busca de produto do desktop, a montagem da chamada à Qive, a
 * leitura da resposta (XML em base64), a trava QIVE_LIBERADO e a memória das consultas.
 * O fluxo completo (lista, prévia com a conferência, XML e DANFE) foi testado no banco real com um simulador da Qive.
 * Rodar: npx jest test/vendas/notas_qive
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const regras = require('../../services/vendas/notas_qive/regras');
const cliente = require('../../services/vendas/qive/cliente');
const { criarMemoria } = require('../../services/vendas/qive/memoria');
const catalogo = require('../../services/vendas/notas_qive/catalogo');

const falha = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('não lançou'); };

const XML = `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe35261100000000000191550010000012341000012345" versao="4.00">
<ide><natOp>VENDA DE MERCADORIA</natOp><serie>1</serie><nNF>1234</nNF><dhEmi>2026-11-10T14:33:00-03:00</dhEmi><tpNF>1</tpNF></ide>
<emit><CNPJ>00000000000191</CNPJ><xNome>FORNECEDOR TESTE &amp; CIA</xNome></emit>
<dest><CNPJ>11222333000181</CNPJ><xNome>EMPRESA TESTE</xNome></dest>
<det nItem="1"><prod><cProd>ABC-1</cProd><cEAN>SEM GTIN</cEAN><xProd>PARAFUSO</xProd></prod></det>
<det nItem="2"><prod><cProd>778</cProd><cEAN>7891234567895</cEAN><xProd>PORCA</xProd></prod></det>
<total><ICMSTot><vNF>1500.50</vNF></ICMSTot></total></infNFe></NFe></nfeProc>`;
const CHAVE = '35261100000000000191550010000012341000012345';

describe('normalizarConsulta', () => {
	const hoje = new Date(2026, 10, 19);
	test('sem período: os últimos 10 dias, recebidas e só o CNPJ da empresa, como o desktop', () => {
		expect(regras.normalizarConsulta({ empresa: '2' }, hoje)).toEqual({ empresa: 2, de: '2026-11-09', ate: '2026-11-19', tipo: 'recebidas', somente_cnpj: true });
	});
	test('empresa obrigatória, datas válidas e em ordem, tipo conhecido', () => {
		expect(falha(() => regras.normalizarConsulta({}, hoje)).status).toBe(422);
		expect(falha(() => regras.normalizarConsulta({ empresa: 1, de: '2026-13-01' }, hoje)).message).toMatch(/data inicial/);
		expect(falha(() => regras.normalizarConsulta({ empresa: 1, de: '2026-11-20', ate: '2026-11-01' }, hoje)).message).toMatch(/maior que a final/);
		expect(falha(() => regras.normalizarConsulta({ empresa: 1, tipo: 'x' }, hoje)).message).toMatch(/Tipo/);
	});
	test('somente_cnpj=N desmarca o CNPJ da empresa', () => {
		expect(regras.normalizarConsulta({ empresa: 1, somente_cnpj: 'N', tipo: 'emitidas' }, hoje)).toMatchObject({ somente_cnpj: false, tipo: 'emitidas' });
	});
});

describe('resumirNota', () => {
	test('as colunas do desktop a partir do XML (data da emissão sem mudar o fuso)', () => {
		expect(regras.resumirNota(CHAVE, XML)).toEqual({
			chave: CHAVE, numero: 1234, serie: 1, emissao: '2026-11-10', natureza: 'VENDA DE MERCADORIA', saida: true,
			emitente_doc: '00000000000191', emitente: 'FORNECEDOR TESTE & CIA', destinatario_doc: '11222333000181', destinatario: 'EMPRESA TESTE', valor: 1500.5, itens: 2,
		});
	});
	test('XML que não é de NF-e', () => {
		expect(() => regras.resumirNota('1', '<cteProc><CTe/></cteProc>')).toThrow(/NF-e/);
	});
});

describe('lista', () => {
	const notas = [
		{ chave: 'A', numero: 3, emissao: '2026-11-02', emitente: 'Ótica Beta', emitente_doc: '00000000000191', destinatario: 'X', valor: 10, nota_sax: '' },
		{ chave: 'B', numero: 1, emissao: '2026-11-05', emitente: 'Alfa', emitente_doc: '11222333000181', destinatario: 'X', valor: 30.5, nota_sax: 'NFE/12' },
		{ chave: 'C', numero: 2, emissao: '2026-11-04', emitente: 'Gama', emitente_doc: '22333444000155', destinatario: 'X', valor: 5, nota_sax: '' },
	];
	test('padrão: emissão mais recente primeiro, com o total', () => {
		const r = regras.aplicarLista(notas, regras.normalizarLista({}));
		expect(r.data.map((n) => n.chave)).toEqual(['B', 'C', 'A']);
		expect(r).toMatchObject({ total: 3, total_valor: 45.5 });
	});
	test('busca sem acento e por CNPJ com pontuação; situação no SAX', () => {
		expect(regras.aplicarLista(notas, regras.normalizarLista({ texto: 'otica' })).data.map((n) => n.chave)).toEqual(['A']);
		expect(regras.aplicarLista(notas, regras.normalizarLista({ texto: '11.222.333' })).data.map((n) => n.chave)).toEqual(['B']);
		expect(regras.aplicarLista(notas, regras.normalizarLista({ situacao_sax: 'fora_sax' })).total).toBe(2);
		expect(regras.aplicarLista(notas, regras.normalizarLista({ situacao_sax: 'no_sax' })).data[0].chave).toBe('B');
	});
	test('ordem pedida, página e limit -1 (exportação)', () => {
		const f = regras.normalizarLista({ ordem: JSON.stringify([{ campo: 'valor', ordem: 'asc' }]), offset: 1, limit: 1 });
		expect(regras.aplicarLista(notas, f).data.map((n) => n.chave)).toEqual(['A']);
		expect(regras.aplicarLista(notas, regras.normalizarLista({ limit: -1 })).data).toHaveLength(3);
		expect(regras.normalizarLista({ ordem: '[{"campo":"DROP"}]' }).ordem).toEqual({ campo: 'emissao', direcao: 'desc' });
	});
	test('as colunas ordenáveis do catálogo existem nas ordenações', () => {
		Object.values(catalogo.colunas()).filter((c) => c.ordem).forEach((c) => expect(regras.ORDENACOES).toContain(c.ordem));
	});
});

describe('produto da nota (VerificarProdutosNovos do desktop)', () => {
	test('GTIN', () => {
		expect(regras.gtinValido('7891234567895')).toBe(true);
		expect(regras.gtinValido('7891234567890')).toBe(false);
		expect(regras.gtinValido('SEM GTIN')).toBe(false);
	});

	const buscador = (achados) => {
		const chamadas = [];
		const buscar = async (criterio, valor) => { chamadas.push(criterio); const q = achados[criterio] || 0; return { quantidade: q, produto: q ? { codigo: 9, descricao: 'P' } : null }; };
		return { buscar, chamadas };
	};

	test('código só com números: código do SAX primeiro', async () => {
		const { buscar, chamadas } = buscador({ codigo: 1 });
		expect(await regras.localizarProduto({ cProd: '778', cEAN: '' }, buscar)).toMatchObject({ cadastrado: true, criterio: 'codigo' });
		expect(chamadas).toEqual(['codigo']);
	});
	test('código com letra: outro código; depois código no fornecedor', async () => {
		const { buscar, chamadas } = buscador({ codigo_fornecedor: 1 });
		expect(await regras.localizarProduto({ cProd: 'ABC-1', cEAN: 'SEM GTIN' }, buscar)).toMatchObject({ cadastrado: true, criterio: 'codigo_fornecedor' });
		expect(chamadas).toEqual(['outro_codigo', 'codigo_fornecedor']);
	});
	test('sem achar: código de barras (só GTIN válido), nº original e outro código', async () => {
		const a = buscador({});
		expect((await regras.localizarProduto({ cProd: '778', cEAN: '7891234567895' }, a.buscar)).cadastrado).toBe(false);
		expect(a.chamadas).toEqual(['codigo', 'codigo_fornecedor', 'codigo_barras', 'numero_original', 'outro_codigo']);
		const b = buscador({ numero_original: 1 });
		expect(await regras.localizarProduto({ cProd: '778', cEAN: 'SEM GTIN' }, b.buscar)).toMatchObject({ cadastrado: true, criterio: 'numero_original' });
		expect(b.chamadas).toEqual(['codigo', 'codigo_fornecedor', 'numero_original']);
	});
	test('mais de um pelo código do SAX segue a busca, como o desktop', async () => {
		const { buscar, chamadas } = buscador({ codigo: 2, codigo_fornecedor: 0, outro_codigo: 0 });
		expect((await regras.localizarProduto({ cProd: '778', cEAN: '' }, buscar)).cadastrado).toBe(false);
		expect(chamadas).toEqual(['codigo', 'codigo_fornecedor', 'numero_original', 'outro_codigo']);
	});
});

describe('cliente da Qive', () => {
	afterEach(() => { delete process.env.QIVE_URL_BASE; delete process.env.QIVE_LIBERADO; });

	test('endereço por ambiente e a troca por QIVE_URL_BASE', () => {
		expect(cliente.urlBase({ homologacao: false })).toBe(cliente.URL_PRODUCAO);
		expect(cliente.urlBase({ homologacao: true })).toBe(cliente.URL_HOMOLOGACAO);
		process.env.QIVE_URL_BASE = 'http://127.0.0.1:4010/';
		expect(cliente.urlBase({ homologacao: false })).toBe('http://127.0.0.1:4010');
	});
	test('chamada como o desktop: cnpj[], created_at, limit e cursor', () => {
		expect(cliente.consultaQive({ papel: 'received', cnpj: '11222333000181', de: '2026-11-01', ate: '2026-11-19', limite: 50, cursor: 100 }))
			.toBe('/v1/nfe/received?cnpj[]=11222333000181&created_at[from]=2026-11-01&created_at[to]=2026-11-19&limit=50&cursor=100');
		expect(cliente.consultaQive({ papel: 'emitted', chaves: [CHAVE], limite: 1, cursor: 0 })).toBe(`/v1/nfe/emitted?access_key[]=${CHAVE}&limit=1&cursor=0`);
	});
	test('resposta: XML em base64; vazia; status diferente de ok', () => {
		const corpo = { status: { code: 200, message: 'Ok' }, count: 1, data: [{ access_key: CHAVE, xml: Buffer.from(XML).toString('base64') }] };
		expect(cliente.notasDoCorpo(corpo)).toEqual([{ chave: CHAVE, xml: XML }]);
		expect(cliente.notasDoCorpo({ count: 0, data: [] })).toEqual([]);
		expect(() => cliente.notasDoCorpo({ status: { message: 'Erro' }, count: 1, data: [] })).toThrow(/erro/);
	});
	test('sem QIVE_LIBERADO nenhuma chamada sai da máquina', async () => {
		const config = { homologacao: false, apiId: 'a', apiKey: 'b' };
		await expect(cliente.buscarNotas(config, { papel: 'received', de: '2026-11-01', ate: '2026-11-02', porPagina: 50, maximo: 2000 })).rejects.toMatchObject({ status: 503 });
	});
});

describe('memória das consultas', () => {
	test('vence depois do tempo e procura nas válidas', () => {
		let instante = 0;
		const m = criarMemoria({ minutos: 10, agora: () => instante });
		m.gravar('a', { x: 1 });
		expect(m.ler('a')).toEqual({ x: 1 });
		expect(m.procurar((v) => v.x === 1 && 'achou')).toBe('achou');
		instante = 10 * 60000;
		expect(m.ler('a')).toBeNull();
		expect(m.procurar(() => true)).toBeNull();
	});
});

describe('conferir_sax', () => {
	test('relê a nota no MaestriaTech da consulta guardada, sem consultar a Qive de novo', async () => {
		const banco = require('../../databases/sq_financeiro');
		const consulta = require('../../services/vendas/notas_qive/consulta');
		const filtros = { empresa: '3', de: '2026-12-15', ate: '2026-12-25' };
		const normal = regras.normalizarConsulta(filtros);
		consulta.memoria.gravar(regras.chaveConsulta('x', normal), {
			base: 'x', consulta: normal, xml: new Map(), truncado: false, falhas: [], consultado_em: '',
			notas: [{ ...regras.resumirNota(CHAVE, XML), nota_sax: '', fornecedor: 0, texto_fornecedor: '' }],
		});
		banco.query.mockReset().mockResolvedValue([{ chave: CHAVE, notas: 'NF/1234' }]);
		expect((await consulta.listar(filtros)).no_sax).toBe(0);
		expect(banco.query).not.toHaveBeenCalled();
		expect(await consulta.listar({ ...filtros, conferir_sax: '1' })).toMatchObject({ no_sax: 1, data: [{ nota_sax: 'NF/1234' }] });
	});
});
