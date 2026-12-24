const { CODIGO, TOTAL_NACIONAL, TOTAL_IMPORTADO, TIPOS } = require('../../services/parametro/ibpt');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Tabela IBPT (controllers/parametro/ibpt.js). A
 * listagem usa o apelido "i" (publico.ibpt). Mantenha CAMPOS e COLUNAS alinhados.
 */

const campos = () => ({
	codigo: { rotulo: 'Código (NCM, NBS ou serviço)', grupo: 'Item', tipo: 'texto', normalizar: 'digitos', sql: CODIGO },
	ex: { rotulo: 'EX', grupo: 'Item', tipo: 'numero', sql: 'i.EX' },
	tipo: { rotulo: 'Tipo', grupo: 'Item', tipo: 'lista', sql: 'i.TABELA', semValor: 'i.TABELA IS NULL' },
	descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'texto', sql: "COALESCE(i.DESCRICAO, '')" },
	nacional: { rotulo: 'Federal nacional (%)', grupo: 'Percentuais', tipo: 'numero', sql: 'ROUND(i.ALIQNAC, 2)' },
	importado: { rotulo: 'Federal importado (%)', grupo: 'Percentuais', tipo: 'numero', sql: 'ROUND(i.ALIQIMP, 2)' },
	estadual: { rotulo: 'Estadual (%)', grupo: 'Percentuais', tipo: 'numero', sql: 'ROUND(i.ALIQUOTAESTADUAL, 2)' },
	municipal: { rotulo: 'Municipal (%)', grupo: 'Percentuais', tipo: 'numero', sql: 'ROUND(i.ALIQUOTAMUNICIPAL, 2)' },
	total_nacional: { rotulo: 'Total nacional (%)', grupo: 'Percentuais', tipo: 'numero', sql: TOTAL_NACIONAL },
	total_importado: { rotulo: 'Total importado (%)', grupo: 'Percentuais', tipo: 'numero', sql: TOTAL_IMPORTADO },
});

// Tipos próprios da tela (desenhados no front): codigo, tipo_item e aliquota
const aliquota = (rotulo, dado, padrao = false) => ({ rotulo, grupo: 'Percentuais', tipo: 'aliquota', padrao, dado, ordem: dado });
const colunas = () => ({
	codigo: { rotulo: 'Código', grupo: 'Item', tipo: 'codigo', fixa: true, padrao: true, dado: 'codigo', ordem: 'codigo' },
	descricao: { rotulo: 'Descrição', grupo: 'Item', tipo: 'texto', padrao: true, dado: 'descricao', ordem: 'descricao' },
	tipo: { rotulo: 'Tipo', grupo: 'Item', tipo: 'tipo_item', padrao: true, dado: 'tipo', ordem: 'tipo' },
	nacional: aliquota('Federal nacional', 'nacional', true),
	importado: aliquota('Federal importado', 'importado', true),
	estadual: aliquota('Estadual', 'estadual', true),
	municipal: aliquota('Municipal', 'municipal', true),
	total_nacional: aliquota('Total nacional', 'total_nacional'),
	total_importado: aliquota('Total importado', 'total_importado'),
	ex: { rotulo: 'EX', grupo: 'Item', tipo: 'numero', dado: 'ex', ordem: 'ex' },
});

const ATALHOS = [
	{ nome: 'Produtos (NCM) sem percentual estadual', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['0'] }, { campo: 'estadual', operador: 'igual', valor: 0 }] } },
	{ nome: 'Itens com exceção (EX)', definicao: { op: 'E', itens: [{ campo: 'ex', operador: 'maior', valor: 0 }] } },
];

/** Quem abre a tela (1072.01) usa todos os campos. */
const permitido = async () => () => true;
const opcoesTipo = () => Object.entries(TIPOS).map(([valor, texto]) => ({ valor, texto }));

module.exports = { campos, colunas, permitido, opcoesTipo, ATALHOS };
