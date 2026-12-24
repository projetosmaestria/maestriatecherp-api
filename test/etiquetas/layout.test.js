/*
 * Etiquetas: formato e validação do modelo (mídia, layout, variáveis por origem/unidade), gabaritos e modelos prontos.
 * Sem banco. Rodar: npx jest test/etiquetas
 */
const layout = require('../../services/etiquetas/layout');
const gabaritos = require('../../services/etiquetas/gabaritos');
const { MODELOS } = require('../../services/etiquetas/modelos_sistema');

const texto = (extra = {}) => ({ tipo: 'texto', x: 2, y: 2, largura: 50, altura: 8, texto: 'Pedido {pedido.numero}', ...extra });

describe('mídia', () => {
	test('gabarito do rolo dos Correios: página do tamanho exato da etiqueta', () => {
		const { midia, problemas } = layout.validarMidia(null, 'ROLO_CORREIOS_106X138');
		expect(problemas).toEqual([]);
		expect(midia).toMatchObject({ tipo: 'rolo', papel: { largura: 106.36, altura: 138.11 }, etiqueta: { largura: 106.36, altura: 138.11 }, colunas: 1, linhas: 1 });
	});
	test('rolo sem papel: calcula a largura com as colunas, o espaço e a margem dos dois lados', () => {
		const { midia, problemas } = layout.validarMidia({ tipo: 'rolo', etiqueta: { largura: 50, altura: 30 }, colunas: 2, espaco: { horizontal: 2 }, margem: { esquerda: 1 } });
		expect(problemas).toEqual([]);
		expect(midia.papel).toEqual({ largura: 104, altura: 30 });
		expect(midia.linhas).toBe(1);
	});
	test('folha cuja grade não cabe no papel é recusada', () => {
		const { problemas } = layout.validarMidia({ tipo: 'folha', papel: { largura: 210, altura: 297 }, etiqueta: { largura: 100, altura: 30 }, colunas: 3, linhas: 2, margem: { superior: 5, esquerda: 5 } });
		expect(problemas.join()).toMatch(/não cabe no papel/);
	});
	test('medidas fora do limite e sem mídia', () => {
		expect(layout.validarMidia(null).problemas[0]).toMatch(/Informe a mídia/);
		const { problemas } = layout.validarMidia({ tipo: 'disco', etiqueta: { largura: 2, altura: 900 }, colunas: 30 });
		expect(problemas.join(' | ')).toMatch(/folha ou rolo/);
		expect(problemas.join(' | ')).toMatch(/largura da etiqueta/);
		expect(problemas.join(' | ')).toMatch(/altura da etiqueta/);
		expect(problemas.join(' | ')).toMatch(/1 a 20 colunas/);
	});
	test('todos os gabaritos cabem no papel (folhas Pimaco marcadas para conferir)', () => {
		for (const g of gabaritos.GABARITOS) {
			const { problemas } = layout.validarMidia(gabaritos.midia(g.chave));
			expect([g.chave, problemas]).toEqual([g.chave, []]);
			if (g.grupo.startsWith('Folhas')) expect(g.conferir).toBe(true);
		}
		expect(gabaritos.GABARITOS[0].chave).toBe('ROLO_CORREIOS_106X138');
		expect(gabaritos.midia('PIMACO_6180')).toMatchObject({ colunas: 3, linhas: 10, etiqueta: { largura: 66.7, altura: 25.4 } });
		expect(gabaritos.midia('NAO_EXISTE')).toBeNull();
	});
});

