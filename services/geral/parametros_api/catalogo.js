/*
 * Catálogo dos Parâmetros da API. A API do desktop (ServiceAPI/api-sax) saiu de uso: o que só ela lia (situações de
 * pedido, identificação de produto, fila de integração, faturamento de pedido de compra e as listas de liberação) não
 * aparece mais no SAX Web e fica no banco como o desktop (uFrmParametrosAPISAX.pas) gravou. RECURSOS/METODOS servem à
 * conversão em token de integração (utils/token_api_rotas.js EQUIVALENCIA).
 */

const METODOS = ['GET', 'POST', 'PUT', 'DELETE'];

/** Recursos da API (prefixo das colunas <PREFIXO>_GET/_POST/_PUT/_DELETE), agrupados como na tela web. */
const RECURSOS = [
	['Produtos', [
		['PRODUTO', 'Produto'], ['CATEGORIA', 'Categoria'], ['GRUPO', 'Grupo'], ['SUBGRUPO', 'Subgrupo'], ['MARCAS', 'Marcas'],
		['REFERENCIAS', 'Referências'], ['GRADE', 'Grade'], ['CARACTERISTICA_GRADE', 'Características de grade'], ['FOTO', 'Foto'],
		['PRECO', 'Preço'], ['TABELA_PRECO', 'Tabela de preço'], ['ESTOQUE', 'Estoque'], ['ACERTO_ESTOQUE', 'Acerto de estoque'],
		['SOLICITACAO_ALTERA_CUSTO', 'Solicitação de alteração do último custo'], ['NCM', 'NCM'], ['IMPOSTOS', 'Impostos'], ['PADRONIZADO', 'Padronizado'],
	]],
	['Pedidos e notas', [
		['PEDIDO', 'Pedido'], ['PEDIDO_COMPRA', 'Pedido de compra'], ['TIPO_PEDIDO', 'Tipo de pedido'], ['STATUS', 'Status'],
		['FORMA_PAGAMENTO', 'Forma de pagamento'], ['NOTA_FISCAL', 'Nota fiscal'], ['RASTREIO_NOTA_FISCAL', 'Rastreio de nota fiscal'], ['FILA', 'Fila'],
	]],
	['Cadastros e financeiro', [
		['CLIENTE', 'Cliente'], ['FORNECEDOR', 'Fornecedor'], ['EMPRESA', 'Empresa'], ['USUARIO', 'Usuário'],
		['CONTA_RECEBER', 'Conta a receber'], ['CONTA_PAGAR', 'Conta a pagar'],
	]],
	['Educação', [['CURSO', 'Curso'], ['DISCIPLINA', 'Disciplina'], ['TURMA', 'Turma']]],
].map(([grupo, itens]) => ({ grupo, recursos: itens.map(([prefixo, rotulo]) => ({ prefixo, rotulo })) }));

const PREFIXOS = RECURSOS.flatMap((g) => g.recursos.map((r) => r.prefixo));

/** Todas as colunas de permissão (136). */
const COLUNAS_PERMISSAO = PREFIXOS.flatMap((p) => METODOS.map((m) => `${p}_${m}`));

/** Tabelas filhas apagadas junto com o parâmetro (inclui a antiga parametro_api_sax_setor, que o desktop não limpava). */
const TABELAS_FILHAS = ['empresas', 'marca', 'fornecedor', 'setor_estoque', 'centro_custo', 'setor_estoque_fila', 'tabela_preco', 'pedido_compra', 'setor']
	.map((nome) => `parametro_api_sax_${nome}`);

/** Colunas que só o desktop usa: um token novo nasce com os mesmos padrões dele; ao alterar, ficam como estão. */
const PADROES_DESKTOP = {
	FILA_ATIVA: 'N', PEDIDO_FILA: 'TODOS', PRODUTO_FILA: 'DESTACADO', ATUALIZAR_DADOS_CLIENTE_PEDIDO: 'S', IDENTIFICACAO_PRODUTO: 'CODIGO',
	SITUACOES_PEDIDO_COMPRA: '"AI"', SITUACOES_PEDIDO_VENDA: '"AI"',
};

const LIMITES = { descricao: 100, usuario: 100, senha: 100, token: 51, limite_minuto: 10000, limite_padrao: 120, ips: 1000, dias_direto: 90 };

module.exports = {
	METODOS, RECURSOS, PREFIXOS, COLUNAS_PERMISSAO, TABELAS_FILHAS, PADROES_DESKTOP, LIMITES,
};
