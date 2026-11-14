const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Compras > Avaliação de fornecedores (controllers/compra/avaliacao_fornecedor.js).
 * A listagem é SQL sobre principal.fornecedor_avaliacao_periodo ("pr", período e categoria escolhidos) com o fornecedor
 * (publico.cad_forn, "f"), a homologação ("h") e o período anterior ("ant", para a tendência). Mantenha CAMPOS e COLUNAS
 * alinhados.
 */

const FORNECEDOR = "TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL))";
const CLASSE = "IF(pr.SITUACAO = 'O' AND pr.CLASSE = '', 'O', pr.CLASSE)";
const TENDENCIA = 'ROUND(pr.IQF - ant.IQF, 2)';
const CLASSES = [
	{ valor: 'A', texto: 'A — preferencial' }, { valor: 'B', texto: 'B — aprovado' }, { valor: 'C', texto: 'C — com restrição' },
	{ valor: 'D', texto: 'D — bloqueado ou em reavaliação' }, { valor: 'O', texto: 'Em observação (poucos recebimentos)' },
];
const HOMOLOGACOES = [
	{ valor: 'H', texto: 'Homologado' }, { valor: 'E', texto: 'Em homologação' }, { valor: 'R', texto: 'Reprovado' }, { valor: '', texto: 'Sem homologação' },
];

