/*
 * Regras puras (sem banco) do cadastro de grades, como o cadastro de grades do SAX desktop
 * (newsax, ramo develop: Forms And Units/_Shared/u_cadastroGrade.pas, TFRM_CadastroGrade). Testes em
 * test/geral/grade_regras.test.js.
 *
 *   - descrição montada das variações: TIPO_IDENTIFICACAO (0 descrição, 1 Identificação 1, 2 Identificação 2) e o modelo
 *     CONFIGURACAO_NOME_PRODUTO com os marcadores [GRADE.x] [GRUPO.x] [SUBGRUPO.x] [<característica>.x]
 *     (getDescricaoProdutoPersonalizada, 3486-3574; salvarProdutos, 9312-9412);
 *   - código de barras automático da unidade (GERA_CODBARRAS_UNDPROD_AUT, EditFatorQuantidadeUnidadeExit, 2448-2459);
 *   - código de barras vazio da variação = código do produto com 6 dígitos (salvarProdutos, 9526-9534);
 *   - comparação de textos sem diferenciar maiúsculas de minúsculas (aviso de descrição/referência repetida).
 */

const texto = (v) => (v === null || v === undefined ? '' : String(v));

// Marcadores do desktop (constantes STRING_* de u_cadastroGrade.pas, 804-808)
const CAMPO = Object.freeze({ codigo: 'CÓDIGO', descricao: 'DESCRIÇÃO', descricaoReduzida: 'DESCRIÇÃO REDUZIDA', valor: 'VALOR', valorReduzido: 'VALOR_REDUZIDO' });
const TIPOS_IDENTIFICACAO = Object.freeze({ 0: 'Descrição do produto', 1: 'Identificação 1', 2: 'Identificação 2' });
// Parâmetro do sistema COMPOSICAO_DESCRICAO_PROD_GRADE -> TIPO_IDENTIFICACAO da grade nova (FormShow, 3437-3447)
const TIPO_PELO_PARAMETRO = Object.freeze({ IDENTIFICACAO1: 1, IDENTIFICACAO2: 2 });

/** Tipo de identificação inicial de uma grade nova pelo parâmetro COMPOSICAO_DESCRICAO_PROD_GRADE (0 nos demais). */
function tipoIdentificacaoPadrao(parametro) {
	return TIPO_PELO_PARAMETRO[texto(parametro).trim().toUpperCase()] || 0;
}

/** Troca todas as ocorrências do marcador, sem diferenciar maiúsculas de minúsculas. */
function trocar(modelo, marcador, valor) {
	const alvo = marcador.toLocaleUpperCase('pt-BR');
	let resultado = '';
	let resto = modelo;
	for (;;) {
		const i = resto.toLocaleUpperCase('pt-BR').indexOf(alvo);
		if (i < 0) break;
		resultado += resto.slice(0, i) + texto(valor);
		resto = resto.slice(i + marcador.length);
	}
	return resultado + resto;
}

/**
 * Marcadores disponíveis no modelo (lista do desktop, popularListBoxConfiguracaoProduto 9988-10077): para a tela
 * montar os botões de inserção.
 * @param {Array<{descricao:string}>} caracteristicas eixos da grade
 */
function marcadores(caracteristicas = []) {
	const grupo = (nome, campos) => ({ grupo: nome, itens: campos.map((c) => ({ rotulo: c, marcador: `[${nome}.${c}]` })) });
	return [
		grupo('GRADE', [CAMPO.codigo, CAMPO.descricao, CAMPO.descricaoReduzida]),
		grupo('GRUPO', [CAMPO.codigo, CAMPO.descricao, CAMPO.descricaoReduzida]),
		grupo('SUBGRUPO', [CAMPO.codigo, CAMPO.descricao, CAMPO.descricaoReduzida]),
		...caracteristicas.map((c) => grupo(texto(c.descricao).trim().toLocaleUpperCase('pt-BR'), [CAMPO.descricao, CAMPO.descricaoReduzida, CAMPO.valor, CAMPO.valorReduzido])),
	];
}

