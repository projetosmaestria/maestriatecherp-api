/*
 * Etiquetas: catálogo de variáveis (chaves únicas, exemplos, custos com permissão) e formatação dos valores lidos do
 * banco (pedido, nota com DANFE, entrega, valores de preenchimento). Sem banco. Rodar: npx jest test/etiquetas
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `x_${n}`, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', chave: () => 'x', porEmpresa: (f) => { const v = f(); return () => v; } }));

const variaveis = require('../../services/etiquetas/variaveis');
const dados = require('../../services/etiquetas/dados');

describe('catálogo', () => {
	test('chaves únicas por origem, com rótulo, tipo e exemplo', () => {
		for (const [origem, lista] of Object.entries(variaveis.CATALOGO)) {
			const chaves = lista.map((v) => v.chave);
			expect([origem, chaves.length]).toEqual([origem, new Set(chaves).size]);
			for (const v of lista) {
				expect(v.rotulo).toBeTruthy();
				expect(['texto', 'numero', 'quantidade', 'moeda', 'data', 'codigo']).toContain(v.tipo);
				expect(typeof v.exemplo).toBe('string');
				expect(v.sql).toBeTruthy();
			}
		}
		expect(variaveis.variavel('FATURAMENTO', 'nota.chave')).toMatchObject({ desktop: 'A9', nivel: 'documento' });
		expect(variaveis.variavel('PEDIDO', 'item.custo_medio')).toMatchObject({ permissao: '009.11', desktop: 'A14' });
		expect(variaveis.variavel('CAIXA', 'item.descricao')).toBeUndefined();
	});
	test('textos digitados F0–F2 nas três origens', () => {
		for (const o of Object.keys(variaveis.ORIGENS)) expect(variaveis.variavel(o, 'extra.texto1')).toMatchObject({ nivel: 'extra' });
		expect(variaveis.variavel('FATURAMENTO', 'extra.texto3').desktop).toBe('F2');
	});
	test('variáveis usadas e troca no texto (sem valor = vazio)', () => {
		expect(variaveis.usadas('Pedido {pedido.numero} - {cliente.nome} {pedido.numero} {sem_ponto}')).toEqual(['pedido.numero', 'cliente.nome']);
		expect(variaveis.aplicar('A{x.y}B{x.z}', { 'x.y': 1 })).toBe('A1B');
	});
	test('para a tela: custo sem permissão aparece com cadeado (nunca some)', () => {
		const grupos = variaveis.paraTela('PEDIDO', (c) => c !== '009.11', (c) => `sem ${c}`);
		const item = grupos.find((g) => g.grupo === 'Item').variaveis;
		expect(item.find((v) => v.chave === 'item.custo_medio')).toMatchObject({ bloqueado: true, mensagem: 'sem 009.11' });
		expect(item.find((v) => v.chave === 'item.descricao').bloqueado).toBeUndefined();
		expect(item[0].sql).toBeUndefined();
	});
});

describe('formatação', () => {
	test('valores de preenchimento do desktop ficam vazios', () => {
		expect(dados.limpo('(  )    -')).toBe('');
		expect(dados.limpo('00000-000')).toBe('');
		expect(dados.limpo(' Ana ')).toBe('Ana');
		expect(dados.limpo(null)).toBe('');
	});
	test('números, quantidades, chave e número da nota', () => {
		expect(dados.numero(1234.5, 2)).toBe('1.234,50');
		expect(dados.quantidade(10, 3)).toBe('10');
		expect(dados.quantidade(2.5, 3)).toBe('2,500');
		expect(dados.chaveFormatada('41261111222333000181550010000015231520001523')).toBe('4126 1111 2223 3300 0181 5500 1000 0015 2315 2000 1523');
		expect(dados.numeroNota(1523)).toBe('000.001.523');
		expect(dados.dataHoraXml('2026-11-10T10:01:00-03:00')).toBe('10/11/2026 10:01:00');
		expect(dados.enderecoCompleto('Rua A', '10', '')).toBe('Rua A, 10');
		expect(dados.enderecoCompleto('Rua A', '', 'Sala 2')).toBe('Rua A - Sala 2');
	});
	test('geral e extras', () => {
		const g = dados.geral(new Date(2026, 10, 11, 9, 5), 'Ana');
		expect(g).toEqual({ 'geral.data': '11/11/2026', 'geral.data_extenso': '11 de novembro de 2026', 'geral.hora': '09:05', 'geral.usuario': 'Ana' });
		expect(dados.extras({ texto1: 'Frágil', texto2: 'x'.repeat(300) })).toMatchObject({ 'extra.texto1': 'Frágil', 'extra.texto3': '' });
		expect(dados.extras({ texto2: 'x'.repeat(300) })['extra.texto2']).toHaveLength(200);
	});
});

describe('valores do pedido', () => {
	const linha = {
		CODIGO: 43, FILIAL: 1, COD_EXTERNO: 0, ID_INTERNA: '', VOLUMES: 3, PESO_BRUTO: 48.5, TOTAL_GERAL: 1234.56, DATA_PEDIDO: '10/11/2026', PREVISAO: '',
		P_CODIGO: 4, P_NOME: 'Reformas Bom Lar Eireli', P_DOC: '22.333.444/0001-55', P_ENDERECO: 'Rua X', P_NUMERO: '10', P_CIDADE: 'Maringá', P_UF: 'PR', P_FONE: '(  )    -', P_PAIS: '1058',
		ENT_NOME: '', ENT_ENDERECO: 'Rua X', ENT_NUMERO: '10', ENT_CEP: '87000-000', ENT_CIDADE: 'Maringá', ENT_UF: 'PR',
		E_RAZAO: 'Comercial Exemplo Ltda', E_FANTASIA: '', E_CIDADE: 'Maringá', E_UF: 'PR', E_DEC_QTDE: 3, TRANSP: 'Transportes Rápido Exemplo Ltda',
	};
	test('cliente, entrega com o nome do cliente quando não há nome de entrega, empresa sem fantasia usa a razão', () => {
		const v = dados.valoresPedido(linha);
		expect(v).toMatchObject({
			'pedido.numero': '43', 'pedido.volumes': '3', 'pedido.peso_bruto': '48,50', 'pedido.valor_total': '1.234,56', 'pedido.codigo_externo': '',
			'cliente.telefone': '', 'cliente.cidade_uf': 'Maringá - PR', 'cliente.pais': 'Brasil', 'cliente.endereco_completo': 'Rua X, 10',
			'entrega.nome': 'Reformas Bom Lar Eireli', 'entrega.cep': '87000-000', 'empresa.fantasia': 'Comercial Exemplo Ltda', 'pedido.transportadora': 'Transportes Rápido Exemplo Ltda',
		});
	});
	test('item: custo só com a permissão; casas da empresa', () => {
		const i = { SEQUENCIA: 1, PRODUTO: 10, QUANTIDADE: 2.5, UNITARIO: 38.9, CUSTO_MEDIO: 27.1, ULT_CUSTO: 28.3, DESCRICAO: 'Cimento', DESCR_REDUZ: '', PRECO_TABELA: null, VOLUMES: 0 };
		expect(dados.valoresItemPedido(i, { qtde: 3, unit: 2 }, false)).toMatchObject({ 'item.custo_medio': '', 'item.quantidade': '2,500', 'item.descricao_reduzida': 'Cimento', 'item.preco_venda': '', 'item.preco_unitario': '38,90' });
		expect(dados.valoresItemPedido(i, { qtde: 3, unit: 2 }, true)['item.custo_medio']).toBe('27,10');
	});
});

describe('valores da nota (DANFE simplificado)', () => {
	const nota = {
		CODIGO: 18817, FILIAL: 1, NUMERO_NF: 2111, SERIE: '1', CHAVE_NFE: '4126 1111222333000181550010000021111520018817', PROTOCOLO_NFE: '141260001018817', AMBIENTE_NFE: 2,
		DH_RECBTO: '2026-11-10T10:01:00-03:00', EMISSAO: '10/11/2026', ENT_SAI: 'S', TOTAL_NF: 532.1, PESO_BRUTO: 32.4, VOLUMES: 2, FRETE: 'C', PEDIDO: 43,
		P_NOME: 'Hidráulica Gota Certa ME', P_UF: 'PR', E_RAZAO: 'Comercial Exemplo Ltda', E_CNPJ: '11.222.333/0001-81', E_IE: '123.45678-50', E_UF: 'PR', RASTREIO: 'AB123456785BR',
	};
	test('chave só com dígitos, protocolo com data, homologação, tipo de operação, peso por volume e frete', () => {
		const v = dados.valoresNota(nota);
		expect(v['nota.chave']).toBe('41261111222333000181550010000021111520018817');
		expect(v['nota.autorizacao']).toBe('Protocolo de autorização: 141260001018817 - 10/11/2026 10:01:00');
		expect(v['nota.aviso_ambiente']).toMatch(/HOMOLOGAÇÃO - SEM VALOR FISCAL/);
		expect(v).toMatchObject({ 'nota.tipo_operacao': '1', 'nota.tipo_operacao_texto': 'Saída', 'nota.peso_por_volume': '16,20', 'nota.volumes': '2',
			'nota.serie_numero': '1-2111', 'nota.numero_formatado': '000.002.111', 'transporte.modalidade': 'Por conta do emitente (CIF)', 'nota.rastreio': 'AB123456785BR', 'nota.pedido': '43' });
	});
	test('sem protocolo: contingência ou aviso; produção sem aviso de ambiente; entrada = 0', () => {
		expect(dados.valoresNota({ ...nota, PROTOCOLO_NFE: '0', CONTINGENCIA: '10/11/2026 09:00' })['nota.autorizacao']).toBe('Emitida em contingência em 10/11/2026 09:00');
		expect(dados.valoresNota({ ...nota, PROTOCOLO_NFE: '' })['nota.autorizacao']).toBe('NF-e sem protocolo de autorização');
		const v = dados.valoresNota({ ...nota, AMBIENTE_NFE: 1, ENT_SAI: 'E', VOLUMES: 0 });
		expect(v['nota.aviso_ambiente']).toBe('');
		expect(v['nota.tipo_operacao']).toBe('0');
		expect(v['nota.peso_por_volume']).toBe('32,40');
	});
});