function campos() {
	return {
		// Avaliação
		classe: { rotulo: 'Classe', grupo: 'Avaliação', tipo: 'lista', valorTexto: true, sql: CLASSE },
		iqf: { rotulo: 'IQF (nota de 0 a 100)', grupo: 'Avaliação', tipo: 'numero', sql: 'pr.IQF' },
		tendencia: { rotulo: 'Variação do IQF sobre o mês anterior', grupo: 'Avaliação', tipo: 'numero', sql: TENDENCIA },
		recebimentos: { rotulo: 'Recebimentos na janela', grupo: 'Avaliação', tipo: 'numero', sql: 'pr.RECEBIMENTOS' },
		eliminatorio: { rotulo: 'Com critério eliminatório (fraude, não conformidade gravíssima)', grupo: 'Avaliação', tipo: 'sn', sql: "IF(pr.ELIMINATORIO <> '', 'S', 'N')" },
		// Critérios
		nota_qualidade: { rotulo: 'Nota de qualidade', grupo: 'Critérios', tipo: 'numero', sql: 'pr.NOTA_QUALIDADE' },
		nota_prazo: { rotulo: 'Nota de prazo / OTIF', grupo: 'Critérios', tipo: 'numero', sql: 'pr.NOTA_PRAZO' },
		nota_preco: { rotulo: 'Nota de preço', grupo: 'Critérios', tipo: 'numero', sql: 'pr.NOTA_PRECO' },
		nota_atendimento: { rotulo: 'Nota de atendimento', grupo: 'Critérios', tipo: 'numero', sql: 'pr.NOTA_ATENDIMENTO' },
		nota_conformidade: { rotulo: 'Nota de conformidade', grupo: 'Critérios', tipo: 'numero', sql: 'pr.NOTA_CONFORMIDADE' },
		// Indicadores
		otd: { rotulo: 'Entregas no prazo (OTD %)', grupo: 'Indicadores', tipo: 'numero', sql: 'pr.OTD' },
		otif: { rotulo: 'No prazo e completas (OTIF %)', grupo: 'Indicadores', tipo: 'numero', sql: 'pr.OTIF' },
		atraso_medio: { rotulo: 'Atraso médio (dias)', grupo: 'Indicadores', tipo: 'numero', sql: 'pr.ATRASO_MEDIO' },
		aceitacao: { rotulo: 'Aceitação (% sem rejeição)', grupo: 'Indicadores', tipo: 'numero', sql: 'pr.ACEITACAO' },
		// Fornecedor
		fornecedor: { rotulo: 'Nome do fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: FORNECEDOR },
		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.CNPJ' },
		fornecedor_cidade: { rotulo: 'Cidade', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.CIDADE' },
		fornecedor_uf: { rotulo: 'UF', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.ESTADO' },
		fornecedor_ativo: { rotulo: 'Fornecedor ativo', grupo: 'Fornecedor', tipo: 'sn', sql: "IF(f.ATIVO = 'N', 'N', 'S')" },
		homologacao: { rotulo: 'Homologação', grupo: 'Fornecedor', tipo: 'lista', valorTexto: true, sql: "IFNULL(h.SITUACAO, '')" },
	};
}

/*
 * Colunas. Tipos próprios da tela (desenhados no front): fornecedor, classe, nota (0 a 100 com barra), percentual e
 * tendencia. Todas vêm na listagem base (dado) ou pelo sql do campo.
 */
function colunas() {
	return {
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', fixa: true, padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		classe: { rotulo: 'Classe', grupo: 'Avaliação', tipo: 'classe', padrao: true, dado: 'classe', ordem: 'classe' },
		iqf: { rotulo: 'IQF', grupo: 'Avaliação', tipo: 'nota', padrao: true, dado: 'iqf', ordem: 'iqf' },
		tendencia: { rotulo: 'Variação', grupo: 'Avaliação', tipo: 'tendencia', padrao: true, dado: 'tendencia', ordem: 'tendencia' },
		otd: { rotulo: 'No prazo (OTD)', grupo: 'Indicadores', tipo: 'percentual', padrao: true, dado: 'otd', ordem: 'otd' },
		otif: { rotulo: 'OTIF', grupo: 'Indicadores', tipo: 'percentual', padrao: true, dado: 'otif', ordem: 'otif' },
		recebimentos: { rotulo: 'Recebimentos', grupo: 'Avaliação', tipo: 'numero', padrao: true, dado: 'recebimentos', ordem: 'recebimentos' },

		nota_qualidade: { rotulo: 'Qualidade', grupo: 'Critérios', tipo: 'nota', dado: 'nota_qualidade', ordem: 'nota_qualidade' },
		nota_prazo: { rotulo: 'Prazo / OTIF', grupo: 'Critérios', tipo: 'nota', dado: 'nota_prazo', ordem: 'nota_prazo' },
		nota_preco: { rotulo: 'Preço', grupo: 'Critérios', tipo: 'nota', dado: 'nota_preco', ordem: 'nota_preco' },
		nota_atendimento: { rotulo: 'Atendimento', grupo: 'Critérios', tipo: 'nota', dado: 'nota_atendimento', ordem: 'nota_atendimento' },
		nota_conformidade: { rotulo: 'Conformidade', grupo: 'Critérios', tipo: 'nota', dado: 'nota_conformidade', ordem: 'nota_conformidade' },
		atraso_medio: { rotulo: 'Atraso médio (dias)', grupo: 'Indicadores', tipo: 'numero', dado: 'atraso_medio', ordem: 'atraso_medio' },
		aceitacao: { rotulo: 'Aceitação', grupo: 'Indicadores', tipo: 'percentual', dado: 'aceitacao', ordem: 'aceitacao' },
		eliminatorio: { rotulo: 'Eliminatório', grupo: 'Avaliação', tipo: 'texto', dado: 'eliminatorio', ordem: 'eliminatorio' },
		homologacao: { rotulo: 'Homologação', grupo: 'Fornecedor', tipo: 'texto', dado: 'homologacao_rotulo', ordem: 'homologacao' },
		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_documento', ordem: false },
		fornecedor_cidade: { rotulo: 'Cidade/UF', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_cidade_uf', ordem: 'fornecedor_cidade' },
		calculado_em: { rotulo: 'Calculado em', grupo: 'Avaliação', tipo: 'texto', dado: 'calculado_em', ordem: 'calculado_em' },
	};
}

const ATALHOS = [
	{ nome: 'Classe C ou D', definicao: { op: 'E', itens: [{ campo: 'classe', operador: 'em', valor: ['C', 'D'] }] } },
	{ nome: 'Entregas no prazo abaixo de 90%', definicao: { op: 'E', itens: [{ campo: 'otd', operador: 'menor', valor: 90 }] } },
	{ nome: 'IQF caiu 5 pontos ou mais no mês', definicao: { op: 'E', itens: [{ campo: 'tendencia', operador: 'menor_igual', valor: -5 }] } },
	{ nome: 'Em observação (poucos recebimentos)', definicao: { op: 'E', itens: [{ campo: 'classe', operador: 'em', valor: ['O'] }] } },
	{ nome: 'Com critério eliminatório', definicao: { op: 'E', itens: [{ campo: 'eliminatorio', operador: 'igual', valor: 'S' }] } },
];

async function permitido() {
	return () => true;
}

async function catalogo(req, res) {
	try {
		const opcoes = { classe: CLASSES, homologacao: HOMOLOGACOES };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros da avaliação de fornecedores:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, FORNECEDOR, CLASSE, TENDENCIA, CLASSES, HOMOLOGACOES };