/**
 * Descrição personalizada de uma variação (getDescricaoProdutoPersonalizada): o modelo sem espaços nas pontas com os
 * marcadores trocados. Modelo vazio devolve ''. Diferença deliberada: os marcadores das características valem com
 * qualquer combinação de maiúsculas e minúsculas (o desktop procurava pelo nome exato da característica, e a lista
 * de marcadores dele inseria o nome em maiúsculas: característica cadastrada em minúsculas nunca era trocada).
 * @param {string} modelo CONFIGURACAO_NOME_PRODUTO
 * @param {{grade:object, grupo?:object, subgrupo?:object, caracteristicas?:Array<object>}} d
 *   grade { codigo, descricao, descr_reduz }; grupo { codigo, nome, nome_reduzido }; subgrupo { codigo, descricao, descricao_reduzida };
 *   caracteristicas [{ descricao, descricao_reduzida, valor, valor_reduzido }] na ordem dos eixos
 */
function descricaoPersonalizada(modelo, { grade = {}, grupo = {}, subgrupo = {}, caracteristicas = [] } = {}) {
	let r = texto(modelo).trim();
	if (!r) return '';
	r = trocar(r, `[GRADE.${CAMPO.codigo}]`, grade.codigo ? String(grade.codigo) : '');
	r = trocar(r, `[GRADE.${CAMPO.descricaoReduzida}]`, grade.descr_reduz);
	r = trocar(r, `[GRADE.${CAMPO.descricao}]`, grade.descricao);
	r = trocar(r, `[GRUPO.${CAMPO.codigo}]`, Number(grupo.codigo) ? String(grupo.codigo) : '0');
	r = trocar(r, `[GRUPO.${CAMPO.descricaoReduzida}]`, grupo.nome_reduzido);
	r = trocar(r, `[GRUPO.${CAMPO.descricao}]`, grupo.nome);
	r = trocar(r, `[SUBGRUPO.${CAMPO.codigo}]`, Number(subgrupo.codigo) ? String(subgrupo.codigo) : '0');
	r = trocar(r, `[SUBGRUPO.${CAMPO.descricaoReduzida}]`, subgrupo.descricao_reduzida);
	r = trocar(r, `[SUBGRUPO.${CAMPO.descricao}]`, subgrupo.descricao);
	for (const c of caracteristicas) {
		const nome = texto(c.descricao).trim();
		if (!nome) continue;
		r = trocar(r, `[${nome}.${CAMPO.descricaoReduzida}]`, c.descricao_reduzida);
		r = trocar(r, `[${nome}.${CAMPO.descricao}]`, nome);
		r = trocar(r, `[${nome}.${CAMPO.valorReduzido}]`, c.valor_reduzido);
		r = trocar(r, `[${nome}.${CAMPO.valor}]`, c.valor);
	}
	return r;
}

/**
 * Textos de uma variação (salvarProdutos): descrição, descrição do e-commerce e, conforme o tipo de identificação, a
 * Identificação 1 (NUM_ORIGINAL) ou 2 (OUTRO_COD).
 *   - padrão: "<descrição da grade> - <valor1>/<valor2>" (e o mesmo no e-commerce, quando a grade tem descrição de e-commerce);
 *   - tipo 0: o modelo personalizado (quando há) vai na descrição;
 *   - tipos 1 e 2: a descrição fica a padrão e o modelo vai na identificação.
 * Diferenças deliberadas: nos tipos 1 e 2 com o modelo vazio a identificação da grade é mantida (o desktop a apagava) e
 * a descrição do e-commerce sem texto na grade fica vazia (o desktop gravava " - P/AZUL").
 * @returns {{descricao:string, descricao_ecommerce:string|null, num_original:string|null, outro_cod:string|null, longa:boolean}}
 *   null = mantém o valor copiado da grade; longa = o texto passou do tamanho do campo e foi cortado
 */
