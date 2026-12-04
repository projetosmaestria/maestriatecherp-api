/*
 * Regras puras (sem banco) do cadastro de características de grade (carac_grade) e seus valores (itens_carac), como o
 * cadastro do SAX desktop (newsax, Forms And Units/_Shared/CadCaracGrade.pas, TCad_CaracGrade.SpeedButton3Click), com
 * as decisões de 14/11/2026. Testes em test/geral/carac_grade_regras.test.js.
 *
 *   - descrição obrigatória (até 50) e sem repetir outra característica; valores sem repetir na característica. A
 *     repetição não diferencia maiúsculas, minúsculas nem acentos (ÚNICO = UNICO), como o MySQL (latin1_swedish_ci);
 *   - ordem obrigatória e única entre as características; vazia (ou 0, como o desktop grava) = fim da lista;
 *   - valor até 40 caracteres (itens_grade.VALOR guarda o texto do valor), reduzido até 100, ID externo até 10;
 *   - estrutura do item (principal.estrutura_item_caracteristica): subproduto, quantidade maior que zero e perda;
 *   - o plano de gravação mantém o CODIGO dos valores (o desktop apagava e recriava): renomeados, removidos, novos e a
 *     troca de posição (ITEM), para remapear os vínculos das integrações ligados pela posição;
 *   - renomear a característica troca o marcador [NOME_ANTIGO.x] por [NOME_NOVO.x] nos modelos de nome das grades.
 */

const texto = (v) => (v === null || v === undefined ? '' : String(v).trim());

const LIMITES = Object.freeze({ descricao: 50, descricao_reduzida: 50, valor: 40, valor_reduzido: 100, id_externo: 10, estrutura: 200 });
// carac_grade.CARACTERISTICA_PLUG4MARKET (rádio "Característica XPlug" do desktop)
const TIPOS_XPLUG = Object.freeze({ COR: 'Cor', TAMANHO: 'Tamanho', VOLTAGEM: 'Voltagem', SABOR: 'Sabor', GENERO: 'Gênero', CAMPO_EXTRA: 'Campo extra' });

/** Texto para comparar repetição: sem espaços nas pontas, sem acentos, sem diferenciar maiúsculas de minúsculas. */
function chave(v) {
	return texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR');
}

function numero(v) {
	if (v === null || v === undefined || v === '') return null;
	const t = String(v).trim();
	const n = typeof v === 'number' ? v : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
}

/** S/N de um campo que pode não ter vindo (undefined = mantém o gravado). */
function sn(v) {
	if (v === undefined) return undefined;
	return v === true || v === 'S' || v === 's' || v === 1 || v === '1' ? 'S' : 'N';
}

/**
 * Valida o que a tela mandou. `ctx`:
 *   outras        [{ codigo, descricao, ordem }] as demais características (para repetição de descrição e de ordem)
 *   proximaOrdem  ordem do fim da lista (usada quando a ordem vem vazia)
 *   atuais        [{ codigo }] valores gravados desta característica (o código de um valor precisa ser dela)
 *   produtos      Map<codigo, { descricao }> dos subprodutos informados nas estruturas que existem
 * Devolve { dados, valores, problemas } — problemas é a lista de todos os campos pendentes.
 */
