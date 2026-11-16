const { catalogoPublico } = require('../../utils/filtro_avancado');

/*
 * Filtro avançado e colunas da grid de Compras > Ocorrências de fornecedor (controllers/compra/fornecedor_ocorrencia.js).
 * A listagem é SQL sobre principal.fornecedor_ocorrencia ("o") com o fornecedor (publico.cad_forn, "f"), o pedido de
 * compra (principal.cad_comp, "c") e a nota (principal.cad_nf, "n"). Mantenha CAMPOS e COLUNAS alinhados.
 */

const FORNECEDOR = "TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL))";
const ATRASADO = "IF(o.SITUACAO = 'A' AND o.PRAZO_PLANO IS NOT NULL AND o.PRAZO_PLANO < CURDATE(), 'S', 'N')";
const TIPOS = [
	{ valor: 'RECLAMACAO', texto: 'Reclamação' }, { valor: 'NAO_CONFORMIDADE', texto: 'Não conformidade' },
	{ valor: 'FRAUDE', texto: 'Fraude' }, { valor: 'ELOGIO', texto: 'Elogio' }, { valor: 'AUDITORIA', texto: 'Auditoria' },
];
const GRAVIDADES = [
	{ valor: 'LEVE', texto: 'Leve' }, { valor: 'MEDIA', texto: 'Média' }, { valor: 'GRAVE', texto: 'Grave' }, { valor: 'GRAVISSIMA', texto: 'Gravíssima' },
];
const SITUACOES = [{ valor: 'A', texto: 'Aberta' }, { valor: 'E', texto: 'Encerrada' }];

