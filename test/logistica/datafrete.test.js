/*
 * Datafrete: regras do cálculo (as do desktop, uIntegracaoDatafrete.pas) e o cliente HTTP contra o simulador
 * (demo/datafrete_simulado.js). Nada sai da máquina.
 */
const calculo = require('../../services/logistica/datafrete/calculo');
const http = require('../../services/logistica/datafrete/cliente_http');
const configuracao = require('../../services/logistica/datafrete/configuracao');
const simulador = require('../../demo/datafrete_simulado');

const CONF = { sku: 'CODIGO', unidade: 'CENTIMETRO', ordem: 'MENOR_VALOR' };
const PRODUTO = { codigo: 4698, descricao: 'Caixa de som', peso: '2500', volumes: '1.00', num_original: 'REF-1', outro_cod: 'OUT-9', largura: '30,5', altura: '20', comprimento: '45,0000000' };

describe('Datafrete: itens do cálculo', () => {
	test('produto em gramas vira quilos e medidas em centímetros viram metros', () => {
		const item = calculo.itemProduto(PRODUTO, { quantidade: '3', valor: '199.9' }, CONF, { pesoEmGramas: true });
		expect(item).toEqual({ sku: '4698', qtd: 3, preco: 199.9, peso: 2.5, largura: 0.305, altura: 0.2, comprimento: 0.45, volume: 1 });
		expect(calculo.problemasDoItem(item)).toEqual([]);
	});

	test('peso em quilos e medidas já em metros ficam como estão; SKU pela identificação', () => {
		const p = { ...PRODUTO, peso: '2.5', largura: '0,3', altura: '0,2', comprimento: '0,45' };
		expect(calculo.itemProduto(p, { quantidade: 1, valor: 10 }, { ...CONF, sku: 'IDENTIFICACAO_1', unidade: 'METRO' }))
			.toMatchObject({ sku: 'REF-1', peso: 2.5, largura: 0.3, altura: 0.2, comprimento: 0.45 });
		expect(calculo.itemProduto(p, { quantidade: 1, valor: 10 }, { ...CONF, sku: 'IDENTIFICACAO_2' }).sku).toBe('OUT-9');
	});

	test('lista tudo o que falta no item (quantidade fracionada abaixo de 1 conta como zero, como o desktop)', () => {
		const item = calculo.itemProduto({ ...PRODUTO, peso: 0, volumes: null, largura: null }, { quantidade: 0.5, valor: 0 }, CONF);
		expect(calculo.problemasDoItem(item)).toEqual(['quantidade', 'preço', 'peso', 'largura', 'volumes']);
	});

	test('volume da cotação de volumes: 1 unidade, peso em kg, SKU CAIXA-n', () => {
		expect(calculo.itemVolume({ peso: 12.3, largura: 40, altura: 30, comprimento: 50 }, 1, 250, CONF))
			.toEqual({ sku: 'CAIXA-2', qtd: 1, preco: 250, peso: 12.3, largura: 0.4, altura: 0.3, comprimento: 0.5, volume: 1 });
	});

	test('corpo no formato do desktop (CEPs em número, ordenação 1 = menor prazo)', () => {
		const corpo = calculo.montarCorpo({
			token: 'x', cepOrigem: '87.020-000', cepDestino: '01001-000', documentoEmpresa: '12.345.678/0001-90', documentoDestinatario: '123.456.789-09',
			ordem: 'MENOR_PRAZO', itens: [{ sku: '1', qtd: 1, preco: 1, peso: 1, largura: 1, altura: 1, comprimento: 1, volume: 1, extra: 'fora' }],
		});
		expect(corpo).toEqual({
			token: 'x', cepOrigem: 87020000, cepDestino: 1001000,
			produtos: [{ sku: '1', qtd: 1, preco: 1, peso: 1, largura: 1, altura: 1, comprimento: 1, volume: 1 }],
			infComp: { doc_empresa: '12345678000190', doc_destinatario: '12345678909', tipo_ordenacao: 1 },
		});
	});
});

