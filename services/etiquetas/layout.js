/*
 * Formato e validação do modelo de etiqueta (mídia + layout), sem banco. Documentação: docs/etiquetas/02_fase1_api.md.
 *
 * Layout (JSON gravado em etiqueta_modelo.LAYOUT), medidas em milímetros a partir do canto superior esquerdo da etiqueta:
 *   { versao: 1,
 *     elementos: [
 *       { tipo: 'texto', x, y, largura, altura, rotacao: 0|90|180|270, texto: 'Pedido {pedido.numero}',
 *         fonte: 'sans'|'serif'|'mono', tamanho (pt), negrito, italico, alinhamento: 'esquerda'|'centro'|'direita'|'justificado',
 *         vertical: 'topo'|'meio'|'base', ajuste: 'reduzir'|'quebrar'|'cortar', linhas_max, maiusculas, ocultar_vazio, cor, escala (50–100 %) },
 *       { tipo: 'variavel', chave: 'cliente.nome', prefixo, sufixo, ...mesmas opções do texto },
 *       { tipo: 'barras', simbologia: 'code128'|'ean13'|'ean8'|'code39'|'itf14'|'interleaved2of5', valor: '{nota.chave}',
 *         mostrar_texto, tamanho_texto (pt) },
 *       { tipo: 'qrcode' | 'datamatrix', valor, correcao: 'L'|'M'|'Q'|'H' },
 *       { tipo: 'imagem', origem: 'logo_empresa' | 'arquivo', dados: 'data:image/png;base64,...', ajuste: 'conter'|'preencher' },
 *       { tipo: 'linha', espessura (mm) },            // de (x, y) até (x + largura, y + altura)
 *       { tipo: 'retangulo', espessura, preenchido, raio, cor },
 *       { tipo: 'seta', valor: '{endereco.seta_codigo}' | 'C'|'B'|'D'|'E'|'CD'|'CE'|'BD'|'BE', cor } ] }
 *         seta desenhada (vetor) apontando para a direção do valor; valor vazio = nada (endereço sem seta)
 */
const variaveis = require('./variaveis');
const gabaritos = require('./gabaritos');

const TIPOS = ['texto', 'variavel', 'barras', 'qrcode', 'datamatrix', 'imagem', 'linha', 'retangulo', 'seta'];
const FONTES = ['sans', 'serif', 'mono'];
const ALINHAMENTOS = ['esquerda', 'centro', 'direita', 'justificado'];
const VERTICAIS = ['topo', 'meio', 'base'];
const AJUSTES = ['reduzir', 'quebrar', 'cortar'];
const SIMBOLOGIAS = ['code128', 'ean13', 'ean8', 'code39', 'itf14', 'interleaved2of5'];
const CORRECOES = ['L', 'M', 'Q', 'H'];
const ROTACOES = [0, 90, 180, 270];
const MAX_ELEMENTOS = 200;
const MAX_IMAGEM = 400 * 1024; // caracteres do data URI (~300 KB de imagem)
const TOLERANCIA = 0.5; // mm: grade da folha pode passar do papel por arredondamento das medidas do fabricante

const num = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));
const arred = (v, c = 2) => Math.round(v * 10 ** c) / 10 ** c;
const cor = (v, padrao) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toUpperCase() : padrao);

