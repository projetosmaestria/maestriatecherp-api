const b = require('../../financeiro/baixa/banco');

/*
 * Classificação de produtos (SAX desktop: _Shared/uConsultaClassificacaoProdutos.pas e CadClassificacaoProdutos.pas,
 * permissão 009.41). É uma árvore como um plano de contas: o código "00.00.000.000.0000.0000.0000.0000" tem até 8
 * níveis e o pai de uma classificação é o prefixo do seu código. Funções puras (máscara, níveis, próximo código, ajuste
 * de estrutura e conferência do que a tela manda). Quem lê e grava é consulta.js / gravacao.js.
 */

const DIGITOS = [2, 2, 3, 3, 4, 4, 4, 4];
const MASCARA = DIGITOS.map((n) => '0'.repeat(n)).join('.');
const LIMITE_NOME = 50;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);

const partes = (codigo) => String(codigo ?? '').trim().split('.').filter((p) => p !== '');
const nivel = (codigo) => partes(codigo).length;
/** Código do pai ('' no 1º nível). */
const pai = (codigo) => partes(codigo).slice(0, -1).join('.');
/** Códigos de todos os ancestrais, do 1º nível ao pai. */
const ancestrais = (codigo) => partes(codigo).slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('.'));

/** O código segue a máscara do sistema (cada nível com a quantidade certa de dígitos). */
function valido(codigo) {
	const p = partes(codigo);
	return p.length > 0 && p.length <= DIGITOS.length && p.every((x, i) => /^\d+$/.test(x) && x.length === DIGITOS[i]);
}

/*
 * Código no padrão do sistema (o "Ajustar estrutura" do desktop): completa com zeros à esquerda e, se o nível tem
 * dígitos a mais, só tira zeros à esquerda. O desktop cortava os dígitos da esquerda (o "123" do 1º nível virava "23")
 * e perdia o 7º e o 8º níveis. Devolve null quando não dá para ajustar sem mudar o valor.
 */
function ajustar(codigo) {
	const p = partes(codigo);
	if (!p.length || p.length > DIGITOS.length || p.some((x) => !/^\d+$/.test(x))) return null;
	const saida = [];
	for (let i = 0; i < p.length; i++) {
		let x = p[i].padStart(DIGITOS[i], '0');
		while (x.length > DIGITOS[i] && x.startsWith('0')) x = x.slice(1);
		if (x.length > DIGITOS[i]) return null;
		saida.push(x);
	}
	return saida.join('.');
}

/**
 * Próximo código abaixo do pai ('' = 1º nível), depois do maior entre os irmãos (ProcurarUltimaNumeracao do desktop).
 * Lança 422 quando o nível está cheio ou é o último.
 */
function proximo(codigoPai, irmaos = []) {
	const i = nivel(codigoPai);
	if (i >= DIGITOS.length) throw erro(422, `A classificação ${codigoPai} está no último nível (${DIGITOS.length}º) e não pode ter classificações abaixo.`);
	const prefixo = codigoPai ? `${codigoPai}.` : '';
	const numeros = irmaos.map((c) => partes(c)).filter((p) => p.length === i + 1 && (!codigoPai || p.slice(0, i).join('.') === codigoPai))
		.map((p) => Number(p[i])).filter(Number.isFinite);
	const n = (numeros.length ? Math.max(...numeros) : 0) + 1;
	if (String(n).length > DIGITOS[i]) throw erro(422, `Não há mais códigos livres no ${i + 1}º nível${codigoPai ? ` de ${codigoPai}` : ''}.`);
	return prefixo + String(n).padStart(DIGITOS[i], '0');
}

