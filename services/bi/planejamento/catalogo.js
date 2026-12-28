/*
 * Catálogo de indicadores do BI > Planejamento estratégico.
 *
 * - indicadores/*.js: a biblioteca (um arquivo por assunto; cada um exporta a lista dos seus indicadores). O mesmo
 *   indicador usado em dois perfis é um item só da biblioteca.
 * - perfis/*.js: o modelo de cada perfil de negócio — quais indicadores entram, em que nível de gestão e quais
 *   indicadores cada um influencia (peso de 0 a 100): de um nível acima ou, no mesmo nível, um que vem antes no
 *   modelo. Nunca de um nível abaixo.
 *
 * Nada aqui consulta o banco ao carregar: o cálculo de cada indicador só roda por calcular.js.
 */
const fs = require('fs');
const path = require('path');

const NIVEIS = ['DIRETORIA', 'GERENCIA', 'SUPERVISAO', 'OPERACAO'];
const PERSPECTIVAS = ['FINANCEIRA', 'CLIENTES', 'PROCESSOS', 'PESSOAS'];
const UNIDADES = ['moeda', 'percentual', 'numero', 'dias', 'horas'];
const SENTIDOS = ['MAIOR', 'MENOR'];
const TAMANHO_CHAVE = 40;

const PERFIS = {
	INDUSTRIA: { nome: 'Indústria', modelo: () => require('./perfis/industria') },
	DISTRIBUICAO: { nome: 'Distribuição e atacado', modelo: () => require('./perfis/distribuicao') },
	ASSINATURA: { nome: 'Serviços por assinatura', modelo: () => require('./perfis/assinatura') },
};
const PERFIS_DISPONIVEIS = Object.keys(PERFIS);

/** Arquivos da biblioteca (apoio.js não é de indicadores). */
const ARQUIVOS = () => fs.readdirSync(path.join(__dirname, 'indicadores')).filter((a) => a.endsWith('.js') && a !== 'apoio.js').sort();

let biblioteca = null;
/** Todos os indicadores da biblioteca, com o arquivo de origem. */
function todos() {
	if (!biblioteca) {
		biblioteca = [];
		for (const arquivo of ARQUIVOS()) {
			for (const item of require(`./indicadores/${arquivo}`)) biblioteca.push({ ...item, arquivo });
		}
	}
	return biblioteca;
}

/** Definição de um indicador da biblioteca (ou undefined). */
const indicador = (chave) => todos().find((i) => i.chave === chave);

function modeloDoPerfil(perfil) {
	const p = PERFIS[String(perfil || '').toUpperCase()];
	if (!p) throw new Error(`Perfil de negócio sem modelo de indicadores: ${perfil}`);
	return p.modelo();
}

/** Lista completa do perfil, na ordem do modelo: definição da biblioteca + nível + influência. */
function doPerfil(perfil) {
	return modeloDoPerfil(perfil).map((item) => {
		const { arquivo, ...definicao } = indicador(item.chave) || { chave: item.chave };
		return { ...definicao, nivel: item.nivel, influencia: { ...(item.influencia || {}) } };
	});
}

const texto = (v) => typeof v === 'string' && v.trim() !== '';

/** Problemas de consistência da biblioteca e dos perfis (lista vazia = tudo certo). */
function conferir() {
	const problemas = [];
	const vistas = new Map();
	for (const i of todos()) {
		const onde = `${i.arquivo} > ${i.chave}`;
		if (!/^[a-z][a-z0-9_]*$/.test(String(i.chave || ''))) problemas.push(`${onde}: a chave só pode ter minúsculas, números e "_"`);
		if (String(i.chave || '').length > TAMANHO_CHAVE) problemas.push(`${onde}: chave com mais de ${TAMANHO_CHAVE} caracteres`);
		if (vistas.has(i.chave)) problemas.push(`${onde}: chave repetida (já está em ${vistas.get(i.chave)})`);
		vistas.set(i.chave, i.arquivo);
		for (const campo of ['nome', 'area', 'origem', 'formula']) if (!texto(i[campo])) problemas.push(`${onde}: falta "${campo}"`);
		if (!UNIDADES.includes(i.unidade)) problemas.push(`${onde}: unidade inválida (${i.unidade})`);
		if (!SENTIDOS.includes(i.sentido)) problemas.push(`${onde}: sentido inválido (${i.sentido})`);
		if (!PERSPECTIVAS.includes(i.perspectiva)) problemas.push(`${onde}: perspectiva inválida (${i.perspectiva})`);
		if (i.modulo !== undefined && !texto(i.modulo)) problemas.push(`${onde}: "modulo" vazio`);
		if (typeof i.calculo === 'function') {
			if (i.pendente !== undefined) problemas.push(`${onde}: indicador calculado não leva "pendente"`);
		} else if (i.calculo === null) {
			if (!texto(i.pendente)) problemas.push(`${onde}: indicador sem cálculo precisa dizer o que falta em "pendente"`);
		} else problemas.push(`${onde}: "calculo" precisa ser uma função ou null`);
	}
	const usados = new Set();
	for (const perfil of PERFIS_DISPONIVEIS) {
		const modelo = PERFIS[perfil].modelo();
		const nivelDe = new Map();
		const ordem = new Map(modelo.map((item, posicao) => [item.chave, posicao]));
		for (const item of modelo) {
			const onde = `${perfil} > ${item.chave}`;
			usados.add(item.chave);
			if (!indicador(item.chave)) problemas.push(`${onde}: não existe na biblioteca`);
			if (!NIVEIS.includes(item.nivel)) problemas.push(`${onde}: nível inválido (${item.nivel})`);
			if (nivelDe.has(item.chave)) problemas.push(`${onde}: repetido no perfil`);
			nivelDe.set(item.chave, item.nivel);
		}
		for (const nivel of NIVEIS) if (![...nivelDe.values()].includes(nivel)) problemas.push(`${perfil}: sem indicador no nível ${nivel}`);
		for (const item of modelo) {
			for (const [alvo, peso] of Object.entries(item.influencia || {})) {
				const onde = `${perfil} > ${item.chave} > ${alvo}`;
				if (!nivelDe.has(alvo)) { problemas.push(`${onde}: influencia um indicador que não está no perfil`); continue; }
				const nivelAlvo = NIVEIS.indexOf(nivelDe.get(alvo));
				const nivelItem = NIVEIS.indexOf(item.nivel);
				if (nivelAlvo > nivelItem) problemas.push(`${onde}: influencia um indicador de um nível abaixo`);
				// No mesmo nível, só um indicador que vem antes no modelo (como no protótipo: sem ida e volta)
				else if (nivelAlvo === nivelItem && ordem.get(alvo) >= ordem.get(item.chave)) problemas.push(`${onde}: no mesmo nível, só pode influenciar um indicador que vem antes`);
				if (typeof peso !== 'number' || !(peso > 0 && peso <= 100)) problemas.push(`${onde}: peso fora de 0 a 100 (${peso})`);
			}
		}
	}
	for (const i of todos()) if (!usados.has(i.chave)) problemas.push(`${i.arquivo} > ${i.chave}: não está em nenhum perfil`);
	return problemas;
}

module.exports = { NIVEIS, PERSPECTIVAS, UNIDADES, SENTIDOS, PERFIS, PERFIS_DISPONIVEIS, todos, indicador, doPerfil, conferir };