describe('Datafrete: leitura da resposta', () => {
	const RESPOSTA = {
		codigo_retorno: 1, id_cotacao: 'abc-123',
		data: [{ tp_entrega: 'ENTREGA_DIRETA', nome_transportador: 'PRINCESA DOS CAMPOS', cnpj_transportador: '80.227.796/0001-59', descricao: 'Princesa PR',
			valor_frete_exibicao: '85.77', valor_frete: '85.77', valor_icms: 0, prazo_exibicao: 3, prazo: 1, cod_tabela: '51' }],
	};

	test('valores em texto viram número e a previsão é hoje + prazo de exibição', () => {
		const r = calculo.lerResposta(RESPOSTA, new Date(2026, 11, 30));
		expect(r.id_cotacao).toBe('abc-123');
		expect(r.opcoes[0]).toMatchObject({ cod_tabela: '51', transportador: 'PRINCESA DOS CAMPOS', tipo_texto: 'Entrega direta', prazo: 3, previsao: '2027-01-02', valor: 85.77 });
		expect(JSON.parse(r.opcoes[0].json).cod_tabela).toBe('51');
	});

	test('sem id_cotacao é erro (com a mensagem da Datafrete)', () => {
		expect(() => calculo.lerResposta({ codigo_retorno: 0, mensagem: 'Token inválido.' })).toThrow('Token inválido.');
	});

	test('valores fora das listas da configuração voltam ao padrão do desktop', () => {
		expect(configuracao.paraConfiguracao({ ID: 1, EMPRESA_ID: 2, ATIVO: 'S', URL: 'https://x.api.datafreteapi.com/ ', TOKEN: ' t ', SKU_PRODUTO: '', CONSULTA_FRETE: null }))
			.toMatchObject({ url: 'https://x.api.datafreteapi.com', token: 't', sku: 'CODIGO', ordem: 'MENOR_VALOR', unidade: 'CENTIMETRO', larguraId: 0 });
	});
});

describe('Datafrete: cliente HTTP com o simulador', () => {
	let sim;
	let conf;
	beforeAll(async () => {
		sim = simulador.criar();
		const porta = await sim.ouvir(0);
		conf = { url: `http://127.0.0.1:${porta}`, token: simulador.TOKEN };
	});
	afterAll(() => sim.fechar());

	const corpo = (token, cepDestino = '01001000', ordem = 'MENOR_VALOR') => calculo.montarCorpo({
		token, cepOrigem: '87020000', cepDestino, documentoEmpresa: '1', documentoDestinatario: '2', ordem,
		itens: [{ sku: '1', qtd: 2, preco: 50, peso: 3, largura: 0.3, altura: 0.2, comprimento: 0.4, volume: 1 }],
	});

	test('calcula, ordena por valor e por prazo, e a nota volta com codigo_retorno 1', async () => {
		const r = calculo.lerResposta((await http.calcular(conf, corpo(conf.token))).json);
		expect(r.opcoes.length).toBe(3);
		expect(r.opcoes.map((o) => o.valor)).toEqual([...r.opcoes.map((o) => o.valor)].sort((a, b) => a - b));
		const porPrazo = calculo.lerResposta((await http.calcular(conf, corpo(conf.token, '01001000', 'MENOR_PRAZO'))).json);
		expect(porPrazo.opcoes.map((o) => o.prazo)).toEqual([1, 3, 5]);
		const nota = await http.enviarNota(conf, calculo.corpoNota({ token: conf.token, codTabela: '51', pedidoId: 10, serie: '1', cotacaoId: r.id_cotacao }));
		expect(nota.json.codigo_retorno).toBe(1);
		expect(sim.estado().notas[0]).toMatchObject({ cod_tabela: 51, pedido: '10', token: '***' });
	});

	test('destino sem transportadora volta sem opções; token errado vira erro de leitura', async () => {
		expect(calculo.lerResposta((await http.calcular(conf, corpo(conf.token, '99999999'))).json).opcoes).toEqual([]);
		const errado = (await http.calcular({ ...conf, token: 'outro' }, corpo('outro'))).json;
		expect(() => calculo.lerResposta(errado)).toThrow('Token inválido.');
	});

	test('erro HTTP não mostra o token; endereço externo sem DATAFRETE_LIBERADO não é chamado', async () => {
		const fetch = async () => ({ ok: false, status: 500, text: async () => `falhou com ${conf.token}` });
		await expect(http.calcular(conf, corpo(conf.token), { fetch })).rejects.toThrow('falhou com ***');
		let chamou = false;
		const espiao = async () => { chamou = true; return { ok: true, status: 200, text: async () => '{}' }; };
		await expect(http.calcular({ url: 'https://cliente.api.datafreteapi.com', token: 't' }, {}, { fetch: espiao, env: {} }))
			.rejects.toMatchObject({ codigo: 'nao_liberado', status: 503 });
		expect(chamou).toBe(false);
	});
});