/** Mídia normalizada e a lista de problemas. Aceita `gabarito` (chave) para partir de um gabarito pronto. */
function validarMidia(entrada, gabarito) {
	const problemas = [];
	let m = entrada && typeof entrada === 'object' ? entrada : null;
	if (!m && gabarito) m = gabaritos.midia(gabarito);
	if (!m) return { midia: null, problemas: ['Informe a mídia (gabarito ou medidas da etiqueta)'] };

	const tipo = m.tipo === 'folha' ? 'folha' : m.tipo === 'rolo' ? 'rolo' : null;
	if (!tipo) problemas.push('Mídia: o tipo deve ser folha ou rolo');
	const et = m.etiqueta || {};
	const largura = num(et.largura); const altura = num(et.altura);
	if (!(largura >= 5 && largura <= 600)) problemas.push('Mídia: a largura da etiqueta deve ficar entre 5 e 600 mm');
	if (!(altura >= 5 && altura <= 600)) problemas.push('Mídia: a altura da etiqueta deve ficar entre 5 e 600 mm');
	const colunas = Number.isInteger(num(m.colunas)) ? num(m.colunas) : 1;
	const linhas = tipo === 'rolo' ? 1 : (Number.isInteger(num(m.linhas)) ? num(m.linhas) : 1);
	if (colunas < 1 || colunas > 20) problemas.push('Mídia: de 1 a 20 colunas');
	if (linhas < 1 || linhas > 100) problemas.push('Mídia: de 1 a 100 linhas');
	const margem = { superior: num(m.margem && m.margem.superior) || 0, esquerda: num(m.margem && m.margem.esquerda) || 0 };
	const espaco = { horizontal: num(m.espaco && m.espaco.horizontal) || 0, vertical: num(m.espaco && m.espaco.vertical) || 0 };
	for (const [nome, valor] of [['margem superior', margem.superior], ['margem esquerda', margem.esquerda], ['espaço horizontal', espaco.horizontal], ['espaço vertical', espaco.vertical]]) {
		if (!(valor >= 0 && valor <= 200)) problemas.push(`Mídia: ${nome} deve ficar entre 0 e 200 mm`);
	}
	const usadaL = margem.esquerda + colunas * largura + (colunas - 1) * espaco.horizontal;
	const usadaA = margem.superior + linhas * altura + (linhas - 1) * espaco.vertical;
	let papel = m.papel && typeof m.papel === 'object' ? { largura: num(m.papel.largura), altura: num(m.papel.altura) } : null;
	// Rolo sem papel: a página tem o tamanho exato da linha de etiquetas (margem dos dois lados)
	if (!papel || !(papel.largura > 0) || !(papel.altura > 0)) {
		papel = tipo === 'rolo' ? { largura: arred(usadaL + margem.esquerda), altura: arred(usadaA + margem.superior) } : null;
		if (!papel) problemas.push('Mídia: informe o tamanho do papel da folha');
	}
	if (papel) {
		if (!(papel.largura >= 5 && papel.largura <= 1200 && papel.altura >= 5 && papel.altura <= 1200)) problemas.push('Mídia: o papel deve ficar entre 5 e 1.200 mm');
		else if (!problemas.length && (usadaL > papel.largura + TOLERANCIA || usadaA > papel.altura + TOLERANCIA)) {
			problemas.push(`Mídia: a grade de ${colunas} × ${linhas} etiquetas (${arred(usadaL)} × ${arred(usadaA)} mm com as margens) não cabe no papel de ${papel.largura} × ${papel.altura} mm`);
		}
	}
	return {
		midia: { tipo, papel, etiqueta: { largura, altura }, colunas, linhas, margem, espaco },
		problemas,
	};
}

/** Chaves de variável que um elemento usa. */
function chavesDoElemento(e) {
	if (e.tipo === 'variavel') return e.chave ? [String(e.chave)] : [];
	return [...variaveis.usadas(e.texto), ...variaveis.usadas(e.valor), ...variaveis.usadas(e.prefixo), ...variaveis.usadas(e.sufixo)];
}

/**
 * Layout normalizado (elementos com os valores padrão) e a lista de problemas, conferindo as variáveis pela origem/unidade.
 * `desconhecidas: 'aviso'` (importação de arquivo de outra base): variável fora do catálogo vai para `avisos` em vez de
 * `problemas` — no PDF ela sai em branco (services/etiquetas/variaveis.js `aplicar`).
 */