function validar(body = {}, ctx = {}) {
	const problemas = [];
	const outras = ctx.outras || [];
	const dados = {
		descricao: texto(body.descricao),
		descricao_reduzida: texto(body.descricao_reduzida),
		ordem: numero(body.ordem),
		site: sn(body.site),
		caracteristica_visual: sn(body.caracteristica_visual),
		tipo_xplug: body.tipo_xplug === undefined ? undefined : (texto(body.tipo_xplug).toUpperCase() || null),
	};
	if (!dados.descricao) problemas.push('Informe a descrição');
	else if (dados.descricao.length > LIMITES.descricao) problemas.push(`A descrição deve ter até ${LIMITES.descricao} caracteres`);
	else {
		const igual = outras.find((o) => chave(o.descricao) === chave(dados.descricao));
		if (igual) problemas.push(`Já existe a característica ${texto(igual.descricao)} (código ${igual.codigo}) com esta descrição`);
	}
	if (dados.descricao_reduzida.length > LIMITES.descricao_reduzida) problemas.push(`A descrição reduzida deve ter até ${LIMITES.descricao_reduzida} caracteres`);
	// Ordem vazia ou 0 (o desktop grava 0 quando não informada) = fim da lista
	if (dados.ordem === null || dados.ordem === 0) dados.ordem = Number(ctx.proximaOrdem) || 1;
	if (!Number.isInteger(dados.ordem) || dados.ordem < 1 || dados.ordem > 99999) problemas.push('Ordem: informe um número inteiro de 1 a 99999');
	else {
		const mesma = outras.find((o) => Number(o.ordem) === dados.ordem);
		if (mesma) problemas.push(`A ordem ${dados.ordem} já é usada pela característica ${texto(mesma.descricao)}; use outra (a próxima livre é ${Number(ctx.proximaOrdem) || 1})`);
	}
	if (dados.tipo_xplug && !TIPOS_XPLUG[dados.tipo_xplug]) problemas.push('Tipo no MaestriaTech Marketplace inválido');

	const atuais = new Set((ctx.atuais || []).map((a) => Number(a.codigo)));
	const produtos = ctx.produtos || new Map();
	const lista = Array.isArray(body.valores) ? body.valores : [];
	if (!lista.length) problemas.push('Informe ao menos um valor');
	const valores = lista.map((v, i) => {
		const r = {
			codigo: Number(v && v.codigo) || 0,
			valor: texto(v && v.valor),
			valor_reduzido: texto(v && v.valor_reduzido),
			id_externo: texto(v && v.id_externo),
			estrutura: v && Array.isArray(v.estrutura) ? v.estrutura : undefined,
		};
		const nome = r.valor || `${i + 1}`;
		if (r.codigo && !atuais.has(r.codigo)) problemas.push(`Valor ${nome}: não pertence a esta característica`);
		if (!r.valor) problemas.push(`Valor ${i + 1}: informe o texto`);
		else if (r.valor.length > LIMITES.valor) problemas.push(`Valor ${nome}: até ${LIMITES.valor} caracteres`);
		if (r.valor_reduzido.length > LIMITES.valor_reduzido) problemas.push(`Valor ${nome}: valor reduzido com até ${LIMITES.valor_reduzido} caracteres`);
		if (r.id_externo.length > LIMITES.id_externo) problemas.push(`Valor ${nome}: ID externo com até ${LIMITES.id_externo} caracteres`);
		if (r.estrutura) r.estrutura = validarEstrutura(r.estrutura, nome, produtos, problemas);
		return r;
	});
	const vistos = new Map();
	valores.forEach((v) => {
		const k = chave(v.valor);
		if (!k) return;
		if (vistos.has(k)) problemas.push(`Valor repetido: ${vistos.get(k)} e ${v.valor}`);
		else vistos.set(k, v.valor);
	});
	const codigos = valores.map((v) => v.codigo).filter(Boolean);
	if (new Set(codigos).size !== codigos.length) problemas.push('O mesmo valor aparece duas vezes na lista');
	return { dados, valores, problemas };
}

/** Estrutura de um valor: [{ subproduto, quantidade, perda }] na ordem da tela (SEQ 1..n). */
function validarEstrutura(lista, nome, produtos, problemas) {
	const saida = [];
	if (lista.length > LIMITES.estrutura) problemas.push(`Valor ${nome}: a estrutura aceita até ${LIMITES.estrutura} subprodutos`);
	const vistos = new Set();
	lista.forEach((l, i) => {
		const subproduto = Number(l && l.subproduto) || 0;
		const quantidade = numero(l && l.quantidade);
		const perda = numero(l && l.perda);
		const linha = `Valor ${nome}, subproduto ${i + 1}`;
		if (!subproduto) problemas.push(`${linha}: escolha o produto`);
		else if (!produtos.has(subproduto)) problemas.push(`${linha}: o produto ${subproduto} não existe`);
		else if (vistos.has(subproduto)) problemas.push(`${linha}: o produto ${subproduto} já está na estrutura`);
		vistos.add(subproduto);
		if (!(quantidade > 0) || quantidade > 999999999) problemas.push(`${linha}: informe a quantidade (maior que zero)`);
		if (perda !== null && (!(perda >= 0) || perda > 999999999)) problemas.push(`${linha}: perda inválida`);
		saida.push({ subproduto, quantidade: Number.isFinite(quantidade) ? Math.round(quantidade * 1e7) / 1e7 : 0, perda: perda > 0 ? Math.round(perda * 1e7) / 1e7 : 0 });
	});
	return saida;
}

