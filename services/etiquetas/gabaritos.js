/*
 * Gabaritos de mídia das etiquetas (docs/etiquetas/01_analise.md, decisão 8): folhas Pimaco (Carta e A4), rolos
 * térmicos e o rolo dos Correios 106,36 × 138,11 mm (a mídia mais usada pelos clientes — resposta P2).
 * Iguais em todos os clientes: ficam no código (GET /etiquetas/gabaritos), não no banco. Todas as medidas em mm.
 *
 * As medidas das folhas Pimaco seguem a tabela do fabricante e a equivalência Avery (Carta); as margens e os espaços
 * entre etiquetas foram calculados para centralizar a grade no papel e estão marcados com `conferir: true`: confira com
 * a folha física (régua ou folha de calibração, POST /etiquetas/calibracao) antes de publicar o gabarito na wiki.
 *
 * Formato da mídia (o mesmo gravado em etiqueta_modelo.MIDIA):
 *   { tipo: 'folha' | 'rolo',
 *     papel:    { largura, altura },        // página do PDF (no rolo: a largura do rolo × a altura de uma linha)
 *     etiqueta: { largura, altura },
 *     colunas, linhas,                      // grade de etiquetas por página (rolo: linhas = 1)
 *     margem:   { superior, esquerda },     // da borda do papel até a 1ª etiqueta
 *     espaco:   { horizontal, vertical } }  // entre etiquetas vizinhas
 */

const CARTA = { largura: 215.9, altura: 279.4 };
const A4 = { largura: 210, altura: 297 };

/** Folha com a grade centralizada (margens calculadas a partir do papel, etiqueta, grade e espaços). */
function folha(papel, largura, altura, colunas, linhas, espacoH, espacoV, extra = {}) {
	const esquerda = (papel.largura - (colunas * largura + (colunas - 1) * espacoH)) / 2;
	const superior = (papel.altura - (linhas * altura + (linhas - 1) * espacoV)) / 2;
	return {
		tipo: 'folha',
		papel: { ...papel },
		etiqueta: { largura, altura },
		colunas, linhas,
		margem: { superior: arred(superior), esquerda: arred(esquerda) },
		espaco: { horizontal: espacoH, vertical: espacoV },
		...extra,
	};
}

/** Rolo: uma linha por página, do tamanho exato (colunas lado a lado com o espaço entre elas). */
function rolo(largura, altura, colunas = 1, espacoH = 0, margemEsq = 0) {
	return {
		tipo: 'rolo',
		papel: { largura: arred(margemEsq * 2 + colunas * largura + (colunas - 1) * espacoH), altura },
		etiqueta: { largura, altura },
		colunas, linhas: 1,
		margem: { superior: 0, esquerda: margemEsq },
		espaco: { horizontal: espacoH, vertical: 0 },
	};
}

const arred = (v) => Math.round(v * 100) / 100;

