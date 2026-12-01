/*
 * Tipo do produto (cad_prod.TIPO): é a posição na lista do cadastro de produtos do SAX desktop
 * (CadProdutos.dfm, ComboTipo), de 0 a 11. Produto novo começa como 8 - Produto para revenda (CadProdutos.pas).
 * A mesma lista é usada pelas regras de FCP (services/geral/regra_fcp_tabelas.js).
 */

const TIPOS = {
	0: 'Consumível',
	1: 'Matéria-prima',
	2: 'Material de consumo',
	3: 'Material de montagem',
	4: 'Material para construção/reforma',
	5: 'Material para escritório',
	6: 'Patrimônio',
	7: 'Produto acabado',
	8: 'Produto para revenda',
	9: 'Produto para locação',
	10: 'Mão de obra',
	11: 'Máquina/Ferramenta',
};
const TIPO_PADRAO = 8;

const nomeTipo = (tipo) => TIPOS[Number(tipo)] || (tipo === null || tipo === undefined || tipo === '' ? '' : `Tipo ${tipo}`);

/** Expressão SQL com o nome do tipo (para colunas da grid). */
const sqlNomeTipo = (coluna) => `CASE ${coluna} ${Object.entries(TIPOS).map(([v, t]) => `WHEN ${Number(v)} THEN '${t}'`).join(' ')} ELSE CONCAT('Tipo ', ${coluna}) END`;

module.exports = { TIPOS, TIPO_PADRAO, nomeTipo, sqlNomeTipo };