describe('layout', () => {
	test('normaliza os elementos com os valores padrão', () => {
		const { layout: l, problemas } = layout.validarLayout({ elementos: [texto(), { tipo: 'barras', x: 1, y: 12, largura: 40, altura: 12, valor: '{pedido.numero}' }, { tipo: 'linha', x: 0, y: 30, largura: 50 }] }, { origem: 'PEDIDO', unidade: 'DOCUMENTO' });
		expect(problemas).toEqual([]);
		expect(l.versao).toBe(1);
		expect(l.elementos[0]).toMatchObject({ id: 'e1', fonte: 'sans', tamanho: 10, alinhamento: 'esquerda', vertical: 'topo', ajuste: 'quebrar', rotacao: 0, cor: '#000000', escala: 100 });
		expect(l.elementos[1]).toMatchObject({ simbologia: 'code128', mostrar_texto: true, tamanho_texto: 8 });
		expect(l.elementos[2]).toMatchObject({ altura: 0, espessura: 0.3 });
	});
	test('variável que não existe na origem é recusada (422) com a lista', () => {
		const { problemas } = layout.validarLayout({ elementos: [texto({ texto: '{nota.chave} {cliente.inexistente}' })] }, { origem: 'PEDIDO', unidade: 'DOCUMENTO' });
		expect(problemas).toEqual(['Variáveis que não existem nas etiquetas de pedido: {nota.chave}, {cliente.inexistente}']);
	});
	test('variáveis do item só em modelos por item ou por quantidade', () => {
		const l = { elementos: [texto({ texto: '{item.descricao}' })] };
		expect(layout.validarLayout(l, { origem: 'PEDIDO', unidade: 'VOLUME' }).problemas.join()).toMatch(/só valem em modelos com uma etiqueta por item/);
		expect(layout.validarLayout(l, { origem: 'PEDIDO', unidade: 'ITEM' }).problemas).toEqual([]);
		expect(layout.validarLayout(l, { origem: 'FATURAMENTO', unidade: 'QUANTIDADE' }).problemas).toEqual([]);
	});
	test('elemento variável, rotação, simbologia e imagem inválidos', () => {
		const { problemas } = layout.validarLayout({ elementos: [
			{ tipo: 'variavel', x: 1, y: 1, largura: 10, altura: 5, chave: 'caixa.texto' },
			texto({ rotacao: 45 }),
			{ tipo: 'barras', x: 1, y: 1, largura: 10, altura: 5, simbologia: 'pdf417', valor: 'x' },
			{ tipo: 'imagem', x: 1, y: 1, largura: 10, altura: 5, origem: 'arquivo', dados: 'data:image/gif;base64,AAAA' },
			{ tipo: 'circulo', x: 1, y: 1 },
			{ tipo: 'texto', x: 1, y: 1, texto: 'sem tamanho' },
		] }, { origem: 'CAIXA', unidade: 'VOLUME' });
		const t = problemas.join(' | ');
		expect(t).toMatch(/Elemento 2: a rotação deve ser 0, 90, 180 ou 270/);
		expect(t).toMatch(/Elemento 3: simbologia inválida/);
		expect(t).toMatch(/Elemento 4: a imagem deve ser PNG ou JPG/);
		expect(t).toMatch(/Elemento 5: tipo inválido/);
		expect(t).toMatch(/Elemento 6: informe largura e altura/);
		expect(t).not.toMatch(/caixa.texto/); // variável da caixa existe na origem CAIXA
	});
	test('JSON inválido e sem elementos', () => {
		expect(layout.validarLayout('{x', {}).problemas).toEqual(['Layout: JSON inválido']);
		expect(layout.validarLayout({}, {}).problemas).toEqual(['Layout: informe a lista de elementos']);
	});
});