/** Classificação conferida a partir do corpo da tela. Lança ErroBaixa(422) com todos os problemas. */
function normalizar(d = {}, { novo }) {
	const problemas = [];
	const nome = String(d.nome ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
	if (!nome) problemas.push('Informe o nome.');
	else if (nome.length > LIMITE_NOME) problemas.push(`O nome vai até ${LIMITE_NOME} caracteres.`);
	const saida = { NOME: nome, ATIVO: d.ativo === 'N' ? 'N' : 'S' };
	if (novo) {
		const codigo = String(d.codigo ?? '').trim();
		if (!codigo) problemas.push('Informe o código da classificação.');
		else if (!valido(codigo)) problemas.push(`O código deve seguir o padrão ${MASCARA} (até ${DIGITOS.length} níveis).`);
		saida.COD_CLASSIFICACAO = codigo;
	}
	if (problemas.length) throw erro(422, problemas.join(' '), problemas);
	return saida;
}

/**
 * Plano do "Ajustar estrutura" sobre todas as linhas [{ ID, NOME, COD_CLASSIFICACAO, SUPERIOR, ID_CLASSIFICACAO_TITULAR }]:
 * o código no padrão, o nível (SUPERIOR) e o pai (ID_CLASSIFICACAO_TITULAR) tirados do prefixo do código.
 * Devolve { mudancas: [{ id, nome, de, para, superior, titular, motivos }], conflitos: [{ id, nome, codigo, motivo }], sem_pai }.
 * A linha em conflito fica como está (como no desktop, que avisava e seguia para a próxima).
 */
function planejarAjuste(linhas) {
	const conflitos = [];
	const novo = new Map();
	for (const l of linhas) {
		const ajustado = ajustar(l.COD_CLASSIFICACAO);
		if (!ajustado) conflitos.push({ id: Number(l.ID), nome: l.NOME, codigo: l.COD_CLASSIFICACAO, motivo: 'tem dígitos demais ou caracteres que não são números: ajuste à mão' });
		novo.set(Number(l.ID), ajustado || l.COD_CLASSIFICACAO);
	}
	// Dois códigos que viram o mesmo: nenhum dos dois muda
	const porCodigo = new Map();
	for (const [id, c] of novo) porCodigo.set(c, [...(porCodigo.get(c) || []), id]);
	for (const l of linhas) {
		const id = Number(l.ID);
		const ids = porCodigo.get(novo.get(id));
		if (ids.length > 1 && novo.get(id) !== l.COD_CLASSIFICACAO) {
			const outra = linhas.find((x) => Number(x.ID) !== id && ids.includes(Number(x.ID)));
			conflitos.push({ id, nome: l.NOME, codigo: l.COD_CLASSIFICACAO, motivo: `viraria ${novo.get(id)}, o mesmo código da classificação ${outra.ID} - ${outra.NOME}: ajuste à mão` });
			novo.set(id, l.COD_CLASSIFICACAO);
		}
	}
	const idPorCodigo = new Map([...novo].map(([id, c]) => [c, id]));
	const mudancas = [];
	const semPai = [];
	for (const l of linhas) {
		const id = Number(l.ID);
		const para = novo.get(id);
		const codigoPai = pai(para);
		// A linha em conflito fica com o código antigo; o pai dela pode ter sido ajustado ("1.1" tem pai "1", que virou "01")
		const titular = codigoPai ? (idPorCodigo.get(codigoPai) || idPorCodigo.get(ajustar(codigoPai)) || 0) : 0;
		if (codigoPai && !titular) semPai.push({ id, nome: l.NOME, codigo: para, motivo: `não existe a classificação ${codigoPai} (pai)` });
		const superior = nivel(para) - 1;
		const motivos = [];
		if (para !== l.COD_CLASSIFICACAO) motivos.push('código');
		if (superior !== Number(l.SUPERIOR)) motivos.push('nível');
		if (titular !== Number(l.ID_CLASSIFICACAO_TITULAR)) motivos.push('classificação pai');
		if (motivos.length) mudancas.push({ id, nome: l.NOME, de: l.COD_CLASSIFICACAO, para, superior, titular, motivos });
	}
	return { mudancas, conflitos, sem_pai: semPai };
}

module.exports = { DIGITOS, MASCARA, LIMITE_NOME, erro, partes, nivel, pai, ancestrais, valido, ajustar, proximo, normalizar, planejarAjuste };