// Ordem = ordem de exibição na tela (Correios primeiro: a mídia mais usada)
const GABARITOS = [
	{ chave: 'ROLO_CORREIOS_106X138', nome: 'Rolo Correios 106,36 × 138,11 mm', grupo: 'Rolos térmicos', ...rolo(106.36, 138.11),
		observacao: 'Etiqueta de envio dos Correios (4 3/16" × 5 7/16"). Confira a orientação no driver da impressora: largura 106,36 mm, altura 138,11 mm.' },
	{ chave: 'ROLO_100X150', nome: 'Rolo 100 × 150 mm', grupo: 'Rolos térmicos', ...rolo(100, 150), observacao: 'Padrão de transportadoras e marketplaces.' },
	{ chave: 'ROLO_100X100', nome: 'Rolo 100 × 100 mm', grupo: 'Rolos térmicos', ...rolo(100, 100) },
	{ chave: 'ROLO_100X70', nome: 'Rolo 100 × 70 mm', grupo: 'Rolos térmicos', ...rolo(100, 70) },
	{ chave: 'ROLO_100X50', nome: 'Rolo 100 × 50 mm', grupo: 'Rolos térmicos', ...rolo(100, 50) },
	{ chave: 'ROLO_80X40', nome: 'Rolo 80 × 40 mm', grupo: 'Rolos térmicos', ...rolo(80, 40) },
	{ chave: 'ROLO_60X40', nome: 'Rolo 60 × 40 mm', grupo: 'Rolos térmicos', ...rolo(60, 40) },
	{ chave: 'ROLO_50X30', nome: 'Rolo 50 × 30 mm', grupo: 'Rolos térmicos', ...rolo(50, 30) },
	{ chave: 'ROLO_40X25', nome: 'Rolo 40 × 25 mm', grupo: 'Rolos térmicos', ...rolo(40, 25) },
	{ chave: 'ROLO_2X50X30', nome: 'Rolo 2 colunas 50 × 30 mm (2 mm entre)', grupo: 'Rolos térmicos', ...rolo(50, 30, 2, 2, 1) },

	// Pimaco Carta (216 × 279 mm): equivalentes Avery 5160/5161/5162/5163/5164/5167
	{ chave: 'PIMACO_6180', nome: 'Pimaco 6180 / 6080 — 25,4 × 66,7 mm (30 por folha)', grupo: 'Folhas Carta (Pimaco)', conferir: true, ...folha(CARTA, 66.7, 25.4, 3, 10, 3.15, 0) },
	{ chave: 'PIMACO_6181', nome: 'Pimaco 6181 / 6081 — 25,4 × 101,6 mm (20 por folha)', grupo: 'Folhas Carta (Pimaco)', conferir: true, ...folha(CARTA, 101.6, 25.4, 2, 10, 4.76, 0) },
	{ chave: 'PIMACO_6182', nome: 'Pimaco 6182 / 6082 — 33,9 × 101,6 mm (14 por folha)', grupo: 'Folhas Carta (Pimaco)', conferir: true, ...folha(CARTA, 101.6, 33.9, 2, 7, 4.76, 0) },
	{ chave: 'PIMACO_6183', nome: 'Pimaco 6183 — 50,8 × 101,6 mm (10 por folha)', grupo: 'Folhas Carta (Pimaco)', conferir: true, ...folha(CARTA, 101.6, 50.8, 2, 5, 4.76, 0) },
	{ chave: 'PIMACO_6184', nome: 'Pimaco 6184 — 84,7 × 101,6 mm (6 por folha)', grupo: 'Folhas Carta (Pimaco)', conferir: true, ...folha(CARTA, 101.6, 84.7, 2, 3, 4.76, 0) },
	{ chave: 'PIMACO_6187', nome: 'Pimaco 6187 — 12,7 × 44,45 mm (80 por folha)', grupo: 'Folhas Carta (Pimaco)', conferir: true, ...folha(CARTA, 44.45, 12.7, 4, 20, 7.62, 0) },

	// Pimaco A4 (210 × 297 mm)
	{ chave: 'PIMACO_A4254', nome: 'Pimaco A4254 — 25,4 × 63,5 mm (33 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 63.5, 25.4, 3, 11, 2.5, 0) },
	{ chave: 'PIMACO_A4256', nome: 'Pimaco A4256 — 38,1 × 63,5 mm (21 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 63.5, 38.1, 3, 7, 2.5, 0) },
	{ chave: 'PIMACO_A4262', nome: 'Pimaco A4262 — 33,9 × 99,0 mm (16 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 99, 33.9, 2, 8, 2.5, 0) },
	{ chave: 'PIMACO_A4263', nome: 'Pimaco A4263 — 38,1 × 99,0 mm (14 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 99, 38.1, 2, 7, 2.5, 0) },
	{ chave: 'PIMACO_A4265', nome: 'Pimaco A4265 — 93,1 × 99,0 mm (6 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 99, 93.1, 2, 3, 2.5, 0) },
	{ chave: 'PIMACO_A4248', nome: 'Pimaco A4248 — 17 × 31 mm (96 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 31, 17, 6, 16, 3, 0) },
	{ chave: 'PIMACO_A4249', nome: 'Pimaco A4249 — 15 × 26 mm (126 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 26, 15, 7, 18, 2.6, 0) },
	{ chave: 'PIMACO_A4251', nome: 'Pimaco A4251 — 21,2 × 38,2 mm (65 por folha)', grupo: 'Folhas A4 (Pimaco)', conferir: true, ...folha(A4, 38.2, 21.2, 5, 13, 2.5, 0) },
];

const PORCHAVE = Object.fromEntries(GABARITOS.map((g) => [g.chave, g]));

/** Mídia (sem os campos de exibição) do gabarito, ou null. */
function midia(chave) {
	const g = PORCHAVE[chave];
	if (!g) return null;
	const { chave: _c, nome, grupo, observacao, conferir, ...m } = g;
	return JSON.parse(JSON.stringify(m));
}

module.exports = { GABARITOS, PORCHAVE, midia, folha, rolo, CARTA, A4 };