describe('modelo', () => {
	const base = { nome: 'Correios do cliente', origem: 'pedido', unidade: 'volume', gabarito: 'ROLO_CORREIOS_106X138', layout: { elementos: [texto()] } };
	test('dados válidos (origem e unidade em maiúsculas, padrão/ativo, ajuste)', () => {
		const { dados, problemas } = layout.validarModelo({ ...base, ajuste_x: '1.5', padrao: true });
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ nome: 'Correios do cliente', origem: 'PEDIDO', unidade: 'VOLUME', padrao: 'S', ativo: 'S', ajuste_x: 1.5, ajuste_y: 0, filial: null, volumes_produto: 'N' });
		expect(dados.midia.papel).toEqual({ largura: 106.36, altura: 138.11 });
	});
	test('lista todos os problemas de uma vez', () => {
		const { problemas } = layout.validarModelo({ origem: 'ESTOQUE', unidade: 'X', layout: { elementos: [] }, ajuste_x: 30 });
		expect(problemas).toEqual(expect.arrayContaining([
			'Informe o nome do modelo', expect.stringMatching(/^Origem inválida/), 'Informe a mídia (gabarito ou medidas da etiqueta)', 'Ajuste X: entre -20 e 20 mm',
		]));
	});
	test('caixa só por volume; volumes do produto só por item; padrão não pode estar inativo', () => {
		expect(layout.validarModelo({ ...base, origem: 'CAIXA', unidade: 'ITEM' }).problemas.join()).toMatch(/Unidade inválida para a origem \(use VOLUME\)/);
		expect(layout.validarModelo({ ...base, volumes_produto: 'S' }).problemas.join()).toMatch(/só vale em modelos com uma etiqueta por item/);
		expect(layout.validarModelo({ ...base, padrao: 'S', ativo: 'N' }).problemas).toContain('Um modelo inativo não pode ser o padrão');
	});
	test('alteração parcial mantém o que já estava gravado', () => {
		const atual = layout.validarModelo(base).dados;
		const { dados, problemas } = layout.validarModelo({ ativo: 'N' }, atual);
		expect(problemas).toEqual([]);
		expect(dados).toMatchObject({ nome: 'Correios do cliente', ativo: 'N', origem: 'PEDIDO' });
	});
	test('os modelos prontos do sistema são válidos e cabem na mídia', () => {
		expect(MODELOS.map((m) => m.chave)).toEqual(['CORREIOS_PEDIDO', 'CORREIOS_FATURAMENTO', 'DANFE_SIMPLIFICADO_ETIQUETA', 'CAIXA_SEPARACAO', 'ITEM_PEDIDO_100X50', 'DESPACHO_ITEM_100X50', 'ENDERECO_PEDIDO_PIMACO_6183', 'ENDERECO_ESTOQUE_100X50', 'MALA_DIRETA_PIMACO_6180', 'PRODUTO_PIMACO_6180', 'GRADE_PIMACO_6180', 'SERIE_LOTE_PIMACO_6180', 'VEICULO_PIMACO_6180',
			'ORDEM_SERVICO_100X70', 'RECEBIMENTO_PIMACO_6180', 'ENTRADA_OPERACAO_100X50', 'APONTAMENTO_OPERACAO_100X50', 'ORDEM_PRODUCAO_100X50']);
		for (const m of MODELOS) {
			const { dados, problemas } = layout.validarModelo({ nome: m.nome, origem: m.origem, unidade: m.unidade, gabarito: m.gabarito, layout: m.layout });
			expect([m.chave, problemas]).toEqual([m.chave, []]);
			for (const e of dados.layout.elementos) {
				expect([m.chave, e.id, e.x + e.largura <= dados.midia.etiqueta.largura + 0.01 && e.y + e.altura <= dados.midia.etiqueta.altura + 0.01]).toEqual([m.chave, e.id, true]);
			}
		}
		// um padrão por origem entre os prontos
		const padroes = MODELOS.filter((m) => m.padrao).map((m) => m.origem);
		expect(new Set(padroes).size).toBe(padroes.length);
	});
	test('DANFE simplificado: campos obrigatórios da NT 2020.004', () => {
		const danfe = MODELOS.find((m) => m.chave === 'DANFE_SIMPLIFICADO_ETIQUETA');
		const todos = JSON.stringify(danfe.layout);
		for (const chave of ['nota.chave', 'nota.chave_formatada', 'nota.autorizacao', 'empresa.razao_social', 'empresa.cnpj', 'empresa.ie', 'empresa.uf', 'nota.numero_formatado',
			'nota.serie', 'nota.emissao', 'nota.tipo_operacao', 'destinatario.nome', 'destinatario.documento', 'destinatario.ie_rg', 'destinatario.uf', 'nota.valor_total', 'nota.aviso_ambiente']) {
			expect([chave, todos.includes(`{${chave}}`)]).toEqual([chave, true]);
		}
		const barras = danfe.layout.elementos.find((e) => e.tipo === 'barras');
		expect(barras).toMatchObject({ simbologia: 'code128', valor: '{nota.chave}' });
	});
});
