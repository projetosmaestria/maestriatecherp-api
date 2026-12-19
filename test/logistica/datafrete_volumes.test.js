/*
 * Datafrete (etapa b): cotação de frete por volumes do pedido, fila de envio das notas e o envio da nota contra o
 * simulador (demo/datafrete_simulado.js). Nada sai da máquina e nada toca o banco.
 */
const volumes = require('../../services/logistica/datafrete/volumes');
const fila = require('../../services/logistica/datafrete/fila');
const calculo = require('../../services/logistica/datafrete/calculo');
const http = require('../../services/logistica/datafrete/cliente_http');
const simulador = require('../../demo/datafrete_simulado');
const { interno } = require('../../controllers/vendas/pedido_venda_cotacao_frete');
const pendenciasModulos = require('../../utils/modulos_pendencias');

describe('Datafrete: volumes da cotação', () => {
	test('limpa os volumes, numera e aponta tudo o que falta', () => {
		const r = volumes.validarVolumes([
			{ peso: '12.345', largura: 30, altura: 20, comprimento: 40, caixa_padrao_id: 3 },
			{ peso: 0, largura: 10, altura: null, comprimento: 5 },
		]);
		expect(r.volumes[0]).toEqual({ item: 1, peso: 12.35, largura: 30, altura: 20, comprimento: 40, caixa_padrao_id: 3 });
		expect(r.volumes[1].caixa_padrao_id).toBeNull();
		expect(r.problemas).toEqual(['Volume 2: peso, altura deve(m) ser maior(es) que zero']);
	});

	test('lista que não é lista e excesso de volumes', () => {
		expect(volumes.validarVolumes(null).problemas).toEqual(['Informe a lista de volumes.']);
		const muitos = Array.from({ length: volumes.MAX_VOLUMES + 1 }, () => ({ peso: 1, largura: 1, altura: 1, comprimento: 1 }));
		const r = volumes.validarVolumes(muitos);
		expect(r.volumes).toHaveLength(volumes.MAX_VOLUMES);
		expect(r.problemas[0]).toMatch(/No máximo/);
	});

	test('compara volumes só pelo peso e pelas medidas', () => {
		const a = [{ peso: 1, largura: 2, altura: 3, comprimento: 4, caixa_padrao_id: 1 }];
		expect(interno.mesmosVolumes(a, [{ peso: 1.001, largura: 2, altura: 3, comprimento: 4 }])).toBe(true);
		expect(interno.mesmosVolumes(a, [{ peso: 1.1, largura: 2, altura: 3, comprimento: 4 }])).toBe(false);
		expect(interno.mesmosVolumes(a, [])).toBe(false);
	});

	test('cotação gravada vira o resumo da tela (manual e pela Datafrete)', () => {
		expect(volumes.paraCotacao({ valor: 0, selecionada: '', manual: 'N' })).toBeNull();
		const manual = volumes.paraCotacao({ valor: '150.5', manual: 'S', numero_manual: 'ABC-1', observacao_manual: 'Combinado', transportadora: 20, transportadora_nome: 'Transportes Fictícios', previsao: '2026-12-30' });
		expect(manual).toMatchObject({ tipo: 'MANUAL', valor: 150.5, numero: 'ABC-1', previsao: '2026-12-30', transportadora: { codigo: 20 } });
		expect(interno.textoCotacao(manual)).toBe('Manual nº ABC-1: R$ 150,50, 20 - Transportes Fictícios, previsão 30/12/2026');
		const integracao = volumes.paraCotacao({ valor: 99, manual: 'N', selecionada: JSON.stringify({ cod_tabela: 51, nome_transportador: 'Rápido Fictício', prazo_entrega: 3, id_cotacao: 'COT-9' }) });
		expect(integracao.opcao).toMatchObject({ cod_tabela: 51, transportador: 'Rápido Fictício', prazo: 3, id_cotacao: 'COT-9' });
		expect(interno.textoCotacao(integracao)).toBe('Datafrete: R$ 99,00, Rápido Fictício');
	});

	test('registro encerrado ou faturado fica só para consulta', () => {
		expect(interno.motivoSomenteLeitura({ codigo: 5, tipo: 2, situacao: 'AI', faturado: 0 })).toBe('');
		expect(interno.motivoSomenteLeitura({ codigo: 5, tipo: 2, situacao: 'FI', faturado: 3 })).toMatch(/só para consulta/);
		expect(interno.motivoSomenteLeitura({ codigo: 5, tipo: 2, situacao: 'AP', faturado: 1 })).toMatch(/já foi faturado/);
	});

	test('permissões do desktop (433.111, 433.113 e 433.114)', () => {
		expect(Object.values(interno.PERMISSOES).map((p) => p.codigo)).toEqual(['433.111', '433.113', '433.114']);
	});
});