function validarLayout(entrada, { origem, unidade, midia, desconhecidas: tratarDesconhecidas = 'problema' } = {}) {
	const problemas = [];
	const avisos = [];
	let layout = entrada;
	if (typeof layout === 'string') {
		try { layout = JSON.parse(layout); } catch (e) { return { layout: null, problemas: ['Layout: JSON inválido'], avisos }; }
	}
	if (!layout || typeof layout !== 'object' || !Array.isArray(layout.elementos)) return { layout: null, problemas: ['Layout: informe a lista de elementos'], avisos };
	if (layout.elementos.length > MAX_ELEMENTOS) problemas.push(`Layout: no máximo ${MAX_ELEMENTOS} elementos`);

	const W = midia && midia.etiqueta ? midia.etiqueta.largura : 1000;
	const H = midia && midia.etiqueta ? midia.etiqueta.altura : 1000;
	const elementos = [];
	const desconhecidas = new Set();
	const deItem = new Set();
	const deCaixa = new Set();

	layout.elementos.slice(0, MAX_ELEMENTOS).forEach((bruto, i) => {
		const n = `Elemento ${i + 1}`;
		if (!bruto || typeof bruto !== 'object' || !TIPOS.includes(bruto.tipo)) { problemas.push(`${n}: tipo inválido (use ${TIPOS.join(', ')})`); return; }
		const e = { id: String(bruto.id || `e${i + 1}`).slice(0, 40), tipo: bruto.tipo };
		e.x = num(bruto.x); e.y = num(bruto.y); e.largura = num(bruto.largura); e.altura = num(bruto.altura);
		const linha = e.tipo === 'linha';
		if (!(e.x >= -W && e.x <= W * 2) || !(e.y >= -H && e.y <= H * 2)) problemas.push(`${n}: posição fora da etiqueta`);
		if (linha) {
			if (!Number.isFinite(e.largura)) e.largura = 0;
			if (!Number.isFinite(e.altura)) e.altura = 0;
			if (e.largura === 0 && e.altura === 0) problemas.push(`${n}: a linha precisa de comprimento`);
		} else if (!(e.largura > 0 && e.largura <= 1000) || !(e.altura > 0 && e.altura <= 1000)) problemas.push(`${n}: informe largura e altura (mm)`);
		e.rotacao = ROTACOES.includes(num(bruto.rotacao)) ? num(bruto.rotacao) : 0;
		if (bruto.rotacao !== undefined && !ROTACOES.includes(num(bruto.rotacao))) problemas.push(`${n}: a rotação deve ser 0, 90, 180 ou 270`);

		if (e.tipo === 'texto' || e.tipo === 'variavel') {
			if (e.tipo === 'texto') {
				e.texto = String(bruto.texto ?? '');
				if (e.texto.length > 2000) problemas.push(`${n}: texto com mais de 2.000 caracteres`);
			} else {
				e.chave = String(bruto.chave || '');
				if (!e.chave) problemas.push(`${n}: escolha a variável`);
				e.prefixo = String(bruto.prefixo ?? '').slice(0, 200);
				e.sufixo = String(bruto.sufixo ?? '').slice(0, 200);
			}
			e.fonte = FONTES.includes(bruto.fonte) ? bruto.fonte : 'sans';
			e.tamanho = num(bruto.tamanho) || 10;
			if (!(e.tamanho >= 4 && e.tamanho <= 200)) problemas.push(`${n}: o tamanho da fonte deve ficar entre 4 e 200 pt`);
			e.negrito = bruto.negrito === true || bruto.negrito === 'S';
			e.italico = bruto.italico === true || bruto.italico === 'S';
			e.alinhamento = ALINHAMENTOS.includes(bruto.alinhamento) ? bruto.alinhamento : 'esquerda';
			e.vertical = VERTICAIS.includes(bruto.vertical) ? bruto.vertical : 'topo';
			e.ajuste = AJUSTES.includes(bruto.ajuste) ? bruto.ajuste : 'quebrar';
			e.linhas_max = Number.isInteger(num(bruto.linhas_max)) && num(bruto.linhas_max) > 0 ? Math.min(num(bruto.linhas_max), 50) : 0;
			e.maiusculas = bruto.maiusculas === true || bruto.maiusculas === 'S';
			// Ocultar se vazio: o texto não sai quando todas as variáveis dele estão vazias (ex.: "Local: {item.local}")
			e.ocultar_vazio = bruto.ocultar_vazio === true || bruto.ocultar_vazio === 'S';
			e.cor = cor(bruto.cor, '#000000');
			e.escala = Number.isFinite(num(bruto.escala)) ? Math.min(Math.max(num(bruto.escala), 50), 100) : 100;
		} else if (e.tipo === 'barras') {
			e.simbologia = SIMBOLOGIAS.includes(bruto.simbologia) ? bruto.simbologia : 'code128';
			if (bruto.simbologia !== undefined && !SIMBOLOGIAS.includes(bruto.simbologia)) problemas.push(`${n}: simbologia inválida (use ${SIMBOLOGIAS.join(', ')})`);
			e.valor = String(bruto.valor ?? '');
			if (!e.valor) problemas.push(`${n}: informe o valor do código de barras`);
			e.mostrar_texto = bruto.mostrar_texto !== false && bruto.mostrar_texto !== 'N';
			e.tamanho_texto = Math.min(Math.max(num(bruto.tamanho_texto) || 8, 4), 30);
		} else if (e.tipo === 'qrcode' || e.tipo === 'datamatrix') {
			e.valor = String(bruto.valor ?? '');
			if (!e.valor) problemas.push(`${n}: informe o conteúdo do ${e.tipo === 'qrcode' ? 'QR Code' : 'DataMatrix'}`);
			e.correcao = CORRECOES.includes(bruto.correcao) ? bruto.correcao : 'M';
		} else if (e.tipo === 'imagem') {
			e.origem = bruto.origem === 'arquivo' ? 'arquivo' : 'logo_empresa';
			e.ajuste = bruto.ajuste === 'preencher' ? 'preencher' : 'conter';
			if (e.origem === 'arquivo') {
				e.dados = String(bruto.dados || '');
				if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(e.dados)) problemas.push(`${n}: a imagem deve ser PNG ou JPG`);
				else if (e.dados.length > MAX_IMAGEM) problemas.push(`${n}: imagem grande demais (até 300 KB)`);
			}
		} else if (e.tipo === 'seta') {
			// Direção fixa (C, B, D, E, CD, CE, BD, BE) ou variável ({endereco.seta_codigo}); vazio no registro = sem seta
			e.valor = String(bruto.valor ?? '').trim().slice(0, 200);
			if (!e.valor) problemas.push(`${n}: informe a direção da seta (ex.: {endereco.seta_codigo} ou C, B, D, E, CD, CE, BD, BE)`);
			else if (!variaveis.usadas(e.valor).length && !variaveis.SETAS[e.valor.toUpperCase()]) problemas.push(`${n}: direção da seta inválida (use C, B, D, E, CD, CE, BD, BE ou uma variável)`);
			else if (!variaveis.usadas(e.valor).length) e.valor = e.valor.toUpperCase();
			e.cor = cor(bruto.cor, '#000000');
		} else if (e.tipo === 'linha' || e.tipo === 'retangulo') {
			e.espessura = Math.min(Math.max(num(bruto.espessura) || 0.3, 0.05), 20);
			e.cor = cor(bruto.cor, '#000000');
			if (e.tipo === 'retangulo') {
				e.preenchido = bruto.preenchido === true || bruto.preenchido === 'S';
				e.raio = Math.min(Math.max(num(bruto.raio) || 0, 0), 50);
			}
		}

		for (const chave of chavesDoElemento(e)) {
			const def = variaveis.variavel(origem, chave);
			if (!def) desconhecidas.add(chave);
			else if (def.nivel === 'item') deItem.add(chave);
			else if (def.nivel === 'caixa') deCaixa.add(chave);
		}
		elementos.push(e);
	});

	if (desconhecidas.size) {
		const rotulo = (variaveis.ORIGENS[origem] || {}).rotulo || origem;
		const lista = [...desconhecidas].map((c) => `{${c}}`).join(', ');
		if (tratarDesconhecidas === 'aviso') {
			avisos.push(`Variáveis que não existem nas etiquetas de ${String(rotulo).toLowerCase()} desta versão: ${lista}. No PDF elas saem em branco (código de barras ou QR sem valor não é impresso). Ao alterar o modelo, troque ou remova essas variáveis`);
		} else problemas.push(`Variáveis que não existem nas etiquetas de ${String(rotulo).toLowerCase()}: ${lista}`);
	}
	if (deItem.size && !['ITEM', 'QUANTIDADE'].includes(unidade)) {
		problemas.push(`As variáveis do item (${[...deItem].map((c) => `{${c}}`).join(', ')}) só valem em modelos com uma etiqueta por item ou por quantidade`);
	}
	return { layout: { versao: 1, elementos }, problemas, avisos };
}