function campos() {
	return {
		// Ocorrência
		tipo: { rotulo: 'Tipo', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'o.TIPO' },
		gravidade: { rotulo: 'Gravidade (não conformidade)', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'o.GRAVIDADE' },
		situacao: { rotulo: 'Situação', grupo: 'Ocorrência', tipo: 'lista', valorTexto: true, sql: 'o.SITUACAO' },
		data: { rotulo: 'Data da ocorrência', grupo: 'Ocorrência', tipo: 'data', sql: 'o.DATA' },
		descricao: { rotulo: 'Descrição', grupo: 'Ocorrência', tipo: 'texto', sql: 'o.DESCRICAO' },
		eliminatoria: { rotulo: 'Eliminatória (fraude ou não conformidade gravíssima)', grupo: 'Ocorrência', tipo: 'sn', sql: "IF(o.TIPO = 'FRAUDE' OR (o.TIPO = 'NAO_CONFORMIDADE' AND o.GRAVIDADE = 'GRAVISSIMA'), 'S', 'N')" },
		data_cadastro: { rotulo: 'Data do cadastro', grupo: 'Ocorrência', tipo: 'data', sql: 'DATE(o.DATA_CADASTRO)' },
		// Plano de ação
		plano_acao: { rotulo: 'Plano de ação', grupo: 'Plano de ação', tipo: 'texto', sql: 'o.PLANO_ACAO' },
		prazo_plano: { rotulo: 'Prazo do plano', grupo: 'Plano de ação', tipo: 'data', sql: 'o.PRAZO_PLANO' },
		atrasada: { rotulo: 'Plano com prazo vencido (aberta)', grupo: 'Plano de ação', tipo: 'sn', sql: ATRASADO },
		resultado: { rotulo: 'Resultado', grupo: 'Plano de ação', tipo: 'texto', sql: 'o.RESULTADO' },
		encerrada_em: { rotulo: 'Data do encerramento', grupo: 'Plano de ação', tipo: 'data', sql: 'DATE(o.ENCERRADO_EM)' },
		// Vínculos
		pedido: { rotulo: 'Pedido de compra', grupo: 'Vínculos', tipo: 'numero', sql: 'o.PEDIDO' },
		nota_numero: { rotulo: 'Número da nota', grupo: 'Vínculos', tipo: 'texto', sql: 'n.NUMERO_NF' },
		// Fornecedor
		fornecedor: { rotulo: 'Nome do fornecedor', grupo: 'Fornecedor', tipo: 'texto', sql: FORNECEDOR },
		fornecedor_codigo: { rotulo: 'Código do fornecedor', grupo: 'Fornecedor', tipo: 'numero', sql: 'o.FORNECEDOR' },
		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.CNPJ' },
		fornecedor_cidade: { rotulo: 'Cidade', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.CIDADE' },
		fornecedor_uf: { rotulo: 'UF', grupo: 'Fornecedor', tipo: 'texto', sql: 'f.ESTADO' },
	};
}

/* Colunas. Tipos próprios da tela (desenhados no front): fornecedor, tipo_ocorrencia, situacao. */
function colunas() {
	return {
		fornecedor: { rotulo: 'Fornecedor', grupo: 'Fornecedor', tipo: 'fornecedor', fixa: true, padrao: true, dado: 'fornecedor_nome', ordem: 'fornecedor' },
		data: { rotulo: 'Data', grupo: 'Ocorrência', tipo: 'data', padrao: true, dado: 'data', ordem: 'data' },
		tipo: { rotulo: 'Tipo', grupo: 'Ocorrência', tipo: 'tipo_ocorrencia', padrao: true, dado: 'tipo', ordem: 'tipo' },
		situacao: { rotulo: 'Situação', grupo: 'Ocorrência', tipo: 'situacao', padrao: true, dado: 'situacao', ordem: 'situacao' },
		prazo_plano: { rotulo: 'Prazo do plano', grupo: 'Plano de ação', tipo: 'data', padrao: true, dado: 'prazo_plano', ordem: 'prazo_plano' },
		pedido: { rotulo: 'Pedido', grupo: 'Vínculos', tipo: 'numero', padrao: true, dado: 'pedido_texto', ordem: 'pedido' },
		descricao: { rotulo: 'Descrição', grupo: 'Ocorrência', tipo: 'texto', padrao: true, dado: 'descricao_resumo', ordem: false },

		gravidade: { rotulo: 'Gravidade', grupo: 'Ocorrência', tipo: 'texto', dado: 'gravidade_rotulo', ordem: 'gravidade' },
		nota: { rotulo: 'Nota fiscal', grupo: 'Vínculos', tipo: 'texto', dado: 'nota_texto', ordem: 'nota' },
		plano_acao: { rotulo: 'Plano de ação', grupo: 'Plano de ação', tipo: 'texto', dado: 'plano_resumo', ordem: false },
		resultado: { rotulo: 'Resultado', grupo: 'Plano de ação', tipo: 'texto', dado: 'resultado_resumo', ordem: false },
		encerrada_em: { rotulo: 'Encerrada em', grupo: 'Plano de ação', tipo: 'data', dado: 'encerrada_em', ordem: 'encerrada_em' },
		fornecedor_documento: { rotulo: 'CNPJ/CPF', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_documento', ordem: false },
		fornecedor_cidade: { rotulo: 'Cidade/UF', grupo: 'Fornecedor', tipo: 'texto', dado: 'fornecedor_cidade_uf', ordem: 'fornecedor_cidade' },
		usuario: { rotulo: 'Registrada por', grupo: 'Ocorrência', tipo: 'texto', dado: 'usuario_nome', ordem: false },
		data_cadastro: { rotulo: 'Cadastrada em', grupo: 'Ocorrência', tipo: 'data', dado: 'data_cadastro', ordem: 'data_cadastro' },
	};
}

const ATALHOS = [
	{ nome: 'Abertas com prazo vencido', definicao: { op: 'E', itens: [{ campo: 'atrasada', operador: 'sim' }] } },
	{ nome: 'Eliminatórias (fraude ou gravíssima)', definicao: { op: 'E', itens: [{ campo: 'eliminatoria', operador: 'sim' }] } },
	{ nome: 'Não conformidades graves ou gravíssimas', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['NAO_CONFORMIDADE'] }, { campo: 'gravidade', operador: 'em', valor: ['GRAVE', 'GRAVISSIMA'] }] } },
	{ nome: 'Elogios', definicao: { op: 'E', itens: [{ campo: 'tipo', operador: 'em', valor: ['ELOGIO'] }] } },
];

async function permitido() {
	return () => true;
}

async function catalogo(req, res) {
	try {
		const opcoes = { tipo: TIPOS, gravidade: GRAVIDADES, situacao: SITUACOES };
		const lista = catalogoPublico(campos(), await permitido(req)).map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c));
		res.json({ campos: lista, atalhos: ATALHOS });
	} catch (erro) {
		console.error('Erro ao montar o catálogo de filtros das ocorrências de fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
	}
}

module.exports = { campos, colunas, permitido, catalogo, FORNECEDOR, ATRASADO, TIPOS, GRAVIDADES, SITUACOES };