function textosVariacao({ tipo = 0, modelo = '', grade = {}, grupo = {}, subgrupo = {}, caracteristicas = [] }, limites = { descricao: 150, num_original: 80, outro_cod: 150, descricao_ecommerce: 65000 }) {
	const valores = caracteristicas.map((c) => texto(c.valor).trim()).filter(Boolean).join('/');
	const base = texto(grade.descricao).trim();
	const padrao = valores ? `${base} - ${valores}` : base;
	const ecommerce = texto(grade.descricao_ecommerce).trim();
	const personalizada = descricaoPersonalizada(modelo, { grade, grupo, subgrupo, caracteristicas });
	const r = { descricao: padrao, descricao_ecommerce: ecommerce ? (valores ? `${ecommerce} - ${valores}` : ecommerce) : null, num_original: null, outro_cod: null };
	const t = Number(tipo) || 0;
	if (t === 0 && personalizada) {
		r.descricao = personalizada;
		r.descricao_ecommerce = null;
	} else if (t === 1 && personalizada) r.num_original = personalizada;
	else if (t === 2 && personalizada) r.outro_cod = personalizada;
	let longa = false;
	for (const campo of ['descricao', 'num_original', 'outro_cod', 'descricao_ecommerce']) {
		if (r[campo] !== null && r[campo].length > limites[campo]) {
			r[campo] = r[campo].slice(0, limites[campo]);
			longa = true;
		}
	}
	return { ...r, longa };
}

/**
 * Código de barras automático da unidade da grade (parâmetro GERA_CODBARRAS_UNDPROD_AUT = 'S'): '990' + código da grade
 * com 5 dígitos + a parte inteira do fator de quantidade com (QTDE_CARAC_BAR − 7) dígitos, como Espacos(…, 'D', '0') do
 * desktop (zeros à esquerda e, se passar do tamanho, os dígitos da direita).
 */
function codigoBarrasUnidade(grade, fatorQtde, qtdeCaracBar) {
	const ajustar = (valor, tamanho) => {
		if (!(tamanho > 0)) return '';
		const t = String(valor).padStart(tamanho, '0');
		return t.slice(t.length - tamanho);
	};
	const fator = Math.trunc(Number(fatorQtde) || 0);
	return `990${ajustar(Number(grade) || 0, 5)}${ajustar(fator, (Number(qtdeCaracBar) || 0) - 7)}`;
}

/** Código de barras de uma variação sem código: o código do produto com pelo menos 6 dígitos (FormatFloat('######000000')). */
function codigoBarrasVariacao(produto) {
	return String(Math.trunc(Number(produto) || 0)).padStart(6, '0');
}

/** Texto para comparar sem diferenciar maiúsculas de minúsculas nem espaços nas pontas. */
function chaveTexto(v) {
	return texto(v).trim().toLocaleUpperCase('pt-BR');
}

/**
 * Descrição da grade nova com as características técnicas "só nas impressões" (CARAC_DESCR = 'I', btnGravarClick
 * 1638-1660): " - <valor><unidade> x <valor><unidade>" das características marcadas, na ordem da lista.
 */
function descricaoComCaracteristicas(descricao, caracteristicas = []) {
	const partes = caracteristicas.filter((c) => texto(c.valor).trim() !== '').map((c) => `${texto(c.valor).trim()}${texto(c.unidade).trim()}`);
	return partes.length ? `${texto(descricao)} - ${partes.join(' x ')}` : texto(descricao);
}

module.exports = {
	CAMPO, TIPOS_IDENTIFICACAO, tipoIdentificacaoPadrao, marcadores, descricaoPersonalizada, textosVariacao,
	codigoBarrasUnidade, codigoBarrasVariacao, chaveTexto, descricaoComCaracteristicas,
};
