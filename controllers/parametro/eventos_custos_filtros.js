const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Filtro avançado e colunas da grid de Parâmetros e Configurações > Eventos de custos e preços
 * (controllers/parametro/eventos_custos.js). A listagem usa os apelidos "lp" (log_prod), "p" (cad_prod), "t" (tab_precos)
 * e "u" (cad_vend). Mantenha CAMPOS e COLUNAS alinhados. Grupo, subgrupo, marca e categoria são os filtros do relatório
 * do desktop (uFiltroRelatorioHistoricoCustoProduto.pas).
 */

const PUBLICO = bancoEmpresa.banco('publico');
const DATA = "DATE_FORMAT(lp.DATA, '%Y-%m-%d')";
const MARGEM = '(lp.COMP_MARGEM + lp.LBV)';

const campos = () => ({
	produto: { rotulo: 'Produto (descrição)', grupo: 'Produto', tipo: 'texto', sql: 'p.DESCRICAO' },
	produto_codigo: { rotulo: 'Código do produto', grupo: 'Produto', tipo: 'numero', sql: 'lp.PRODUTO' },
	grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'lista', sql: 'p.GRUPO' },
	// O código do subgrupo só vale dentro do grupo: o valor é "grupo:subgrupo"
	subgrupo: { rotulo: 'Subgrupo', grupo: 'Produto', tipo: 'lista', valorTexto: true, sql: "CONCAT(p.GRUPO, ':', p.SUBGRUPO)", semValor: '(COALESCE(p.SUBGRUPO, 0) = 0)' },
	marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'lista', sql: 'p.MARCA' },
	categoria: { rotulo: 'Categoria', grupo: 'Produto', tipo: 'lista', sql: 'p.CATEGORIA' },
	data: { rotulo: 'Data', grupo: 'Evento', tipo: 'data', sql: DATA },
	origem: { rotulo: 'Origem', grupo: 'Evento', tipo: 'lista', valorTexto: true, sql: 'lp.ORIGEM' },
	usuario: { rotulo: 'Usuário', grupo: 'Evento', tipo: 'lista', sql: 'lp.USUARIO' },
	tabela: { rotulo: 'Tabela de preços', grupo: 'Evento', tipo: 'lista', sql: 'lp.TABELA' },
	codigo: { rotulo: 'Código do evento', grupo: 'Evento', tipo: 'numero', sql: 'lp.CODIGO' },
	chave: { rotulo: 'Código do documento de origem', grupo: 'Evento', tipo: 'numero', sql: 'lp.CHAVE_ORIGEM' },
	custo_medio: { rotulo: 'Custo médio', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'lp.CUSTO_MEDIO' },
	ult_custo: { rotulo: 'Último custo', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'lp.ULT_CUSTO' },
	preco: { rotulo: 'Preço', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'lp.PRECO' },
	margem: { rotulo: 'Margem', grupo: 'Valores', tipo: 'numero', unidade: '%', sql: MARGEM },
	comp_margem: { rotulo: 'Composição da margem', grupo: 'Valores', tipo: 'numero', unidade: '%', sql: 'lp.COMP_MARGEM' },
	lbv: { rotulo: 'LBV', grupo: 'Valores', tipo: 'numero', unidade: '%', sql: 'lp.LBV' },
	promocao: { rotulo: 'Preço de promoção', grupo: 'Valores', tipo: 'numero', unidade: 'R$', sql: 'lp.PROMOCAO' },
	valid_prom: { rotulo: 'Validade da promoção', grupo: 'Valores', tipo: 'data', sql: "DATE_FORMAT(lp.VALID_PROM, '%Y-%m-%d')" },
	indice: { rotulo: 'Índice financeiro', grupo: 'Valores', tipo: 'numero', sql: 'lp.INDICE' },
});

// Tipos próprios da tela (desenhados no front): produto, data_hora, tabela, origem, valor (casas da empresa) e percentual
const colunas = () => ({
	produto: { rotulo: 'Produto', grupo: 'Produto', tipo: 'produto', fixa: true, padrao: true, dado: 'produto_nome', ordem: 'produto' },
	data: { rotulo: 'Data/hora', grupo: 'Evento', tipo: 'data_hora', padrao: true, dado: 'data', ordem: 'data' },
	origem: { rotulo: 'Origem', grupo: 'Evento', tipo: 'origem', padrao: true, dado: 'origem_nome', ordem: 'origem' },
	tabela: { rotulo: 'Tabela de preços', grupo: 'Evento', tipo: 'tabela', padrao: true, dado: 'tabela_nome', ordem: 'tabela' },
	custo_medio: { rotulo: 'Custo médio', grupo: 'Valores', tipo: 'valor', padrao: true, dado: 'custo_medio', ordem: 'custo_medio' },
	ult_custo: { rotulo: 'Último custo', grupo: 'Valores', tipo: 'valor', padrao: true, dado: 'ult_custo', ordem: 'ult_custo' },
	margem: { rotulo: 'Margem %', grupo: 'Valores', tipo: 'percentual', padrao: true, dado: 'margem', ordem: 'margem' },
	preco: { rotulo: 'Preço', grupo: 'Valores', tipo: 'valor', padrao: true, dado: 'preco', ordem: 'preco' },
	usuario: { rotulo: 'Usuário', grupo: 'Evento', tipo: 'texto', padrao: true, dado: 'usuario_nome', ordem: 'usuario' },
	comp_margem: { rotulo: 'Composição da margem %', grupo: 'Valores', tipo: 'percentual', dado: 'comp_margem', ordem: 'comp_margem' },
	lbv: { rotulo: 'LBV %', grupo: 'Valores', tipo: 'percentual', dado: 'lbv', ordem: 'lbv' },
	promocao: { rotulo: 'Preço de promoção', grupo: 'Valores', tipo: 'valor', dado: 'promocao', ordem: 'promocao' },
	valid_prom: { rotulo: 'Validade da promoção', grupo: 'Valores', tipo: 'data', dado: 'valid_prom', ordem: 'valid_prom' },
	indice: { rotulo: 'Índice financeiro', grupo: 'Valores', tipo: 'valor', dado: 'indice', ordem: 'indice' },
	documento: { rotulo: 'Documento de origem', grupo: 'Evento', tipo: 'texto', dado: 'documento', ordem: false },
	grupo: { rotulo: 'Grupo', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(gr.NOME) FROM ${PUBLICO}.cad_pgru gr WHERE gr.CODIGO = p.GRUPO)` },
	marca: { rotulo: 'Marca', grupo: 'Produto', tipo: 'texto', sql: `(SELECT TRIM(ma.DESCRICAO) FROM ${PUBLICO}.cad_pmar ma WHERE ma.CODIGO = p.MARCA)` },
	codigo: { rotulo: 'Cód. do evento', grupo: 'Evento', tipo: 'texto', dado: 'codigo', ordem: 'codigo' },
});

const origem = (nome, valor) => ({ nome, definicao: { op: 'E', itens: [{ campo: 'origem', operador: 'em', valor }] } });
const ATALHOS = [
	origem('Compras (faturamento de entrada)', ['FE']),
	origem('Reajustes e recálculos', ['RA', 'RC']),
	origem('Alterações no cadastro', ['P', 'G', 'CM', 'CP', 'CS']),
	{ nome: 'Em promoção', definicao: { op: 'E', itens: [{ campo: 'promocao', operador: 'maior', valor: 0 }] } },
];

/** Quem abre a tela (338.01) usa todos os campos: a permissão é a dos custos, preços e lucros. */
const permitido = async () => () => true;

module.exports = { campos, colunas, permitido, ATALHOS };