describe('Datafrete: fila de envio das notas', () => {
	const agora = Date.parse('2026-12-19T12:00:00');
	const linha = (extra = {}) => ({ id: 1, id_objeto: 10, data_cadastro: '2026-12-19 11:00:00', resultado: '', conteudo: '', data_integracao: null, ...extra });

	test('pendência nova sai na hora; com erro espera 5, 15, 60 e 240 minutos', () => {
		expect(fila.podeTentar(linha(), { agora })).toBe(true);
		const erro = linha({ resultado: 'falhou', data_integracao: '2026-12-19 11:58:00', conteudo: JSON.stringify({ cadastro: '2026-12-19 11:00:00', tentativas: 1 }) });
		expect(fila.situacao(erro)).toBe('com_erro');
		expect(fila.podeTentar(erro, { agora })).toBe(false);
		expect(fila.podeTentar({ ...erro, data_integracao: '2026-12-19 11:54:00' }, { agora })).toBe(true);
	});

	test('esgotada e definitiva ficam para o usuário; renovada volta a ter tentativas', () => {
		const esgotada = linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-19 11:00:00', tentativas: fila.MAX_TENTATIVAS }) });
		expect(fila.situacao(esgotada)).toBe('esgotada');
		expect(fila.podeTentar(esgotada, { agora })).toBe(false);
		expect(fila.podeTentar(esgotada, { agora, manual: true })).toBe(true);
		const definitiva = linha({ resultado: 'x', conteudo: JSON.stringify({ cadastro: '2026-12-19 11:00:00', definitivo: true }) });
		expect(fila.situacao(definitiva)).toBe('esgotada');
		expect(fila.situacao({ ...esgotada, data_cadastro: '2026-12-19 11:30:00' })).toBe('com_erro');
	});

	test('pendência antiga (desktop) não sai sozinha, só pelo botão', () => {
		const velha = linha({ data_cadastro: '2026-10-01 10:00:00' });
		expect(fila.podeTentar(velha, { agora })).toBe(false);
		expect(fila.podeTentar(velha, { agora, manual: true })).toBe(true);
	});

	test('configuração que envia: a da empresa da nota, a única ligada, a da linha ou a primeira', () => {
		const a = { empresaId: 1 }; const b = { empresaId: 4 };
		expect(fila.escolherConfiguracao([a, b], 4, 1)).toBe(b);
		expect(fila.escolherConfiguracao([b], 2, 0)).toBe(b);
		expect(fila.escolherConfiguracao([a, b], 2, 4)).toBe(b);
		expect(fila.escolherConfiguracao([a, b], 2, 0)).toBe(a);
		expect(fila.escolherConfiguracao([], 2, 0)).toBeNull();
	});

	test('aparece na tela de pendências com as permissões 433.47 e 433.48', () => {
		const def = pendenciasModulos.porApi('datafrete');
		expect(def).toMatchObject({ api: 'DATAFRETE', nome: 'Datafrete', embutida: true });
		expect(def.permissoes).toMatchObject({ reprocessar: ['433.47'], excluir: ['433.48'] });
		expect(pendenciasModulos.codigos('consultar')).toEqual(expect.arrayContaining(['433.47', '433.48']));
		expect(typeof def.reprocessar).toBe('function');
	});
});

describe('Datafrete: envio da nota (simulador)', () => {
	let sim;
	let conf;
	beforeAll(async () => {
		sim = simulador.criar();
		const porta = await sim.ouvir(0);
		conf = { url: `http://127.0.0.1:${porta}`, token: simulador.TOKEN };
	});
	afterAll(() => sim.fechar());

	test('cotação pelos volumes (SKU CAIXA-n) e a nota dela com codigo_retorno 1', async () => {
		const confVol = { ...conf, unidade: 'CENTIMETRO', sku: 'CODIGO', ordem: 'MENOR_VALOR' };
		const itens = [{ peso: 10, largura: 30, altura: 20, comprimento: 40 }, { peso: 5, largura: 20, altura: 20, comprimento: 20 }]
			.map((v, i) => calculo.itemVolume(v, i, 500 / 2, confVol));
		expect(itens[1]).toMatchObject({ sku: 'CAIXA-2', qtd: 1, preco: 250 });
		const corpoCalc = calculo.montarCorpo({ token: conf.token, cepOrigem: '87020000', cepDestino: '01001000', documentoEmpresa: '1', documentoDestinatario: '2', ordem: 'MENOR_VALOR', itens });
		const lido = calculo.lerResposta((await http.calcular(conf, corpoCalc)).json);
		const corpo = calculo.corpoNota({ token: conf.token, codTabela: 51, pedidoId: 123, serie: '1', cotacaoId: lido.id_cotacao });
		expect(corpo).toEqual({ token: conf.token, cod_tabela: 51, pedido: '123', serie_documento: '1', cotacao_id: lido.id_cotacao });
		const r = await http.enviarNota(conf, corpo);
		expect(Number(r.json.codigo_retorno)).toBe(1);
	});

	test('token errado é recusado sem mostrar o token', async () => {
		const outro = { ...conf, token: 'token-errado-123' };
		let erro = null;
		try {
			const r = await http.enviarNota(outro, calculo.corpoNota({ token: outro.token, codTabela: 51, pedidoId: 1, serie: '1', cotacaoId: 'X' }));
			if (Number(r.json.codigo_retorno) !== 1) erro = new Error(JSON.stringify(r.json));
		} catch (e) { erro = e; }
		expect(erro).not.toBeNull();
		expect(String(erro.message)).not.toContain('token-errado-123');
	});
});