/**
 * Dados do modelo vindos da tela, validados: { dados, problemas }. `atual` = modelo gravado (alteração: os campos
 * ausentes ficam como estão).
 */
function validarModelo(body = {}, atual = null, { desconhecidas = 'problema' } = {}) {
	const problemas = [];
	const pega = (campo) => (body[campo] !== undefined ? body[campo] : atual ? atual[campo] : undefined);
	const dados = {};

	dados.nome = String(pega('nome') ?? '').trim();
	if (!dados.nome) problemas.push('Informe o nome do modelo');
	else if (dados.nome.length > 100) problemas.push('O nome deve ter até 100 caracteres');
	dados.descricao = String(pega('descricao') ?? '').trim().slice(0, 255);

	dados.origem = String(pega('origem') || '').toUpperCase();
	if (!variaveis.ORIGENS[dados.origem]) problemas.push(`Origem inválida (use ${Object.keys(variaveis.ORIGENS).join(', ')})`);
	dados.unidade = String(pega('unidade') || '').toUpperCase();
	const unidades = (variaveis.ORIGENS[dados.origem] || {}).unidades || [];
	if (variaveis.ORIGENS[dados.origem] && !unidades.includes(dados.unidade)) problemas.push(`Unidade inválida para a origem (use ${unidades.join(', ')})`);

	dados.gabarito = pega('gabarito') ? String(pega('gabarito')).slice(0, 30) : null;
	if (dados.gabarito && !gabaritos.PORCHAVE[dados.gabarito]) problemas.push('Gabarito desconhecido');
	const midiaBruta = body.midia !== undefined ? body.midia : body.gabarito !== undefined ? null : atual ? atual.midia : null;
	let midiaObj = midiaBruta;
	if (typeof midiaBruta === 'string') { try { midiaObj = JSON.parse(midiaBruta); } catch (e) { midiaObj = null; } }
	const m = validarMidia(midiaObj, dados.gabarito);
	problemas.push(...m.problemas);
	dados.midia = m.midia;

	const l = validarLayout(pega('layout'), { origem: dados.origem, unidade: dados.unidade, midia: dados.midia, desconhecidas });
	problemas.push(...l.problemas);
	const avisos = [...l.avisos];
	dados.layout = l.layout;

	for (const campo of ['ajuste_x', 'ajuste_y']) {
		const valor = pega(campo);
		dados[campo] = valor === undefined || valor === null || valor === '' ? 0 : Number(valor);
		if (!(dados[campo] >= -20 && dados[campo] <= 20)) problemas.push(`Ajuste ${campo.slice(-1).toUpperCase()}: entre -20 e 20 mm`);
	}
	const filial = pega('filial');
	dados.filial = filial === undefined || filial === null || filial === '' || Number(filial) === 0 ? null : Number(filial);
	if (dados.filial !== null && !Number.isInteger(dados.filial)) problemas.push('Empresa inválida');
	dados.padrao = ['S', true].includes(pega('padrao')) ? 'S' : 'N';
	dados.ativo = ['N', false].includes(pega('ativo')) ? 'N' : 'S';
	if (dados.padrao === 'S' && dados.ativo === 'N') problemas.push('Um modelo inativo não pode ser o padrão');
	dados.volumes_produto = ['S', true].includes(pega('volumes_produto')) ? 'S' : 'N';
	if (dados.volumes_produto === 'S' && dados.unidade !== 'ITEM') problemas.push('"Multiplicar pelos volumes do produto" só vale em modelos com uma etiqueta por item');
	return { dados, problemas, avisos };
}

module.exports = { TIPOS, FONTES, SIMBOLOGIAS, validarMidia, validarLayout, validarModelo, chavesDoElemento };