/**
 * Plano de gravação dos valores. `atuais`: [{ codigo, item, valor, valor_reduzido }] gravados; `novos`: os validados,
 * na ordem da tela. Devolve:
 *   removidos   valores gravados que saíram da lista
 *   renomeados  [{ codigo, de, para }] (o texto mudou: as variações das grades precisam acompanhar)
 *   reduzidos   códigos cujo valor reduzido mudou (entra nas descrições pelo marcador [X.VALOR_REDUZIDO])
 *   itens       [{ codigo, de, para }] troca de posição (ITEM) dos valores mantidos
 *   incluidos   valores novos com a posição
 */
function planejarValores(atuais = [], novos = []) {
	const porCodigo = new Map(atuais.map((a) => [Number(a.codigo), a]));
	const mantidos = new Set(novos.map((v) => v.codigo).filter(Boolean));
	const plano = { removidos: atuais.filter((a) => !mantidos.has(Number(a.codigo))), renomeados: [], reduzidos: [], itens: [], incluidos: [] };
	novos.forEach((v, i) => {
		const item = i + 1;
		const a = porCodigo.get(v.codigo);
		if (!a) {
			plano.incluidos.push({ ...v, item });
			return;
		}
		if (texto(a.valor) !== v.valor) plano.renomeados.push({ codigo: v.codigo, de: texto(a.valor), para: v.valor, deOriginal: a.valor });
		if (texto(a.valor_reduzido) !== v.valor_reduzido) plano.reduzidos.push(v.codigo);
		plano.itens.push({ codigo: v.codigo, de: Number(a.item), para: item });
	});
	return plano;
}

const escaparRegex = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Troca o nome da característica nos marcadores do modelo de nome da grade ([COR.VALOR] -> [CORES.VALOR]), sem
 * diferenciar maiúsculas de minúsculas (como a tela de grades lê o modelo). O nome novo entra em maiúsculas, como a
 * lista de marcadores da tela de grades insere. Devolve { modelo, trocou }.
 */
function trocarMarcadores(modelo, antigo, novo) {
	const original = modelo === null || modelo === undefined ? '' : String(modelo);
	const de = texto(antigo);
	const para = texto(novo).toLocaleUpperCase('pt-BR');
	// Só mudou maiúscula/minúscula: o marcador continua valendo (a leitura não diferencia)
	if (!original || !de || !para || de.toLocaleUpperCase('pt-BR') === para) return { modelo: original, trocou: false };
	const regex = new RegExp(`\\[${escaparRegex(de)}\\.`, 'gi');
	const resultado = original.replace(regex, `[${para}.`);
	return { modelo: resultado, trocou: resultado !== original };
}

/** O modelo usa algum marcador da característica com o campo indicado (ex.: 'VALOR_REDUZIDO', 'DESCRIÇÃO')? */
function usaMarcador(modelo, nome, campos) {
	const m = texto(modelo).toLocaleUpperCase('pt-BR');
	const n = texto(nome).toLocaleUpperCase('pt-BR');
	return !!n && campos.some((c) => m.includes(`[${n}.${c}`));
}

/**
 * Combinações de variações repetidas numa grade depois de trocar valores. `variacoes`: [{ grade, produto, valores:
 * { carac: valor } }]. Devolve [{ grade, combinacao, produtos }] das repetidas.
 */
function combinacoesRepetidas(variacoes = []) {
	const mapa = new Map();
	variacoes.forEach((v) => {
		const combinacao = Object.keys(v.valores).sort((a, b) => Number(a) - Number(b)).map((c) => chave(v.valores[c])).join(' / ');
		const k = `${v.grade}|${combinacao}`;
		if (!mapa.has(k)) mapa.set(k, { grade: v.grade, combinacao: Object.keys(v.valores).sort((a, b) => Number(a) - Number(b)).map((c) => texto(v.valores[c])).join(' / '), produtos: [] });
		mapa.get(k).produtos.push(v.produto);
	});
	return [...mapa.values()].filter((r) => r.produtos.length > 1);
}

/** Resumo da estrutura de um valor para o log ("2 x 123 - Tecido; 0,5 x 77 - Linha"). */
function resumoEstrutura(estrutura = []) {
	const q = (n) => (Number(n) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 7 });
	return estrutura.map((e) => `${q(e.quantidade)} x ${e.subproduto}${e.descricao ? ` - ${texto(e.descricao)}` : ''}${Number(e.perda) > 0 ? ` (perda ${q(e.perda)})` : ''}`).join('; ');
}

module.exports = {
	LIMITES, TIPOS_XPLUG, chave, validar, planejarValores, trocarMarcadores, usaMarcador, combinacoesRepetidas, resumoEstrutura,
};
